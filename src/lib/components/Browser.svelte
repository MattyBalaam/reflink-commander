<script lang="ts">
	import { untrack } from 'svelte';
	import { api, cleanName, copyText, formatDate, formatSize } from '#lib/api.ts';
	import type { Entry, ScanResponse } from '#lib/types.ts';

	interface Props {
		/** Configured "from" folder; navigation cannot go above it. */
		root: string;
		/** Selected item paths (bindable). */
		selection: string[];
		/** Bump to force a reload (e.g. after a copy). */
		refreshKey?: number;
		/** Bump when the folder may have changed: reloads quietly once nothing is selected. */
		movedKey?: number;
	}

	let { root, selection = $bindable([]), refreshKey = 0, movedKey = 0 }: Props = $props();

	let current = $state('');
	let entries = $state<Entry[]>([]);
	let loading = $state(false);
	let err = $state('');
	let showHidden = $state(false);
	let filter = $state('');
	let lastClicked = $state<number | null>(null);

	/** Path whose "Copy name" button briefly shows "Copied ✓". */
	let copied = $state<string | null>(null);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyName(entry: Entry) {
		const text = cleanName(entry.name, entry.type !== 'dir');
		try {
			await copyText(text);
		} catch {
			// Browser refused: show it pre-selected so ⌘C / Ctrl+C works.
			window.prompt('Copy this name (⌘C / Ctrl+C):', text);
			return;
		}
		copied = entry.path;
		clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => (copied = null), 1500);
	}

	let scan = $state<ScanResponse | null>(null);
	let scanning = $state(false);
	let scanErr = $state('');
	let showList = $state(false);

	/** Uncopied files per row of the current folder (files: 1, folders: how many inside). */
	const uncopiedHere = $derived.by(() => {
		const counts = new Map<string, number>();
		const prefix = current + '/';
		for (const u of scan?.uncopied ?? []) {
			if (!u.path.startsWith(prefix)) continue;
			const child = prefix + u.path.slice(prefix.length).split('/')[0];
			counts.set(child, (counts.get(child) ?? 0) + 1);
		}
		return counts;
	});

	async function runScan(path = current) {
		scanning = true;
		scanErr = '';
		try {
			scan = await api.scan(path, showHidden);
		} catch (e) {
			scanErr = (e as Error).message;
		} finally {
			scanning = false;
		}
	}

	function clearScan() {
		scan = null;
		scanErr = '';
		showList = false;
	}

	function selectUncopiedHere() {
		selection = visible.filter((e) => uncopiedHere.has(e.path)).map((e) => e.path);
		lastClicked = null;
	}

	/** Open the folder holding an uncopied file and select it. */
	async function reveal(file: string) {
		await load(file.slice(0, file.lastIndexOf('/')));
		selection = [file];
	}

	function relativeTo(base: string, p: string): string {
		return p.startsWith(base + '/') ? p.slice(base.length + 1) : p;
	}

	type SortKey = 'name' | 'size' | 'created' | 'mtime';
	type Sort = { key: SortKey; dir: 1 | -1 };
	const SORT_KEY = 'reflink-commander:sort';
	const COLUMNS: { key: SortKey; label: string; cls: string }[] = [
		{ key: 'name', label: 'Name', cls: '' },
		{ key: 'size', label: 'Size', cls: 'num' },
		{ key: 'created', label: 'Created', cls: 'date' },
		{ key: 'mtime', label: 'Modified', cls: 'date' }
	];

	let sort = $state<Sort>(loadSort());

	function loadSort(): Sort {
		try {
			const saved = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null');
			if (COLUMNS.some((c) => c.key === saved?.key) && (saved.dir === 1 || saved.dir === -1)) return saved;
		} catch {
			/* storage unavailable */
		}
		return { key: 'name', dir: 1 };
	}

	function setSort(key: SortKey) {
		// Same column flips direction; a new column starts A→Z for names, largest/newest first otherwise.
		sort = sort.key === key ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 };
		lastClicked = null; // shift-click ranges are by position, which just changed
		try {
			localStorage.setItem(SORT_KEY, JSON.stringify(sort));
		} catch {
			/* storage unavailable */
		}
	}

	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

	const sorted = $derived.by(() => {
		const { key, dir } = sort;
		const byName = (a: Entry, b: Entry) => collator.compare(a.name, b.name);
		return entries.toSorted((a, b) => {
			// Folders stay above files whatever the sort, like Finder.
			const aDir = a.type === 'dir';
			if (aDir !== (b.type === 'dir')) return aDir ? -1 : 1;
			if (key === 'name') return dir * byName(a, b);
			// Folder sizes are meaningless here, so folders sort by name when sorting by size.
			if (key === 'size' && aDir) return byName(a, b);
			const av = key === 'size' ? a.size : a[key];
			const bv = key === 'size' ? b.size : b[key];
			if (av === null || bv === null) return av === bv ? byName(a, b) : av === null ? 1 : -1; // unknown last
			return dir * (av - bv) || byName(a, b);
		});
	});

	const visible = $derived(
		sorted.filter(
			(e) =>
				(showHidden || !e.name.startsWith('.')) &&
				(!filter || e.name.toLowerCase().includes(filter.toLowerCase()))
		)
	);
	const allSelected = $derived(visible.length > 0 && visible.every((e) => selection.includes(e.path)));
	const selectedBytes = $derived(
		entries.filter((e) => selection.includes(e.path) && e.type === 'file').reduce((n, e) => n + e.size, 0)
	);
	const relative = $derived(current.startsWith(root) ? current.slice(root.length) : '');
	const crumbs = $derived.by(() => {
		const segs = relative.split('/').filter(Boolean);
		return segs.map((s, i) => ({ label: s, path: [root, ...segs.slice(0, i + 1)].join('/') }));
	});

	async function load(path: string) {
		loading = true;
		err = '';
		try {
			const res = await api.list(path);
			current = res.path;
			entries = res.entries;
			selection = [];
			lastClicked = null;
		} catch (e) {
			err = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	// Reset to the root whenever a different "from" folder is chosen.
	$effect(() => {
		filter = '';
		untrack(clearScan);
		load(root);
	});

	// Reload the current folder when asked (keeps location).
	$effect(() => {
		if (!refreshKey) return;
		untrack(() => {
			if (current) load(current);
			if (scan) runScan(scan.path); // a copy just ran: refresh the results
		});
	});

	// Unlike refreshKey, never touches a selection or repeats a scan.
	let movedSeen = 0;
	$effect(() => {
		if (movedKey === movedSeen || selection.length || loading) return;
		const key = movedKey;
		let stale = false;
		api.list(current).then(
			(res) => {
				if (stale) return; // selected something or went elsewhere meanwhile
				entries = res.entries;
				lastClicked = null; // shift-click ranges are by position
				movedSeen = key;
			},
			() => {} // keep showing the old list; ↻ reports errors
		);
		return () => (stale = true);
	});

	function toggle(entry: Entry, index: number, ev: MouseEvent | KeyboardEvent) {
		if (ev.shiftKey && lastClicked !== null) {
			const [a, b] = [lastClicked, index].sort((x, y) => x - y);
			const range = visible.slice(a, b + 1).map((e) => e.path);
			selection = [...new Set([...selection, ...range])];
		} else if (selection.includes(entry.path)) {
			selection = selection.filter((p) => p !== entry.path);
		} else {
			selection = [...selection, entry.path];
		}
		lastClicked = index;
	}

	function toggleAll() {
		selection = allSelected ? [] : visible.map((e) => e.path);
	}

	function open(entry: Entry) {
		if (entry.type === 'dir') load(entry.path);
	}

	const up = $derived(current !== root ? current.slice(0, current.lastIndexOf('/')) || root : null);
</script>

<section class="browser">
	<header>
		<nav class="crumbs" aria-label="Location">
			<button class="link root" onclick={() => load(root)}>{root}</button>
			{#each crumbs as c (c.path)}
				<span class="sep">/</span>
				<button class="link" onclick={() => load(c.path)}>{c.label}</button>
			{/each}
		</nav>
		<div class="tools">
			<input type="search" placeholder="Filter" bind:value={filter} aria-label="Filter entries" />
			<label class="check"><input type="checkbox" bind:checked={showHidden} /> Hidden</label>
			<button
				onclick={() => runScan()}
				disabled={scanning || !current}
				title="List files here (and in subfolders) that have no file with the same name and size in any To folder"
			>
				{scanning ? 'Scanning…' : 'Find uncopied'}
			</button>
			<button class="ghost" onclick={() => load(current)} aria-label="Refresh">↻</button>
		</div>
	</header>

	{#if scanErr}
		<p class="error pad" role="alert">Scan failed: {scanErr}</p>
	{/if}
	{#if scan}
		<div class={{ scanbar: true, clean: scan.uncopied.length === 0 }} role="status">
			<div class="scanline">
				{#if scan.uncopied.length === 0}
					<span>✓ All {scan.checked} files in <code>{scan.path}</code> are in a To folder.</span>
				{:else}
					<span>
						<strong>{scan.uncopied.length}{scan.truncated ? '+' : ''}</strong> of {scan.checked} files in
						<code>{scan.path}</code> aren’t in any To folder (by name + size).
					</span>
					{#if uncopiedHere.size}
						<button class="sm" onclick={selectUncopiedHere}>Select here</button>
					{/if}
					<button class="sm" onclick={() => (showList = !showList)}>{showList ? 'Hide list' : 'Show list'}</button>
				{/if}
				<span class="muted">{scan.ms < 1000 ? `${scan.ms} ms` : `${(scan.ms / 1000).toFixed(1)} s`}</span>
				<button class="ghost sm" onclick={clearScan} aria-label="Clear scan results">✕</button>
			</div>
			{#if scan.unreadable.length}
				<p class="warn">Couldn’t read {scan.unreadable.length} folder(s), skipped: {scan.unreadable.slice(0, 3).join(', ')}{scan.unreadable.length > 3 ? '…' : ''}</p>
			{/if}
			{#if showList && scan.uncopied.length}
				<ul class="uncopied">
					{#each scan.uncopied as u (u.path)}
						<li>
							<button class="link" onclick={() => reveal(u.path)} title="Show in folder">{relativeTo(scan.path, u.path)}</button>
							<span class="muted">{formatSize(u.size)}</span>
						</li>
					{/each}
				</ul>
				{#if scan.truncated}<p class="muted">Showing the first {scan.uncopied.length}.</p>{/if}
			{/if}
		</div>
	{/if}

	{#if err}
		<p class="error pad" role="alert">{err}</p>
	{/if}

	<div class="table-wrap" aria-busy={loading}>
		<table>
			<thead>
				<tr>
					<th class="sel">
						<input type="checkbox" checked={allSelected} onchange={toggleAll} aria-label="Select all" />
					</th>
					{#each COLUMNS as col (col.key)}
						<th
							class={col.cls}
							aria-sort={sort.key === col.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
						>
							<button class={{ sort: true, active: sort.key === col.key }} onclick={() => setSort(col.key)}>
								{col.label}<span class="arrow" aria-hidden="true">{sort.key === col.key ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
							</button>
						</th>
					{/each}
					<th class="actions">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#if up}
					<tr class="up" ondblclick={() => load(up)}>
						<td></td>
						<td colspan="5"><button class="link" onclick={() => load(up)}>↰ ..</button></td>
					</tr>
				{/if}
				{#each visible as entry, i (entry.path)}
					<tr class={{ selected: selection.includes(entry.path) }} onclick={(e) => toggle(entry, i, e)} ondblclick={() => open(entry)}>
						<td class="sel">
							<input
								type="checkbox"
								checked={selection.includes(entry.path)}
								onclick={(e) => e.stopPropagation()}
								onchange={(e) => toggle(entry, i, e as unknown as MouseEvent)}
								aria-label={`Select ${entry.name}`}
							/>
						</td>
						<td class="name">
							{#if entry.type === 'dir'}
								<button
									class="link dir"
									onclick={(e) => {
										e.stopPropagation();
										open(entry);
									}}>📁 {entry.name}</button
								>
							{:else}
								<span>{entry.type === 'symlink' ? '🔗' : '📄'} {entry.name}</span>
							{/if}
							{#if uncopiedHere.has(entry.path)}
								<span class="badge">{entry.type === 'dir' ? `${uncopiedHere.get(entry.path)} not copied` : 'not copied'}</span>
							{/if}
						</td>
						<td class="num">{entry.type === 'file' ? formatSize(entry.size) : ''}</td>
						<td class="date">{entry.created === null ? '—' : formatDate(entry.created)}</td>
						<td class="date">{formatDate(entry.mtime)}</td>
						<td class="actions">
							<button
								class="sm"
								title={`Copy “${cleanName(entry.name, entry.type !== 'dir')}”`}
								onclick={(e) => {
									e.stopPropagation();
									copyName(entry);
								}}
								ondblclick={(e) => e.stopPropagation()}
							>
								{copied === entry.path ? 'Copied ✓' : 'Copy name'}
							</button>
						</td>
					</tr>
				{:else}
					{#if !loading}
						<tr><td colspan="6" class="muted pad">Empty folder</td></tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>

	<footer class="status">
		<span>{visible.length} items</span>
		{#if selection.length}
			<span>· {selection.length} selected{selectedBytes ? ` (${formatSize(selectedBytes)} in files)` : ''}</span>
		{/if}
		<span class="hint">Click to select · Shift-click for a range · Double-click a folder to open</span>
	</footer>
</section>

<style>
	.browser {
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.8rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
	}
	.crumbs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.15rem;
		font-family: var(--mono);
		font-size: 0.85rem;
	}
	.root {
		font-weight: 600;
		color: var(--from);
	}
	.sep {
		color: var(--muted);
	}
	.tools {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.tools input[type='search'] {
		width: 12rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.85rem;
		color: var(--muted);
	}
	.table-wrap {
		overflow: auto;
		flex: 1;
		min-height: 0;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	thead th.num {
		text-align: right;
	}
	thead th {
		position: sticky;
		top: 0;
		background: var(--surface);
		text-align: left;
		font-weight: 600;
		font-size: 0.78rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--muted);
		padding: 0.45rem 0.6rem;
		border-bottom: 1px solid var(--border);
		z-index: 1;
	}
	th.num .sort {
		flex-direction: row-reverse;
	}
	.sort {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: inherit;
		text-transform: inherit;
		letter-spacing: inherit;
	}
	.sort:hover:not(:disabled) {
		background: none;
		color: var(--text);
	}
	.sort.active {
		color: var(--text);
	}
	.arrow {
		display: inline-block;
		width: 0.7em;
		font-size: 0.65rem;
	}
	td {
		padding: 0.35rem 0.6rem;
		border-bottom: 1px solid var(--border-soft);
		white-space: nowrap;
	}
	tbody tr {
		cursor: default;
		user-select: none;
	}
	tbody tr:hover {
		background: var(--hover);
	}
	tr.selected {
		background: var(--from-soft);
	}
	tr.selected:hover {
		background: var(--from-soft);
	}
	.sel {
		width: 2rem;
	}
	.name {
		width: 100%;
		max-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.dir {
		font-weight: 500;
	}
	.num {
		text-align: right;
		font-family: var(--mono);
		font-size: 0.82rem;
	}
	.actions {
		width: 1%;
		text-align: right;
	}
	td.actions button {
		min-width: 5.5rem;
	}
	.date {
		color: var(--muted);
		font-size: 0.82rem;
	}
	.status {
		display: flex;
		gap: 0.5rem;
		padding: 0.4rem 0.8rem;
		border-top: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 0.8rem;
		color: var(--muted);
	}
	.hint {
		margin-left: auto;
	}
	@media (max-width: 720px) {
		.hint,
		.date {
			display: none;
		}
	}
	.pad {
		padding: 0.8rem;
	}
	.scanbar {
		padding: 0.45rem 0.8rem;
		border-bottom: 1px solid var(--border);
		background: var(--warn-soft);
		font-size: 0.85rem;
	}
	.scanbar.clean {
		background: var(--ok-soft);
	}
	.scanline {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.scanline > span:first-child {
		margin-right: auto;
	}
	.scanbar p {
		margin: 0.35rem 0 0;
	}
	.warn {
		color: var(--warn);
	}
	.uncopied {
		list-style: none;
		margin: 0.4rem 0 0;
		padding: 0;
		max-height: 9rem;
		overflow: auto;
		font-family: var(--mono);
		font-size: 0.8rem;
	}
	.uncopied li {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.1rem 0;
	}
	.uncopied .link {
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.badge {
		margin-left: 0.4rem;
		padding: 0.05rem 0.4rem;
		border-radius: 999px;
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 0.72rem;
		font-weight: 600;
	}
</style>
