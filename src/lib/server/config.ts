import { error } from '@sveltejs/kit';
import { constants } from 'node:fs';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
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
	await writeJson(CONFIG_FILE, config);
}

/** Writes a settings file under DATA_DIR atomically. */
export async function writeJson(file: string, value: unknown): Promise<void> {
	try {
		await mkdir(DATA_DIR, { recursive: true });
		const tmp = `${file}.${process.pid}.tmp`;
		await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
		await rename(tmp, file); // atomic replace
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') error(500, notWritableMessage());
		throw e;
	}
}

/** Logs a warning at startup if settings can't be saved, so it shows in the container logs. */
export async function warnIfDataDirNotWritable(): Promise<void> {
	try {
		await mkdir(DATA_DIR, { recursive: true });
		await access(DATA_DIR, constants.W_OK);
	} catch {
		console.warn(`[config] ${notWritableMessage()}`);
	}
}

function notWritableMessage(): string {
	const who = typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid?.()}` : 'the container user';
	return (
		`Can't save settings: ${DATA_DIR} isn't writable by ${who}. ` +
		`On the NAS, chown the folder mounted at ${DATA_DIR} to ${who}, e.g. sudo chown -R ${who} /volume1/docker/reflink-commander/data`
	);
}

function isString(v: unknown): v is string {
	return typeof v === 'string';
}
