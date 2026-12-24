import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { MoveNotice } from '#lib/types.ts';
import { writeJson } from './config.ts';
import { lastMoveId, movedSince } from './history.ts';
import { createLock } from './lock.ts';
import { DATA_DIR } from './paths.ts';

/**
 * The "items were moved" notice on the main page. DATA_DIR/notice.json holds the last history entry
 * it was cleared at, so clearing it in one browser clears it everywhere.
 */
const NOTICE_FILE = path.join(DATA_DIR, 'notice.json');

const editing = createLock();

async function clearedUpTo(): Promise<number> {
	let id: unknown;
	try {
		id = JSON.parse(await readFile(NOTICE_FILE, 'utf8')).clearedUpTo;
	} catch {
		return 0; // never cleared, or damaged: showing the notice again is harmless
	}
	// Past the newest entry means history.db was deleted and its ids started again.
	return Number.isSafeInteger(id) && (id as number) <= lastMoveId() ? (id as number) : 0;
}

export async function loadNotice(): Promise<MoveNotice> {
	return movedSince(await clearedUpTo());
}

/** Clears moves up to the entry the user saw; anything moved since then stays in the notice. */
export function clearNotice(upTo: number): Promise<MoveNotice> {
	return editing(async () => {
		const id = Math.max(await clearedUpTo(), Math.min(upTo, lastMoveId()));
		await writeJson(NOTICE_FILE, { clearedUpTo: id });
		return movedSince(id);
	});
}
