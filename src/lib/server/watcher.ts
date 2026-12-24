import type { Dirent } from 'node:fs';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { CopyResult, Rule, RuleInput, RuleItem } from '#lib/types.ts';
import { recordMove } from './history.ts';
import { exclusive } from './lock.ts';
import { compareTrees, moveItem } from './move.ts';
import { isInside } from './paths.ts';
import { exists, reflinkCopy } from './reflink.ts';
import { ARCHIVE_NAME, loadRules, matchesPattern, protectedFolders, validateRule } from './rules.ts';

/**
 * Watch rules. Once a minute, each enabled rule looks at the items directly inside its watched
 * folder. Anything settled is reflink-copied to the destination (folders whole), checked, and then
 * the original is moved into the watched folder's "- moved files". Nothing is deleted or overwritten.
 *
 * Polling, not fs.watch: events get lost across restarts, and "has it finished writing?" needs
 * repeated checks anyway.
 */

const INTERVAL_MS = 60_000;
const RETRY_FAILED_MS = 15 * 60_000;

/** Names used by browsers, download clients and rsync for files that aren't finished. */
const UNFINISHED = /\.(part|partial|crdownload|download|opdownload|tmp|temp|aria2|!qb|!ut|bc!)$/i;
/** Folders NAS systems create for themselves. */
const SYSTEM_NAMES = new Set(['@eaDir', '#recycle', '#snapshot', 'lost+found', 'Thumbs.db', 'desktop.ini']);

/** Items that failed, so a broken copy isn't repeated every minute. Key: rule id + path. */
const failedAt = new Map<string, number>();

/**
 * Lists what a (validated) rule would act on. Read-only.
 * Hidden files, symlinks, system folders, "- moved files" and names not matching the filter are left out.
 */
export async function scanRule(rule: RuleInput): Promise<RuleItem[]> {
	const { all } = await protectedFolders();
	const archive = path.join(rule.watch, ARCHIVE_NAME);
	const items: RuleItem[] = [];

	for (const entry of await readdir(rule.watch, { withFileTypes: true })) {
		const { name } = entry;
		if (name === ARCHIVE_NAME || name.startsWith('.') || SYSTEM_NAMES.has(name)) continue;
		if (!entry.isFile() && !entry.isDirectory()) continue;
		if (!matchesPattern(name, rule.pattern)) continue;

		const source = path.join(rule.watch, name);
		if (all.some((p) => isInside(p, source))) continue; // is or contains a configured folder

		const seen = await inspect(source);
		if (!seen) continue; // gone since readdir
		const item = (state: RuleItem['state'], reason?: string) =>
			items.push({ source, isDir: entry.isDirectory(), files: seen.files, bytes: seen.bytes, state, reason });

		if (seen.unfinished) item('waiting', `Unfinished download (${seen.unfinished})`);
		else if (Date.now() - seen.changed < rule.settleMinutes * 60_000) item('waiting', 'Changed recently');
		else if (await exists(path.join(rule.dest, name))) item('blocked', 'Already exists in the destination');
		else if (await exists(path.join(archive, name))) item('blocked', `Already exists in "${ARCHIVE_NAME}"`);
		else item('ready');
	}
	return items.sort((a, b) => a.source.localeCompare(b.source, undefined, { numeric: true, sensitivity: 'base' }));
}

/**
 * Size, and when anything in the item last changed. Uses ctime: the kernel sets it on every write
 * and rename, whereas copy tools often set mtime to a date in the past.
 */
async function inspect(root: string) {
	const seen = { files: 0, bytes: 0, changed: 0, unfinished: '' };
	const stack = [root];
	while (stack.length) {
		const p = stack.pop()!;
		const s = await lstat(p).catch(() => null);
		if (!s) {
			if (p === root) return null;
			seen.changed = Date.now(); // changing under us
			continue;
		}
		seen.changed = Math.max(seen.changed, s.ctimeMs);
		if (UNFINISHED.test(p)) seen.unfinished ||= path.basename(p);
		if (s.isFile()) {
			seen.files++;
			seen.bytes += s.size;
		} else if (s.isDirectory()) {
			// Unreadable folders are left for cp to report.
			const entries: Dirent[] = await readdir(p, { withFileTypes: true }).catch(() => []);
			for (const e of entries) stack.push(path.join(p, e.name));
		}
	}
	return seen;
}

/** Copies one item to the destination, then puts the original in "- moved files". */
async function processItem(rule: RuleInput, source: string): Promise<{ result: CopyResult; archived?: string }> {
	const { fromFolders, all } = await protectedFolders();
	const started = performance.now();
	const name = path.basename(source);
	const archive = path.join(rule.watch, ARCHIVE_NAME);
	const finish = (status: CopyResult['status'], message?: string): CopyResult => ({
		source,
		target: path.join(rule.dest, name),
		status,
		message,
		ms: Math.round(performance.now() - started)
	});

	// Get the archive folder ready first, so a problem with it shows before anything is copied.
	try {
		await mkdir(archive).catch((e: NodeJS.ErrnoException) => {
			if (e.code !== 'EEXIST') throw e;
		});
		if (!(await lstat(archive)).isDirectory()) throw new Error('it exists but is not a folder');
	} catch (e) {
		return { result: finish('failed', `Can't use "${ARCHIVE_NAME}": ${(e as Error).message}`) };
	}

	const copy = await reflinkCopy(source, rule.dest);
	if (copy.status !== 'copied') return { result: copy };

	const mismatch = await compareTrees(source, copy.target).catch((e: Error) => e.message);
	if (mismatch) {
		return { result: finish('failed', `Copied, but the copy doesn't match the original (${mismatch}), so the original was left in place`) };
	}

	const moved = await moveItem(source, archive, fromFolders, all);
	if (moved.status !== 'moved') {
		return { result: finish('failed', `Copied, but the original couldn't be put in "${ARCHIVE_NAME}": ${moved.message}`) };
	}
	return { result: finish('moved'), archived: moved.target };
}

async function runRule(rule: Rule): Promise<void> {
	const valid = await validateRule(rule);
	for (const item of await scanRule(valid)) {
		if (item.state === 'waiting') continue;
		const key = `${rule.id}\0${item.source}`;

		if (item.state === 'blocked') {
			const target = path.join(valid.dest, path.basename(item.source));
			const result: CopyResult = { source: item.source, target, status: 'skipped', message: item.reason, ms: 0 };
			recordMove({ result, files: item.files, bytes: item.bytes, ruleId: rule.id });
			continue;
		}

		if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_FAILED_MS) continue;
		const stillOn = await exclusive(async () => {
			// Checked inside the lock: the rule may have been switched off or deleted while waiting.
			if (!(await loadRules()).some((r) => r.id === rule.id && r.enabled)) return false;
			// It may have waited behind other work, so make sure it's still there and settled.
			const seen = await inspect(item.source);
			if (!seen || seen.unfinished || Date.now() - seen.changed < valid.settleMinutes * 60_000) return true;
			const { result, archived } = await processItem(valid, item.source);
			recordMove({ result, archived, files: item.files, bytes: item.bytes, ruleId: rule.id });
			if (result.status === 'failed') failedAt.set(key, Date.now());
			else failedAt.delete(key);
			return true;
		});
		if (!stillOn) return;
	}
}

let running = false;
let again = false;

/** Runs every enabled rule. If a run is in progress, another follows it. */
export async function runRules(): Promise<void> {
	if (running) {
		again = true;
		return;
	}
	running = true;
	try {
		do {
			again = false;
			for (const [key, at] of failedAt) if (Date.now() - at >= RETRY_FAILED_MS) failedAt.delete(key);
			for (const rule of await loadRules()) {
				if (!rule.enabled) continue;
				await runRule(rule).catch((e) => console.warn(`[rules] ${rule.watch} → ${rule.dest}: ${messageOf(e)}`));
			}
		} while (again);
	} catch (e) {
		console.warn(`[rules] ${messageOf(e)}`);
	} finally {
		running = false;
	}
}

/** Message of a Kit error() or a plain Error. */
export function messageOf(e: unknown): string {
	return (e as { body?: { message?: string } }).body?.message ?? (e as Error).message;
}

const TIMER = Symbol.for('reflink-commander.rules-timer');

export function startWatching(): void {
	const g = globalThis as { [TIMER]?: NodeJS.Timeout };
	clearInterval(g[TIMER]); // dev server reloads this module
	g[TIMER] = setInterval(runRules, INTERVAL_MS).unref();
	void runRules();
}
