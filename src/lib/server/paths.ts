import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { error } from '@sveltejs/kit';

/** Root that every path the app touches must live under. */
export const BASE_DIR = path.resolve(process.env.BASE_DIR ?? '/volume1');

/** Where config.json is stored. */
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? '/data');

export function isInside(child: string, parent: string): boolean {
	const rel = path.relative(parent, child);
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolve a user-supplied path to a real, existing path inside BASE_DIR.
 * Follows symlinks so a link cannot be used to escape the base.
 */
export async function resolveSafe(input: unknown): Promise<string> {
	if (typeof input !== 'string' || input.length === 0) error(400, 'Path is required');
	if (input.includes('\0')) error(400, 'Invalid path');

	const absolute = path.resolve(BASE_DIR, input);
	if (!isInside(absolute, BASE_DIR)) error(403, `Path is outside ${BASE_DIR}`);

	let real: string;
	try {
		real = await realpath(absolute);
	} catch {
		error(404, `Not found: ${absolute}`);
	}

	const realBase = await realpath(BASE_DIR);
	if (!isInside(real, realBase)) error(403, `Path resolves outside ${BASE_DIR}`);
	return real;
}

export async function resolveSafeDir(input: unknown): Promise<string> {
	const p = await resolveSafe(input);
	const s = await stat(p);
	if (!s.isDirectory()) error(400, `Not a directory: ${p}`);
	return p;
}
