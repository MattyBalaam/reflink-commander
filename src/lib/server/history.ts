import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CopyResult, HistoryEntry } from '#lib/types.ts';
import { DATA_DIR } from './paths.ts';

/**
 * Log of every move, manual or by a watch rule, in DATA_DIR/history.db (SQLite, built into Node).
 * One row per item: a folder moved whole is one row, with its file count and size.
 */

let db: DatabaseSync | null = null;

function open(): DatabaseSync {
	if (db) return db;
	mkdirSync(DATA_DIR, { recursive: true });
	const opened = new DatabaseSync(path.join(DATA_DIR, 'history.db'));
	try {
		const { user_version } = opened.prepare('PRAGMA user_version').get() as { user_version: number };
		if (user_version < 1) {
			opened.exec(`
				BEGIN;
				CREATE TABLE moves (
					id INTEGER PRIMARY KEY,
					at INTEGER NOT NULL,
					source TEXT NOT NULL,
					target TEXT NOT NULL,
					archived TEXT,
					status TEXT NOT NULL,
					message TEXT,
					files INTEGER NOT NULL,
					bytes INTEGER NOT NULL,
					rule_id TEXT
				);
				CREATE INDEX moves_at ON moves (at);
				CREATE INDEX moves_rule ON moves (rule_id, source);
				PRAGMA user_version = 1;
				COMMIT;
			`);
		}
	} catch (e) {
		opened.close();
		throw e;
	}
	return (db = opened);
}

interface MoveRecord {
	result: CopyResult;
	files: number;
	bytes: number;
	archived?: string;
	ruleId?: string;
}

/**
 * Never throws: the move has already happened, so a logging problem must not turn it into an error.
 * A rule that hits the same problem with the same item again is only logged once.
 */
export function recordMove({ result, files, bytes, archived, ruleId }: MoveRecord): void {
	try {
		const d = open();
		const message = result.message ?? null;
		if (ruleId && result.status !== 'moved') {
			const last = d
				.prepare('SELECT status, message FROM moves WHERE rule_id = ? AND source = ? ORDER BY id DESC LIMIT 1')
				.get(ruleId, result.source);
			if (last && last.status === result.status && last.message === message) return;
		}
		d.prepare(
			`INSERT INTO moves (at, source, target, archived, status, message, files, bytes, rule_id)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
		).run(
			Date.now(),
			result.source,
			result.target,
			archived ?? null,
			result.status,
			message,
			files,
			bytes,
			ruleId ?? null
		);
	} catch (e) {
		console.warn(`[history] Couldn't log ${result.status} ${result.source} → ${result.target}: ${(e as Error).message}`);
	}
}

export function lastForRule(ruleId: string): HistoryEntry | null {
	try {
		const row = open()
			.prepare(
				`SELECT id, at, source, target, archived, status, message, files, bytes, rule_id AS ruleId
				 FROM moves WHERE rule_id = ? ORDER BY id DESC LIMIT 1`
			)
			.get(ruleId);
		return row ? ({ ...row } as unknown as HistoryEntry) : null;
	} catch (e) {
		console.warn(`[history] Couldn't read the history: ${(e as Error).message}`);
		return null;
	}
}
