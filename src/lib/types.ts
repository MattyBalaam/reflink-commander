export interface AppConfig {
	fromFolders: string[];
	toFolders: string[];
}

export interface ConfigResponse extends AppConfig {
	baseDir: string;
	/** Configured folders that no longer exist or are unreadable. */
	missing: string[];
}

export type EntryType = 'dir' | 'file' | 'symlink' | 'other';

export interface Entry {
	name: string;
	path: string;
	type: EntryType;
	size: number;
	mtime: number;
	/** Creation (birth) time in ms, or null if the filesystem doesn't report one. */
	created: number | null;
}

export interface ListResponse {
	path: string;
	parent: string | null;
	entries: Entry[];
}

export interface CopyRequest {
	sources: string[];
	dest: string;
}

export type CopyStatus = 'copied' | 'moved' | 'skipped' | 'failed';

export interface CopyResult {
	source: string;
	target: string;
	status: CopyStatus;
	message?: string;
	ms: number;
}

export interface CopyResponse {
	results: CopyResult[];
}

export type BatchAction = 'copy' | 'move';

export interface PlannedItem {
	source: string;
	/** Files inside (1 for a file); symlinks and folders aren't counted. */
	files: number;
	/** Total size of those files in bytes. */
	bytes: number;
}

/** Streamed as NDJSON (one JSON object per line) when the request accepts application/x-ndjson. */
export type BatchEvent =
	| { type: 'plan'; id: string; items: PlannedItem[]; files: number; bytes: number }
	| { type: 'start'; index: number }
	| { type: 'result'; index: number; result: CopyResult }
	| { type: 'end'; cancelled: boolean };

export interface RuleInput {
	/** Folder to watch: a From folder or a folder inside one. */
	watch: string;
	/** Where copies go: a To folder or a folder inside one. */
	dest: string;
	/** Name filter with * and ?, comma-separated. Empty matches everything. */
	pattern: string;
	/** An item is only processed once nothing in it has changed for this long. */
	settleMinutes: number;
}

export interface Rule extends RuleInput {
	id: string;
	enabled: boolean;
}

export interface RuleStatus extends Rule {
	/** Why the rule can't run at the moment, e.g. a folder was removed. */
	problem: string | null;
	/** Latest history entry for this rule. */
	last: HistoryEntry | null;
}

/** ready: will be processed next. waiting: still changing or unfinished. blocked: needs attention. */
export type RuleItemState = 'ready' | 'waiting' | 'blocked';

export interface RuleItem extends PlannedItem {
	state: RuleItemState;
	isDir: boolean;
	reason?: string;
}

export interface HistoryEntry {
	id: number;
	/** ms since epoch */
	at: number;
	source: string;
	/** Where the item (or, for rules, its copy) went. */
	target: string;
	/** Rules only: where the original was put. */
	archived: string | null;
	status: CopyStatus;
	message: string | null;
	files: number;
	bytes: number;
	/** null for a manual move. */
	ruleId: string | null;
}

/** Moves are never logged as 'copied'. */
export type HistoryStatus = Exclude<CopyStatus, 'copied'>;

export interface HistoryQuery {
	/** 1-based. */
	page: number;
	/** Text to find in the source or target path. Empty matches everything. */
	search: string;
	status: HistoryStatus | null;
	by: 'manual' | 'rule' | null;
}

export interface HistoryResponse {
	/** Newest first. */
	entries: HistoryEntry[];
	/** Matching entries on all pages. */
	total: number;
	page: number;
	pageSize: number;
	/** Current rules, to look up `ruleId`. null if rules.json couldn't be read. */
	rules: Rule[] | null;
}

/** Items moved since the notice was last cleared. */
export interface MoveNotice {
	moved: number;
	/** How many of those were moved by watch rules. */
	byRule: number;
	/** Newest of them, or null if there are none. */
	latest: HistoryEntry | null;
}

export interface ScanRequest {
	/** Folder to check, recursively. */
	path: string;
	/** Include dotfiles from the source (destinations are always searched fully). */
	includeHidden: boolean;
}

export interface UncopiedFile {
	path: string;
	size: number;
	mtime: number;
}

export interface ScanResponse {
	path: string;
	/** To folders that were searched. */
	destinations: string[];
	/** Source files checked. */
	checked: number;
	/** Source files with no file of the same name and size anywhere under a destination. */
	uncopied: UncopiedFile[];
	/** True if `uncopied` was cut off at the limit. */
	truncated: boolean;
	/** Folders that could not be read (skipped). */
	unreadable: string[];
	ms: number;
}
