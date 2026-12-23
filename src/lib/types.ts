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
