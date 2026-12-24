import { json } from '@sveltejs/kit';
import type { RuleInput, RuleStatus } from '#lib/types.ts';
import { lastForRule } from '#lib/server/history.ts';
import { addRule, loadRules, validateRule } from '#lib/server/rules.ts';
import { messageOf, runRules } from '#lib/server/watcher.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	const rules = await Promise.all(
		(await loadRules()).map(
			async (rule): Promise<RuleStatus> => ({
				...rule,
				problem: await validateRule(rule).then(() => null, messageOf),
				last: lastForRule(rule.id)
			})
		)
	);
	return json(rules);
};

/** Creates a rule, switched on. The UI shows /api/rules/preview for confirmation first. */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<RuleInput> | null;
	const rule = await addRule(await validateRule(body));
	void runRules();
	return json(rule, { status: 201 });
};
