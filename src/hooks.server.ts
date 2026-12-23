import { json, redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { AUTH_DISABLED, SESSION_COOKIE, announceSetupCode, isSetUp, readSession } from '#lib/server/auth.ts';

/** Runs at server start (adapter-node), so the setup code is in the logs before anyone visits. */
export const init: ServerInit = async () => {
	if (AUTH_DISABLED) {
		console.warn('[auth] AUTH_DISABLED is set: no login required. Only do this behind a proxy that authenticates.');
	} else if (!(await isSetUp())) {
		announceSetupCode();
	}
};

/** Reachable without a session. Everything else (pages and /api) needs one. */
const PUBLIC = new Set(['/login', '/setup']);

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = null;
	if (AUTH_DISABLED) return resolve(event);

	const { pathname, search } = event.url;
	// Built JS/CSS and static files carry no data; let them through so the login page renders.
	if (pathname.startsWith('/_app/') || pathname === '/favicon.ico' || pathname === '/robots.txt') {
		return resolve(event);
	}

	const setUp = await isSetUp();
	if (!setUp) {
		announceSetupCode();
		if (pathname === '/setup') return resolve(event);
		if (pathname.startsWith('/api/')) return json({ message: 'Not set up yet' }, { status: 401 });
		redirect(303, '/setup');
	}

	event.locals.user = await readSession(event.cookies.get(SESSION_COOKIE));
	if (event.locals.user || PUBLIC.has(pathname)) return resolve(event);

	if (pathname.startsWith('/api/')) return json({ message: 'Login required' }, { status: 401 });
	const next = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
	redirect(303, `/login${next}`);
};
