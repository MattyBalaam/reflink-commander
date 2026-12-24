<script lang="ts">
	import { untrack } from 'svelte';
	import { api, basename, dirname, formatDate, formatSize } from '#lib/api.ts';
	import type { HistoryEntry, HistoryQuery, HistoryResponse } from '#lib/types.ts';

	let search = $state('');
	let query = $state.raw<HistoryQuery>({ page: 1, search: '', status: null, by: null });
	let data = $state.raw<HistoryResponse | null>(null);
	let err = $state('');
	let loading = $state(true);

	const pages = $derived(data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1);
	const filtered = $derived(!!(query.search || query.status || query.by));

	$effect(() => {
		const request = new AbortController();
		const q = query;
		load(q, request.signal);
		// New moves only show on the first page; later pages stay put while being read.
		const timer = q.page === 1 ? setInterval(() => refresh(q, request.signal), 30_000) : undefined;
		return () => {
			clearInterval(timer);
			request.abort(); // a newer query replaces this one
		};
	});

	async function load(q: HistoryQuery, signal: AbortSignal) {
		loading = true;
		try {
			const next = await api.history(q, signal);
			if (signal.aborted) return;
			data = next;
			err = '';
		} catch (e) {
			if (signal.aborted) return;
			err = (e as Error).message;
		}
		loading = false;
	}

	/** Background update: no loading state, and a failure leaves the page as it is. */
	async function refresh(q: HistoryQuery, signal: AbortSignal) {
		const next = await api.history(q, signal).catch(() => null);
		if (!next || signal.aborted) return;
		data = next;
		err = '';
	}

	/** Changing a filter goes back to the first page. */
	function filter(change: Partial<HistoryQuery>) {
		query = { ...query, page: 1, ...change };
	}

	$effect(() => {
		const text = search.trim();
		if (text === untrack(() => query.search)) return;
		const timer = setTimeout(() => filter({ search: text }), 250);
		return () => clearTimeout(timer);
	});

	function go(page: number) {
		query = { ...query, page };
		window.scrollTo({ top: 0 });
	}

	function ruleLabel(id: string): { text: string; title?: string } {
		if (!data?.rules) return { text: 'Unknown rule', title: 'The rules file couldn’t be read' };
		const rule = data.rules.find((r) => r.id === id);
		if (!rule) return { text: 'Deleted rule' };
		const pattern = rule.pattern ? ` (${rule.pattern})` : '';
		return {
			text: `Rule: ${basename(rule.watch)} → ${basename(rule.dest)}${pattern}`,
			title: `${rule.watch} → ${rule.dest}${pattern}`
		};
	}
</script>

<svelte:head>
	<title>Move history · Reflink Commander</title>
</svelte:head>

{#snippet ruleName({ text, title }: { text: string; title?: string })}
	<span {title}>{text}</span>
{/snippet}

<main>
	<div class="titlebar">
		<h1>Move history</h1>
		<a class="button sm" href="/">← Back to folders</a>
	</div>

	<search class="filters">
		<input type="search" bind:value={search} placeholder="Search from and to paths" aria-label="Search from and to paths" />
		<select
			aria-label="Result"
			value={query.status ?? ''}
			onchange={(e) => filter({ status: (e.currentTarget.value || null) as HistoryQuery['status'] })}
		>
			<option value="">All results</option>
			<option value="moved">Moved</option>
			<option value="skipped">Skipped</option>
			<option value="failed">Failed</option>
		</select>
		<select
			aria-label="Moved by"
			value={query.by ?? ''}
			onchange={(e) => filter({ by: (e.currentTarget.value || null) as HistoryQuery['by'] })}
		>
			<option value="">Manual and rules</option>
			<option value="manual">Manual</option>
			<option value="rule">Watch rules</option>
		</select>
		<button onclick={() => (query = { ...query })} disabled={loading} aria-label="Refresh">↻</button>
		<span class="muted" role="status">
			{#if data}{data.total.toLocaleString('en-GB')} {data.total === 1 ? 'entry' : 'entries'}{/if}
		</span>
	</search>

	{#if err}<p class="error" role="alert">Couldn’t load the history: {err}</p>{/if}

	{#if data?.entries.length}
		<table aria-busy={loading}>
			<caption class="visually-hidden">Moves, newest first</caption>
			<thead>
				<tr>
					<th scope="col">When</th>
					<th scope="col">Name</th>
					<th scope="col">From</th>
					<th scope="col">To</th>
					<th scope="col" class="num">Size</th>
					<th scope="col" class="num">Files</th>
					<th scope="col">Result</th>
					<th scope="col">By</th>
				</tr>
			</thead>
			<tbody>
				{#each data.entries as e (e.id)}
					<tr>
						<td class="when"><time datetime={new Date(e.at).toISOString()}>{formatDate(e.at)}</time></td>
						<td class="name">{basename(e.source) || '—'}</td>
						<td class="path" data-label="From">
							{e.source ? dirname(e.source) : '—'}
							{#if e.archived}<div class="archived">Original now in {dirname(e.archived)}</div>{/if}
						</td>
						<td class="path" data-label="To">{e.target ? dirname(e.target) : '—'}</td>
						<td class="num" data-label="Size">{formatSize(e.bytes)}</td>
						<td class="num" data-label="Files">{e.files.toLocaleString('en-GB')}</td>
						<td class={['result', e.status]}>
							<span class="badge">{e.status}</span>
							{#if e.message}<div class="msg">{e.message}</div>{/if}
						</td>
						<td class="by" data-label="By">{#if e.ruleId}{@render ruleName(ruleLabel(e.ruleId))}{:else}Manual{/if}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{:else if data && !err}
		<p class="empty muted">
			{#if data.total}
				Nothing on this page any more.
			{:else}
				{filtered ? 'No moves match.' : 'Nothing has been moved yet.'}
			{/if}
		</p>
	{:else if loading}
		<p class="muted">Loading…</p>
	{/if}

	{#if data && (pages > 1 || query.page > 1)}
		<nav aria-label="Pages">
			<button disabled={loading || query.page <= 1} onclick={() => go(Math.min(query.page - 1, pages))}>← Newer</button>
			<span>Page {query.page} of {pages}</span>
			<button disabled={loading || query.page >= pages} onclick={() => go(query.page + 1)}>Older →</button>
		</nav>
	{/if}
</main>

<style>
	main {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-width: 1400px;
		margin: 0 auto;
		padding: 0.75rem;
	}
	.titlebar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}
	h1 {
		margin: 0;
		font-size: 1.15rem;
		letter-spacing: -0.01em;
	}
	p {
		margin: 0;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.9rem;
	}
	.filters input {
		flex: 0 1 22rem;
		min-width: 0;
	}
	table {
		width: 100%;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		border-spacing: 0;
		background: var(--surface);
		font-size: 0.83rem;
	}
	th,
	td {
		padding: 0.45rem 0.6rem;
		text-align: left;
		vertical-align: top;
		border-bottom: 1px solid var(--border-soft);
	}
	tbody tr:last-child td {
		border-bottom: 0;
	}
	th {
		color: var(--muted);
		font-weight: 600;
		white-space: nowrap;
	}
	.when {
		color: var(--muted);
		white-space: nowrap;
	}
	.name {
		font-weight: 600;
	}
	.name,
	.path,
	.by,
	.msg {
		overflow-wrap: anywhere;
	}
	.path {
		min-width: 11.5rem; /* a long name can't squeeze the other columns */
		font-family: var(--mono);
		font-size: 0.78rem;
	}
	.by {
		min-width: 8rem;
	}
	.archived {
		margin-top: 0.2rem;
		color: var(--muted);
	}
	.num {
		text-align: right;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.badge {
		display: inline-block;
		width: 4.2rem;
		padding: 0.05rem 0;
		border-radius: 4px;
		text-align: center;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		background: var(--ok-soft);
		color: var(--ok);
	}
	.msg {
		margin-top: 0.2rem;
		font-size: 0.78rem;
	}
	.skipped .badge {
		background: var(--warn-soft);
		color: var(--warn);
	}
	.skipped .msg {
		color: var(--warn);
	}
	.failed .badge {
		background: var(--err-soft);
		color: var(--err);
	}
	.failed .msg {
		color: var(--err);
	}
	.empty {
		padding: 2rem;
		border: 1px dashed var(--border);
		border-radius: var(--radius);
		text-align: center;
	}
	nav {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.75rem;
		font-size: 0.9rem;
	}

	/* Too narrow for eight columns: each row becomes a card. */
	@media (max-width: 900px) {
		.filters input {
			flex-basis: 100%;
		}
		table,
		tbody {
			display: block;
		}
		thead {
			display: none;
		}
		tr {
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0.35rem 0.75rem;
			padding: 0.7rem;
			border-bottom: 1px solid var(--border);
		}
		tbody tr:last-child {
			border-bottom: 0;
		}
		td {
			padding: 0;
			border: 0;
			text-align: left;
		}
		td[data-label]::before {
			content: attr(data-label) ' ';
			color: var(--muted);
			font-family: var(--font);
			font-size: 0.78rem;
		}
		.name,
		.path,
		.result,
		.by {
			grid-column: 1 / -1;
			min-width: 0;
		}
		.num {
			text-align: left;
		}
		.name {
			order: -2;
			font-size: 0.92rem;
		}
		.when {
			order: -1;
			grid-column: 1 / -1;
		}
	}
</style>
