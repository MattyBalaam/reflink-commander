import { error, json } from '@sveltejs/kit';
import { stat } from 'node:fs/promises';
import type { ScanRequest } from '#lib/types.ts';
import { loadConfig } from '#lib/server/config.ts';
import { resolveSafe, resolveSafeDir } from '#lib/server/paths.ts';
import { findUncopied } from '#lib/server/scan.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<ScanRequest> | null;
	if (!body) error(400, 'Expected { path: string, includeHidden: boolean }');

	const source = await resolveSafeDir(body.path);
	const { toFolders } = await loadConfig();

	// Configured To folders that still exist (and are still inside BASE_DIR).
	const destinations: string[] = [];
	for (const folder of toFolders) {
		try {
			const real = await resolveSafe(folder);
			if ((await stat(real)).isDirectory()) destinations.push(real);
		} catch {
			/* missing or outside the base: skip */
		}
	}
	if (destinations.length === 0) error(400, 'No To folders are configured (or none exist).');

	return json(await findUncopied(source, destinations, body.includeHidden === true));
};
