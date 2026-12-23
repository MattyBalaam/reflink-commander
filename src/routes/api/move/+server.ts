import { error, json } from '@sveltejs/kit';
import type { CopyRequest, CopyResponse, CopyResult } from '#lib/types.ts';
import { loadConfig } from '#lib/server/config.ts';
import { moveItem } from '#lib/server/move.ts';
import { resolveSafe, resolveSafeDir, resolveSafeEntry } from '#lib/server/paths.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<CopyRequest> | null;
	if (!body || !Array.isArray(body.sources) || body.sources.length === 0) {
		error(400, 'Expected { sources: string[], dest: string }');
	}

	const dest = await resolveSafeDir(body.dest);
	const config = await loadConfig();
	const real = async (list: string[]) =>
		(await Promise.all(list.map((p) => resolveSafe(p).catch(() => null)))).filter((p): p is string => p !== null);
	const fromFolders = await real(config.fromFolders);
	const configured = [...fromFolders, ...(await real(config.toFolders))];

	const results: CopyResult[] = [];
	for (const raw of body.sources) {
		let source: string;
		try {
			source = await resolveSafeEntry(raw); // a symlink moves as a link
		} catch (e) {
			const msg = (e as { body?: { message?: string } }).body?.message ?? 'Invalid source';
			results.push({ source: String(raw), target: '', status: 'failed', message: msg, ms: 0 });
			continue;
		}
		results.push(await moveItem(source, dest, fromFolders, configured));
	}

	return json({ results } satisfies CopyResponse);
};
