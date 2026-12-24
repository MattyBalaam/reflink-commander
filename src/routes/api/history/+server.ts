import { error, json } from '@sveltejs/kit';
import type { HistoryQuery, HistoryResponse } from '#lib/types.ts';
import { listMoves } from '#lib/server/history.ts';
import { loadRules } from '#lib/server/rules.ts';
import type { RequestHandler } from './$types';

/** Logged moves, newest first: ?page= &search= &status=moved|skipped|failed &by=manual|rule. Read-only. */
export const GET: RequestHandler = async ({ url }) => {
	const query = parseQuery(url.searchParams);
	const rules = await loadRules().catch((e: Error) => {
		console.warn(`[history] Couldn't read the rules: ${e.message}`);
		return null;
	});
	try {
		return json({ ...listMoves(query), rules } satisfies HistoryResponse);
	} catch (e) {
		error(500, `Couldn't read the history: ${(e as Error).message}`);
	}
};

function parseQuery(params: URLSearchParams): HistoryQuery {
	const page = params.get('page') || '1';
	if (!/^[1-9]\d{0,8}$/.test(page)) error(400, 'page must be a whole number from 1');
	const status = params.get('status') || null;
	if (status !== null && status !== 'moved' && status !== 'skipped' && status !== 'failed') {
		error(400, 'status must be moved, skipped or failed');
	}
	const by = params.get('by') || null;
	if (by !== null && by !== 'manual' && by !== 'rule') error(400, 'by must be manual or rule');
	return { page: Number(page), search: params.get('search')?.trim() ?? '', status, by };
}
