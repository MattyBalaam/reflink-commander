import { error } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Rule, RuleInput } from '#lib/types.ts';
import { loadConfig, writeJson } from './config.ts';
import { createLock } from './lock.ts';
import { DATA_DIR, isInside, resolveSafe, resolveSafeDir } from './paths.ts';

const RULES_FILE = path.join(DATA_DIR, 'rules.json');

/** Subfolder of a watched folder that receives originals once copied. Never watched itself. */
export const ARCHIVE_NAME = '- moved files';

const DEFAULT_SETTLE_MINUTES = 5;
const MAX_SETTLE_MINUTES = 7 * 24 * 60;

const editing = createLock();

/** Throws if the file exists but can't be read, so a damaged file is never mistaken for "no rules". */
export async function loadRules(): Promise<Rule[]> {
	let text: string;
	try {
		text = await readFile(RULES_FILE, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw e;
	}
	const rules: unknown = JSON.parse(text);
	if (!Array.isArray(rules)) throw new Error(`${RULES_FILE} should contain a list of rules`);
	return rules as Rule[];
}

/** Adds a rule, switched on. */
export function addRule(input: RuleInput): Promise<Rule> {
	return editing(async () => {
		const rules = await loadRules();
		const same = (r: Rule) => r.watch === input.watch && r.dest === input.dest && r.pattern === input.pattern;
		if (rules.some(same)) error(409, 'This rule already exists');
		const rule: Rule = { ...input, id: randomUUID(), enabled: true };
		await writeJson(RULES_FILE, [...rules, rule]);
		return rule;
	});
}

export function setRuleEnabled(id: string, enabled: boolean): Promise<void> {
	return editing(async () => {
		const rules = await loadRules();
		const rule = rules.find((r) => r.id === id);
		if (!rule) error(404, 'Rule not found');
		rule.enabled = enabled;
		await writeJson(RULES_FILE, rules);
	});
}

export function deleteRule(id: string): Promise<void> {
	return editing(async () => {
		await writeJson(
			RULES_FILE,
			(await loadRules()).filter((r) => r.id !== id)
		);
	});
}

/** Real paths of the configured folders. `all` also has the rules' folders: none of these may be moved. */
export async function protectedFolders(): Promise<{ fromFolders: string[]; toFolders: string[]; all: string[] }> {
	const config = await loadConfig();
	const rules = await loadRules();
	const real = async (list: string[]) =>
		(await Promise.all(list.map((p) => resolveSafe(p).catch(() => null)))).filter((p): p is string => p !== null);
	const [fromFolders, toFolders, ruleFolders] = await Promise.all([
		real(config.fromFolders),
		real(config.toFolders),
		real(rules.flatMap((r) => [r.watch, r.dest]))
	]);
	return { fromFolders, toFolders, all: [...fromFolders, ...toFolders, ...ruleFolders] };
}

/**
 * Checks a rule and resolves its folders. Used when saving and again before every run, since
 * folders can be removed, replaced or unconfigured in between.
 */
export async function validateRule(body: Partial<RuleInput> | null): Promise<RuleInput> {
	if (!body) error(400, 'Expected { watch, dest, pattern, settleMinutes }');
	const watch = await resolveSafeDir(body.watch);
	const dest = await resolveSafeDir(body.dest);
	const { fromFolders, toFolders } = await protectedFolders();

	if (!fromFolders.some((f) => isInside(watch, f))) error(400, 'The watched folder must be a From folder or inside one');
	if (!toFolders.some((f) => isInside(dest, f))) error(400, 'The destination must be a To folder or inside one');
	if (isInside(dest, watch)) error(400, "The destination can't be the watched folder or inside it");
	if ([watch, dest].some((p) => p.split(path.sep).includes(ARCHIVE_NAME))) {
		error(400, `"${ARCHIVE_NAME}" folders can't be used in a rule`);
	}

	const pattern = typeof body.pattern === 'string' ? body.pattern.trim() : '';
	if (pattern.length > 200) error(400, 'The name filter is too long');

	const settleMinutes = body.settleMinutes ?? DEFAULT_SETTLE_MINUTES;
	if (!Number.isFinite(settleMinutes) || settleMinutes < 1 || settleMinutes > MAX_SETTLE_MINUTES) {
		error(400, `The waiting time must be between 1 and ${MAX_SETTLE_MINUTES} minutes`);
	}
	return { watch, dest, pattern, settleMinutes };
}

/** Case-insensitive match of a name against comma-separated filters using * and ?. */
export function matchesPattern(name: string, pattern: string): boolean {
	const globs = pattern
		.split(',')
		.map((g) => g.trim())
		.filter(Boolean);
	return globs.length === 0 || globs.some((g) => matchesGlob(fold(name), fold(g)));
}

function fold(s: string): string[] {
	return [...s.normalize('NFC').toLowerCase()]; // Macs may send decomposed accents
}

/** Linear backtracking to the latest *, so no filter can make it slow (unlike a regular expression). */
function matchesGlob(name: string[], glob: string[]): boolean {
	let n = 0;
	let g = 0;
	let star = -1;
	let resume = 0;
	while (n < name.length) {
		if (glob[g] === '*') {
			star = g++;
			resume = n;
		} else if (g < glob.length && (glob[g] === '?' || glob[g] === name[n])) {
			n++;
			g++;
		} else if (star >= 0) {
			g = star + 1;
			n = ++resume;
		} else {
			return false;
		}
	}
	while (glob[g] === '*') g++;
	return g === glob.length;
}
