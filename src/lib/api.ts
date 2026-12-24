import type {
	AppConfig,
	BatchAction,
	BatchEvent,
	ConfigResponse,
	HistoryQuery,
	HistoryResponse,
	ListResponse,
	MoveNotice,
	Rule,
	RuleInput,
	RuleItem,
	RuleStatus,
	ScanResponse
} from './types.ts';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, {
		...init,
		headers: { 'content-type': 'application/json', ...init?.headers }
	});
	if (!res.ok) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? `${res.status} ${res.statusText}`);
	}
	return res.json() as Promise<T>;
}

export const api = {
	config: () => request<ConfigResponse>('/api/config'),
	saveConfig: (c: AppConfig) =>
		request<ConfigResponse>('/api/config', { method: 'PUT', body: JSON.stringify(c) }),
	list: (path?: string) =>
		request<ListResponse>(`/api/list${path ? `?path=${encodeURIComponent(path)}` : ''}`),
	scan: (path: string, includeHidden: boolean) =>
		request<ScanResponse>('/api/scan', { method: 'POST', body: JSON.stringify({ path, includeHidden }) }),
	rules: () => request<RuleStatus[]>('/api/rules'),
	previewRule: (rule: RuleInput) =>
		request<RuleItem[]>('/api/rules/preview', { method: 'POST', body: JSON.stringify(rule) }),
	addRule: (rule: RuleInput) => request<Rule>('/api/rules', { method: 'POST', body: JSON.stringify(rule) }),
	setRuleEnabled: (id: string, enabled: boolean) =>
		request<{ ok: true }>(`/api/rules/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
	deleteRule: (id: string) => request<{ ok: true }>(`/api/rules/${id}`, { method: 'DELETE' }),
	history: ({ page, search, status, by }: HistoryQuery, signal?: AbortSignal) => {
		const params = new URLSearchParams({ page: String(page) });
		if (search) params.set('search', search);
		if (status) params.set('status', status);
		if (by) params.set('by', by);
		return request<HistoryResponse>(`/api/history?${params}`, { signal });
	},
	moveNotice: () => request<MoveNotice>('/api/history/notice'),
	clearMoveNotice: (upTo: number) =>
		request<MoveNotice>('/api/history/notice', { method: 'POST', body: JSON.stringify({ upTo }) }),
	mkdir: (parent: string, name: string) =>
		request<{ path: string }>('/api/mkdir', {
			method: 'POST',
			body: JSON.stringify({ parent, name })
		})
};

/**
 * Runs a copy or move with live progress: calls onEvent for each streamed BatchEvent.
 * Aborting `signal` disconnects; the server finishes the current item and stops.
 */
export async function runBatch(
	action: BatchAction,
	sources: string[],
	dest: string,
	onEvent: (event: BatchEvent) => void,
	signal?: AbortSignal
): Promise<void> {
	const res = await fetch(`/api/${action}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
		body: JSON.stringify({ sources, dest }),
		signal
	});
	if (!res.ok || !res.body) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? `${res.status} ${res.statusText}`);
	}
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = '';
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += value;
		let nl: number;
		while ((nl = buffer.indexOf('\n')) >= 0) {
			const line = buffer.slice(0, nl).trim();
			buffer = buffer.slice(nl + 1);
			if (line) onEvent(JSON.parse(line) as BatchEvent);
		}
	}
}

export function formatDuration(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)} ms`;
	const s = ms / 1000;
	if (s < 60) return `${s.toFixed(1)} s`;
	return `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

export function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	const units = ['KB', 'MB', 'GB', 'TB'];
	let v = bytes / 1024;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) {
		v /= 1024;
		i++;
	}
	return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

const dateFmt = new Intl.DateTimeFormat('en-GB', {
	year: 'numeric',
	month: 'short',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit'
});

export function formatDate(ms: number): string {
	return dateFmt.format(ms);
}

/** Last path segment, for compact labels. */
export function basename(p: string): string {
	return p.split('/').filter(Boolean).pop() ?? p;
}

/** Folder part of a path. */
export function dirname(p: string): string {
	return p.slice(0, p.lastIndexOf('/')) || '/';
}

/**
 * Turns a release-style name into plain words for searching:
 * "The.Movie_2019+1080p.DDP5.1.mkv" → "The Movie 2019 1080p DDP5.1".
 * Files lose their extension; short decimals (5.1, 7.1) and hyphens are kept.
 */
export function cleanName(name: string, isFile: boolean): string {
	let base = name;
	if (isFile) {
		const dot = name.lastIndexOf('.');
		if (dot > 0) base = name.slice(0, dot);
	}
	return base
		.replace(/[._+]/g, (ch, i: number, str: string) =>
			// Keep short decimals like audio channels (5.1, 7.1), but split "2019.1080p".
			ch === '.' && !isDigit(str[i - 2]) && isDigit(str[i - 1]) && isDigit(str[i + 1]) && !isDigit(str[i + 2])
				? '.'
				: ' '
		)
		.replace(/\s+/g, ' ')
		.trim();
}

function isDigit(c: string | undefined): boolean {
	return c !== undefined && c >= '0' && c <= '9';
}

/** Copies text to the clipboard, also on plain-http LAN addresses where navigator.clipboard is unavailable. */
export async function copyText(text: string): Promise<void> {
	if (window.isSecureContext && navigator.clipboard) {
		await navigator.clipboard.writeText(text);
		return;
	}
	const area = document.createElement('textarea');
	area.value = text;
	area.setAttribute('readonly', '');
	area.style.position = 'fixed';
	area.style.opacity = '0';
	document.body.append(area);
	area.focus({ preventScroll: true });
	area.select();
	try {
		if (!document.execCommand('copy')) throw new Error('Copy was blocked by the browser');
	} finally {
		area.remove();
	}
}
