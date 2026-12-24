import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { PlannedItem } from '#lib/types.ts';
import { resolveSafeEntry } from './paths.ts';

/** Counts files and bytes under a source, without following symlinks. Errors count as empty. */
export async function measure(raw: string): Promise<PlannedItem> {
	const item: PlannedItem = { source: raw, files: 0, bytes: 0 };
	let root: string;
	try {
		root = await resolveSafeEntry(raw);
	} catch {
		return item;
	}
	const stack = [root];
	while (stack.length) {
		const p = stack.pop()!;
		const s = await lstat(p).catch(() => null);
		if (!s) continue;
		if (s.isFile()) {
			item.files++;
			item.bytes += s.size;
		} else if (s.isDirectory()) {
			const names = await readdir(p).catch(() => [] as string[]);
			for (const n of names) stack.push(path.join(p, n));
		}
	}
	return item;
}
