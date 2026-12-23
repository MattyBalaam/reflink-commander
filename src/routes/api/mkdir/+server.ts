import { error, json } from '@sveltejs/kit';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { resolveSafeDir } from '#lib/server/paths.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { parent?: string; name?: string } | null;
	const name = body?.name?.trim();
	if (!name || name === '.' || name === '..' || /[/\0]/.test(name)) error(400, 'Invalid folder name');

	const parent = await resolveSafeDir(body?.parent);
	const target = path.join(parent, name);
	try {
		await mkdir(target);
	} catch (e) {
		error(409, `Cannot create ${target}: ${(e as Error).message}`);
	}
	return json({ path: target });
};
