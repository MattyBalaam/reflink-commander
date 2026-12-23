import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ScanResponse, UncopiedFile } from '#lib/types.ts';
import { isInside } from './paths.ts';

const MAX_UNCOPIED = 5000;

/**
 * Lists files under `source` that have no file with the same name and size anywhere under any
 * of `destinations`. Read-only: never follows symlinks, never touches file contents.
 */
export async function findUncopied(source: string, destinations: string[], includeHidden: boolean): Promise<ScanResponse> {
	const started = performance.now();
	const unreadable: string[] = [];

	// Ignore a To folder nested inside another one (it would be walked twice),
	// and anything inside the source itself (files would "match" themselves).
	const dests = destinations.filter(
		(d, i) => !destinations.some((o, j) => j !== i && isInside(d, o) && (d !== o || j < i))
	);

	const copied = new Set<string>();
	for (const dest of dests) {
		await walk(dest, {
			skipDir: (dir) => isInside(dir, source),
			onFile: (_, name, size) => copied.add(key(name, size)),
			unreadable
		});
	}

	const uncopied: UncopiedFile[] = [];
	let checked = 0;
	await walk(source, {
		// A To folder inside the source holds copies, not originals.
		skipDir: (dir) => dests.some((d) => isInside(dir, d)),
		skipName: (name) => !includeHidden && name.startsWith('.'),
		onFile: (full, name, size, mtime) => {
			checked++;
			if (!copied.has(key(name, size)) && uncopied.length <= MAX_UNCOPIED) {
				uncopied.push({ path: full, size, mtime });
			}
		},
		unreadable
	});

	uncopied.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
	const truncated = uncopied.length > MAX_UNCOPIED;
	return {
		path: source,
		destinations: dests,
		checked,
		uncopied: uncopied.slice(0, MAX_UNCOPIED),
		truncated,
		unreadable,
		ms: Math.round(performance.now() - started)
	};
}

function key(name: string, size: number): string {
	return `${size}\0${name}`;
}

interface WalkOptions {
	skipDir?: (dir: string) => boolean;
	skipName?: (name: string) => boolean;
	onFile: (full: string, name: string, size: number, mtime: number) => void;
	unreadable: string[];
}

async function walk(root: string, opts: WalkOptions): Promise<void> {
	const stack = [root];
	while (stack.length) {
		const dir = stack.pop()!;
		if (dir !== root && opts.skipDir?.(dir)) continue;

		let entries: Dirent[];
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			opts.unreadable.push(dir);
			continue;
		}

		const files: string[] = [];
		for (const e of entries) {
			if (opts.skipName?.(e.name)) continue;
			const full = path.join(dir, e.name);
			if (e.isDirectory()) stack.push(full);
			else if (e.isFile()) files.push(full); // symlinks and special files are ignored
		}

		const stats = await Promise.all(files.map((f) => lstat(f).catch(() => null)));
		stats.forEach((s, i) => {
			if (s?.isFile()) opts.onFile(files[i], path.basename(files[i]), s.size, s.mtimeMs);
		});
	}
}
