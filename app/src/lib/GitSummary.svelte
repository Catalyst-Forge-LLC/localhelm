<script lang="ts">
	let {
		text,
		cue = null,
		dirty = false,
		busy = false,
		onswitch,
	}: {
		text: string;
		cue?: { current: string; target?: string } | null;
		dirty?: boolean;
		busy?: boolean;
		onswitch?: () => void;
	} = $props();

	const rest = $derived.by(() => {
		if (!cue) return text;
		if (text.startsWith(cue.current)) return text.slice(cue.current.length).replace(/^ · /, '');
		return text;
	});
</script>

<span class="git-summary">
	{#if cue}
		<span class="branch-off">{cue.current}</span>{#if rest}<span> · {rest}</span>{/if}
		{#if cue.target && dirty}
			<span class="branch-wait">Commit or stash, then switch to {cue.target}</span>
		{:else if cue.target}
			<button
				type="button"
				class="branch-switch"
				disabled={busy}
				title={`Check out ${cue.target}. Leaves ${cue.current} in place. Does not merge or discard commits.`}
				onclick={onswitch}
			>
				Switch to {cue.target}
			</button>
		{/if}
	{:else}
		{text}
	{/if}
</span>

<style>
	.git-summary {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.28rem;
		white-space: normal;
	}

	.branch-off {
		color: var(--gold-soft, #fcd34d);
		font-weight: 650;
	}

	.branch-switch {
		margin-left: 0.45rem;
		padding: 0.05rem 0.4rem;
		border: 1px solid color-mix(in srgb, var(--gold-soft, #fcd34d) 55%, transparent);
		border-radius: 0.35rem;
		background: transparent;
		color: var(--gold-soft, #fcd34d);
		font: inherit;
		cursor: pointer;
	}

	.branch-switch:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.branch-wait {
		margin-left: 0.45rem;
		color: var(--gold-soft, #fcd34d);
	}
</style>
