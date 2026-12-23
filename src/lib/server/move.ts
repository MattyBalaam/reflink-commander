import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CopyResult } from '#lib/types.ts';
import { isInside } from './paths.ts';

const run = promisify(execFile);

/**
 * Move one file or folder into destDir by renaming it. Never copies data:
 * `--no-copy` makes mv fail instead of falling back to copy+delete (which would be a full,
 * non-reflink copy) when source and destination are on different Btrfs subvolumes.
 * `--update=none-fail` refuses to replace anything; `-T` stops mv moving *into* an existing folder.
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
		if (/cross-device/i.test(message)) {
			return done(
				'failed',
				'Different shared folder (Btrfs subvolume): Move only works within one. Nothing was changed; use Reflink copy instead.'
			);
		}
		if (/not replacing/i.test(message)) return done('skipped', 'Target already exists');
		return done('failed', message);
	}
}

async function exists(p: string): Promise<boolean> {
	try {
		await lstat(p);
		return true;
	} catch {
		return false;
	}
}
