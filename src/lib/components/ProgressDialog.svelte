<script lang="ts">
	import { onMount } from 'svelte';
	import { basename, formatDuration, formatSize, runBatch } from '#lib/api.ts';
	import type { BatchAction, CopyResult, CopyStatus, PlannedItem } from '#lib/types.ts';

	interface Props {
		action: BatchAction;
		items: string[];
		dest: string;
		/** Called when the dialog is closed, with every result received. */
		onclose: (results: CopyResult[]) => void;
	}

	let { action, items, dest, onclose }: Props = $props();

	type Phase = 'preparing' | 'running' | 'done' | 'stopped' | 'error';

	let dialog: HTMLDialogElement;
	let phase = $state<Phase>('preparing');
	let errorMessage = $state('');
	let planned = $state<PlannedItem[]>([]);
	let totalFiles = $state(0);
	let totalBytes = $state(0);
	let current = $state<number | null>(null);
	let results = $state<{ index: number; result: CopyResult }[]>([]);
	let startedAt = 0;
	let now = $state(0);
	let finishedAt = $state<number | null>(null);
	let stopping = $state(false);
	let jobId: string | null = null;
	const controller = new AbortController();

	const verb = $derived(action === 'copy' ? 'Copying' : 'Moving');
	const running = $derived(phase === 'preparing' || phase === 'running');
	const finished = $derived(results.map((r) => planned[r.index]).filter(Boolean));
	const filesDone = $derived(finished.reduce((n, i) => n + i.files, 0));
	const bytesDone = $derived(finished.reduce((n, i) => n + i.bytes, 0));
	const elapsed = $derived((finishedAt ?? now) - startedAt);
	const fraction = $derived(
		totalBytes > 0 ? bytesDone / totalBytes : items.length ? results.length / items.length : 0
	);
	const counts = $derived(
		results.reduce(
			(c, { result }) => ((c[result.status] = (c[result.status] ?? 0) + 1), c),
			{} as Partial<Record<CopyStatus, number>>
		)
	);
	const title = $derived(
		phase === 'done'
			? `${action === 'copy' ? 'Copy' : 'Move'} finished`
			: phase === 'stopped'
				? 'Stopped'
				: phase === 'error'
					? `${action === 'copy' ? 'Copy' : 'Move'} failed`
					: `${verb} ${items.length} ${items.length === 1 ? 'item' : 'items'}`
	);

	onMount(() => {
		dialog.showModal();
		startedAt = now = performance.now();
		const tick = setInterval(() => (now = performance.now()), 200);
		run().finally(() => {
			clearInterval(tick);
			finishedAt = performance.now();
		});
		return () => {
			clearInterval(tick);
			controller.abort();
		};
	});

	async function run() {
		try {
			await runBatch(
				action,
				items,
				dest,
				(event) => {
					now = performance.now();
					if (event.type === 'plan') {
						jobId = event.id;
						planned = event.items;
						totalFiles = event.files;
						totalBytes = event.bytes;
						phase = 'running';
					} else if (event.type === 'start') {
						current = event.index;
					} else if (event.type === 'result') {
						results = [...results, { index: event.index, result: event.result }];
					} else if (event.type === 'end') {
						phase = event.cancelled ? 'stopped' : 'done';
					}
				},
				controller.signal
			);
			if (running) phase = stopping ? 'stopped' : 'done';
		} catch (e) {
			phase = 'error';
			errorMessage = (e as Error).message;
		} finally {
			current = null;
		}
	}

	/** The server finishes the current item, sends its result, then ends the stream as stopped. */
	async function stop() {
		if (!jobId) return;
		stopping = true;
		await fetch('/api/stop', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id: jobId })
		}).catch(() => controller.abort()); // can't reach the server: disconnecting also stops it
	}

	let closed = false;
	/** Hands results back directly rather than via the dialog's async `close` event. */
	function close() {
		if (closed) return;
		closed = true;
		dialog.close();
		onclose(results.map((r) => r.result));
	}
</script>

<dialog
	bind:this={dialog}
	class="progress"
	aria-labelledby="progress-title"
	oncancel={(e) => {
		e.preventDefault(); // Esc: ignored while running, closes once finished
		if (!running) close();
	}}
>
	<header>
		<h2 id="progress-title">{title}</h2>
		<p class="route">→ <code>{dest}</code></p>
	</header>

	<div
		class={{ bar: true, indeterminate: phase === 'preparing' }}
		role="progressbar"
		aria-valuemin="0"
		aria-valuemax="100"
		aria-valuenow={phase === 'preparing' ? undefined : Math.round(fraction * 100)}
	>
		<div class={{ fill: true, failed: phase === 'error' }} style:width={phase === 'preparing' ? undefined : `${fraction * 100}%`}></div>
	</div>

	<p class="current" aria-live="polite">
		{#if phase === 'preparing'}
			Counting files…
		{:else if current !== null && running}
			<span class="spinner" aria-hidden="true"></span>
			{stopping ? 'Stopping after' : `${verb}`} <code>{basename(items[current])}</code>
		{:else if phase === 'stopped'}
			Stopped after {results.length} of {items.length} items. The rest weren’t started.
		{:else if phase === 'error'}
			<span class="error">{errorMessage}</span>
		{:else}
			Done in {formatDuration(elapsed)}.
		{/if}
	</p>

	<dl class="stats">
		<div><dt>Items</dt><dd>{results.length} / {items.length}</dd></div>
		<div><dt>Files</dt><dd>{filesDone.toLocaleString()} / {totalFiles.toLocaleString()}</dd></div>
		<div><dt>Data</dt><dd>{formatSize(bytesDone)} / {formatSize(totalBytes)}</dd></div>
		<div><dt>Elapsed</dt><dd>{formatDuration(elapsed)}</dd></div>
		<div title="Logical size per second. Reflinks share data instead of writing it, so this is not disk throughput.">
			<dt>Speed</dt><dd>{elapsed > 0 && bytesDone ? `${formatSize((bytesDone / elapsed) * 1000)}/s` : '—'}</dd>
		</div>
	</dl>

	<p class="counts">
		{#each ['copied', 'moved', 'skipped', 'failed'] as const as status (status)}
			{#if counts[status]}<span class={['chip', status]}>{counts[status]} {status}</span>{/if}
		{/each}
	</p>

	{#if results.length}
		<ul class="results">
			{#each results.toReversed() as { index, result } (index)}
				<li class={result.status}>
					<span class="badge">{result.status}</span>
					<code title={result.source}>{basename(result.source)}</code>
					{#if result.message}<span class="msg">{result.message}</span>{/if}
					<span class="ms">{formatDuration(result.ms)}</span>
				</li>
			{/each}
		</ul>
	{/if}

	<footer>
		{#if running}
			<button onclick={stop} disabled={stopping || phase === 'preparing'}>
				{stopping ? 'Stopping…' : 'Stop after current item'}
			</button>
		{:else}
			<!-- svelte-ignore a11y_autofocus -->
			<button class="primary" onclick={close} autofocus>Close</button>
		{/if}
	</footer>
</dialog>

<style>
	.progress {
		width: min(42rem, calc(100vw - 2rem));
		padding: 1.25rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
	}
	.progress::backdrop {
		background: rgb(0 0 0 / 0.45);
	}
	header h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	.route {
		margin: 0.25rem 0 0.9rem;
		color: var(--muted);
		font-size: 0.85rem;
	}
	.bar {
		position: relative;
		height: 0.55rem;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--border-soft);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		background: var(--from);
		transition: width 0.2s ease;
	}
	.fill.failed {
		background: var(--err);
	}
	.indeterminate .fill {
		position: absolute;
		width: 30%;
		animation: slide 1.1s ease-in-out infinite;
	}
	@keyframes slide {
		from {
			left: -30%;
		}
		to {
			left: 100%;
		}
	}
	.current {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 1.4rem;
		margin: 0.7rem 0;
		font-size: 0.9rem;
	}
	.current code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.spinner {
		flex-shrink: 0;
		width: 0.8rem;
		height: 0.8rem;
		border: 2px solid var(--border);
		border-top-color: var(--from);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spinner,
		.indeterminate .fill {
			animation-duration: 3s;
		}
	}
	.stats {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0;
	}
	.stats div {
		flex: 1 1 auto;
		padding: 0.45rem 0.6rem;
		border-radius: 7px;
		background: var(--surface-2);
		border: 1px solid var(--border-soft);
	}
	dt {
		color: var(--muted);
		font-size: 0.72rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	dd {
		margin: 0.15rem 0 0;
		font-family: var(--mono);
		font-size: 0.85rem;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.counts {
		display: flex;
		gap: 0.4rem;
		min-height: 1.3rem;
		margin: 0.7rem 0 0;
	}
	.chip,
	.badge {
		border-radius: 999px;
		padding: 0.05rem 0.5rem;
		font-size: 0.75rem;
		font-weight: 600;
	}
	.copied .badge,
	.moved .badge,
	.chip.copied,
	.chip.moved {
		background: var(--ok-soft);
		color: var(--ok);
	}
	.skipped .badge,
	.chip.skipped {
		background: var(--warn-soft);
		color: var(--warn);
	}
	.failed .badge,
	.chip.failed {
		background: var(--err-soft);
		color: var(--err);
	}
	.results {
		list-style: none;
		margin: 0.7rem 0 0;
		padding: 0;
		max-height: 11rem;
		overflow: auto;
		border: 1px solid var(--border-soft);
		border-radius: 7px;
		font-size: 0.8rem;
	}
	.results li {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		padding: 0.3rem 0.6rem;
		border-bottom: 1px solid var(--border-soft);
	}
	.results li:last-child {
		border-bottom: 0;
	}
	.badge {
		flex-shrink: 0;
		width: 4.2rem;
		text-align: center;
		text-transform: uppercase;
		font-size: 0.68rem;
	}
	.results code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.msg {
		color: var(--err);
		font-size: 0.75rem;
	}
	.skipped .msg {
		color: var(--warn);
	}
	.ms {
		margin-left: auto;
		flex-shrink: 0;
		color: var(--muted);
		font-family: var(--mono);
		font-size: 0.72rem;
	}
	footer {
		display: flex;
		justify-content: flex-end;
		margin-top: 1rem;
	}
</style>
