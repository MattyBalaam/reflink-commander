import { error, json } from '@sveltejs/kit';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Entry, EntryType, ListResponse } from '#lib/types.ts';
import { BASE_DIR, isInside, resolveSafeDir } from '#lib/server/paths.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const dir = await resolveSafeDir(url.searchParams.get('path') ?? BASE_DIR);

	let names: string[];
	try {
		names = await readdir(dir);
	} catch (e) {
		error(403, `Cannot read ${dir}: ${(e as Error).message}`);
	}

	const entries = (
		await Promise.all(
			names.map(async (name): Promise<Entry | null> => {
				const full = path.join(dir, name);
				try {
					const s = await lstat(full);
					const type: EntryType = s.isDirectory()
						? 'dir'
						: s.isFile()
							? 'file'
							: s.isSymbolicLink()
								? 'symlink'
								: 'other';
					// birthtime comes from statx; it is 0 where the filesystem has no creation time.
					const created = s.birthtimeMs > 0 ? s.birthtimeMs : null;
					return { name, path: full, type, size: s.size, mtime: s.mtimeMs, created };
				} catch {
					return null; // vanished or unreadable
				}
			})
		)
	)
		.filter((e): e is Entry => e !== null)
		.sort((a, b) =>
			a.type === 'dir' && b.type !== 'dir'
				? -1
				: b.type === 'dir' && a.type !== 'dir'
					? 1
					: a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
		);

	const up = path.dirname(dir);
	const body: ListResponse = {
		path: dir,
		parent: dir !== up && isInside(up, BASE_DIR) ? up : null,
		entries
	};
	return json(body);
};
