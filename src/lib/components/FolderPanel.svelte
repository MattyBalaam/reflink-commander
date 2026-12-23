<script lang="ts">
	import { basename } from '#lib/api.ts';

	interface Props {
		title: string;
		folders: string[];
		missing: string[];
		selected: string | null;
		accent: 'from' | 'to';
		onselect: (path: string) => void;
		onconfigure: () => void;
	}

	let { title, folders, missing, selected, accent, onselect, onconfigure }: Props = $props();
</script>

<section class="panel {accent}">
	<header>
		<h2>{title}</h2>
		<button class="ghost" onclick={onconfigure}>Configure</button>
	</header>

	{#if folders.length === 0}
		<p class="empty">No folders yet. Use <strong>Configure</strong> to add some.</p>
	{:else}
		<ul role="listbox" aria-label={title}>
			{#each folders as folder (folder)}
				<li>
					<button
						role="option"
						aria-selected={selected === folder}
						class={{ selected: selected === folder, gone: missing.includes(folder) }}
						disabled={missing.includes(folder)}
						onclick={() => onselect(folder)}
						title={missing.includes(folder) ? `${folder} (missing)` : folder}
					>
						<span class="icon" aria-hidden="true">{accent === 'from' ? '▸' : '◂'}</span>
						<span class="name">{basename(folder)}</span>
						<span class="path">{folder}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.panel {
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
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.6rem 0.8rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
	}
	.from header {
		border-top: 3px solid var(--from);
	}
	.to header {
		border-top: 3px solid var(--to);
	}
	h2 {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 600;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0.3rem;
		overflow: auto;
	}
	li button {
		display: grid;
		grid-template-columns: 1.2rem auto 1fr;
		align-items: baseline;
		gap: 0.5rem;
		width: 100%;
		padding: 0.45rem 0.6rem;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: inherit;
		text-align: left;
		cursor: pointer;
		font: inherit;
	}
	li button:hover:not(:disabled) {
		background: var(--hover);
	}
	.from li button.selected {
		background: var(--from-soft);
		box-shadow: inset 3px 0 0 var(--from);
	}
	.to li button.selected {
		background: var(--to-soft);
		box-shadow: inset 3px 0 0 var(--to);
	}
	.icon {
		color: var(--muted);
	}
	.name {
		font-weight: 600;
	}
	.path {
		color: var(--muted);
		font-family: var(--mono);
		font-size: 0.78rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.gone {
		opacity: 0.45;
		text-decoration: line-through;
		cursor: not-allowed;
	}
	.empty {
		margin: 0;
		padding: 1rem;
		color: var(--muted);
	}
</style>
