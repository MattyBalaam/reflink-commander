import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '#lib/types.ts';
import { DATA_DIR } from './paths.ts';

const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const EMPTY: AppConfig = { fromFolders: [], toFolders: [] };

export async function loadConfig(): Promise<AppConfig> {
	try {
		const raw = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
		return {
			fromFolders: Array.isArray(raw.fromFolders) ? raw.fromFolders.filter(isString) : [],
			toFolders: Array.isArray(raw.toFolders) ? raw.toFolders.filter(isString) : []
		};
	} catch {
		return structuredClone(EMPTY);
	}
}

export async function saveConfig(config: AppConfig): Promise<void> {
	await mkdir(DATA_DIR, { recursive: true });
	const tmp = `${CONFIG_FILE}.${process.pid}.tmp`;
	await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', 'utf8');
	await rename(tmp, CONFIG_FILE); // atomic replace
}

function isString(v: unknown): v is string {
	return typeof v === 'string';
}
