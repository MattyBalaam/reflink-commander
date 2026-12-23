<script lang="ts">
	import { untrack } from 'svelte';
	import { api, formatDate, formatSize } from '#lib/api.ts';
	import type { Entry } from '#lib/types.ts';

	interface Props {
		/** Configured "from" folder; navigation cannot go above it. */
		root: string;
		/** Selected item paths (bindable). */
		selection: string[];
		/** Bump to force a reload (e.g. after a copy). */
		refreshKey?: number;
	}

	let { root, selection = $bindable([]), refreshKey = 0 }: Props = $props();

	let current = $state('');
	let entries = $state<Entry[]>([]);
	let loading = $state(false);
	let err = $state('');
	let showHidden = $state(false);
	let filter = $state('');
	let lastClicked = $state<number | null>(null);

	const visible = $derived(
		entries.filter(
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
		load(root);
	});

	// Reload the current folder when asked (keeps location).
	$effect(() => {
		if (!refreshKey) return;
		untrack(() => current && load(current));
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
			<button class="ghost" onclick={() => load(current)} aria-label="Refresh">↻</button>
		</div>
	</header>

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
					<th>Name</th>
					<th class="num">Size</th>
					<th class="date">Modified</th>
				</tr>
			</thead>
			<tbody>
				{#if up}
					<tr class="up" ondblclick={() => load(up)}>
						<td></td>
						<td colspan="3"><button class="link" onclick={() => load(up)}>↰ ..</button></td>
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
						</td>
						<td class="num">{entry.type === 'file' ? formatSize(entry.size) : ''}</td>
						<td class="date">{formatDate(entry.mtime)}</td>
					</tr>
				{:else}
					{#if !loading}
						<tr><td colspan="4" class="muted pad">Empty folder</td></tr>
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
</style>
