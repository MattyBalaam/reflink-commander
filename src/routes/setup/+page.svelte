<script lang="ts">
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<AuthCard title="Set up login" error={form?.error}>
	<form method="POST">
		<label>
			Setup code
			<span class="hint">Printed in the container logs (Dockhand → container → Logs). It changes on every restart.</span>
			<input name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required />
		</label>
		<label>
			Username
			<input name="username" autocomplete="username" required value={form?.username ?? ''} />
		</label>
		<label>
			Password
			<span class="hint">At least {data.minPassword} characters.</span>
			<input name="password" type="password" autocomplete="new-password" minlength={data.minPassword} required />
		</label>
		<label>
			Confirm password
			<input name="confirm" type="password" autocomplete="new-password" minlength={data.minPassword} required />
		</label>
		<button type="submit" class="primary">Create login</button>
	</form>
</AuthCard>
