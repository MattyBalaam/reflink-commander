import { execFile } from 'node:child_process';
import type { Dirent } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CopyResult } from '#lib/types.ts';
import { isInside } from './paths.ts';
import { reflinkCopy } from './reflink.ts';

const run = promisify(execFile);

/**
 * Move one file or folder into destDir.
 *
 * 1. Rename (`mv --no-copy`): instant and atomic within one Btrfs subvolume. `--no-copy` stops mv's
 *    own copy+delete fallback, which would be a full, non-reflink copy.
 *    `--update=none-fail` refuses to replace anything; `-T` stops mv moving *into* an existing folder.
 * 2. Across subvolumes (EXDEV): reflink copy (`cp -a --reflink=always`, no extra space), check the
 *    copy matches the original, and only then delete the original. Any failure keeps the original.
 *
 * Only items strictly inside a configured From folder may move, and never anything that is or
 * contains a configured folder, so the app's own configuration can't be moved out from under it.
 */
export async function moveItem(source: string, destDir: string, fromFolders: string[], configured: string[]): Promise<CopyResult> {
	const started = performance.now();
	const target = path.join(destDir, path.basename(source));
	const done = (status: CopyResult['status'], message?: string): CopyResult => ({
		source,
		target,
		status,
		message,
		ms: Math.round(performance.now() - started)
	});

	if (!fromFolders.some((f) => source !== f && isInside(source, f))) {
		return done('failed', 'Only items inside a From folder can be moved');
	}
	const contains = configured.find((c) => isInside(c, source));
	if (contains) return done('failed', `Can't move: it is or contains a configured folder (${contains})`);
	if (isInside(destDir, source)) return done('failed', 'Destination is inside the source folder');
	if (path.dirname(source) === destDir) return done('skipped', 'Already in this folder');
	if (await exists(target)) return done('skipped', 'Target already exists');

	try {
		await run('mv', ['--no-copy', '--update=none-fail', '-T', '--', source, target]);
		return done('moved');
	} catch (err) {
		const e = err as { stderr?: string; message: string };
		const message = (e.stderr || e.message).trim();
		if (/cross-device/i.test(message)) return moveAcrossSubvolumes(source, destDir, target, done);
		if (/not replacing/i.test(message)) return done('skipped', 'Target already exists');
		return done('failed', message);
	}
}

type Done = (status: CopyResult['status'], message?: string) => CopyResult;

async function moveAcrossSubvolumes(source: string, destDir: string, target: string, done: Done): Promise<CopyResult> {
	const copy = await reflinkCopy(source, destDir);
	if (copy.status === 'skipped') return done('skipped', copy.message);
	if (copy.status !== 'copied') return done('failed', `Reflink copy failed, original kept: ${copy.message ?? 'unknown error'}`);

	const mismatch = await compareTrees(source, target);
	if (mismatch) return done('failed', `Copied, but the copy doesn't match the original (${mismatch}), so the original was kept`);

	try {
		// --one-file-system: never cross into another mount inside the source.
		await run('rm', ['-rf', '--one-file-system', '--', source]);
	} catch (err) {
		const e = err as { stderr?: string; message: string };
		const partly = (await exists(source)) ? 'not fully removed (some of it may already be gone)' : 'not removed';
		return done(
			'failed',
			`Copied and checked (the copy at ${target} is complete), but the original was ${partly}: ${(e.stderr || e.message).trim()}`
		);
	}
	return done('moved', 'Different shared folder: reflink copied, then original removed');
}

/** Returns a description of the first difference between two trees, or null if they match. */
async function compareTrees(a: string, b: string): Promise<string | null> {
	const stack: string[] = [''];
	while (stack.length) {
		const rel = stack.pop()!;
		const [sa, sb] = await Promise.all([lstat(path.join(a, rel)), lstat(path.join(b, rel)).catch(() => null)]);
		const where = rel || path.basename(a);
		if (!sb) return `${where} missing`;
		if (sa.isDirectory() !== sb.isDirectory() || sa.isFile() !== sb.isFile() || sa.isSymbolicLink() !== sb.isSymbolicLink()) {
			return `${where} has a different type`;
		}
		if (sa.isFile() && sa.size !== sb.size) return `${where} has a different size`;
		if (sa.isSymbolicLink() && (await readlink(path.join(a, rel))) !== (await readlink(path.join(b, rel)))) {
			return `${where} points elsewhere`;
		}
		if (sa.isDirectory()) {
			const [ea, eb]: Dirent[][] = await Promise.all([
				readdir(path.join(a, rel), { withFileTypes: true }),
				readdir(path.join(b, rel), { withFileTypes: true })
			]);
			if (ea.length !== eb.length) return `${where} has ${eb.length} of ${ea.length} entries`;
			for (const e of ea) stack.push(path.join(rel, e.name));
		}
	}
	return null;
}

async function exists(p: string): Promise<boolean> {
	try {
		await lstat(p);
		return true;
	} catch {
		return false;
	}
}
