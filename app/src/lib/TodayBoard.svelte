<script lang="ts">
	import CellWait from '$lib/CellWait.svelte';
	import InfoHint from '$lib/InfoHint.svelte';
	import { ACTION_HELP } from '$lib/actionGuidance';
	import CompactActions from '$lib/CompactActions.svelte';
	import GitSummary from '$lib/GitSummary.svelte';
	import CrossChips from '$lib/CrossChips.svelte';
	import Icon from '$lib/Icon.svelte';
	import { npmPackageHref } from '$lib/npmPage';
	import IconButton from '$lib/IconButton.svelte';
	import Tooltip from '$lib/Tooltip.svelte';
	import type { CrossChip } from '$lib/crosswalk';
	import type { CascadeTarget, NeedFilter, PluginBoard, PluginRow, Project } from '$lib/dashboardTypes';
	import { lookJumpsFor, type LookJump, type PortFamily, type PortLookGroup } from '$lib/looks';

	export type TodayBadge = { text: string; tone: 'ship' | 'warn' | 'bad' | 'info'; title?: string };
	export type TodayNeedAction = { id: string; label: string; title: string; run: () => void; disabled?: boolean };

	let {
		busy,
		queueMode = false,
		statusReady,
		pluginsReady,
		needFilter = $bindable(),
		needFilterCounts,
		needBulkWrites,
		needCommitIds,
		needPublishIds,
		needPushIds,
		noFleet = false,
		demoBoard = false,
		attentionEmpty,
		filteredEmpty,
		filteredAttentionRows,
		filteredCascadeRows,
		todayBadges,
		needActions,
		rowRecoveryHint,
		cascadeFor,
		gitSummary,
		branchCue,
		onSwitchBranch,
		portLookCards = [],
		chipsFor,
		filepressBoard,
		sitesNeedingLand,
		landPendingIds,
		filepressLandIds,
		filepressSyncIds,
		sitesNeedingYou,
		siteNeedReason,
		leaseBoard,
		portFamilyCards,
		portsNeedingYou,
		onRefreshRow,
		onCommit,
		onPublish,
		onPush,
		onCascade,
		onLand,
		onSyncEngine,
		onSetTab,
		onOpenCross,
		onOpenPortsFamily,
		onOpenPortsStacks,
		onClaimLease,
		onOpenAdd,
	}: {
		busy: boolean;
		/** A batch is running, so Commit, Push, Publish, and Land add to the queue. */
		queueMode?: boolean;
		statusReady: boolean;
		pluginsReady: boolean;
		needFilter: NeedFilter;
		needFilterCounts: { all: number; publish: number; push: number; pins: number };
		needBulkWrites: boolean;
		noFleet?: boolean;
		demoBoard?: boolean;
		needCommitIds: string[];
		needPublishIds: string[];
		needPushIds: string[];
		attentionEmpty: boolean;
		filteredEmpty: boolean;
		filteredAttentionRows: Project[];
		filteredCascadeRows: CascadeTarget[];
		todayBadges: (row: Project) => TodayBadge[];
		needActions: (row: Project) => TodayNeedAction[];
		rowRecoveryHint: (row: Project) => string;
		cascadeFor: (id: string) => CascadeTarget | undefined;
		gitSummary: (row: Project) => string;
		branchCue: (row: Project) => { current: string; target?: string } | null;
		onSwitchBranch: (id: string) => void;
		portLookCards: PortLookGroup[];
		chipsFor: (id: string) => CrossChip[];
		filepressBoard: PluginBoard | null;
		sitesNeedingLand: PluginRow[];
		landPendingIds: string[];
		filepressLandIds: string[];
		filepressSyncIds: string[];
		sitesNeedingYou: PluginRow[];
		siteNeedReason: (siteId: string, cells: Record<string, string>, shipFingerprint?: string | null) => string;
		leaseBoard: PluginBoard | null;
		portFamilyCards: PortFamily[];
		portsNeedingYou: PluginRow[];
		onRefreshRow: (id: string) => void;
		onCommit: (ids: string[]) => void;
		onPublish: (ids: string[]) => void;
		onPush: (ids: string[]) => void;
		onCascade: (id: string) => void;
		onLand: (ids: string[]) => void;
		onSyncEngine: (plugin: string, ids: string[]) => void;
		onSetTab: (tab: string) => void;
		onOpenCross: (id: string, kind: 'fleet' | 'sites' | 'ports') => void;
		onOpenPortsFamily: (ids: string[]) => void;
		onOpenPortsStacks: () => void;
		onClaimLease: (leaseName: string) => void;
		onOpenAdd: () => void;
	} = $props();

	const lookFactCount = $derived(
		(portLookCards ?? []).reduce((n, card) => n + (card?.details?.length ?? 0), 0),
	);

	function lookJumps(look: PortLookGroup): LookJump[] {
		const enrolled = chipsFor(look.title).some((chip) => chip.kind === 'fleet');
		return lookJumpsFor(look.kinds ?? [], { enrolled });
	}

	function runLookJump(look: PortLookGroup, jump: LookJump): void {
		if (jump.id === 'add') {
			onOpenAdd();
			return;
		}
		if (jump.id === 'stacks') {
			onOpenPortsStacks();
			return;
		}
		if (jump.id === 'fleet') {
			onOpenCross(look.title, 'fleet');
			return;
		}
		if (jump.id === 'claim') {
			onClaimLease(look.leaseName ?? look.title);
			return;
		}
		onOpenPortsFamily(look.leaseIds);
	}
</script>

<div class="today-board">
	<section class="panel hud-frame fill today-needs">
		<div class="section-head">
			<div>
				<h2>Needs you</h2>
				<InfoHint summary="Choose the next action, then review its plan." detail={ACTION_HELP} />
				<p class="hint">
					{#if !statusReady}
						Reading fleet…
					{:else if noFleet}
						Add your projects to compare local changes with Git and npm.
					{:else}
						Choose a next action or resolve a blocker. Every write opens a plan for review.
					{/if}
				</p>
				{#if !noFleet}
				<div class="need-filters" role="group" aria-label="Needs you filter">
					{#each [
						{ id: 'all' as const, label: 'All' },
						{ id: 'publish' as const, label: 'Publish' },
						{ id: 'push' as const, label: 'Push' },
						{ id: 'pins' as const, label: 'Pins' },
					] as chip (chip.id)}
						<button
							type="button"
							class="chip"
							class:on={needFilter === chip.id}
							aria-pressed={needFilter === chip.id}
							onclick={() => (needFilter = chip.id)}
						>
							{chip.label}
							{#if statusReady}<span class="count quiet">{needFilterCounts[chip.id]}</span>{/if}
						</button>
					{/each}
				</div>
				{/if}
			</div>
			{#if noFleet && statusReady}
				<div class="group-buttons">
					<Tooltip title="Scan a folder and pick which projects to enroll. That write is the confirm.">
						<button class="btn btn-write" disabled={busy} onclick={() => onOpenAdd()}>
							<Icon icon="lucide:folder-plus" />
							Add projects
						</button>
					</Tooltip>
				</div>
			{:else if needBulkWrites}
				<div class="group-buttons">
					<CompactActions>
						{#if needCommitIds.length}
							<Tooltip title="Reads dirty files, asks Ollama for a message, then you confirm. git add + git commit. No push. While a batch is running, this adds these repos to the queue.">
								<button class="btn btn-write" disabled={queueMode ? false : busy} onclick={() => onCommit(needCommitIds)}>
									<Icon icon="lucide:git-commit-horizontal" />
									{queueMode ? 'Queue commit' : 'Commit dirty'}{needCommitIds.length ? ` (${needCommitIds.length})` : ''}
								</button>
							</Tooltip>
						{/if}
						{#if needPublishIds.length}
							<Tooltip title="Shows bump (when needed), push, and npm publish. Confirm in the modal. While a batch is running, this adds these repos to the queue.">
								<button class="btn btn-write" disabled={queueMode ? false : busy} onclick={() => onPublish(needPublishIds)}>
									<Icon icon="lucide:package-up" />
									{queueMode ? 'Queue publish' : 'Publish'}{needPublishIds.length ? ` (${needPublishIds.length})` : ''}
								</button>
							</Tooltip>
						{/if}
						{#if needPushIds.length}
							<Tooltip title="Shows which repos are ahead of origin. Confirm in the modal. Never --force. Uncommitted files stay local. While a batch is running, this adds these repos to the queue.">
								<button class="btn btn-write" disabled={queueMode ? false : busy} onclick={() => onPush(needPushIds)}>
									<Icon icon="lucide:upload" />
									{queueMode ? 'Queue push' : 'Push'}{needPushIds.length ? ` (${needPushIds.length})` : ''}
								</button>
							</Tooltip>
						{/if}

					</CompactActions>
				</div>
			{/if}
		</div>
		<div class="panel-body">
			{#if !statusReady}
				<p class="dim small"><CellWait label="Reading fleet…" showLabel /></p>
			{:else if noFleet}
				<p class="quiet-banner">
					{#if demoBoard}
						Demo board — enrollments write <code>localhelm.fleet.demo.json</code>, not your main fleet. Repo writes stay off.
					{:else}
						No fleet yet. Serve from the folder that contains your repos, then Add projects. LocalSlip and FilePress are optional later.
					{/if}
				</p>
			{:else if attentionEmpty}
				<p class="quiet-banner">
					{#if demoBoard}
						Demo board is quiet. Add or remove here does not touch your main fleet.
					{:else}
						No package or Git actions waiting. Site and port status appear alongside this list.
					{/if}
				</p>
			{:else if filteredEmpty}
				<p class="dim small">
					{#if needFilter === 'publish'}
						No releases need attention. All shows other changes and blockers.
					{:else if needFilter === 'pins'}
						No pins behind. Cascade from the published package (Write pins), not the consumer. FilePress sites still use Land / Sync engine.
					{:else}
						Nothing to push. All still shows Publish and Write pins.
					{/if}
				</p>
			{:else}
				<ul class="need-list">
					{#each filteredAttentionRows as row (row.id)}
						{@const cascadeTarget = cascadeFor(row.id)}
						{@const acts = needActions(row)}
						<li class="need-card">
							<div class="need-main">
								<div class="need-id-row">
									<IconButton
										compact
										icon="lucide:refresh-cw"
										label={`Refresh ${row.id}`}
										title="Re-read this row only."
										disabled={busy}
										onclick={() => onRefreshRow(row.id)}
									/>
									<span class="id">{row.id}</span>
								</div>
								<div class="dim small">
									{#if row.npm.name && row.npm.status !== 'none'}
										<a class="live-link" href={npmPackageHref(row.npm.name)} target="_blank" rel="noopener noreferrer">{row.npm.name}</a>
									{:else}
										{row.npm.name ?? row.path}
									{/if}
									· <GitSummary text={gitSummary(row)} cue={branchCue(row)} dirty={row.git.dirty} {busy} onswitch={() => onSwitchBranch(row.id)} />
									{#if cascadeTarget}
										· dependents {cascadeTarget.behind ? `${cascadeTarget.behind} behind` : ''}{cascadeTarget.behind && cascadeTarget.linked ? ', ' : ''}{cascadeTarget.linked ? `${cascadeTarget.linked} local link` : ''}
									{/if}
								</div>
							</div>
							<div class="need-tools">
								<div class="badges">
									{#each todayBadges(row) as badge (badge.text)}
										<Tooltip title={badge.title ?? badge.text}>
											<span class={`badge ${badge.tone}`}>{badge.text}</span>
										</Tooltip>
									{/each}
								</div>
								<div class="need-actions">
									{#each acts as act, i (act.id)}
										<Tooltip title={act.title}>
											<button
												class="btn btn-sm"
												class:btn-write={i === acts.findIndex((item) => !item.disabled)}
												disabled={busy || Boolean(act.disabled)}
												onclick={act.run}
											>
												{act.label}
											</button>
										</Tooltip>
									{/each}
								</div>
								{#if rowRecoveryHint(row)}<p class="dim small" role="note">{rowRecoveryHint(row)}</p>{/if}
							</div>
						</li>
					{/each}
					{#each filteredCascadeRows as target (target.id)}
						<li class="need-card">
							<div class="need-main">
								<div class="need-id-row">
									<span class="need-refresh-slot" aria-hidden="true"></span>
									<span class="id">{target.id}</span>
								</div>
								<div class="dim small">
									{target.npm}{target.latest ? `@${target.latest}` : ''} is published — dependents still need the pin
								</div>
							</div>
							<div class="need-tools">
								<div class="badges">
									{#if target.behind}<span class="badge warn">{target.behind} {target.behind === 1 ? 'pin behind' : 'pins behind'}</span>{/if}
									{#if target.linked}<span class="badge info">{target.linked} local link</span>{/if}
								</div>
								<div class="need-actions">
									<Tooltip title="Shows which dependents would get the new pin. Confirm in the modal to write.">
										<button class="btn btn-sm btn-write" disabled={busy} onclick={() => onCascade(target.id)}>
											{target.writable === 1 ? 'Write 1 pin' : `Write ${target.writable} pins`}
										</button>
									</Tooltip>
								</div>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</section>

	<section class="panel hud-frame fill today-looks">
		<div class="section-head">
			<div>
				<h2>Looks</h2>
				<p class="hint">
					{#if noFleet}
						Connections between your projects and local services. LocalSlip is optional.
					{:else if portLookCards.length}
						{lookFactCount} Ports fact{lookFactCount === 1 ? '' : 's'}
						{#if lookFactCount !== portLookCards.length}
							on {portLookCards.length} row{portLookCards.length === 1 ? '' : 's'}
						{/if}
						— missing recipe, split stack, or enroll vs lease. Add enrolls; Ports does not.
					{:else}
						Connections between projects, startup recipes, and port leases.
					{/if}
				</p>
			</div>
		</div>
		<div class="panel-body">
			{#if !pluginsReady}
				<p class="dim small"><CellWait label="Reading looks…" showLabel /></p>
			{:else if noFleet}
				<p class="dim small">Looks stays empty until a project is on the fleet.</p>
			{:else if !portLookCards.length}
				<p class="dim small">{leaseBoard ? 'No project or service setup items to review.' : 'Connect LocalSlip for startup recipes and port details.'}</p>
			{:else}
				<ul class="need-list">
					{#each portLookCards as look (look.id)}
						<li class="need-card">
							<div class="need-main">
								<div class="need-id-row">
									<span class="id">{look.title}</span>
									<CrossChips compact chips={chipsFor(look.title)} onOpen={(kind) => onOpenCross(look.title, kind)} />
								</div>
								<Tooltip wide title={look.details.join(' · ')}>
									<div class="look-facts">
										{#each look.details as detail (detail)}
											<div class="dim small">{detail}</div>
										{/each}
									</div>
								</Tooltip>
							</div>
							<div class="need-tools">
								<div class="need-actions">
									{#each lookJumps(look) as jump (jump.id)}
										<Tooltip title={jump.title}>
											<button
												type="button"
												class="btn btn-sm"
												class:btn-write={jump.id === 'claim'}
												onclick={() => runLookJump(look, jump)}
											>
												{jump.label}
											</button>
										</Tooltip>
									{/each}
								</div>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</section>

	<div class="today-side">
		<section class="panel hud-frame fill today-sites">
			<div class="section-head">
				<div>
					<h2>FilePress Sites</h2>
					<p class="hint">
						{#if filepressBoard && sitesNeedingLand.length}
							{sitesNeedingLand.length} of {filepressBoard.rows.length} need Land.
							{#if sitesNeedingLand.some((row) => landPendingIds.includes(row.id))}
								A failed ship stays here until it succeeds.
							{:else}
								Land updates the site engine, pushes changes, and deploys.
							{/if}
						{:else if filepressBoard}
							{filepressBoard.rows.length} sites · no pending deployment. Open FilePress to manage sites.
						{:else if !pluginsReady}
							Reading sites…
						{:else if noFleet}
							Optional. FilePress sites show up after you enroll a site project.
						{:else}
							No FilePress plugin loaded.
						{/if}
					</p>
				</div>
				<div class="group-buttons">
					<CompactActions>
						{#if filepressLandIds.length}
							<Tooltip title="Plans Land for sites whose engine is behind or whose tree changed since last Land. Confirm in the modal. While a batch is running, this adds these sites to the queue.">
								<button class="btn btn-write btn-sm" disabled={queueMode ? false : busy} onclick={() => onLand(filepressLandIds)}>
									<Icon icon="lucide:plane-landing" />
									{queueMode ? 'Queue land' : 'Land'}{filepressLandIds.length > 1 ? ` ${filepressLandIds.length}` : ''}
								</button>
							</Tooltip>
						{/if}
						{#if filepressBoard && filepressSyncIds.length}
							<Tooltip title="Shows which FilePress sites need an engine sync. Confirm in the modal to write.">
								<button
									class="btn btn-write btn-sm"
									disabled={busy}
									onclick={() => onSyncEngine(filepressBoard.plugin, filepressSyncIds)}
								>
									<Icon icon="lucide:refresh-cw" />
									Sync engine
								</button>
							</Tooltip>
						{/if}
						{#if !noFleet}
						<button type="button" class="btn btn-sm" onclick={() => onSetTab('filepress')}><Icon icon="lucide:arrow-right" /> FilePress Sites</button>
						{/if}

					</CompactActions>
				</div>
			</div>
			<div class="panel-body">
				{#if filepressBoard && sitesNeedingYou.length}
					<ul class="need-list">
						{#each sitesNeedingYou as site (site.id)}
							<li class="need-card">
								<div class="need-main">
									<div class="id">{site.id}</div>
									<div class="dim small">{siteNeedReason(site.id, site.cells, site.shipFingerprint)}</div>
								</div>
								<div class="need-tools">
									<div class="need-actions">
										<Tooltip title="Plans Sync → Push → Ship for this site. Confirm in the modal. While a batch is running, this adds the site to the queue.">
											<button class="btn btn-sm btn-write" disabled={queueMode ? false : busy} onclick={() => onLand([site.id])}>
												<Icon icon="lucide:plane-landing" />
												{queueMode ? 'Queue land' : 'Land'}
											</button>
										</Tooltip>
									</div>
								</div>
							</li>
						{/each}
					</ul>
				{:else if filepressBoard}
					<p class="dim small">Open FilePress Sites for the full board.</p>
				{:else if !pluginsReady}
					<p class="dim small"><CellWait label="Reading sites…" showLabel /></p>
				{:else if noFleet}
					<p class="dim small">Add a site project when you have one. Not required to start.</p>
				{:else}
					<p class="dim small">Enroll the filepress checkout to expose <code>localhelm.plugin.mjs</code>.</p>
				{/if}
			</div>
		</section>
		<section class="panel hud-frame fill today-ports">
			<div class="section-head">
				<div>
					<h2>Ports</h2>
					<p class="hint">
						{#if leaseBoard}
							{leaseBoard.rows.length} lease{leaseBoard.rows.length === 1 ? '' : 's'}
							{#if portFamilyCards.length}
								· {portFamilyCards.length} stack{portFamilyCards.length === 1 ? '' : 's'}
							{/if}
							{#if portsNeedingYou.length}
								· {portsNeedingYou.length} down or conflicted
							{:else}
								{#if leaseBoard.rows.length}· all listening{:else}· no leases yet{/if}
							{/if}
						{:else if !pluginsReady}
							Reading ports…
						{:else if noFleet}
							Optional. Ports show up after you enroll LocalSlip.
						{:else}
							No Ports plugin loaded.
						{/if}
					</p>
				</div>
				{#if !noFleet}
				<button type="button" class="btn btn-sm" onclick={() => onSetTab('localslip')}><Icon icon="lucide:arrow-right" /> LocalSlip Ports</button>
				{/if}
			</div>
			<div class="panel-body">
				{#if leaseBoard}
					<div class="ports-snapshot">
						{#if portFamilyCards.length}
							<div>
								<h3 class="looks-head">Stacks</h3>
								<ul class="need-list">
									{#each portFamilyCards as family (family.stem)}
										<li class="need-card">
											<div class="need-main">
												<div class="id">{family.label}</div>
												<div class="dim small">{family.bits}</div>
											</div>
											<div class="need-tools">
												<div class="need-actions">
													<Tooltip title="Opens the Stacks table. Start and Stop live on each row.">
														<button type="button" class="btn btn-sm" onclick={() => onOpenPortsStacks()}>
															Open
														</button>
													</Tooltip>
												</div>
											</div>
										</li>
									{/each}
								</ul>
							</div>
						{/if}
						{#if portsNeedingYou.length}
							<div>
								<h3 class="looks-head">Down or conflicted</h3>
								<ul class="need-list">
									{#each portsNeedingYou as row (row.id)}
										<li class="need-card">
											<div class="need-main">
												<div class="id">{row.label ?? row.id}</div>
												<div class="dim small">
													{row.cells.port ?? '—'}
													· {row.cells.listening === 'no' ? 'not listening' : row.cells.conflict === 'yes' ? 'conflict' : (row.cells.firewallLabel || row.cells.firewall)}
												</div>
											</div>
										</li>
									{/each}
								</ul>
							</div>
						{/if}
					</div>
				{:else if !pluginsReady}
					<p class="dim small"><CellWait label="Reading ports…" showLabel /></p>
				{:else if noFleet}
					<p class="dim small">Add LocalSlip when you want named ports. Not required to start.</p>
				{:else}
					<p class="dim small">Enroll the localslip checkout to expose <code>localhelm.plugin.mjs</code>.</p>
				{/if}
			</div>
		</section>
	</div>
</div>
