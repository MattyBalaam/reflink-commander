<script lang="ts">
	import { api, basename, dirname, formatDate } from '#lib/api.ts';
	import type { MoveNotice } from '#lib/types.ts';

	interface Props {
		/** Change to check again straight away, e.g. after a manual move. */
		refreshKey: number;
		/** Something was moved since the last check. Not called for moves from before the page opened. */
		onmoved: () => void;
	}

	let { refreshKey, onmoved }: Props = $props();

	let notice = $state<MoveNotice | null>(null);
	const latest = $derived(notice?.latest);
	let err = $state('');
	let clearing = $state(false);
	/** Latest move already reported (0: none yet), or null before the first check. */
	let seen: number | null = null;

	function update(next: MoveNotice) {
		notice = next;
		const id = next.latest?.id;
		if (seen !== null && id && id !== seen) onmoved();
		seen = id ?? seen ?? 0;
	}

	async function load() {
		if (clearing) return;
		const next = await api.moveNotice().catch(() => null); // tries again on the next poll
		if (next && !clearing) update(next);
	}

	$effect(() => {
		void refreshKey;
		load();
	});

	// Watch rules move things in the background.
	$effect(() => {
		const timer = setInterval(load, 30_000);
		return () => clearInterval(timer);
	});

	async function clear(upTo: number) {
		clearing = true;
		err = '';
		try {
			update(await api.clearMoveNotice(upTo));
		} catch (e) {
			err = (e as Error).message;
		} finally {
			clearing = false;
		}
	}

	function who({ moved, byRule }: MoveNotice): string {
		if (byRule === 0) return 'manually';
		if (byRule === moved) return 'by watch rules';
		return `${byRule} by watch rules, ${moved - byRule} manually`;
	}
</script>

<div role="status">
	{#if notice && latest}
		<section class="notice" aria-label="Moved items">
			<div class="text">
				<strong>{notice.moved} {notice.moved === 1 ? 'item' : 'items'} moved</strong>
				({who(notice)}).
				<span class="latest">Latest: {basename(latest.source)} → {dirname(latest.target)}, {formatDate(latest.at)}</span>
				{#if err}<div class="error">Couldn’t clear: {err}</div>{/if}
			</div>
			<a class="button sm" href="/history">View history</a>
			<button class="sm" disabled={clearing} onclick={() => clear(latest.id)}>Clear</button>
		</section>
	{/if}
</div>

<style>
	[role='status']:empty {
		display: none;
	}
	.notice {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.8rem;
		border: 1px solid var(--ok);
		border-radius: var(--radius);
		background: var(--ok-soft);
		font-size: 0.88rem;
	}
	.text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	a,
	button {
		flex-shrink: 0;
	}
	@media (max-width: 720px) {
		.notice {
			flex-wrap: wrap;
			justify-content: flex-end;
		}
		.text {
			flex-basis: 100%;
		}
	}
</style>
