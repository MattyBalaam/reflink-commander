import type { AppConfig, ConfigResponse, CopyResponse, ListResponse, ScanResponse } from './types.ts';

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
	copy: (sources: string[], dest: string) =>
		request<CopyResponse>('/api/copy', { method: 'POST', body: JSON.stringify({ sources, dest }) }),
	scan: (path: string, includeHidden: boolean) =>
		request<ScanResponse>('/api/scan', { method: 'POST', body: JSON.stringify({ path, includeHidden }) }),
	mkdir: (parent: string, name: string) =>
		request<{ path: string }>('/api/mkdir', {
			method: 'POST',
			body: JSON.stringify({ parent, name })
		})
};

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
