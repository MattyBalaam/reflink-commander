import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CopyResult } from '#lib/types.ts';
import { isInside } from './paths.ts';

const run = promisify(execFile);

async function exists(p: string): Promise<boolean> {
	try {
		await lstat(p);
		return true;
	} catch {
		return false;
	}
}

/**
 * Copy one file or folder into destDir as a reflink.
 * `--reflink=always` makes cp fail rather than fall back to a full data copy,
 * so a "copied" result always means shared extents (no extra space used).
 * `-a` keeps timestamps, permissions and symlinks.
 */
export async function reflinkCopy(source: string, destDir: string): Promise<CopyResult> {
	const started = performance.now();
	const target = path.join(destDir, path.basename(source));
	const done = (status: CopyResult['status'], message?: string): CopyResult => ({
		source,
		target,
		status,
		message,
		ms: Math.round(performance.now() - started)
	});

	if (isInside(destDir, source)) return done('failed', 'Destination is inside the source folder');
	if (await exists(target)) return done('skipped', 'Target already exists');

	try {
		await run('cp', ['-a', '--reflink=always', '--', source, target], {
			maxBuffer: 10 * 1024 * 1024
		});
		return done('copied');
	} catch (err) {
		const e = err as { stderr?: string; message: string };
		const message = (e.stderr || e.message).trim();
		// cp may leave a partial tree behind for folders; report it so it can be cleaned up.
		const partial = (await exists(target)) ? ' (partial target left in place)' : '';
		return done('failed', message + partial);
	}
}
