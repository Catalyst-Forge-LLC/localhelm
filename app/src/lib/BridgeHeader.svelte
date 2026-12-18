<script lang="ts">
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import Tooltip from './Tooltip.svelte';
	import { activitySparkCaption } from './activityDays';
	import { BRIDGE_GAUGE_C, bridgeGaugeFrac, bridgeIdleLine, bridgeIdleParts, type BridgeGauge, type HeaderNeedChip } from './fleetDisplay';
	import type { NeedFilter } from './dashboardTypes';

	let {
		busy,
		statusNote,
		error,
		staleCount = 0,
		statusReady,
		reviewCount = 0,
		pluginsReady = true,
		serveHostPort = '',
		serveNote = '',
		npmUser = null,
		fetchedAt = null,
		needChips,
		fleetCount,
		hiddenCount = 0,
		gauges,
		activityOpen,
		activityBadge = '',
		activitySpark = [],
		onRefresh,
		onPull,
		onPush,
		onToggleActivity,
		onWake,
		onLamp,
		onGauge,
		onAdd,
		onFetchRemotes,
		noFleet = false,
		demoBoard = false,
		children,
	}: {
		busy: string;
		statusNote: string;
		error: string;
		staleCount?: number;
		statusReady: boolean;
		reviewCount?: number;
		pluginsReady?: boolean;
		serveHostPort?: string;
		serveNote?: string;
		npmUser?: string | null;
		fetchedAt?: string | null;
		needChips: HeaderNeedChip[];
		fleetCount: number;
		hiddenCount?: number;
		gauges: BridgeGauge[];
		activityOpen: boolean;
		activityBadge?: string | number;
		activitySpark?: number[];
		onRefresh: () => void;
		onPull: () => void;
		onPush: () => void;
		onToggleActivity: () => void;
		onWake: () => void;
		onLamp: (filter: NeedFilter) => void;
		onGauge: (id: BridgeGauge['id']) => void;
		onAdd?: () => void;
		onFetchRemotes?: () => void;
		noFleet?: boolean;
		demoBoard?: boolean;
		children: import('svelte').Snippet;
	} = $props();

	const reading = $derived(Boolean(busy || statusNote));
	const keelText = $derived.by(() => {
		if (busy) return `Working: ${busy}…`;
		if (statusNote) return statusNote.endsWith('…') ? statusNote : `${statusNote}…`;
		if (error) return error;
		if (statusReady) {
			return bridgeIdleLine({
				fleetCount,
				hiddenCount,
				fetchedAt,
				staleCount,
				npmUser,
				noFleet,
				demo: demoBoard,
			});
		}
		return 'Reading fleet…';
	});
	const keelParts = $derived.by(() => {
		if (busy || statusNote || error || !statusReady) return null;
		return bridgeIdleParts({
			fleetCount,
			hiddenCount,
			fetchedAt,
			staleCount,
			npmUser,
			noFleet,
			demo: demoBoard,
		});
	});
	const keelKind = $derived.by(() => {
		if (busy) return 'busy';
		if (statusNote) return 'info';
		if (error) return 'err';
		return 'idle';
	});
	const sparkCaption = $derived(activitySparkCaption(activitySpark));
	const sparkMax = $derived(Math.max(1, ...activitySpark));
</script>

<header class="bridge">
	<div class="bridge-bays">
		<div class="bridge-keel status-rail" data-bridge="keel" aria-live="polite">
			<p class="line {keelKind}" class:live={reading}>
				{#if keelParts}
					{#each keelParts as part, i (part.text)}
						{#if i > 0}<span> · </span>{/if}
						{#if part.action === 'fetch-remotes' && onFetchRemotes}
							<button type="button" class="keel-fetch" onclick={onFetchRemotes}>{part.text}</button>
						{:else}
							<span>{part.text}</span>
						{/if}
					{/each}
				{:else}
					{keelText}
				{/if}
			</p>
		</div>
		<div class="bridge-ident hud-frame" data-bridge="ident">
			<div class="brand">
				<img class="mark" src="/logo.png" alt="" width="96" height="64" />
				<div class="brand-copy">
					<h1 aria-label="LocalHelm">
						<span class="name-local">local</span>
						<span class="name-helm">HELM</span>
					</h1>
					{#if serveHostPort}
						<p class="heading-line">
							{#if serveNote}
								<Tooltip title={serveNote}>
									<code class="heading-host">{serveHostPort}</code>
								</Tooltip>
							{:else}
								<code class="heading-host">{serveHostPort}</code>
							{/if}
						</p>
					{/if}
				</div>
			</div>
		</div>

		<div class="bridge-situation hud-frame" data-bridge="situation" class:held={reading && statusReady}>
			{#if needChips.length}
				<div class="lamps" role="group" aria-label="Fleet needs">
					{#each needChips as chip (chip.id)}
						<button
							type="button"
							class="lamp"
							class:hot={chip.tone === 'hot'}
							class:warm={chip.tone === 'warm'}
							class:bad={chip.tone === 'bad'}
							class:live={reading}
							aria-label="{chip.label} — open Today"
							onclick={() => onLamp(chip.need)}
						>
							<span class="lamp-dot" aria-hidden="true"></span>
							<span class="lamp-count">{chip.count}</span>
							<span class="lamp-word">{chip.word}</span>
						</button>
					{/each}
				</div>
			{:else if statusReady && noFleet}
				<button
					type="button"
					class="lamp quiet"
					aria-label="No fleet yet — add projects"
					onclick={() => onAdd?.()}
				>
					<span class="lamp-dot" aria-hidden="true"></span>
					<span class="lamp-word">No fleet</span>
				</button>
			{:else if statusReady && reviewCount > 0}
				<button type="button" class="lamp warm" aria-label="Review {reviewCount} items — open Today" onclick={() => onLamp('all')}>
					<span class="lamp-dot" aria-hidden="true"></span>
					<span class="lamp-word">Review {reviewCount}</span>
				</button>
			{:else if statusReady && error}
				<button type="button" class="lamp warm" onclick={() => onLamp('all')}><span class="lamp-dot" aria-hidden="true"></span><span class="lamp-word">Review status</span></button>
			{:else if statusReady && pluginsReady}
				<button
					type="button"
					class="lamp quiet"
					aria-label="All quiet — open Today"
					onclick={() => onLamp('all')}
				>
					<span class="lamp-dot" aria-hidden="true"></span>
					<span class="lamp-word">All quiet</span>
				</button>
			{:else}
				<p class="reading">Reading…</p>
			{/if}
		</div>

		<div class="bridge-scope hud-frame" data-bridge="scope" role="group" aria-label="Fleet, sites, and slips">
			{#each gauges as gauge (gauge.id)}
				{@const frac = bridgeGaugeFrac(gauge.count, gauge.need)}
				{@const filled = BRIDGE_GAUGE_C * frac}
				<Tooltip title="{gauge.count} {gauge.label.toLowerCase()}{gauge.need ? ` · ${gauge.need} need you` : ''}">
				<button
					type="button"
					class="gauge"
					class:hot={gauge.need > 0}
					aria-label="{gauge.count} {gauge.label}{gauge.need ? `, ${gauge.need} need you` : ''} — open {gauge.label}"
					onclick={() => onGauge(gauge.id)}
				>
					<svg class="dial" viewBox="0 0 36 36" aria-hidden="true">
						<circle class="dial-track" cx="18" cy="18" r="14" />
						<circle
							class="dial-arc"
							cx="18"
							cy="18"
							r="14"
							stroke-dasharray="{filled} {BRIDGE_GAUGE_C}"
						/>
					</svg>
					<span class="gauge-count">{gauge.count}</span>
					<span class="gauge-word">{gauge.label}</span>
				</button>
				</Tooltip>
			{/each}
		</div>

		<div class="bridge-conn hud-frame" data-bridge="conn">
			<div class="actions">
				<div class="conn-desk">
					<Tooltip title="Re-read every enrolled project, plus Sites and Ports. For one row, use the refresh icon on that row.">
						<button class="btn btn-sounding" disabled={Boolean(busy)} onclick={onRefresh}>
							<Icon icon="lucide:refresh-cw" />
							Refresh
						</button>
					</Tooltip>
					<Tooltip title="Shows which clean, behind repos would fast-forward. Confirm in the modal to pull.">
						<button class="btn btn-write" disabled={Boolean(busy) || demoBoard} onclick={onPull}>
							<Icon icon="lucide:git-pull-request" />
							Pull
						</button>
					</Tooltip>
					<Tooltip title="Shows which repos are ahead of origin. Confirm in the modal. Never --force. Uncommitted files stay local.">
						<button class="btn btn-write" disabled={Boolean(busy) || demoBoard} onclick={onPush}>
							<Icon icon="lucide:upload" />
							Push
						</button>
					</Tooltip>
					<span class="conn-log">
						<IconButton
							icon="lucide:scroll-text"
							label={activityOpen ? 'Close activity log' : 'Open activity log'}
							title="Activity — every plan and write"
							pressed={activityOpen}
							hot={activityBadge === 'new'}
							badge={activityBadge}
							onclick={onToggleActivity}
						/>
					</span>
				</div>
				{@render children()}
			</div>
			<Tooltip title="Opens Activity. Each bar is a day’s writes.">
				<button type="button" class="conn-wake" onclick={onWake} aria-label={sparkCaption}>
					<svg class="spark" viewBox="0 0 112 18" aria-hidden="true">
						{#each activitySpark as n, i (`s${i}`)}
							{@const h = Math.max(n ? 3 : 1.25, (n / sparkMax) * 16)}
							<rect
								x={i * 8}
								y={18 - h}
								width="5.2"
								height={h}
								class:lit={n > 0}
								class:today={i === activitySpark.length - 1 && n > 0}
							/>
						{/each}
					</svg>
					<span class="conn-caption">{sparkCaption}</span>
				</button>
			</Tooltip>
		</div>
	</div>
</header>
