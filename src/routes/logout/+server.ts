import { redirect } from '@sveltejs/kit';
import { endSession } from '#lib/server/session.ts';
import type { RequestHandler } from './$types';

// POST only, so a link or prefetch can't log you out.
export const POST: RequestHandler = ({ cookies }) => {
	endSession(cookies);
	redirect(303, '/login');
};
