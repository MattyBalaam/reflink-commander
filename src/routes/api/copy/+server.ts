import { error, json } from '@sveltejs/kit';
import type { CopyRequest, CopyResponse, CopyResult } from '#lib/types.ts';
import { resolveSafe, resolveSafeDir } from '#lib/server/paths.ts';
import { reflinkCopy } from '#lib/server/reflink.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<CopyRequest> | null;
	if (!body || !Array.isArray(body.sources) || body.sources.length === 0) {
		error(400, 'Expected { sources: string[], dest: string }');
	}

	const dest = await resolveSafeDir(body.dest);
	const results: CopyResult[] = [];

	// Sequential on purpose: keeps per-item results clear and avoids hammering the pool.
	for (const raw of body.sources) {
		let source: string;
		try {
			source = await resolveSafe(raw);
		} catch (e) {
			const msg = (e as { body?: { message?: string } }).body?.message ?? 'Invalid source';
			results.push({ source: String(raw), target: '', status: 'failed', message: msg, ms: 0 });
			continue;
		}
		results.push(await reflinkCopy(source, dest));
	}

	return json({ results } satisfies CopyResponse);
};
