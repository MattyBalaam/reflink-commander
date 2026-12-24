<script lang="ts">
	import { api, basename } from '#lib/api.ts';
	import Browser from '#lib/components/Browser.svelte';
	import ConfigureDialog from '#lib/components/ConfigureDialog.svelte';
	import FolderPanel from '#lib/components/FolderPanel.svelte';
	import MovedNotice from '#lib/components/MovedNotice.svelte';
	import ProgressDialog from '#lib/components/ProgressDialog.svelte';
	import RulesDialog from '#lib/components/RulesDialog.svelte';
	import type { BatchAction, ConfigResponse, CopyResult } from '#lib/types.ts';

	let config = $state<ConfigResponse | null>(null);
	let loadError = $state('');
	let from = $state<string | null>(null);
	let to = $state<string | null>(null);
	let selection = $state<string[]>([]);
	let configuring = $state<'from' | 'to' | null>(null);

	let showRules = $state(false);

	let results = $state<CopyResult[]>([]);
	let refreshKey = $state(0);
	/** Bumped when something was moved, maybe by a watch rule or in another browser. */
	let movedKey = $state(0);

	const STORAGE_KEY = 'reflink-commander:last';

	async function init() {
		try {
			config = await api.config();
			let last: { from?: string; to?: string } = {};
			try {
				last = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
			} catch {
				/* storage unavailable */
			}
			const usable = (list: string[], p?: string) =>
				p && list.includes(p) && !config!.missing.includes(p) ? p : (list.find((x) => !config!.missing.includes(x)) ?? null);
			from = usable(config.fromFolders, last.from);
			to = usable(config.toFolders, last.to);
		} catch (e) {
			loadError = (e as Error).message;
		}
	}

	$effect(() => {
		init();
	});

	$effect(() => {
		if (!config) return; // don't overwrite the saved choice before init has read it
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ from, to }));
		} catch {
			/* storage unavailable */
		}
	});

	async function saveFolders(kind: 'from' | 'to', folders: string[]) {
		if (!config) return;
		const next = await api.saveConfig({
			fromFolders: kind === 'from' ? folders : config.fromFolders,
			toFolders: kind === 'to' ? folders : config.toFolders
		});
		config = next;
		if (kind === 'from' && (!from || !next.fromFolders.includes(from))) from = next.fromFolders[0] ?? null;
		if (kind === 'to' && (!to || !next.toFolders.includes(to))) to = next.toFolders[0] ?? null;
	}

	let moveDialog = $state<HTMLDialogElement>();
	let pendingMove = $state<{ items: string[]; dest: string } | null>(null);

	function askMove() {
		if (!to || selection.length === 0) return;
		pendingMove = { items: $state.snapshot(selection), dest: to };
		moveDialog?.showModal();
	}

	function confirmMove() {
		const move = pendingMove;
		moveDialog?.close();
		if (move) job = { action: 'move', ...move };
	}

	function copy() {
		if (to && selection.length) job = { action: 'copy', items: $state.snapshot(selection), dest: to };
	}

	/** The running copy or move; ProgressDialog shows it and reports back when closed. */
	let job = $state<{ action: BatchAction; items: string[]; dest: string } | null>(null);

	function jobClosed(done: CopyResult[]) {
		job = null;
		results = [...done.toReversed(), ...results].slice(0, 200);
		refreshKey++;
	}

	const sameFolder = $derived(!!from && !!to && from === to);
	const summary = $derived({
		copied: results.filter((r) => r.status === 'copied').length,
		moved: results.filter((r) => r.status === 'moved').length,
		skipped: results.filter((r) => r.status === 'skipped').length,
		failed: results.filter((r) => r.status === 'failed').length
	});
</script>

<svelte:head>
	<title>Reflink Commander</title>
</svelte:head>

<main>
	<div class="titlebar">
		<h1>Reflink Commander</h1>
		{#if config}<span class="base">base: <code>{config.baseDir}</code></span>
			<button class="rules sm" onclick={() => (showRules = true)}>Watch rules</button>
			<a class="button sm" href="/history">History</a>{/if}
	</div>

	<MovedNotice {refreshKey} onmoved={() => movedKey++} />

	{#if loadError}
		<p class="error" role="alert">Could not load configuration: {loadError}</p>
	{:else if !config}
		<p class="muted">Loading…</p>
	{:else}
		<div class="panels">
			<FolderPanel
				title="From folders"
				accent="from"
				folders={config.fromFolders}
				missing={config.missing}
				selected={from}
				onselect={(p) => (from = p)}
				onconfigure={() => (configuring = 'from')}
			/>
			<FolderPanel
				title="To folders"
				accent="to"
				folders={config.toFolders}
				missing={config.missing}
				selected={to}
				onselect={(p) => (to = p)}
				onconfigure={() => (configuring = 'to')}
			/>
		</div>

		<div class="actionbar">
			<div class="route">
				<span class="pill from">{from ? basename(from) : 'no source'}</span>
				<span class="arrow" aria-hidden="true">→</span>
				<span class="pill to">{to ? basename(to) : 'no destination'}</span>
			</div>
			{#if sameFolder}<span class="warn">Source and destination are the same folder</span>{/if}
			<button
				class="move"
				onclick={askMove}
				disabled={!!job || !to || !from || selection.length === 0}
				title="Moves the selected items. Across shared folders: reflink copy, check, then remove the originals."
			>
				Move
			</button>
			<button
				class="primary"
				onclick={copy}
				disabled={!!job || !to || !from || selection.length === 0}
				title="cp -a --reflink=always"
			>
				{selection.length
						? `Reflink copy ${selection.length} ${selection.length === 1 ? 'item' : 'items'}`
						: 'Reflink copy'}
			</button>
		</div>

		{#if from}
			<Browser root={from} bind:selection {refreshKey} {movedKey} />
		{:else}
			<section class="placeholder">Select or configure a <strong>From</strong> folder to see its contents.</section>
		{/if}

		{#if results.length}
			<section class="log">
				<header>
					<h2>Results</h2>
					<span class="muted">
						{summary.copied} copied ·{summary.moved ? ` ${summary.moved} moved ·` : ''}
						{summary.skipped} skipped · {summary.failed} failed
					</span>
					<button class="ghost sm" onclick={() => (results = [])}>Clear</button>
				</header>
				<ul>
					{#each results as r, i (i)}
						<li class={r.status}>
							<span class="badge">{r.status}</span>
							<code title={r.source}>{r.source ? basename(r.source) : '—'}</code>
							<span class="muted">→ {r.target}</span>
							{#if r.message}<span class="msg">{r.message}</span>{/if}
							<span class="ms">{r.ms} ms</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</main>

<dialog bind:this={moveDialog} class="confirm" aria-labelledby="move-title" onclose={() => (pendingMove = null)}>
	{#if pendingMove}
		<h2 id="move-title">Move {pendingMove.items.length} {pendingMove.items.length === 1 ? 'item' : 'items'}?</h2>
		<ul class="items">
			{#each pendingMove.items.slice(0, 8) as item (item)}
				<li><code>{basename(item)}</code></li>
			{/each}
			{#if pendingMove.items.length > 8}<li class="muted">…and {pendingMove.items.length - 8} more</li>{/if}
		</ul>
		<p>to <code>{pendingMove.dest}</code></p>
		<p class="note">
			They will no longer be in their current folder. Check the files aren’t in use by another app before moving.
		</p>
		<div class="buttons">
			<button class="ghost" onclick={() => moveDialog?.close()}>Cancel</button>
			<button class="primary" onclick={confirmMove}>Move</button>
		</div>
	{/if}
</dialog>

{#if job}
	<ProgressDialog action={job.action} items={job.items} dest={job.dest} onclose={jobClosed} />
{/if}

{#if showRules && config}
	<RulesDialog fromFolders={config.fromFolders} toFolders={config.toFolders} onclose={() => (showRules = false)} />
{/if}

{#if configuring && config}
	<ConfigureDialog
		title={configuring === 'from' ? 'Configure “From” folders' : 'Configure “To” folders'}
		folders={configuring === 'from' ? config.fromFolders : config.toFolders}
		baseDir={config.baseDir}
		onsave={(f) => saveFolders(configuring!, f)}
		onclose={() => (configuring = null)}
	/>
{/if}

<style>
	main {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		height: 100dvh;
		padding: 0.75rem;
		box-sizing: border-box;
		max-width: 1400px;
		margin: 0 auto;
	}
	.titlebar {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 0.5rem 1rem;
	}
	h1 {
		margin: 0;
		font-size: 1.15rem;
		letter-spacing: -0.01em;
	}
	.base {
		color: var(--muted);
		font-size: 0.85rem;
	}
	.rules {
		margin-left: auto;
	}
	.panels {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.75rem;
		height: clamp(9rem, 26vh, 16rem);
		flex-shrink: 0;
	}
	@media (max-width: 720px) {
		.panels {
			grid-template-columns: 1fr;
			height: auto;
		}
	}
	.actionbar {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.route {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}
	.pill {
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		font-weight: 600;
		font-family: var(--mono);
		font-size: 0.82rem;
	}
	.pill.from {
		background: var(--from-soft);
		color: var(--from);
	}
	.pill.to {
		background: var(--to-soft);
		color: var(--to);
	}
	.arrow {
		color: var(--muted);
	}
	.warn {
		color: var(--warn);
		font-size: 0.85rem;
	}
	.actionbar .move {
		margin-left: auto;
	}
	.confirm {
		width: min(28rem, calc(100vw - 2rem));
		padding: 1.25rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
	}
	.confirm::backdrop {
		background: rgb(0 0 0 / 0.45);
	}
	.confirm h2 {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}
	.confirm .items {
		margin: 0;
		padding: 0.5rem 0.75rem;
		list-style: none;
		max-height: 12rem;
		overflow: auto;
		background: var(--surface-2);
		border: 1px solid var(--border-soft);
		border-radius: 7px;
		font-size: 0.85rem;
	}
	.confirm p {
		margin: 0.75rem 0 0;
		font-size: 0.9rem;
	}
	.confirm .note {
		padding: 0.5rem 0.7rem;
		border-radius: 7px;
		background: var(--warn-soft);
		color: var(--warn);
	}
	.confirm .buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-top: 1rem;
	}
	main > :global(.browser) {
		flex: 1;
	}
	.placeholder {
		flex: 1;
		display: grid;
		place-items: center;
		border: 1px dashed var(--border);
		border-radius: var(--radius);
		color: var(--muted);
	}
	.log {
		flex-shrink: 0;
		max-height: 22vh;
		display: flex;
		flex-direction: column;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}
	.log header {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.4rem 0.8rem;
		background: var(--surface-2);
		border-bottom: 1px solid var(--border);
		font-size: 0.85rem;
	}
	.log header button {
		margin-left: auto;
	}
	.log h2 {
		margin: 0;
		font-size: 0.9rem;
	}
	.log ul {
		list-style: none;
		margin: 0;
		padding: 0;
		overflow: auto;
		font-size: 0.83rem;
	}
	.log li {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		padding: 0.3rem 0.8rem;
		border-bottom: 1px solid var(--border-soft);
	}
	.badge {
		flex-shrink: 0;
		width: 4.2rem;
		text-align: center;
		border-radius: 4px;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		padding: 0.05rem 0;
	}
	.copied .badge,
	.moved .badge {
		background: var(--ok-soft);
		color: var(--ok);
	}
	.skipped .badge {
		background: var(--warn-soft);
		color: var(--warn);
	}
	.failed .badge {
		background: var(--err-soft);
		color: var(--err);
	}
	.msg {
		color: var(--err);
		font-family: var(--mono);
		font-size: 0.78rem;
	}
	.skipped .msg {
		color: var(--warn);
	}
	.ms {
		margin-left: auto;
		color: var(--muted);
		font-family: var(--mono);
		font-size: 0.75rem;
	}
</style>
