import { json } from '@sveltejs/kit';
import type { RuleInput } from '#lib/types.ts';
import { validateRule } from '#lib/server/rules.ts';
import { scanRule } from '#lib/server/watcher.ts';
import type { RequestHandler } from './$types';

/** Lists what a rule would act on right now. Read-only. */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<RuleInput> | null;
	return json(await scanRule(await validateRule(body)));
};
