import { error, json } from '@sveltejs/kit';
import { deleteRule, setRuleEnabled } from '#lib/server/rules.ts';
import { runRules } from '#lib/server/watcher.ts';
import type { RequestHandler } from './$types';

/** Switches a rule on or off. Off takes effect after the current item. */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
	if (typeof body?.enabled !== 'boolean') error(400, 'Expected { enabled: boolean }');
	await setRuleEnabled(params.id, body.enabled);
	if (body.enabled) void runRules();
	return json({ ok: true });
};

/** Deletes the rule only. Files and history stay. */
export const DELETE: RequestHandler = async ({ params }) => {
	await deleteRule(params.id);
	return json({ ok: true });
};
