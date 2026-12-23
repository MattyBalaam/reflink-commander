import { error, json } from '@sveltejs/kit';
import { stat } from 'node:fs/promises';
import type { AppConfig, ConfigResponse } from '#lib/types.ts';
import { loadConfig, saveConfig } from '#lib/server/config.ts';
import { BASE_DIR, resolveSafeDir } from '#lib/server/paths.ts';
import type { RequestHandler } from './$types';

async function withStatus(config: AppConfig): Promise<ConfigResponse> {
	const all = [...new Set([...config.fromFolders, ...config.toFolders])];
	const checks = await Promise.all(
		all.map(async (p) => {
			try {
				return (await stat(p)).isDirectory() ? null : p;
			} catch {
				return p;
			}
		})
	);
	return { ...config, baseDir: BASE_DIR, missing: checks.filter((p): p is string => p !== null) };
}

export const GET: RequestHandler = async () => {
	return json(await withStatus(await loadConfig()));
};

export const PUT: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<AppConfig> | null;
	if (!body || !Array.isArray(body.fromFolders) || !Array.isArray(body.toFolders)) {
		error(400, 'Expected { fromFolders: string[], toFolders: string[] }');
	}

	const clean = async (list: unknown[]) => [
		...new Set(await Promise.all(list.map((p) => resolveSafeDir(p))))
	];

	const config: AppConfig = {
		fromFolders: await clean(body.fromFolders),
		toFolders: await clean(body.toFolders)
	};
	await saveConfig(config);
	return json(await withStatus(config));
};
