import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CopyResult, HistoryEntry, HistoryQuery, HistoryResponse, MoveNotice } from '#lib/types.ts';
import { DATA_DIR } from './paths.ts';

/**
 * Log of every move, manual or by a watch rule, in DATA_DIR/history.db (SQLite, built into Node).
 * One row per item: a folder moved whole is one row, with its file count and size.
 */

let db: DatabaseSync | null = null;

const COLUMNS = 'id, at, source, target, archived, status, message, files, bytes, rule_id AS ruleId';

/** For searching: ignores case, also of accented letters, which Macs may send decomposed. */
function fold(s: string): string {
	return s.normalize('NFC').toLowerCase();
}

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
	opened.function('fold', { deterministic: true }, (s) => fold(String(s)));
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
				`SELECT ${COLUMNS} FROM moves WHERE rule_id = ? ORDER BY id DESC LIMIT 1`
			)
			.get(ruleId);
		return row ? ({ ...row } as unknown as HistoryEntry) : null;
	} catch (e) {
		console.warn(`[history] Couldn't read the history: ${(e as Error).message}`);
		return null;
	}
}

const PAGE_SIZE = 50;

/** One page of matching moves, newest first. Throws if the database can't be read. */
export function listMoves({ page, search, status, by }: HistoryQuery): Omit<HistoryResponse, 'rules'> {
	const where: string[] = [];
	const values: string[] = [];
	if (search) {
		where.push('(instr(fold(source), ?) OR instr(fold(target), ?))');
		values.push(fold(search), fold(search));
	}
	if (status) {
		where.push('status = ?');
		values.push(status);
	}
	if (by) where.push(by === 'rule' ? 'rule_id IS NOT NULL' : 'rule_id IS NULL');
	const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';

	const d = open();
	const { total } = d.prepare(`SELECT count(*) AS total FROM moves ${filter}`).get(...values) as { total: number };
	const rows = d
		.prepare(`SELECT ${COLUMNS} FROM moves ${filter} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`)
		.all(...values, PAGE_SIZE, (page - 1) * PAGE_SIZE);
	return { entries: rows as unknown as HistoryEntry[], total, page, pageSize: PAGE_SIZE };
}

/** Highest entry id, or 0 if nothing is logged. */
export function lastMoveId(): number {
	return (open().prepare('SELECT coalesce(max(id), 0) AS id FROM moves').get() as { id: number }).id;
}

/** Items actually moved (not skipped or failed) after the given entry. */
export function movedSince(id: number): MoveNotice {
	const d = open();
	const { moved, byRule } = d
		.prepare(`SELECT count(*) AS moved, count(rule_id) AS byRule FROM moves WHERE id > ? AND status = 'moved'`)
		.get(id) as { moved: number; byRule: number };
	const latest = d
		.prepare(`SELECT ${COLUMNS} FROM moves WHERE id > ? AND status = 'moved' ORDER BY id DESC LIMIT 1`)
		.get(id);
	return { moved, byRule, latest: (latest as unknown as HistoryEntry) ?? null };
}
