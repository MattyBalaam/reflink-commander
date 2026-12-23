import type { Handle } from '@sveltejs/kit/hooks';
import { timingSafeEqual } from 'node:crypto';

/**
 * Optional HTTP basic auth. Set AUTH_USER and AUTH_PASS to enable.
 * Leave unset when the app sits behind Traefik/another proxy that already authenticates.
 */
const USER = process.env.AUTH_USER;
const PASS = process.env.AUTH_PASS;
const expected = USER && PASS ? Buffer.from(`${USER}:${PASS}`) : null;

function authorised(header: string | null): boolean {
	if (!expected) return true;
	if (!header?.startsWith('Basic ')) return false;
	const given = Buffer.from(Buffer.from(header.slice(6), 'base64').toString('utf8'));
	return given.length === expected.length && timingSafeEqual(given, expected);
}

export const handle: Handle = async ({ event, resolve }) => {
	if (!authorised(event.request.headers.get('authorization'))) {
		return new Response('Authentication required', {
			status: 401,
			headers: { 'WWW-Authenticate': 'Basic realm="Reflink Commander", charset="UTF-8"' }
		});
	}
	return resolve(event);
};
