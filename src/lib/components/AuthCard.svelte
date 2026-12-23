<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, error = '', children }: { title: string; error?: string; children: Snippet } = $props();
</script>

<svelte:head>
	<title>{title} · Reflink Commander</title>
</svelte:head>

<main>
	<div class="card">
		<p class="brand">Reflink Commander</p>
		<h1>{title}</h1>
		{#if error}<p class="alert" role="alert">{error}</p>{/if}
		{@render children()}
	</div>
</main>

<style>
	main {
		min-height: 100dvh;
		display: grid;
		place-items: center;
		padding: 1rem;
	}
	.card {
		width: min(100%, 23rem);
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 1.5rem;
	}
	.brand {
		margin: 0;
		color: var(--muted);
		font-size: 0.8rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	h1 {
		margin: 0.25rem 0 1rem;
		font-size: 1.3rem;
	}
	.alert {
		margin: 0 0 1rem;
		padding: 0.5rem 0.7rem;
		border-radius: 7px;
		background: var(--err-soft);
		color: var(--err);
		font-size: 0.9rem;
	}
	.card :global(form) {
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}
	.card :global(label) {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.85rem;
		font-weight: 600;
	}
	.card :global(.hint) {
		font-weight: 400;
		color: var(--muted);
		font-size: 0.8rem;
	}
	.card :global(button[type='submit']) {
		margin-top: 0.25rem;
		padding: 0.5rem;
	}
</style>
