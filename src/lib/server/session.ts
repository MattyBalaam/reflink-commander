import type { Cookies } from '@sveltejs/kit';
import { SESSION_COOKIE, SESSION_MAX_AGE, createSession } from './auth.ts';

/**
 * `secure` follows the request URL (which comes from ORIGIN behind adapter-node). Kit's default
 * would mark it secure on plain-http LAN addresses too, and the browser would then drop it.
 */
export async function startSession(cookies: Cookies, url: URL): Promise<void> {
	cookies.set(SESSION_COOKIE, await createSession(), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: SESSION_MAX_AGE
	});
}

export function endSession(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** Only allow same-site relative paths as a post-login destination. */
export function safeNext(next: string | null): string {
	return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}
