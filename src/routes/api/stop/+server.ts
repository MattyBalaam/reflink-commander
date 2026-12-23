import { error, json } from '@sveltejs/kit';
import { stopBatch } from '#lib/server/batch.ts';
import type { RequestHandler } from './$types';

/** POST { id } → stop a running copy/move after its current item. */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
	if (typeof body?.id !== 'string') error(400, 'Expected { id: string }');
	return json({ stopping: stopBatch(body.id) });
};
