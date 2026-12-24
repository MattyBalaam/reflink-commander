import { error, json } from '@sveltejs/kit';
import { clearNotice, loadNotice } from '#lib/server/notice.ts';
import type { RequestHandler } from './$types';

/** Items moved since the notice was last cleared. */
export const GET: RequestHandler = async () => json(await loadNotice());

/** Clears the notice up to a history entry. The history itself is not changed. */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { upTo?: unknown } | null;
	const upTo = body?.upTo;
	if (typeof upTo !== 'number' || !Number.isSafeInteger(upTo) || upTo < 0) error(400, 'Expected { upTo: number }');
	return json(await clearNotice(upTo));
};
