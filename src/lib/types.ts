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

export type CopyStatus = 'copied' | 'skipped' | 'failed';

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
