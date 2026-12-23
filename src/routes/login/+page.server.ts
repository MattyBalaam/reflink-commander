import { fail, redirect } from '@sveltejs/kit';
import { clearFailures, recordFailure, throttled, verifyLogin } from '#lib/server/auth.ts';
import { safeNext, startSession } from '#lib/server/session.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user) redirect(303, safeNext(url.searchParams.get('next')));
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		const client = getClientAddress();
		const form = await request.formData();
		const username = String(form.get('username') ?? '').trim();
		const password = String(form.get('password') ?? '');

		const wait = throttled(client);
		if (wait) return fail(429, { username, error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` });

		if (!(await verifyLogin(username, password))) {
			recordFailure(client);
			return fail(400, { username, error: 'Wrong username or password.' });
		}

		clearFailures(client);
		await startSession(cookies, url);
		redirect(303, safeNext(url.searchParams.get('next')));
	}
};
