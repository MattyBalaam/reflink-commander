<script lang="ts">
	import { onMount } from 'svelte';
	import { api, basename, formatDate, formatSize } from '#lib/api.ts';
	import type { RuleInput, RuleItem, RuleStatus } from '#lib/types.ts';

	interface Props {
		fromFolders: string[];
		toFolders: string[];
		onclose: () => void;
	}

	let { fromFolders, toFolders, onclose }: Props = $props();

	const MAX_SHOWN = 200;

	let dialog: HTMLDialogElement;
	let rules = $state<RuleStatus[] | null>(null);
	let err = $state('');
	let busy = $state(false);

	let watch = $state('');
	let dest = $state('');
	let pattern = $state('');
	let settleMinutes = $state(5);

	/** Set while asking for confirmation. `id` is null for a new rule. */
	let pending = $state<{ id: string | null; rule: RuleInput; items: RuleItem[] } | null>(null);
	const ready = $derived(pending?.items.filter((i) => i.state === 'ready') ?? []);
	const held = $derived(pending?.items.filter((i) => i.state !== 'ready') ?? []);

	onMount(() => {
		dialog.showModal();
		act(load);
		const timer = setInterval(() => {
			if (!busy && !pending) load().catch(() => {}); // keeps the last results fresh
		}, 10_000);
		return () => clearInterval(timer);
	});

	async function load() {
		rules = await api.rules();
	}

	async function act(task: () => Promise<void>) {
		busy = true;
		err = '';
		try {
			await task();
		} catch (e) {
			err = (e as Error).message;
		} finally {
			busy = false;
		}
	}

	/** Nothing is switched on until the list of affected items has been confirmed. */
	function preview(id: string | null, rule: RuleInput) {
		return act(async () => {
			pending = { id, rule, items: await api.previewRule(rule) };
		});
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		preview(null, { watch: watch.trim(), dest: dest.trim(), pattern: pattern.trim(), settleMinutes });
	}

	function confirm() {
		return act(async () => {
			if (!pending) return;
			if (pending.id) {
				await api.setRuleEnabled(pending.id, true);
			} else {
				await api.addRule(pending.rule);
				watch = dest = pattern = '';
			}
			pending = null;
			await load();
		});
	}

	function toggle(r: RuleStatus) {
		if (!r.enabled) {
			const { watch, dest, pattern, settleMinutes } = r;
			return preview(r.id, { watch, dest, pattern, settleMinutes });
		}
		return act(async () => {
			await api.setRuleEnabled(r.id, false);
			await load();
		});
	}

	function remove(r: RuleStatus) {
		return act(async () => {
			await api.deleteRule(r.id);
			await load();
		});
	}
</script>

{#snippet itemList(items: RuleItem[])}
	<ul class="items">
		{#each items.slice(0, MAX_SHOWN) as i (i.source)}
			<li>
				<span class="name" title={i.source}>{i.isDir ? '📁' : '📄'} {basename(i.source)}</span>
				<span class="muted">
					{i.reason ? `${i.reason} · ` : ''}{i.isDir ? `${i.files} ${i.files === 1 ? 'file' : 'files'} · ` : ''}{formatSize(i.bytes)}
				</span>
			</li>
		{/each}
		{#if items.length > MAX_SHOWN}<li class="muted">…and {items.length - MAX_SHOWN} more</li>{/if}
	</ul>
{/snippet}

<dialog bind:this={dialog} {onclose} aria-labelledby="rules-title">
	<header>
		<h2 id="rules-title">{pending ? 'Turn on this rule?' : 'Watch rules'}</h2>
		<button class="ghost" onclick={() => dialog.close()} aria-label="Close">✕</button>
	</header>

	<div class="body">
		{#if pending}
			<p class="paths"><code>{pending.rule.watch}</code> → <code>{pending.rule.dest}</code></p>
			{#if ready.length}
				<h3>Will be processed now ({ready.length})</h3>
				{@render itemList(ready)}
			{:else}
				<p class="muted">Nothing is ready to process right now.</p>
			{/if}
			{#if held.length}
				<h3>Not yet ({held.length})</h3>
				{@render itemList(held)}
			{/if}
			<p class="note">
				Each item is copied to the destination, then the original is put in
				<code>{pending.rule.watch}/- moved files</code>. New items are handled the same way, without asking, once they’ve
				been unchanged for {pending.rule.settleMinutes}
				{pending.rule.settleMinutes === 1 ? 'minute' : 'minutes'}.
			</p>
		{:else}
			{#if rules?.length}
				<ul class="rules">
					{#each rules as r (r.id)}
						<li>
							<label>
								<input type="checkbox" checked={r.enabled} disabled={busy} onclick={(e) => { e.preventDefault(); toggle(r); }} />
								{r.enabled ? 'On' : 'Off'}
							</label>
							<div class="detail">
								<div class="paths"><code>{r.watch}</code> → <code>{r.dest}</code></div>
								<div class="muted">{r.pattern || 'All items'} · unchanged for {r.settleMinutes} min</div>
								{#if r.problem}<div class="error">Can’t run: {r.problem}</div>{/if}
								{#if r.last}
									<div class={r.last.status === 'failed' ? 'error' : r.last.status === 'skipped' ? 'warn' : 'muted'}>
										Last: {basename(r.last.source)} {r.last.status}, {formatDate(r.last.at)}{r.last.message ? `. ${r.last.message}` : ''}
									</div>
								{/if}
							</div>
							<button class="ghost sm danger" disabled={busy} onclick={() => remove(r)}>Delete</button>
						</li>
					{/each}
				</ul>
			{:else if rules}
				<p class="muted">No rules yet.</p>
			{/if}

			<form onsubmit={submit}>
				<h3>New rule</h3>
				<label>
					Watch folder
					<input list="rule-from" bind:value={watch} required placeholder="A From folder, or a folder inside one" />
				</label>
				<label>
					Copy to
					<input list="rule-to" bind:value={dest} required placeholder="A To folder, or a folder inside one" />
				</label>
				<label>
					Name filter (optional)
					<input bind:value={pattern} maxlength="200" placeholder="*.mkv, *.mp4 (matches file and folder names)" />
				</label>
				<label>
					Wait until unchanged for (minutes)
					<input type="number" min="1" max="10080" step="1" required bind:value={settleMinutes} />
				</label>
				<datalist id="rule-from">{#each fromFolders as f (f)}<option value={f}></option>{/each}</datalist>
				<datalist id="rule-to">{#each toFolders as f (f)}<option value={f}></option>{/each}</datalist>
				<button type="submit" class="primary" disabled={busy}>Preview…</button>
			</form>
		{/if}
	</div>

	{#if err || pending}
		<footer>
			{#if err}<p class="error" role="alert">{err}</p>{/if}
			{#if pending}
				<button class="ghost" onclick={() => { pending = null; err = ''; }}>Cancel</button>
				<button class="primary" onclick={confirm} disabled={busy}>Turn on</button>
			{/if}
		</footer>
	{/if}
</dialog>

<style>
	dialog {
		width: min(720px, 96vw);
		max-height: 90vh;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
	}
	dialog[open] {
		display: flex;
		flex-direction: column;
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.45);
	}
	header,
	footer {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.75rem 1rem;
		background: var(--surface-2);
	}
	header {
		justify-content: space-between;
		border-bottom: 1px solid var(--border);
	}
	footer {
		justify-content: flex-end;
		border-top: 1px solid var(--border);
	}
	footer .error {
		margin: 0 auto 0 0;
	}
	h2 {
		margin: 0;
		font-size: 1.05rem;
	}
	h3 {
		margin: 0;
		font-size: 0.9rem;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 1rem;
		overflow: auto;
		min-height: 0;
		font-size: 0.88rem;
	}
	.body > * {
		flex-shrink: 0;
	}
	p {
		margin: 0;
	}
	.paths {
		overflow-wrap: anywhere;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 8px;
	}
	li {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		padding: 0.5rem 0.75rem;
		border-bottom: 1px solid var(--border-soft);
	}
	li:last-child {
		border-bottom: 0;
	}
	.items {
		max-height: 35vh;
		overflow: auto;
	}
	.items li {
		justify-content: space-between;
		padding: 0.3rem 0.75rem;
	}
	.name {
		overflow-wrap: anywhere;
	}
	.items .muted {
		flex-shrink: 0;
		max-width: 60%;
	}
	.detail {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 0.2rem;
	}
	.rules label {
		width: 3.5rem;
		flex-shrink: 0;
	}
	.warn {
		color: var(--warn);
	}
	.note {
		padding: 0.5rem 0.7rem;
		border-radius: 7px;
		background: var(--warn-soft);
		color: var(--warn);
	}
	form {
		display: grid;
		gap: 0.6rem;
	}
	form label {
		display: grid;
		gap: 0.2rem;
	}
	form button {
		justify-self: end;
	}
</style>
