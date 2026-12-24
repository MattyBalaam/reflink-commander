import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CopyResult } from '#lib/types.ts';
import { isInside } from './paths.ts';

const run = promisify(execFile);

export async function exists(p: string): Promise<boolean> {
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
 *
 * The copy is made under a temporary hidden name next to the target, then renamed into place, so
 * the target only ever appears complete. A failed copy removes that temporary item and nothing else.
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

	const temp = path.join(destDir, `.reflink-commander-${randomUUID()}.tmp`);
	try {
		await run('cp', ['-a', '--reflink=always', '-T', '--', source, temp], {
			maxBuffer: 10 * 1024 * 1024
		});
		await run('mv', ['--no-copy', '--update=none-fail', '-T', '--', temp, target]);
		return done('copied');
	} catch (err) {
		const e = err as { stderr?: string; message: string };
		const message = (e.stderr || e.message).trim().replaceAll(temp, target); // name the file people know
		await run('rm', ['-rf', '--one-file-system', '--', temp]).catch(() => {});
		const leftover = (await exists(temp)) ? ` (couldn't remove the partial copy ${temp})` : '';
		if (/not replacing/i.test(message)) return done('skipped', 'Target already exists' + leftover);
		return done('failed', message + leftover);
	}
}
