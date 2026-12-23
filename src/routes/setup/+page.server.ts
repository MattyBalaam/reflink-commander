import { fail, redirect } from '@sveltejs/kit';
import {
	MIN_PASSWORD,
	checkSetupCode,
	clearFailures,
	createAccount,
	isSetUp,
	recordFailure,
	throttled
} from '#lib/server/auth.ts';
import { startSession } from '#lib/server/session.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	if (await isSetUp()) redirect(303, '/login');
	return { minPassword: MIN_PASSWORD };
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		if (await isSetUp()) redirect(303, '/login');

		const client = getClientAddress();
		const form = await request.formData();
		const code = String(form.get('code') ?? '');
		const username = String(form.get('username') ?? '').trim();
		const password = String(form.get('password') ?? '');
		const confirm = String(form.get('confirm') ?? '');
		const keep = { username };

		const wait = throttled(client);
		if (wait) return fail(429, { ...keep, error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` });

		if (!checkSetupCode(code)) {
			recordFailure(client);
			return fail(400, { ...keep, error: 'That setup code is wrong. Check the container logs for the current one.' });
		}
		if (!/^[\w.@-]{1,64}$/.test(username)) {
			return fail(400, { ...keep, error: 'Username: 1–64 letters, digits, or . _ @ -' });
		}
		if (password.length < MIN_PASSWORD) {
			return fail(400, { ...keep, error: `Password must be at least ${MIN_PASSWORD} characters.` });
		}
		if (password !== confirm) return fail(400, { ...keep, error: 'Passwords don’t match.' });

		try {
			await createAccount(username, password);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === 'EEXIST') redirect(303, '/login');
			throw e;
		}
		clearFailures(client);
		await startSession(cookies, url);
		redirect(303, '/');
	}
};
