<script lang="ts">
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<AuthCard title="Log in" error={form?.error}>
	<form method="POST">
		<label>
			Username
			<input name="username" autocomplete="username" required value={form?.username ?? ''} />
		</label>
		<label>
			Password
			<input name="password" type="password" autocomplete="current-password" required />
		</label>
		<button type="submit" class="primary">Log in</button>
	</form>
</AuthCard>
