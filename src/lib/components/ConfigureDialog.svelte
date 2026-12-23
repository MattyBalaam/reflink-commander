<script lang="ts">
	import { api } from '#lib/api.ts';
	import type { Entry } from '#lib/types.ts';

	interface Props {
		title: string;
		folders: string[];
		baseDir: string;
		onsave: (folders: string[]) => Promise<void>;
		onclose: () => void;
	}

	let { title, folders, baseDir, onsave, onclose }: Props = $props();

	let dialog: HTMLDialogElement;
	// Snapshot of the folders at open time; edits stay local until Save.
	// svelte-ignore state_referenced_locally
	let draft = $state([...folders]);
	// svelte-ignore state_referenced_locally
	let browsePath = $state(baseDir);
	let parent = $state<string | null>(null);
	let dirs = $state<Entry[]>([]);
	let loading = $state(false);
	let saving = $state(false);
	let err = $state('');
	let newName = $state('');

	async function browse(path: string) {
		loading = true;
		err = '';
		try {
			const res = await api.list(path);
			browsePath = res.path;
			parent = res.parent;
			dirs = res.entries.filter((e) => e.type === 'dir');
		} catch (e) {
			err = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	function add(path: string) {
		if (!draft.includes(path)) draft.push(path);
	}

	function remove(path: string) {
		draft = draft.filter((p) => p !== path);
	}

	function move(i: number, delta: number) {
		const j = i + delta;
		if (j < 0 || j >= draft.length) return;
		[draft[i], draft[j]] = [draft[j], draft[i]];
	}

	async function createFolder() {
		const name = newName.trim();
		if (!name) return;
		try {
			await api.mkdir(browsePath, name);
			newName = '';
			await browse(browsePath);
		} catch (e) {
			err = (e as Error).message;
		}
	}

	async function save() {
		saving = true;
		err = '';
		try {
			await onsave($state.snapshot(draft));
			dialog.close();
		} catch (e) {
			err = (e as Error).message;
		} finally {
			saving = false;
		}
	}

	$effect(() => {
		dialog.showModal();
		browse(baseDir);
	});

	const crumbs = $derived.by(() => {
		const rel = browsePath.slice(baseDir.length).split('/').filter(Boolean);
		return [
			{ label: baseDir, path: baseDir },
			...rel.map((seg, i) => ({ label: seg, path: [baseDir, ...rel.slice(0, i + 1)].join('/') }))
		];
	});
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="cfg-title">
	<header>
		<h2 id="cfg-title">{title}</h2>
		<button class="ghost" onclick={() => dialog.close()} aria-label="Close">✕</button>
	</header>

	<div class="body">
		<section>
			<h3>Selected folders <span class="count">{draft.length}</span></h3>
			{#if draft.length === 0}
				<p class="muted">None yet. Browse on the right and press <strong>Add</strong>.</p>
			{:else}
				<ol class="selected">
					{#each draft as folder, i (folder)}
						<li>
							<code title={folder}>{folder}</code>
							<span class="row-actions">
								<button class="ghost sm" onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
								<button class="ghost sm" onclick={() => move(i, 1)} disabled={i === draft.length - 1} aria-label="Move down">↓</button>
								<button class="ghost sm danger" onclick={() => remove(folder)} aria-label="Remove">Remove</button>
							</span>
						</li>
					{/each}
				</ol>
			{/if}
		</section>

		<section class="picker">
			<h3>Browse</h3>
			<nav class="crumbs" aria-label="Path">
				{#each crumbs as c, i (c.path)}
					{#if i > 0}<span class="sep">/</span>{/if}
					<button class="link" onclick={() => browse(c.path)}>{c.label}</button>
				{/each}
			</nav>

			<div class="current">
				<code>{browsePath}</code>
				<button onclick={() => add(browsePath)} disabled={draft.includes(browsePath)}>
					{draft.includes(browsePath) ? 'Added' : 'Add this folder'}
				</button>
			</div>

			<ul class="dirs" aria-busy={loading}>
				{#if parent}
					<li><button class="dir" onclick={() => browse(parent!)}>↰ ..</button></li>
				{/if}
				{#each dirs as d (d.path)}
					<li>
						<button class="dir" onclick={() => browse(d.path)}>📁 {d.name}</button>
						<button class="ghost sm" onclick={() => add(d.path)} disabled={draft.includes(d.path)}>
							{draft.includes(d.path) ? '✓' : 'Add'}
						</button>
					</li>
				{:else}
					{#if !loading}<li class="muted pad">No subfolders</li>{/if}
				{/each}
			</ul>

			<form class="newdir" onsubmit={(e) => { e.preventDefault(); createFolder(); }}>
				<input placeholder="New folder name" bind:value={newName} />
				<button type="submit" class="ghost" disabled={!newName.trim()}>Create here</button>
			</form>
		</section>
	</div>

	<footer>
		{#if err}<p class="error" role="alert">{err}</p>{/if}
		<button class="ghost" onclick={() => dialog.close()}>Cancel</button>
		<button class="primary" onclick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
	</footer>
</dialog>

<style>
	dialog {
		width: min(960px, 96vw);
		max-height: 90vh;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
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
	h2 {
		margin: 0;
		font-size: 1.05rem;
	}
	h3 {
		margin: 0 0 0.5rem;
		font-size: 0.85rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--muted);
	}
	.count {
		display: inline-block;
		min-width: 1.4em;
		padding: 0 0.35em;
		border-radius: 999px;
		background: var(--hover);
		text-align: center;
	}
	.body {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
		padding: 1rem;
		overflow: auto;
		min-height: 0;
	}
	@media (max-width: 720px) {
		.body {
			grid-template-columns: 1fr;
		}
	}
	ol.selected,
	ul.dirs {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 8px;
		max-height: 50vh;
		overflow: auto;
	}
	ol.selected li,
	ul.dirs li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.3rem 0.5rem;
		border-bottom: 1px solid var(--border);
	}
	li:last-child {
		border-bottom: 0;
	}
	ol.selected code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.82rem;
	}
	.row-actions {
		display: flex;
		gap: 0.2rem;
		flex-shrink: 0;
	}
	.crumbs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.15rem;
		margin-bottom: 0.5rem;
		font-family: var(--mono);
		font-size: 0.82rem;
	}
	.sep {
		color: var(--muted);
	}
	.current {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}
	.current code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.82rem;
	}
	.dir {
		flex: 1;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
		padding: 0.15rem 0;
	}
	.dir:hover {
		text-decoration: underline;
	}
	.newdir {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.newdir input {
		flex: 1;
	}
	.pad {
		padding: 0.6rem;
	}
	.error {
		margin: 0 auto 0 0;
	}
</style>
