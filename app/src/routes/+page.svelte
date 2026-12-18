<script lang="ts">
	import {
		enqueue,
		failedConfirmSubjects,
		holdLine,
		intentLabel,
		takeNext,
		type ActionIntent,
		type QueueKind,
	} from '../../../src/lib/actionQueue.js';
	import { isMissingPagesProject } from '../../../src/lib/pagesProjectTypes.js';
	import { onMount, tick } from 'svelte';
	import { afterNavigate, replaceState } from '$app/navigation';
	import ConfirmModal from '$lib/ConfirmModal.svelte';
	import ActionHistory from '$lib/ActionHistory.svelte';
	import FleetActions from '$lib/FleetActions.svelte';
	import { ActivityQueue, activityQueueKey } from '../../../src/lib/activityQueue.js';
	import type { ActivityEntry, ActivitySnapshot } from '../../../src/lib/activity.js';
	import { PluginReads, type PluginSnapshot, type PluginReadState } from '../../../src/lib/pluginReads.js';
	import FeatureLabelDialog from '$lib/FeatureLabelDialog.svelte';
	import { featureLabelModel, labelQueuePlace, labelTickSeed, type FeatureLabelModel } from '$lib/featureLabel';
	import TodayBoard from '$lib/TodayBoard.svelte';
	import { readProgressResponse } from '$lib/progressResponse';
	import { StatusReads } from '$lib/statusReads';
	import { JobJournal, jobStorageKey, jobRequest, jobAcknowledgement, unresolvedJob, type DurableJob } from '../../../src/lib/jobJournal.js';
	import { ACTION_HELP, publishRecoveryHint, pushRecoveryHint } from '$lib/actionGuidance';
	import BridgeHeader from '$lib/BridgeHeader.svelte';
	import '$lib/dashboard.css';
	import AddProjectsModal from '$lib/AddProjectsModal.svelte';
	import CellWait from '$lib/CellWait.svelte';
	import GitSummary from '$lib/GitSummary.svelte';
	import CrossChips from '$lib/CrossChips.svelte';
	import Icon from '$lib/Icon.svelte';
	import IconButton from '$lib/IconButton.svelte';
	import InfoHint from '$lib/InfoHint.svelte';
	import ActivityDayNav from '$lib/ActivityDayNav.svelte';
	import Tooltip from '$lib/Tooltip.svelte';
	import { activityDayGroups, activityDayKey, activitySparkSeries } from '$lib/activityDays';
	import { tip } from '$lib/helmTippy';
	import { archiveHidesId } from '$lib/archiveVis';
	import { localOnlyCoversId } from '$lib/localOnlyVis';
	import OverflowMenu from '$lib/OverflowMenu.svelte';
	import SelectionGroups from '$lib/SelectionGroups.svelte';
	import { matchingGroupIds, type SelectionGroup } from '$lib/groupSelect';
	import { activityLinkedIds } from '$lib/activityLinks';
	import { crosswalkChips } from '$lib/crosswalk';
	import { formatPluginPlanLines, pluginPlanLineKeys } from '$lib/pluginPlan';
	import { formatBrief } from '$lib/briefFormat';
	import { familyMemberNames } from '$lib/family';
	import { groupPortLooks, portFamilies, portLooks, type PortFamily } from '$lib/looks';
	import { isNestedSitePath } from '$lib/scanPaths';
	import {
		GIT_TRUST_HINT,
		gitStatusBadge,
		canCommit,
		canPublish,
		canShip,
		globalWriteLabel,
		needsGlobal,
		commitCountLabel,
		fleetWriteIds,
		fleetWriteLabel,
		gitSummaryLabel,
		gitBranchCue,
		behindPinPublisherIds,
		nextCutVersion,
		plainGitError,
		whyNotPublish,
		whyNotPush,
		writableCascadeCount,
		type FleetWriteId,
	} from '$lib/writeGate';
	import { bulkProgressLabel } from '$lib/bulkProgress';
	import { plainFetchError } from '$lib/fetchError';
	import { isJobCancelled } from '$lib/jobCancel';
	import { joinBatchFailures, runNamedBatch } from '$lib/batchApply';
	import { createDashboardWrites, planOpts, planningHint } from '$lib/dashboardWrites';
	import {
		clearPublishBatch,
		loadPublishBatch,
		savePublishBatch,
	} from '$lib/publishBatch';
	import { clearLandBatch, loadLandBatch, persistLandSnap } from '$lib/landBatch';
	import {
		confirmHasSubject,
		confirmSubjectFailed,
		emptyConfirmPhases,
		markConfirmSubject,
		type ConfirmPhase,
	} from '$lib/confirmProgress';
	import { applyWritePatches, digestFromProjects, writeReloadBusy, writeReloadPlan, type WritePatch, type WriteReloadMode } from '$lib/inventoryPatch';
	import { bridgeServeHeading, fetchFailureSummary, fleetProjectMeta, fleetVersionLabel, fleetVersionNote, headerNeedChips, type BridgeGauge } from '$lib/fleetDisplay';
	import { packagePrivacyHint } from '../../../src/lib/packagePrivacyDisplay.js';
	import { npmPackageHref } from '$lib/npmPage';
	import { formatActivityAt } from '$lib/formatTime';
	import PortFilterBar from '$lib/PortFilterBar.svelte';
	import { portCellValue, portTableColumns } from '$lib/portDisplay';
	import { rowMatchesPortFilters, type PortBoardFilters } from '$lib/portFilters';
	import HelmMenu from '$lib/HelmMenu.svelte';
	import { pluginCellLinks, pluginListPreview, pluginRowNote, pluginRowOpenHref, siteCellValue, siteLandReason, siteLocalHref, siteNeedsEngineSync, siteNeedsLand, sitePluginJobVisible, siteSyncLabel, siteTableColumns } from '$lib/siteDisplay';
	import {
		canonicalizeTab,
		isCoreTab,
		isPortsPluginTab,
		parseDashboardTab,
		pluginTabCount,
		pluginTabIcon,
		pluginTabMetas,
		type PluginTabMeta,
	} from '$lib/dashboardTabs';
	import {
		idsToSelection,
		parseListParam,
		selectionToIds,
		serializeListParam,
	} from '$lib/urlListParam';
	import type {
		BumpKind,
		CascadeTarget,
		Inventory,
		LogEntry,
		NeedFilter,
		Pin,
		PluginBoard,
		PortPane,
		Project,
		PublishRow,
		RosterRow,
		ScanListRow,
	} from '$lib/dashboardTypes';

	let inventory = $state<Inventory | null>(null);
	let tab = $state('today');
	let fleetLayout = $state<'list' | 'cards'>('list');
	let portPane = $state<PortPane>('leases');
	let needFilter = $state<NeedFilter>('all');
	let activityOpen = $state(false);
	let activityUnseen = $state(false);
	let urlSyncReady = $state(false);
	let demoBoard = $state(false);
	let cwd = $state('');
	let host = $state<string | null>(null);
	let port = $state<string | null>(null);
	let portSource = $state<string | null>(null);
	let fetchedAt = $state<string | null>(null);

	let scanRoot = $state('.');
	let candidates = $state<ScanListRow[]>([]);
	let addOpen = $state(false);
	let selectedScan = $state<Record<string, boolean>>({});
	type SiteScanRow = {
		name: string;
		path: string;
		absPath: string;
		kind?: string;
		enrolled?: boolean;
		url?: string | null;
	};
	let addSitesOpen = $state(false);
	let siteScanRoot = $state('');
	let siteCandidates = $state<SiteScanRow[]>([]);
	let selectedSiteScan = $state<Record<string, boolean>>({});
	let addFactsOpen = $state(false);
	let factsScanRoot = $state('');
	let factsCandidates = $state<SiteScanRow[]>([]);
	let selectedFactsScan = $state<Record<string, boolean>>({});
	let selectedIds = $state<Record<string, boolean>>({});
	let selectedSites = $state<Record<string, boolean>>({});
	let selectedPorts = $state<Record<string, boolean>>({});
	let leaseFilters = $state<PortBoardFilters>({});
	let observedFilters = $state<PortBoardFilters>({});
	let bumpKind = $state<Record<string, BumpKind>>({});

	type PluginCatalogItem = PluginTabMeta & { source?: string; enabled: boolean };
	type PluginFault = { source: string; message: string; plugin?: string };
	const pluginReads = new PluginReads();
	let pluginStates = $state<Record<string, PluginReadState>>({});
	let pluginReading = $state(false);
	let pluginBoards = $state<PluginBoard[]>([]);
	let pluginMetas = $state<PluginCatalogItem[]>([]);
	let pluginFaults = $state<PluginFault[]>([]);
	const pluginFaultNote = $derived(pluginFaults.map((fault) => fault.message).filter(Boolean).join(' · '));
	let publishOtp = $state('');
	let npmUser = $state<string | null>(null);
	let publishAuthHint = $state('');
	let confirmOpen = $state(false);
	let confirmCloseLabel = $state('Close');
	let activityError = $state('');
	let activityBufferError = $state('');
	let activityQueue: ActivityQueue | null = null;
	let activityEpoch = 0;
	let activityRead = 0;
	let activityDurable = true;
	let activityPending = $state(0);
	let activityBlocked = $state(false);
	let activityClearing = $state(false);
	const activityFlushes = new Map<string, Promise<void>>();
	let jobs = $state<DurableJob[]>([]);
	let jobsOpen = $state(false);
	let sessionResultAvailable = $state(false);
	let jobStorageError = $state('');
	let journal: JobJournal | null = null;
	let activeJob: string | null = null;
	let pendingJob: { title: string; ids: string[]; operation?: import('../../../src/lib/jobJournal.js').JobOperation } | null = null;
	let confirmRecovery: import('../../../src/lib/jobJournal.js').JobOperation | undefined;
	let confirmVersionKinds = $state<string[]>([]);
	const unfinishedJobs = $derived(jobs.filter(unresolvedJob).length);
	let labelOpen = $state(false);
	let labelModel = $state<FeatureLabelModel | null>(null);
	let labelTicked = $state<string[]>([]);
	let labelError = $state('');
	let labelQueue = $state<string[]>([]);
	let labelWasOpen = false;

	$effect(() => {
		if (labelWasOpen && !labelOpen && labelQueue.length) labelQueue = [];
		labelWasOpen = labelOpen;
	});
	let confirmTitle = $state('');
	let confirmHint = $state('');
	let confirmLabel = $state('Confirm');
	let confirmVariant = $state<'write' | 'danger'>('write');
	let confirmItems = $state<string[]>([]);
	let confirmItemKeys = $state<string[]>([]);
	let confirmPhases = $state<ConfirmPhase[]>([]);
	let confirmItemKinds = $state<('commit' | 'file' | 'link' | undefined)[]>([]);
	let confirmCanApply = $state(true);
	let confirmShowOtp = $state(false);
	let confirmMessages = $state<Record<string, string>>({});
	let confirmDiffs = $state<Record<string, string>>({});
	let confirmDraftHint = $state('');
	let confirmDrafting = $state<string[]>([]);
	let confirmDraftNotes = $state<Record<string, string>>({});
	let confirmDraftIds = $state<string[]>([]);
	let confirmMessageTouched = $state<Record<string, boolean>>({});
	let confirmWriteIds = $state<string[]>([]);
	let confirmExcluded = $state<string[]>([]);
	let confirmItemLabels = $state<string[]>([]);
	let confirmSeedExcluded = $state<string[]>([]);
	let confirmRun = $state<((includedIds: string[]) => void) | null>(null);
	let confirmAltLabel = $state('');
	let confirmExtraLabel = $state('');
	let confirmExtraHint = $state('');
	let confirmExtraOn = $state(false);
	let confirmAlt = $state<((includedIds: string[]) => void) | null>(null);
	let confirmOnCancel = $state<(() => void) | null>(null);
	let jobCancel = $state(false);
	let jobCanStop = $state(false);
	let jobStopped = $state(false);
	let lastPublishPlan: PublishRow[] = [];
	let statusReady = $state(false);
	let rosterReady = $state(false);
	let pluginsReady = $state(false);
	let roster = $state<RosterRow[]>([]);
	let manifestPath = $state('');
	let archivedIds = $state<string[]>([]);
	let showArchived = $state(false);
	let localOnlyIds = $state<string[]>([]);
	let selectionGroups = $state<SelectionGroup[]>([]);
	let showLocalOnly = $state(false);
	let showParked = $state(false);
	let briefCopied = $state(false);
	let copiedKey = $state('');

	let entries = $state<LogEntry[]>([]);
	let activityDay = $state('');
	let activityLogEl = $state<HTMLElement | null>(null);
	const activityDays = $derived(activityDayGroups(entries));
	const activitySpark = $derived(activitySparkSeries(entries));

	$effect(() => {
		if (!activityDays.some((day) => day.key === activityDay)) {
			activityDay = activityDays[0]?.key ?? '';
		}
	});
	let busy = $state('');
	let runDepth = 0;
	let queueSeq = 0;
	let queueAdvancing = false;
	let actionQueue = $state<ActionIntent[]>([]);
	let queueBlocked = $state<string[]>([]);
	let queueHold = $state('');
	let statusNote = $state('');
	/** Latest fleet read. An older read must not clear a newer progress line. */
	const statusReads = new StatusReads();
	let quietReads = 0;
	let error = $state('');
	let landPendingIds = $state<string[]>([]);
	let landPendingReasons = $state<Record<string, string>>({});
	let landShipFingerprints = $state<Record<string, string>>({});

	const enrolledIds = $derived(new Set((inventory ? inventory.projects : roster).map((p) => p.id)));
	const fleetRowIds = $derived((inventory ? inventory.projects : roster).map((row) => row.id));
	const archivedSet = $derived(new Set(archivedIds));
	const localOnlySet = $derived(new Set(localOnlyIds));
	const visibleProjects = $derived(
		(inventory ? inventory.projects : roster.map(shellProject))
			.filter((row) => showArchived || !archivedSet.has(row.id))
			.filter((row) => !showLocalOnly || localOnlyCoversId(row.id, localOnlySet))
			.toSorted((a, b) => a.id.localeCompare(b.id, undefined, { sensitivity: 'base' })),
	);
	const scanCandidates = $derived(
		candidates
			.filter((row) => !enrolledIds.has(row.id) && !isNestedSitePath(row.path))
			.toSorted((a, b) =>
				a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true }),
			),
	);
	const checkedScan = $derived(
		Object.entries(selectedScan)
			.filter(([, on]) => on)
			.map(([p]) => p),
	);
	const siteScanFresh = $derived(siteCandidates.filter((row) => !row.enrolled));
	const checkedSiteScan = $derived(
		siteScanFresh.filter((row) => selectedSiteScan[row.absPath]).map((row) => row.absPath),
	);
	const factsScanFresh = $derived(factsCandidates.filter((row) => !row.enrolled));
	const checkedFactsScan = $derived(
		factsScanFresh.filter((row) => selectedFactsScan[row.absPath]).map((row) => row.absPath),
	);
	const checkedIds = $derived(
		Object.entries(selectedIds)
			.filter(([, on]) => on)
			.map(([id]) => id),
	);
	const staleRemoteCount = $derived(
		(inventory?.projects ?? []).filter((p) => p.git.repo && Boolean(p.git.fetchError)).length,
	);
	const hiddenCount = $derived.by(() => {
		const rows = inventory?.projects;
		if (!rows) return archivedIds.length;
		return archivedIds.filter((id) => rows.some((row) => row.id === id)).length;
	});
	const fleetCount = $derived(
		inventory ? Math.max(0, inventory.digest.projects - hiddenCount) : 0,
	);
	const serveHeading = $derived(bridgeServeHeading({ host, port, portSource }));
	const serveLine = $derived.by(() => {
		if (!port) return '';
		const where =
			host && host !== '0.0.0.0' && host !== '::'
				? `serving ${host}:${port}`
				: `serving :${port} on all interfaces`;
		const lease =
			portSource === 'localslip'
				? ' (port leased from LocalSlip)'
				: portSource === 'flag'
					? ' (--port)'
					: '';
		return `${where}${lease}`;
	});
	const cascadeTargets = $derived.by((): CascadeTarget[] => {
		const projects = inventory?.projects ?? [];
		return projects
			.map((pub) => {
				const pins = projects.flatMap((other) => other.pins.filter((pin) => pin.targetId === pub.id));
				const behind = pins.filter((pin) => pin.kind === 'registry' && pin.onLatest === false).length;
				const linked = pins.filter((pin) => pin.kind === 'link' || pin.kind === 'file').length;
				return {
					id: pub.id,
					npm: pub.npm.name ?? pub.id,
					latest: pub.npm.latest ?? '',
					behind,
					linked,
					writable: writableCascadeCount(pub.id, projects),
				};
			})
			.filter((row) => row.behind > 0 || row.linked > 0);
	});
	const attentionRows = $derived(visibleProjects.filter((row) => rowNeedsYou(row)));
	const pluginTabs = $derived(pluginTabMetas(pluginMetas, pluginBoards));
	const siteBoards = $derived(pluginBoards.filter((board) => board.plugin === canonicalizeTab(tab) && !isPortsPluginTab(tab)));
	const portBoards = $derived(pluginBoards.filter((board) => board.plugin === 'localslip' || board.tab === 'ports'));
	const filepressBoard = $derived(pluginBoards.find((board) => board.plugin === 'filepress') ?? null);
	const landPendingSet = $derived(new Set(landPendingIds));
	const visibleSiteRows = $derived(
		(filepressBoard?.rows ?? []).filter((row) => showArchived || !archiveHidesId(row.id, archivedSet)),
	);
	const sitesNeedingSync = $derived(visibleSiteRows.filter((row) => siteNeedsEngineSync(row.cells)));
	const sitesNeedingLand = $derived(
		visibleSiteRows.filter(
			(row) =>
				inShipQueue(row.id) &&
				siteNeedsLand(row, landShipFingerprints[row.id], landPendingSet.has(row.id)),
		),
	);
	const sitesNeedingYou = $derived(sitesNeedingLand);
	const leaseBoardAll = $derived(portBoards.find((board) => board.title === 'Leases') ?? portBoards[0] ?? null);
	const parkedLeaseCount = $derived((leaseBoardAll?.rows ?? []).filter((row) => row.cells.parked === 'yes').length);
	const leaseBoard = $derived(
		leaseBoardAll
			? {
					...leaseBoardAll,
					rows: leaseBoardAll.rows.filter((row) => showParked || row.cells.parked !== 'yes'),
				}
			: null,
	);
	const observedBoard = $derived(portBoards.find((board) => board.title === 'Observed') ?? null);
	const visiblePortBoard = $derived(portPane === 'observed' ? observedBoard : leaseBoard);
	const leaseViewRows = $derived(
		(leaseBoard?.rows ?? []).filter((row) => rowMatchesPortFilters(row.cells, leaseFilters, 'leases')),
	);
	const observedViewRows = $derived(
		(observedBoard?.rows ?? []).filter((row) => rowMatchesPortFilters(row.cells, observedFilters, 'observed')),
	);
	const portsNeedingYou = $derived((leaseBoard?.rows ?? []).filter((row) => portNeedsYou(row.cells)));
	const siteCount = $derived(visibleSiteRows.length);
	const slipCount = $derived(leaseBoardAll?.rows.length ?? 0);
	const portFamilyCards = $derived(
		portFamilies({
			fleetIds: visibleProjects.map((row) => row.id),
			leaseRows: leaseBoard?.rows ?? [],
		}),
	);
	const cascadeOnlyRows = $derived(
		cascadeTargets.filter(
			(target) =>
				target.writable > 0 &&
				!attentionRows.some((row) => row.id === target.id) &&
				(showArchived || !archivedSet.has(target.id)),
		),
	);
	const filteredAttentionRows = $derived(attentionRows.filter((row) => rowHasNeed(row, needFilter)));
	const filteredCascadeRows = $derived(
		needFilter === 'all' || needFilter === 'pins' ? cascadeOnlyRows : [],
	);
	const needFilterCounts = $derived({
		all: attentionRows.length + cascadeOnlyRows.length,
		publish: attentionRows.filter((row) => rowHasNeed(row, 'publish')).length,
		push: attentionRows.filter((row) => rowHasNeed(row, 'push')).length,
		pins:
			attentionRows.filter((row) => row.cascadeBehind > 0).length + cascadeOnlyRows.length,
	});
	const filepressSyncIds = $derived(sitesNeedingSync.map((row) => row.id));
	const filepressLandIds = $derived(sitesNeedingLand.map((row) => row.id));
	const checkedPublishIds = $derived(checkedIds.filter((id) => {
		const row = inventory?.projects.find((p) => p.id === id);
		return row ? !whyNotPublish(row) && inShipQueue(id) : false;
	}));
	const checkedPushIds = $derived(checkedIds.filter((id) => {
		const row = inventory?.projects.find((p) => p.id === id);
		return row ? !whyNotPush(row.git) : false;
	}));
	const checkedCommitIds = $derived(checkedIds.filter((id) => {
		const row = inventory?.projects.find((p) => p.id === id);
		return row ? canCommit(row) : false;
	}));
	const checkedShipIds = $derived(checkedIds.filter((id) => {
		const row = inventory?.projects.find((p) => p.id === id);
		return row ? canShip(row) && inShipQueue(id) : false;
	}));
	const checkedGlobalIds = $derived(checkedIds.filter((id) => {
		const row = inventory?.projects.find((p) => p.id === id);
		return row ? needsGlobal(row) : false;
	}));
	const needPublishIds = $derived(
		visibleProjects.filter((row) => canPublish(row) && inShipQueue(row.id)).map((row) => row.id),
	);
	const needCommitIds = $derived(visibleProjects.filter((row) => canCommit(row)).map((row) => row.id));
	const needPushIds = $derived(visibleProjects.filter((row) => canPush(row)).map((row) => row.id));
	const needBulkWrites = $derived(
		!demoBoard && needCommitIds.length + needPublishIds.length + needPushIds.length > 0,
	);
	const noFleet = $derived(statusReady && (!inventory || inventory.projects.length === 0));
	const gitErrorCount = $derived(visibleProjects.filter((row) => Boolean(row.git.error)).length);
	const needChips = $derived(
		inventory
			? headerNeedChips({
					publish: needPublishIds.length,
					push: needPushIds.length,
					pins: needFilterCounts.pins,
					dirty: needCommitIds.length,
					missing: inventory.digest.missing,
					npmErrors: inventory.digest.npmErrors,
					gitErrors: gitErrorCount,
				})
			: [],
	);
	const fleetNeed = $derived(
		needPublishIds.length +
			needPushIds.length +
			needCommitIds.length +
			needFilterCounts.pins +
			(inventory?.digest.missing ?? 0) +
			gitErrorCount,
	);
	const bridgeGauges = $derived.by((): BridgeGauge[] => [
		{ id: 'fleet', label: 'Fleet', count: fleetCount, need: fleetNeed },
		{ id: 'sites', label: 'Sites', count: siteCount, need: sitesNeedingYou.length },
		{ id: 'slips', label: 'Slips', count: slipCount, need: portsNeedingYou.length },
	]);
	const fleetIds = $derived(visibleProjects.map((row) => row.id));
	const siteIds = $derived(visibleSiteRows.map((row) => row.id));
	const leaseIds = $derived((leaseBoardAll?.rows ?? []).map((row) => row.id));
	const portLookCards = $derived(
		groupPortLooks(
			portLooks({
				fleetIds,
				siteIds,
				leaseRows: leaseBoard?.rows ?? [],
				claimedIds: leaseIds,
			}),
		),
	);
	const knownIds = $derived([...new Set([...fleetIds, ...siteIds, ...leaseIds])]);
	const todayCount = $derived(
		attentionRows.length +
			cascadeOnlyRows.length +
			sitesNeedingYou.length +
			portsNeedingYou.length +
			portLookCards.length,
	);
	const quietSiteIds = $derived(
		(leaseBoard?.rows ?? [])
			.filter((row) => row.id.endsWith('-site') && row.cells.listening === 'yes')
			.map((row) => row.id),
	);
	const guessRecipeIds = $derived(
		(leaseBoard?.rows ?? []).filter((row) => !row.cells.recipe || row.cells.recipe === '—').map((row) => row.id),
	);
	const fleetAllChecked = $derived(fleetIds.length > 0 && fleetIds.every((id) => selectedIds[id]));
	const fleetSomeChecked = $derived(checkedIds.length > 0 && !fleetAllChecked);
	const checkedSiteIdList = $derived(selectionToIds(selectedSites));
	const checkedPortIdList = $derived(selectionToIds(selectedPorts));

	function persistNpmUser(value: string): void {
		try {
			sessionStorage.setItem('localhelm.npmUser', value);
		} catch {
			/* ignore quota / private mode */
		}
	}

	function parseTab(raw: string | null): string | null {
		return parseDashboardTab(raw);
	}

	function parsePortPane(raw: string | null): PortPane | null {
		if (raw === 'leases' || raw === 'stacks' || raw === 'observed') return raw;
		return null;
	}

	function parseNeedFilter(raw: string | null): NeedFilter | null {
		if (raw === 'cut') return 'publish';
		if (raw === 'all' || raw === 'publish' || raw === 'push' || raw === 'pins') return raw;
		return null;
	}

	function rowHasNeed(row: Project, filter: NeedFilter): boolean {
		if (filter === 'all') return true;
		if (filter === 'publish') return (row.unpublishedAhead || canPublish(row)) && inShipQueue(row.id);
		if (filter === 'pins') return row.cascadeBehind > 0;
		return canPush(row);
	}

	function setTab(next: string): void {
		tab = canonicalizeTab(next);
	}

	function setPortPane(next: PortPane): void {
		portPane = next;
	}

	function setActivityOpen(next: boolean): void {
		activityOpen = next;
		if (next) {
			activityUnseen = false;
			if (!activityDays.some((day) => day.key === activityDay)) {
				activityDay = activityDays[0]?.key ?? '';
			}
		}
	}

	function jumpActivityDay(key: string): void {
		activityDay = key;
		const row = activityLogEl?.querySelector(`[data-activity-day="${CSS.escape(key)}"]`);
		row?.scrollIntoView({ block: 'start' });
	}

	function restoreUrlState(params: URLSearchParams): void {
		const tabParam = parseTab(params.get('tab'));
		if (tabParam) tab = tabParam;
		else {
			try {
				const saved = sessionStorage.getItem('localhelm.tab');
				const fromSession = parseTab(saved);
				if (fromSession) tab = fromSession;
				sessionStorage.removeItem('localhelm.tab');
			} catch {
				/* ignore */
			}
		}

		const portsParam = parsePortPane(params.get('ports'));
		if (portsParam) portPane = portsParam;
		else {
			try {
				const saved = sessionStorage.getItem('localhelm.portPane');
				const fromSession = parsePortPane(saved);
				if (fromSession) portPane = fromSession;
				sessionStorage.removeItem('localhelm.portPane');
			} catch {
				/* ignore */
			}
		}

		if (params.has('activity')) {
			activityOpen = params.get('activity') === '1';
		} else {
			try {
				activityOpen = sessionStorage.getItem('localhelm.activity') === '1';
				sessionStorage.removeItem('localhelm.activity');
			} catch {
				/* ignore */
			}
		}

		const fleetParam = params.get('fleet');
		if (fleetParam !== null) selectedIds = idsToSelection(parseListParam(fleetParam));
		const sitesParam = params.get('sites');
		if (sitesParam !== null) selectedSites = idsToSelection(parseListParam(sitesParam));
		const leasesParam = params.get('leases');
		if (leasesParam !== null) selectedPorts = idsToSelection(parseListParam(leasesParam));
		const needParam = parseNeedFilter(params.get('need'));
		if (needParam) needFilter = needParam;
		let fromSession = false;
		try {
			fromSession = sessionStorage.getItem('localhelm.demo') === '1';
		} catch {
			/* ignore */
		}
		demoBoard = params.get('demo') === '1' || fromSession;
	}

	$effect(() => {
		if (!urlSyncReady) return;
		const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
		if (tab === 'today') params.delete('tab');
		else params.set('tab', canonicalizeTab(tab));
		if (portPane === 'leases') params.delete('ports');
		else params.set('ports', portPane);
		if (activityOpen) params.set('activity', '1');
		else params.delete('activity');

		const fleetCsv = serializeListParam(selectionToIds(selectedIds));
		if (fleetCsv) params.set('fleet', fleetCsv);
		else params.delete('fleet');

		const sitesCsv = serializeListParam(checkedSiteIdList);
		if (sitesCsv) params.set('sites', sitesCsv);
		else params.delete('sites');

		const leasesCsv = serializeListParam(checkedPortIdList);
		if (leasesCsv) params.set('leases', leasesCsv);
		else params.delete('leases');

		if (needFilter === 'all') params.delete('need');
		else params.set('need', needFilter);
		if (demoBoard) params.set('demo', '1');
		else params.delete('demo');

		const next = params.toString();
		const current = typeof window !== 'undefined' ? window.location.search.slice(1) : '';
		if (next !== current) {
			replaceState(next ? `?${next}` : window.location.pathname, {});
		}
	});

	function inShipQueue(id: string): boolean {
		return !localOnlyCoversId(id, localOnlySet);
	}

	function rowNeedsYou(row: Project): boolean {
		if (row.pending) return false;
		const skipShip = !inShipQueue(row.id);
		const writeList = writesFor(row);
		const badgeList = badges(row).filter((badge) => {
			if (badge.text === 'nothing to do') return false;
			if (skipShip && (badge.text.includes('unpublished') || badge.text.includes('never published'))) return false;
			return true;
		});
		return badgeList.length > 0 || writeList.length > 0;
	}

	function siteNeedReason(siteId: string, cells: Record<string, string>, shipFingerprint?: string | null): string {
		return siteLandReason(
			{ cells, shipFingerprint },
			landShipFingerprints[siteId],
			landPendingReasons[siteId],
		);
	}

	function portNeedsYou(cells: Record<string, string>): boolean {
		return cells.listening === 'no' || cells.conflict === 'yes' || cells.firewall === 'needs-elevation';
	}


	function canPush(row: Project): boolean {
		return !whyNotPush(row.git);
	}

	function cascadeFor(id: string): CascadeTarget | undefined {
		return cascadeTargets.find((row) => row.id === id);
	}

	function writesFor(row: Project): FleetWriteId[] {
		if (row.pending) return [];
		const ids = fleetWriteIds(row, cascadeFor(row.id)?.writable ?? 0);
		if (!inShipQueue(row.id)) return ids.filter((id) => id !== 'publish');
		return ids;
	}

	function readyNamed(ids: string[]): string[] {
		const pending = new Set(visibleProjects.filter((row) => row.pending).map((row) => row.id));
		return ids.filter((id) => !pending.has(id));
	}

	function demoHeaders(): Record<string, string> {
		return demoBoard ? { 'x-localhelm-demo': '1' } : {};
	}

	function syncJobs(): void { jobs = journal?.jobs.slice() ?? []; }
	function restoreJobs(): JobJournal {
		const workspace = inventory?.workspaceRoot || cwd;
		if (!workspace) throw new Error('Workspace is still loading. Refresh before starting an action.');
		const key = jobStorageKey(workspace, demoBoard);
		if (journal?.key !== key) journal = new JobJournal(localStorage, key);
		syncJobs(); return journal;
	}
	function startConfirmed(fn: ((ids: string[]) => void) | null, included: string[]): void {
		if (!fn) return;
		if (included.length) pendingJob = { title: confirmTitle, ids: included.slice(), operation: confirmRecovery };
		confirmRun = null; confirmAlt = null; jobStorageError = ''; fn(included);
	}
	/** Action results are a record. A result that cannot be saved is reported and never stops the action. */
	function resultNotSaved(err: unknown): void {
		jobStorageError = `Action results are not being saved in this browser (${err instanceof Error ? err.message : String(err)}). Actions still run.`;
	}
	async function trackedRequest(url: string, init: RequestInit | undefined, execute: () => Promise<unknown>): Promise<unknown> {
		let parsed: unknown;
		try { parsed = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined; } catch { /* server validates malformed payloads */ }
		const request = jobRequest(url, parsed);
		if (!request) return execute();
		if (url === '/api/cascade') {
			const body = parsed as Record<string, unknown>;
			const plan = await rawCall(url, { method: 'POST', body: JSON.stringify({ ...body, apply: false, progress: false }) }) as { rows?: { fromId: string; action: string }[] };
			request.ids = [...new Set((plan.rows ?? []).filter((row) => row.action !== 'skip').map((row) => row.fromId))];
			request.operation.publisher = typeof body.id === 'string' ? body.id : undefined;
		}
		const ids = request.ids.length ? request.ids : ['workspace'];
		let receipt: JobJournal | null = null; let id: string | null = null;
		try {
			receipt = restoreJobs();
			if (!activeJob) activeJob = receipt.begin(pendingJob?.title ?? (busy || 'Confirmed action'), pendingJob?.ids ?? ids, pendingJob?.operation);
			id = activeJob;
			receipt.start(id, ids, request.operation); syncJobs();
		} catch (err) { receipt = null; resultNotSaved(err); }
		let data: unknown;
		try { data = await execute(); }
		catch (err) {
			if (receipt && id) { try { receipt.settle(id, ids, 'unknown', err instanceof Error ? err.message : String(err)); syncJobs(); } catch (saveErr) { resultNotSaved(saveErr); } }
			throw err;
		}
		if (receipt && id) {
			try { for (const subject of ids) { const ack = jobAcknowledgement(data, subject, request.operation); receipt.settle(id, [subject], ack.state, ack.detail); } syncJobs(); }
			catch (saveErr) { resultNotSaved(saveErr); }
		}
		return data;
	}
	async function call(url: string, init?: RequestInit): Promise<unknown> { return trackedRequest(url, init, () => rawCall(url, init)); }
	async function rawCall(url: string, init?: RequestInit): Promise<unknown> {
		let res: Response;
		try {
			res = await fetch(url, {
				...init,
				headers: { 'content-type': 'application/json', ...demoHeaders(), ...(init?.headers ?? {}) },
			});
		} catch (err) {
			throw new Error(plainFetchError(err));
		}
		let data: { error?: string };
		try {
			data = (await res.json()) as { error?: string };
		} catch {
			throw new Error(
				res.ok
					? 'Dashboard returned a non-JSON response.'
					: `Dashboard request failed (${res.status} ${res.statusText}).`,
			);
		}
		if (!res.ok) throw new Error(data.error ?? res.statusText);
		return data;
	}

	async function callNdjson(
		url: string,
		init: RequestInit,
		onEvent: (event: Record<string, unknown>) => void,
	): Promise<unknown> {
		return trackedRequest(url, init, () => rawCallNdjson(url, init, onEvent));
	}
	async function rawCallNdjson(url: string, init: RequestInit, onEvent: (event: Record<string, unknown>) => void): Promise<unknown> {
		let res: Response;
		try {
			res = await fetch(url, {
				...init,
				headers: { 'content-type': 'application/json', ...demoHeaders(), ...(init?.headers ?? {}) },
			});
		} catch (err) {
			throw new Error(plainFetchError(err));
		}
		return readProgressResponse(res, onEvent);
	}

	function formatEntryTime(at: string): string {
		return formatActivityAt(at);
	}

	function toLog(row: ActivityEntry): LogEntry {
		return { ...row, time: formatEntryTime(row.at) };
	}
	function ensureActivityQueue(): ActivityQueue {
		const workspace = inventory?.workspaceRoot || cwd;
		if (!workspace) throw new Error('Workspace is still loading.');
		const key = activityQueueKey(workspace, demoBoard);
		if (activityQueue?.key !== key) {
			try { activityQueue = new ActivityQueue(localStorage, key); activityDurable = true; }
			catch (err) {
				activityQueue = new ActivityQueue({ getItem: () => null, setItem() {} }, key); activityDurable = false;
				activityBufferError = `Activity cannot be buffered in this browser: ${String(err)}. Unsaved entries remain in memory until this page closes.`;
			}
		}
		return activityQueue;
	}
	function showActivityQueue(): void {
		if (!activityQueue) return;
		entries = activityQueue.entries.map(toLog); activityPending = activityQueue.pending.length; activityBlocked = activityQueue.blocked;
	}
	function activitySnapshot(data: unknown): ActivitySnapshot {
		const snapshot = data as ActivitySnapshot;
		if (!Array.isArray(snapshot?.entries)) throw new Error('Activity response has no entries.');
		return { generation: typeof snapshot.generation === 'string' ? snapshot.generation : '0', entries: snapshot.entries };
	}
	async function loadActivity(flush = true): Promise<void> {
		const epoch = activityEpoch; const read = ++activityRead;
		try {
			const snapshot = activitySnapshot(await call('/api/activity'));
			if (epoch !== activityEpoch || read !== activityRead) return;
			const queue = ensureActivityQueue(); queue.load(snapshot); showActivityQueue();
			if (activityDurable) activityBufferError = '';
			if (queue.blocked) activityError = 'Activity was cleared in another session. Review the queued entries before keeping or discarding them.';
			else if (flush) void flushActivity();
		} catch (err) { if (epoch === activityEpoch && read === activityRead) { activityError = `Activity could not be read or buffered: ${String(err)}`; showActivityQueue(); } }
	}
	function flushActivity(): Promise<void> {
		const queue = activityQueue; const epoch = activityEpoch;
		if (!queue || !queue.generation || queue.blocked || activityClearing) return Promise.resolve();
		const previous = activityFlushes.get(queue.key); if (previous) return previous;
		const task = (async () => {
			while (queue.pending.length && !queue.blocked && !activityClearing && epoch === activityEpoch) {
				const entry = queue.pending[0]!;
				let acknowledged = false;
				try {
					const snapshot = activitySnapshot(await call('/api/activity', { method: 'POST', body: JSON.stringify({ ...entry, generation: queue.generation }) }));
					if (epoch !== activityEpoch || activityQueue !== queue) return;
					acknowledged = true;
					queue.ack(entry.id, snapshot); showActivityQueue();
					if (activityDurable) activityBufferError = '';
				} catch (err) {
					if (acknowledged && epoch === activityEpoch) activityBufferError = 'Activity reached the server, but its browser receipt could not be saved. Retry is safe; entries keep their original IDs.';
					if (epoch === activityEpoch) { activityError = `Activity could not be saved: ${err instanceof Error ? err.message : String(err)}`; activityUnseen = true; showActivityQueue(); if (/cleared|generation/i.test(activityError)) void loadActivity(false); }
					return;
				}
			}
			if (epoch === activityEpoch && !queue.pending.length && activityDurable) activityError = '';
		})();
		activityFlushes.set(queue.key, task);
		void task.finally(() => { if (activityFlushes.get(queue.key) === task) activityFlushes.delete(queue.key); if (epoch !== activityEpoch && activityQueue?.key === queue.key && !activityClearing) void flushActivity(); });
		return task;
	}

	function note(title: string, data: unknown): void {
		const at = new Date().toISOString();
		const body = JSON.stringify(data, null, 2);
		const entry = { id: crypto.randomUUID(), at, title, body };
		try { ensureActivityQueue().enqueue(entry); showActivityQueue(); }
		catch (err) { activityBufferError = `Activity could not be buffered: ${String(err)}. Unsaved entries remain in memory until this page closes.`; if (activityQueue) showActivityQueue(); else entries = [toLog(entry), ...entries].slice(0, 200); }
		if (!activityOpen) activityUnseen = true;
		if (activityQueue?.generation) void flushActivity(); else void loadActivity();
	}

	async function clearActivityLog(): Promise<void> {
		await run(
			'clearing activity',
			async () => {
				if (!activityQueue?.serverGeneration) await loadActivity(false);
				const queue = ensureActivityQueue(); if (!queue.serverGeneration) throw new Error('Refresh Activity before clearing it.');
				const capturedIds = queue.pending.map((entry) => entry.id); const epoch = ++activityEpoch; activityRead++; activityClearing = true;
				try {
					const snapshot = activitySnapshot(await call('/api/activity', { method: 'DELETE', body: JSON.stringify({ generation: queue.serverGeneration }) }));
					if (epoch !== activityEpoch || activityQueue !== queue) return;
					try { queue.cleared(snapshot, capturedIds); if (activityDurable) activityBufferError = ''; }
					catch { activityBufferError = 'Activity was cleared on the server, but its browser queue could not be saved. A reload may require reviewing that old queue.'; }
					showActivityQueue(); activityError = ''; activityUnseen = false;
				} finally { if (epoch === activityEpoch) { activityClearing = false; void flushActivity(); } }
			},
			{ closeConfirm: false },
		);
	}

	function beginConfirm(spec: { title: string; hint?: string; itemKeys?: string[] }): void {
		confirmRecovery = undefined;
		confirmVersionKinds = [];
		confirmCloseLabel = 'Close';
		const keys = spec.itemKeys?.filter(Boolean) ?? [];
		confirmTitle = spec.title;
		confirmHint = spec.hint || planningHint(spec.title);
		confirmItems = keys.slice();
		confirmItemKeys = keys.slice();
		confirmItemLabels = [];
		confirmSeedExcluded = [];
		confirmWriteIds = [];
		confirmExcluded = [];
		confirmPhases = emptyConfirmPhases(keys.length);
		confirmItemKinds = [];
		confirmLabel = 'Confirm';
		confirmVariant = 'write';
		confirmCanApply = false;
		confirmShowOtp = false;
		confirmMessages = {};
		confirmDraftHint = '';
		confirmDrafting = [];
		confirmDraftNotes = {};
		confirmDraftIds = [];
		confirmMessageTouched = {};
		confirmRun = null;
		confirmAltLabel = '';
		confirmAlt = null;
		confirmExtraLabel = '';
		confirmExtraHint = '';
		confirmExtraOn = false;
		error = '';
		confirmOpen = true;
	}

	async function run(
		label: string,
		fn: () => Promise<void>,
		opts?: { closeConfirm?: boolean; openConfirm?: boolean | { title?: string; hint?: string; itemKeys?: string[] } },
	): Promise<void> {
		runDepth += 1;
		if (opts?.openConfirm) {
			const spec = opts.openConfirm === true ? {} : opts.openConfirm;
			beginConfirm({
				title: spec.title ?? label,
				hint: spec.hint,
				itemKeys: spec.itemKeys,
			});
		}
		busy = label;
		error = '';
		jobCancel = false;
		jobStopped = false;
		try {
			await fn();
		} catch (err) {
			if (isJobCancelled(err)) {
				jobStopped = true;
				error = err.message;
			} else {
				error = err instanceof Error ? err.message : String(err);
			}
		} finally {
			if (activeJob && journal) {
				try { journal.finish(activeJob); syncJobs(); } catch (saveErr) { resultNotSaved(saveErr); }
				activeJob = null;
			}
			pendingJob = null;
			busy = '';
			jobCanStop = false;
			runDepth = Math.max(0, runDepth - 1);
			const failedNow = failedConfirmSubjects(confirmItemKeys, confirmPhases);
			if (failedNow.length) queueBlocked = [...new Set([...queueBlocked, ...failedNow])];
			const continueQueue = !jobStopped && actionQueue.length > 0 && !isMissingPagesProject(error);
			if (opts?.closeConfirm !== false) {
				if (confirmOpen && (error || jobStopped) && !continueQueue) {
					const ids = confirmWriteIds.filter((id) => !confirmExcluded.includes(id));
					const priorCancel = confirmOnCancel;
					confirmTitle = jobStopped ? 'Action stopped' : 'Action needs attention';
					confirmHint = 'Review the result, then refresh status before opening a new plan.';
					confirmCanApply = false;
					confirmCloseLabel = 'Close and refresh';
					confirmOnCancel = () => {
						priorCancel?.();
						const fleetIds = ids.filter((id) => inventory?.projects.some((row) => row.id === id));
						void (fleetIds.length ? refreshRows(fleetIds) : refresh());
					};
				} else confirmOpen = false;
				confirmRun = null;
				confirmAlt = null;
				confirmAltLabel = '';
				const failedIds = confirmWriteIds.filter((id) => !confirmExcluded.includes(id));
				if (confirmOpen && isMissingPagesProject(error) && failedIds.length === 1) {
					confirmCanApply = true;
					confirmLabel = 'Review Pages setup';
					confirmRun = () => void recoverPagesProject(failedIds[0]);
				}
			}
			if (runDepth === 0 && !queueAdvancing && !confirmOpen && !jobStopped && actionQueue.length) {
				void advanceActionQueue();
			}
		}
	}

	async function recoverPagesProject(id: string): Promise<void> {
		await run('refreshing before Pages setup', () => loadStatus({ ids: [id], extras: false, gitOnly: true }), { closeConfirm: false });
		if (!error) await startPagesProject(id);
	}

	async function eachNamed(verb: string, names: string[], fn: (name: string) => Promise<void>): Promise<void> {
		jobCanStop = names.length >= 2;
		const failed = await runNamedBatch(
			names,
			async (name) => {
				await tick();
				await fn(name);
			},
			{
				shouldStop: () => jobCancel,
				onStart: (name, i, total) => {
					busy = bulkProgressLabel(verb, i + 1, total, name);
					if (confirmHasSubject(confirmItemKeys, name)) {
						confirmPhases = markConfirmSubject(confirmItemKeys, confirmPhases, name, 'current');
					}
				},
				onDone: (name) => {
					if (!confirmHasSubject(confirmItemKeys, name)) return;
					if (!confirmSubjectFailed(confirmItemKeys, confirmPhases, name)) {
						confirmPhases = markConfirmSubject(confirmItemKeys, confirmPhases, name, 'done');
					}
				},
				onFail: (name) => {
					if (confirmHasSubject(confirmItemKeys, name)) {
						confirmPhases = markConfirmSubject(confirmItemKeys, confirmPhases, name, 'fail');
					}
				},
			},
		);
		if (failed.length) error = joinBatchFailures(failed);
	}

	function shellProject(row: RosterRow): Project {
		return {
			id: row.id,
			path: row.path,
			absPath: row.path,
			pending: true,
			localVersion: null,
			private: false,
			missing: false,
			unpublishedAhead: false,
			cascadeBehind: 0,
			npm: { name: row.npm, status: 'none' },
			git: {
				repo: false,
				dirty: false,
				staged: 0,
				unstaged: 0,
				untracked: 0,
				ahead: null,
				behind: null,
			},
			pins: [],
		};
	}

	function inventoryDigest(projects: Project[]): Inventory['digest'] {
		return {
			projects: projects.length,
			dirty: projects.filter((row) => row.git.dirty).length,
			unpublishedAhead: projects.filter((row) => row.unpublishedAhead).length,
			cascadeBehind: projects.filter((row) => row.cascadeBehind > 0).length,
			missing: projects.filter((row) => row.missing).length,
			npmErrors: projects.filter((row) => row.npm.status === 'error').length,
		};
	}

	function mergeInventory(prev: Inventory, next: Inventory, gitOnly = false): Inventory {
		const byId = new Map(prev.projects.map((row) => [row.id, row]));
		for (const row of next.projects) {
			const prior = byId.get(row.id);
			if (gitOnly && prior) {
				byId.set(row.id, {
					...prior,
					git: row.git,
					missing: row.missing,
					absPath: row.absPath || prior.absPath,
				});
				continue;
			}
			byId.set(row.id, row);
		}
		const order = prev.projects.map((row) => row.id);
		const projects = [
			...order.map((id) => byId.get(id)).filter((row): row is Project => Boolean(row)),
			...next.projects.filter((row) => !order.includes(row.id)),
		];
		return { ...prev, projects, digest: inventoryDigest(projects) };
	}

	function syncPlugins(): void {
		pluginMetas = pluginReads.plugins.slice(); pluginBoards = pluginReads.boards.slice(); pluginFaults = pluginReads.faults.slice();
		pluginStates = { ...pluginReads.states }; pluginsReady = pluginReads.ready; pluginReading = pluginReads.reads.pending;
		if (!isCoreTab(tab) && pluginMetas.some((item) => item.id === canonicalizeTab(tab) && !item.enabled)) {
			setTab('today');
		}
	}

	async function loadPluginBoards(pluginId?: string): Promise<void> {
		const ticket = pluginReads.begin(pluginId); syncPlugins();
		const query = pluginId ? `?id=${encodeURIComponent(pluginId)}` : '';
		try {
			pluginReads.apply(ticket, await call(`/api/plugins${query}`) as PluginSnapshot);
		} catch (err) {
			pluginReads.fail(ticket, err instanceof Error ? err.message : String(err));
		} finally {
			pluginReads.finish(ticket); syncPlugins();
		}
	}
	function companionHint(id: string): string {
		const state = pluginStates[id]; const meta = pluginMetas.find((meta) => meta.id === id);
		if (state?.pending || (!pluginsReady && pluginReading)) return state?.readAt ? 'Refreshing companion status. Last known data remains visible.' : 'Reading companion status…';
		if (state?.error) return `${state.readAt ? 'Showing last known data. ' : ''}${state.error} Retry this companion.`;
		const fault = pluginFaults.find((fault) => fault.plugin === id || fault.source === id || fault.source === meta?.source || fault.source === '*');
		if (fault) return `${pluginBoards.some((board) => board.plugin === id) ? 'Showing last known data. ' : ''}${fault.message} Retry this companion.`;
		if (meta?.enabled === false) return 'This companion is off. Turn it on in the LocalHelm menu.';
		if (!meta) return 'This companion is not configured. Enroll its checkout to connect it.';
		if (!pluginBoards.some((board) => board.plugin === id && board.rows.length)) return 'Companion connected; no rows yet. Add projects or companion records, then refresh.';
		return state?.readAt ? `Companion status read at ${new Date(state.readAt).toLocaleTimeString()}.` : 'Companion connected.';
	}

	async function loadArchive(): Promise<void> {
		try {
			const archived = (await call('/api/archive')) as { ids?: string[] };
			archivedIds = Array.isArray(archived.ids) ? archived.ids : [];
		} catch {
			/* keep the last archive list */
		}
	}

	async function loadLocalOnly(): Promise<void> {
		try {
			const data = (await call('/api/local-only')) as { ids?: string[] };
			localOnlyIds = Array.isArray(data.ids) ? data.ids : [];
		} catch {
			/* keep the last local-only list */
		}
	}

	async function loadGroups(): Promise<void> {
		try {
			const data = (await call('/api/groups')) as { groups?: SelectionGroup[] };
			selectionGroups = Array.isArray(data.groups) ? data.groups : [];
		} catch {
			/* keep the last group list */
		}
	}

	async function saveSelectionGroup(name: string, ids: string[]): Promise<string> {
		const data = (await call('/api/groups', {
			method: 'POST',
			body: JSON.stringify({ name, ids }),
		})) as { groups?: SelectionGroup[] };
		selectionGroups = Array.isArray(data.groups) ? data.groups : [];
		const stored = selectionGroups.find((group) => group.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
		return stored?.name ?? name.trim();
	}

	async function deleteSelectionGroup(name: string): Promise<void> {
		const data = (await call('/api/groups', {
			method: 'POST',
			body: JSON.stringify({ name, delete: true }),
		})) as { groups?: SelectionGroup[] };
		selectionGroups = Array.isArray(data.groups) ? data.groups : [];
	}

	function applyFleetGroup(ids: string[]): void {
		selectedIds = idsToSelection(matchingGroupIds(ids, fleetRowIds));
	}

	function applySiteGroup(rows: { id: string }[], ids: string[]): void {
		selectedSites = idsToSelection(matchingGroupIds(ids, rows.map((row) => row.id)));
	}

	function applyPortGroup(rows: { id: string }[], ids: string[]): void {
		selectedPorts = idsToSelection(matchingGroupIds(ids, rows.map((row) => row.id)));
	}

	async function loadRoster(): Promise<void> {
		try {
			const data = (await call('/api/roster')) as {
				projects?: RosterRow[];
				archivedIds?: string[];
				localOnlyIds?: string[];
				scanRoot?: string;
				cwd?: string;
				manifestPath?: string | null;
			};
			roster = data.projects ?? [];
			if (Array.isArray(data.archivedIds)) archivedIds = data.archivedIds;
			if (Array.isArray(data.localOnlyIds)) localOnlyIds = data.localOnlyIds;
			if (!candidates.length && data.scanRoot) scanRoot = data.scanRoot;
			if (data.cwd) cwd = data.cwd;
			if (data.manifestPath) manifestPath = data.manifestPath;
		} catch {
			/* status will fill */
		} finally {
			rosterReady = true;
		}
	}

	async function setPluginOn(id: string, enabled: boolean): Promise<void> {
		if (pluginStates[id]?.pending) return;
		const ticket = pluginReads.begin(id); syncPlugins();
		try {
			const data = await call('/api/plugins', {
				method: 'POST',
				body: JSON.stringify({ id, enabled }),
			}) as PluginSnapshot;
			if (!pluginReads.reads.current(ticket)) return;
			pluginReads.apply(ticket, data);
			note(`${id} ${enabled ? 'on' : 'off'}`, { id, enabled });
		} catch (err) {
			if (!pluginReads.reads.current(ticket)) return;
			const message = `Companion change was not acknowledged: ${err instanceof Error ? err.message : String(err)}. Refresh its status before trying again.`;
			pluginReads.fail(ticket, message); error = message;
		} finally { pluginReads.finish(ticket); syncPlugins(); }
	}

	function busyIsFleetRead(label: string): boolean {
		return /^(reading |checking |fetching )/.test(label);
	}

	async function loadStatus(opts: {
		fetchRemotes?: boolean;
		ids?: string[];
		extras?: boolean;
		freshNpm?: boolean;
		gitOnly?: boolean;
		skipCommitCounts?: boolean;
	} = {}): Promise<void> {
		const ids = opts.ids?.filter(Boolean) ?? [];
		const scoped = ids.length > 0;
		const ticket = statusReads.begin(ids);
		try {
		const query = new URLSearchParams();
		query.set('progress', '1');
		if (opts.fetchRemotes) query.set('fetch', '1');
		if (opts.freshNpm) query.set('fresh', '1');
		if (opts.gitOnly) query.set('git', '1');
		if (opts.skipCommitCounts) query.set('light', '1');
		const csv = scoped ? serializeListParam(ids) : null;
		if (csv) query.set('ids', csv);
		const data = (await callNdjson(`/api/status?${query}`, { method: 'GET' }, (event) => {
			if (!statusReads.latest(ticket)) return;
			if (event.type === 'progress' && typeof event.label === 'string' && event.label.trim()) {
				statusNote = event.label;
				if (busy && busyIsFleetRead(busy)) busy = event.label;
			}
		})) as {
			inventory: Inventory | null;
			scanRoot: string;
			cwd: string;
			host?: string | null;
			port: string | null;
			portSource: string | null;
			demo?: boolean;
			npmUser?: string | null;
			landPending?: string[];
			landPendingReasons?: Record<string, string>;
			landShipFingerprints?: Record<string, string>;
		};
		if (!statusReads.current(ticket)) return;
		if (data.inventory) {
			const accepted = data.inventory.projects.filter((row) => statusReads.accepts(ticket, row.id));
			const base = inventory ?? { ...data.inventory, projects: roster.map(shellProject) };
			if (scoped) {
				inventory = mergeInventory(base, { ...data.inventory, projects: accepted }, opts.gitOnly === true);
			} else {
				// A full read still owns membership; preserve only rows with a newer scoped read.
				const kept = base.projects.filter((row) => !statusReads.accepts(ticket, row.id));
				const projects = data.inventory.projects.map((row) => accepted.find((item) => item.id === row.id) ?? kept.find((item) => item.id === row.id) ?? shellProject({ id: row.id, path: row.path, npm: row.npm.name }));
				if (accepted.length || statusReads.latest(ticket)) inventory = { ...data.inventory, projects, digest: inventoryDigest(projects) };
			}
			if (accepted.length) statusReady = true;
		} else if (statusReads.latest(ticket)) inventory = null;
		if (!statusReads.latest(ticket)) return;
		cwd = data.cwd;
		try { restoreJobs(); } catch (err) { jobStorageError = `Action history unavailable: ${err instanceof Error ? err.message : String(err)}`; }
		if (!activityQueue) void loadActivity();
		host = data.host ?? null;
		port = data.port;
		portSource = data.portSource;
		if (data.npmUser) {
			npmUser = data.npmUser;
			persistNpmUser(data.npmUser);
		}
		if (Array.isArray(data.landPending)) landPendingIds = data.landPending;
		if (data.landPendingReasons && typeof data.landPendingReasons === 'object') {
			landPendingReasons = data.landPendingReasons;
		}
		if (data.landShipFingerprints && typeof data.landShipFingerprints === 'object') {
			landShipFingerprints = data.landShipFingerprints;
		}
		if (opts.fetchRemotes && !scoped) fetchedAt = new Date().toLocaleTimeString();
		if (!candidates.length) scanRoot = data.scanRoot;
		if (typeof data.demo === 'boolean') demoBoard = data.demo;
		if (data.inventory?.manifestPath) manifestPath = data.inventory.manifestPath;
		const kinds = { ...bumpKind };
		for (const row of data.inventory?.projects ?? []) kinds[row.id] ??= 'patch';
		bumpKind = kinds;
		statusReady = true;
		if (opts.extras !== false && !scoped) {
			statusNote = 'reading Sites and Ports';
			if (busy && busyIsFleetRead(busy)) busy = 'reading Sites and Ports';
			await Promise.all([loadPluginBoards(), loadActivity(), loadArchive(), loadLocalOnly(), loadGroups()]);
		}
		} finally {
			// The last progress line ("reading git (n of n)") would stay after the job clears busy.
			statusReads.finish(ticket);
			if (!statusReads.pending) statusNote = '';
			else if (statusReads.latest(ticket)) statusNote = 'reading remaining projects';
		}
	}

	function patchWrite(patch: WritePatch): void {
		if (!inventory) return;
		const projects = applyWritePatches(inventory.projects, [patch]);
		inventory = { ...inventory, projects, digest: digestFromProjects(projects) };
	}

	async function reloadAfterWrite(ids: string[], mode: WriteReloadMode = 'git'): Promise<void> {
		const named = ids.filter(Boolean);
		if (!named.length) return;
		const plan = writeReloadPlan(mode);
		busy = writeReloadBusy(mode, named);
		await loadStatus({
			ids: named,
			extras: false,
			gitOnly: plan.gitOnly,
			skipCommitCounts: plan.skipCommitCounts,
			freshNpm: plan.freshNpm,
		});
	}

	async function readQuiet(label: string, fn: () => Promise<void>): Promise<void> {
		quietReads++;
		statusNote = label;
		error = '';
		try {
			await fn();
		} catch (err) {
			error = `${label}: ${err instanceof Error ? err.message : String(err)}`;
		} finally {
			quietReads--;
			if (!quietReads && !statusReads.pending) statusNote = '';
		}
	}

	async function startClearDemo(): Promise<void> {
		await run(
			'planning demo clear',
			async () => {
				const plan = (await call('/api/demo', {
					method: 'POST',
					body: JSON.stringify({ apply: false }),
				})) as { files?: { path?: string; exists?: boolean }[] };
				const files = Array.isArray(plan.files) ? plan.files : [];
				const present = files.filter((file) => file.exists && file.path).map((file) => file.path as string);
				note(
					present.length
						? `demo clear plan — ${present.length} path(s), nothing written`
						: 'demo clear plan — already empty',
					plan,
				);
				offerConfirm({
					title: 'Clear the demo board?',
					hint: 'Deletes localhelm.fleet.demo.json and .localhelm/demo/. The live fleet is not touched.',
					items: present.length ? present : ['Nothing stored yet — demo is already empty.'],
					confirmLabel: 'Clear demo',
					variant: 'danger',
					canApply: present.length > 0,
					run: () => void applyClearDemoBoard(),
				});
			},
			planOpts('Clear demo'),
		);
	}

	async function applyClearDemoBoard(): Promise<void> {
		await run('clearing demo', async () => {
			const plan = await call('/api/demo', {
				method: 'POST',
				body: JSON.stringify({ apply: true }),
			});
			note('demo cleared — live fleet untouched', plan);
			await refresh();
		});
	}

	async function setDemoBoard(next: boolean): Promise<void> {
		if (demoBoard === next) return;
		statusReads.reset();
		pluginReads.reset(); syncPlugins();
		confirmOpen = false;
		confirmRun = null;
		confirmAlt = null;
		demoBoard = next;
		activityEpoch++; activityRead++; activityQueue = null; entries = []; activityPending = 0; activityBlocked = false; activityClearing = false; activityError = ''; activityBufferError = '';
		journal = null; jobs = []; activeJob = null; pendingJob = null; jobStorageError = ''; jobsOpen = false;
		try {
			if (next) sessionStorage.setItem('localhelm.demo', '1');
			else sessionStorage.removeItem('localhelm.demo');
		} catch {
			/* ignore */
		}
		inventory = null;
		roster = [];
		statusReady = false;
		pluginsReady = false;
		pluginBoards = [];
		pluginMetas = [];
		pluginFaults = [];
		archivedIds = [];
		localOnlyIds = [];
		error = '';
		await readQuiet(next ? 'opening demo board' : 'returning to fleet', async () => {
			await Promise.all([loadRoster(), loadPluginBoards()]);
			await loadStatus({ extras: true });
		});
	}

	async function fetchAllRemotes(extras = true): Promise<void> {
		const fleet = inventory?.projects.map((row) => row.id) ?? [];
		if (!fleet.length) return;
		await run('fetching remotes', async () => {
			const data = (await callNdjson(
				'/api/fetch',
				{ method: 'POST', body: JSON.stringify({ ids: fleet, progress: true }) },
				(event) => {
					if (event.type === 'progress' && typeof event.label === 'string' && event.label.trim()) {
						busy = event.label;
					}
				},
			)) as { rows?: { id?: string; action?: string; reason?: string }[] };
			const failed = fetchFailureSummary(data.rows ?? []);
			await loadStatus({ extras, freshNpm: true });
			if (failed) throw new Error(failed);
			fetchedAt = new Date().toLocaleTimeString();
		});
	}

	async function refresh(fetchRemotes = false, extras = true): Promise<void> {
		if (fetchRemotes) {
			await fetchAllRemotes(extras);
			return;
		}
		await readQuiet('reading packages', async () => {
			await loadStatus({ extras, freshNpm: true });
		});
	}

	async function refreshRows(ids: string[], fetchRemotes = false): Promise<void> {
		const named = ids.filter(Boolean);
		if (!named.length) {
			await refresh(fetchRemotes);
			return;
		}
		const label =
			named.length === 1 ? `reading ${named[0]}` : `reading ${named.length} projects`;
		await readQuiet(fetchRemotes ? `fetching remotes, then ${label}` : label, async () => {
			await loadStatus({ fetchRemotes, ids: named, extras: false, freshNpm: true });
		});
	}

	async function scan(): Promise<void> {
		await run(`scanning ${scanRoot}`, async () => {
			const data = (await call('/api/scan', {
				method: 'POST',
				body: JSON.stringify({ roots: [scanRoot] }),
			})) as { candidates: ScanListRow[] };
			candidates = data.candidates;
			selectedScan = {};
			note(`scan ${scanRoot} — ${data.candidates.length} candidate(s), nothing written`, data);
		});
	}

	function openAddSites(): void {
		if (!siteScanRoot.trim()) siteScanRoot = scanRoot;
		addSitesOpen = true;
	}

	async function scanFilepressSites(): Promise<void> {
		const root = siteScanRoot.trim() || scanRoot;
		await run(`scanning FilePress sites in ${root}`, async () => {
			const data = (await call('/api/plugin', {
				method: 'POST',
				body: JSON.stringify({ id: 'filepress', action: 'scan', ids: root ? [root] : [] }),
			})) as { root?: string; candidates?: SiteScanRow[] };
			if (data.root) siteScanRoot = data.root;
			siteCandidates = Array.isArray(data.candidates) ? data.candidates : [];
			selectedSiteScan = Object.fromEntries(
				siteCandidates.filter((row) => !row.enrolled).map((row) => [row.absPath, true]),
			);
			const fresh = siteCandidates.filter((row) => !row.enrolled).length;
			note(
				`FilePress scan ${siteScanRoot} — ${fresh} new, ${siteCandidates.length - fresh} already listed`,
				data,
			);
		});
	}

	async function applyFilepressSites(paths: string[]): Promise<void> {
		const named = paths.filter(Boolean);
		if (!named.length) {
			error = 'Check at least one FilePress site first.';
			return;
		}
		await run(
			named.length === 1 ? 'adding FilePress site' : `adding ${named.length} FilePress sites`,
			async () => {
				const data = (await call('/api/plugin', {
					method: 'POST',
					body: JSON.stringify({ id: 'filepress', action: 'enroll', ids: named, apply: true }),
				})) as { added?: string[] };
				const added = Array.isArray(data.added) ? data.added : [];
				if (!added.length) {
					throw new Error(
						'Nothing joined FilePress. Tick a folder that has getfilepress and filepress.config.ts.',
					);
				}
				note(`FilePress listed ${added.length} site${added.length === 1 ? '' : 's'}`, data);
				const addedKeys = new Set(added.map((p) => p.replace(/\\/g, '/').toLowerCase()));
				selectedSiteScan = {};
				siteCandidates = siteCandidates.filter(
					(row) => !addedKeys.has(row.absPath.replace(/\\/g, '/').toLowerCase()),
				);
				if (!siteScanFresh.length) addSitesOpen = false;
				await loadPluginBoards();
			},
		);
	}

	function openAddFacts(): void {
		if (!factsScanRoot.trim()) factsScanRoot = scanRoot;
		addFactsOpen = true;
	}

	async function scanFeaturefactsRepos(): Promise<void> {
		const root = factsScanRoot.trim() || scanRoot;
		await run(`scanning FeatureFacts repos in ${root}`, async () => {
			const data = (await call('/api/plugin', {
				method: 'POST',
				body: JSON.stringify({ id: 'featurefacts', action: 'discover', ids: root ? [root] : [] }),
			})) as { root?: string; candidates?: SiteScanRow[] };
			if (data.root) factsScanRoot = data.root;
			factsCandidates = Array.isArray(data.candidates) ? data.candidates : [];
			selectedFactsScan = {};
			const fresh = factsCandidates.filter((row) => !row.enrolled).length;
			note(
				`FeatureFacts scan ${factsScanRoot} — ${fresh} without a register, ${factsCandidates.length - fresh} already inited`,
				data,
			);
		});
	}

	async function applyFeaturefactsInit(paths: string[]): Promise<void> {
		const named = paths.filter(Boolean);
		if (!named.length) {
			error = 'Check at least one repo first.';
			return;
		}
		await run(named.length === 1 ? 'init FeatureFacts register' : `init ${named.length} FeatureFacts registers`, async () => {
			const data = (await call('/api/plugin', {
				method: 'POST',
				body: JSON.stringify({ id: 'featurefacts', action: 'init', ids: named, apply: true }),
			})) as { added?: string[]; already?: string[]; skipped?: string[] };
			const added = Array.isArray(data.added) ? data.added : [];
			if (!added.length) {
				throw new Error('Nothing was inited. Tick a repo that has package.json or .git and no .featurefacts/ yet.');
			}
			const extra = [
				...(data.already ?? []).map((name) => `${name} already has a register`),
				...(data.skipped ?? []),
			];
			note(
				`FeatureFacts inited ${added.length} repo${added.length === 1 ? '' : 's'}${extra.length ? ` · ${extra.join(' · ')}` : ''}`,
				data,
			);
			const addedKeys = new Set(added.map((p) => p.replace(/\\/g, '/').toLowerCase()));
			selectedFactsScan = {};
			factsCandidates = factsCandidates.filter(
				(row) => !addedKeys.has(row.absPath.replace(/\\/g, '/').toLowerCase()),
			);
			if (!factsScanFresh.length) addFactsOpen = false;
			await loadPluginBoards();
		});
	}

	function offerConfirm(spec: {
		recovery?: import('../../../src/lib/jobJournal.js').JobOperation;
		title: string;
		hint: string;
		items: string[];
		itemKeys?: string[];
		itemLabels?: string[];
		excludedIds?: string[];
		applyIds?: string[];
		confirmLabel: string;
		variant?: 'write' | 'danger';
		canApply: boolean;
		showOtp?: boolean;
		versionKinds?: string[];
		messages?: Record<string, string>;
		diffs?: Record<string, string>;
		draftHint?: string;
		altLabel?: string;
		extraCheck?: { label: string; hint: string };
		itemPhases?: ConfirmPhase[];
		itemKinds?: ('commit' | 'file' | 'link' | undefined)[];
		run?: (includedIds: string[]) => void;
		alt?: (includedIds: string[]) => void;
		oncancel?: () => void;
	}): void {
		confirmRecovery = spec.recovery;
		confirmVersionKinds = spec.versionKinds ?? [];
		confirmTitle = spec.title;
		confirmHint = spec.hint;
		confirmItems = spec.items;
		confirmItemKeys =
			spec.itemKeys ??
			(spec.applyIds?.length === spec.items.length ? spec.applyIds : spec.items.map((_, i) => String(i)));
		confirmItemLabels = spec.itemLabels?.length === spec.items.length ? spec.itemLabels.slice() : [];
		confirmSeedExcluded = spec.excludedIds?.slice() ?? [];
		confirmWriteIds = spec.applyIds ?? [];
		confirmExcluded = confirmSeedExcluded.slice();
		confirmPhases =
			spec.itemPhases && spec.itemPhases.length === spec.items.length
				? spec.itemPhases.slice()
				: emptyConfirmPhases(spec.items.length);
		confirmItemKinds = spec.itemKinds?.length === spec.items.length ? spec.itemKinds.slice() : [];
		confirmLabel = spec.confirmLabel;
		confirmCloseLabel = 'Close';
		confirmVariant = spec.variant ?? 'write';
		confirmCanApply = spec.canApply;
		confirmShowOtp = Boolean(spec.showOtp);
		confirmMessages = spec.messages ?? {};
		confirmDiffs = spec.diffs ?? {};
		confirmDraftHint = spec.draftHint ?? '';
		confirmDrafting = [];
		confirmDraftNotes = {};
		confirmDraftIds = spec.messages
			? spec.applyIds?.length
				? spec.applyIds.slice()
				: Object.keys(spec.messages)
			: [];
		confirmMessageTouched = {};
		confirmRun = spec.canApply && spec.run ? spec.run : null;
		confirmAltLabel = spec.altLabel ?? '';
		confirmAlt = spec.canApply && spec.alt ? spec.alt : null;
		confirmExtraLabel = spec.extraCheck?.label ?? '';
		confirmExtraHint = spec.extraCheck?.hint ?? '';
		confirmExtraOn = false;
		confirmOnCancel = spec.oncancel ?? null;
		confirmOpen = true;
	}

	const {
		startPagesProject,
		startGitTrust,
		startPackagePrivacy,
		startBump,
		startCommit,
		retryCommitDraft,
		startPull,
		startPush,
		startShip,
		startSwitch,
		startGlobal,
		startPublish,
		offerPublishOutcome,
		startCascade,
		startPluginJob,
		applyPluginItems,
		scanFeatureLabel,
		updateFeatureLabel,
		startLand,
		offerLandOutcome,
	} = createDashboardWrites({
		call,
		callNdjson,
		note,
		run,
		eachNamed,
		offerConfirm,
		offerFeatureLabel: (data, repoId, keep) => {
			const model = featureLabelModel(repoId, data);
			labelModel = model;
			labelTicked = labelTickSeed(model.features, keep);
			labelError = '';
			labelOpen = true;
		},
		setFeatureLabelError: (message) => {
			labelError = message;
		},
		loadStatus,
		reloadAfterWrite,
		patchWrite,
		loadPluginBoards,
		readyNamed,
		persistNpmUser,
		savePublishBatch,
		clearPublishBatch,
		persistLandSnap,
		clearLandBatch,
		bumpKind: () => bumpKind,
		setBusy: (label) => {
			busy = label;
		},
		confirmItemKeys: () => confirmItemKeys,
		confirmPhases: () => confirmPhases,
		setConfirmPhases: (phases) => {
			confirmPhases = phases;
		},
		confirmMessages: () => confirmMessages,
		setConfirmMessages: (messages) => {
			confirmMessages = messages;
		},
		confirmOpen: () => confirmOpen,
		setConfirmOpen: (open) => {
			confirmOpen = open;
		},
		confirmMessageTouched: () => confirmMessageTouched,
		setConfirmMessageTouched: (touched) => {
			confirmMessageTouched = touched;
		},
		confirmExcluded: () => confirmExcluded,
		confirmDraftIds: () => confirmDraftIds,
		setConfirmDraftIds: (ids) => {
			confirmDraftIds = ids;
		},
		confirmDrafting: () => confirmDrafting,
		setConfirmDrafting: (ids) => {
			confirmDrafting = ids;
		},
		confirmDraftNotes: () => confirmDraftNotes,
		setConfirmDraftNotes: (notes) => {
			confirmDraftNotes = notes;
		},
		setConfirmDraftHint: (hint) => {
			confirmDraftHint = hint;
		},
		error: () => error,
		setError: (message) => {
			error = message;
		},
		jobStopped: () => jobStopped,
		cancelRequested: () => jobCancel,
		allowStop: (on) => {
			jobCanStop = on;
		},
		lastPublishPlan: () => lastPublishPlan,
		setLastPublishPlan: (rows) => {
			lastPublishPlan = rows;
		},
		inventory: () => inventory,
		confirmUpdateDeps: () => confirmExtraOn,
		publishOtp: () => publishOtp,
		setPublishOtp: (otp) => {
			publishOtp = otp;
		},
		setNpmUser: (user) => {
			npmUser = user;
		},
		publishAuthHint: () => publishAuthHint,
		setPublishAuthHint: (hint) => {
			publishAuthHint = hint;
		},
	});

	const applying = $derived(
		Boolean(busy) && confirmOpen && confirmPhases.some((phase) => phase !== 'pending'),
	);
	const writesLocked = $derived(demoBoard || (Boolean(busy) && !applying));

	function queueWrite(kind: QueueKind, ids: string[], start: () => void): void {
		if (demoBoard) return;
		const unique = [...new Set(ids.filter(Boolean))];
		if (!unique.length) return;
		if (applying) {
			actionQueue = enqueue(actionQueue, { id: `q${++queueSeq}`, kind, ids: unique });
			return;
		}
		if (busy || confirmOpen) return;
		start();
	}

	function dismissQueued(id: string): void {
		actionQueue = actionQueue.filter((item) => item.id !== id);
		if (!actionQueue.length) {
			queueBlocked = [];
			queueHold = '';
		}
	}

	async function dispatchQueued(intent: ActionIntent): Promise<void> {
		const ids = intent.ids;
		switch (intent.kind) {
			case 'commit':
				await startCommit(ids);
				return;
			case 'bump':
				await startBump(ids);
				return;
			case 'push':
				await startPush(ids);
				return;
			case 'publish':
				await startPublish(ids);
				return;
			case 'ship':
				await startShip(ids);
				return;
			case 'land':
				await startLand(ids);
				return;
		}
	}

	async function advanceActionQueue(): Promise<void> {
		if (queueAdvancing || confirmOpen || jobStopped) return;
		queueAdvancing = true;
		try {
			while (actionQueue.length && !confirmOpen && !jobStopped) {
				const taken = takeNext(actionQueue, new Set(queueBlocked));
				actionQueue = taken.queue;
				const held = holdLine(taken.skipped);
				if (held) queueHold = held;
				if (!actionQueue.length && !held) {
					queueBlocked = [];
					queueHold = '';
				}
				if (!taken.next) break;
				await dispatchQueued(taken.next);
				if (confirmOpen || error) break;
			}
		} finally {
			queueAdvancing = false;
		}
	}

	function planQueuedNext(): void {
		jobStopped = false;
		void advanceActionQueue();
	}

	async function reconcileJob(job: DurableJob): Promise<void> {
		await run('reading current action status', async () => {
			await loadStatus({ extras: false, freshNpm: true });
			if (job.operation?.plugin || job.operation?.route === '/api/land') await loadPluginBoards(job.operation.plugin ?? 'filepress');
			if ((job.operation?.plugin && pluginStates[job.operation.plugin]?.error) || (job.operation?.route === '/api/land' && pluginStates.filepress?.error)) throw new Error('Companion status is unavailable. Retry it before opening a new plan.');
			restoreJobs().reconciled(job.id); syncJobs();
		}, { closeConfirm: false });
	}
	function freshJobPlan(job: DurableJob): void {
		if (!job.reconciledAt) return;
		const ids = job.subjects.filter((s) => s.state !== 'succeeded').map((s) => s.id);
		if (!ids.length) return;
		jobsOpen = false;
		const operation = job.operation;
		if (operation?.route === '/api/plugin' && operation.plugin && operation.action) void startPluginJob(operation.plugin, operation.action, ids, operation.action);
		else if (operation?.route === '/api/land') startLand(ids);
		else if (operation?.route === '/api/publish') startPublish(ids);
		else if (operation?.route === '/api/bump') void startBump(ids);
		else if (operation?.route === '/api/commit') void startCommit(ids);
		else if (operation?.route === '/api/push') void startPush(ids);
		else if (operation?.route === '/api/pull') void startPull(ids);
		else if (operation?.route === '/api/ship') void startShip(ids);
		else if (operation?.route === '/api/pages-project') void startPagesProject(ids[0]);
		else if (operation?.route === '/api/global') void startGlobal(ids);
		else if (operation?.route === '/api/cascade' && operation.publisher) void startCascade(operation.publisher);
		else if (operation?.route === '/api/package-privacy') void startPackagePrivacy(ids[0]);
		else if (operation?.route === '/api/git-trust') void startGitTrust(ids[0]);
		else { selectedIds = idsToSelection(ids); setTab(operation?.plugin ?? 'fleet'); error = 'Current status is refreshed. Review the selected subjects and choose an action to open a new plan.'; }
	}
	function reviewJob(job: DurableJob): void { try { restoreJobs().reviewed(job.id); syncJobs(); } catch (err) { jobStorageError = String(err); } }
	function reviewAllJobs(): void { try { restoreJobs().reviewedAll(); syncJobs(); } catch (err) { jobStorageError = String(err); } }
	function retryJobStorage(): void { try { restoreJobs(); jobStorageError = ''; } catch (err) { jobStorageError = String(err); } }
	function openSessionResult(): void {
		jobsOpen = false;
		const publish = loadPublishBatch(); const land = loadLandBatch();
		if (publish) offerPublishOutcome(publish.rows, { interrupted: !publish.done, leftover: publish.githubPending, error: publish.error });
		else if (land) offerLandOutcome(land.rows, { interrupted: !land.done, leftover: land.remaining, error: land.error });
	}

	function startFeatureLabelQueue(ids: string[]): void {
		const unique = [...new Set(ids.filter(Boolean))];
		labelQueue = unique.length > 1 ? unique : [];
		if (!unique[0]) return;
		void startPluginJob('featurefacts', 'label', [unique[0]], 'Label');
	}

	function nextFeatureLabel(): void {
		const place = labelQueuePlace(labelQueue, labelModel?.repoId ?? '');
		const next = place ? labelQueue[place.index] : '';
		if (!next) {
			labelOpen = false;
			return;
		}
		void startPluginJob('featurefacts', 'label', [next], 'Label');
	}

	function rowLines(data: unknown): string[] {
		return formatPluginPlanLines(data);
	}

	function checkPortsFamily(ids: string[]): void {
		selectedPorts = idsToSelection(ids);
	}

	function openPortsFamily(ids: string[]): void {
		checkPortsFamily(ids);
		portPane = 'leases';
		setTab('localslip');
	}

	function openPortsStacks(): void {
		portPane = 'stacks';
		setTab('localslip');
	}

	function familyJobIds(seeds: string[]): string[] {
		const names = (leaseBoard?.rows ?? []).map((row) => row.id);
		return [...new Set(seeds.flatMap((seed) => familyMemberNames(seed, names)))];
	}

	function stackCanStart(family: PortFamily): boolean {
		return family.members.some((member) => member.hasLease && member.listening === false);
	}

	function stackCanStop(family: PortFamily): boolean {
		return family.members.some((member) => member.hasLease && member.listening === true);
	}

	function chipsFor(id: string, hide?: 'fleet' | 'sites' | 'ports') {
		return crosswalkChips(id, { fleetIds, siteIds, leaseIds, hide });
	}

	function openCross(id: string, kind: 'fleet' | 'sites' | 'ports'): void {
		if (kind === 'fleet') {
			selectedIds = { ...selectedIds, [id]: true };
			setTab('fleet');
			return;
		}
		if (kind === 'sites') {
			selectedSites = { ...selectedSites, [id]: true };
			setTab('filepress');
			return;
		}
		openPortsFamily([id]);
	}

	function activityJump(id: string): void {
		if (leaseIds.includes(id)) {
			openPortsFamily([id]);
			return;
		}
		const pluginHit = pluginBoards.find((board) => board.rows.some((row) => row.id === id));
		if (pluginHit) {
			if (pluginHit.plugin === 'localslip' || pluginHit.tab === 'ports') {
				openPortsFamily([id]);
				return;
			}
			selectedSites = { ...selectedSites, [id]: true };
			setTab(pluginHit.plugin);
			return;
		}
		selectedIds = { ...selectedIds, [id]: true };
		setTab('fleet');
	}

	async function copyValue(key: string, value: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(value);
			copiedKey = key;
			setTimeout(() => {
				if (copiedKey === key) copiedKey = '';
			}, 1500);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		}
	}

	function healthTip(row: PluginBoard['rows'][number]): string {
		const lines = [
			row.cells.healthDetail,
			row.cells.recipe && row.cells.recipe !== '—' ? `Recipe: ${row.cells.recipe}` : '',
			row.cells.kind && row.cells.kind !== '—' ? `Kind: ${row.cells.kind}` : '',
			row.cells.firewallTip || '',
			row.href ? row.href : '',
		].filter(Boolean);
		return lines.join('\n') || 'No recipe facts yet.';
	}

	function currentBrief(): string {
		return formatBrief({
			projects: inventory?.projects ?? [],
			leases: (leaseBoardAll?.rows ?? []).map((row) => ({
				id: row.id,
				listening: row.cells.listening === 'yes',
				recipe: row.cells.recipe ?? '—',
				parked: row.cells.parked === 'yes',
			})),
			activityTitles: entries.map((entry) => entry.title),
		});
	}

	async function copyBrief(): Promise<void> {
		const text = currentBrief();
		try {
			await navigator.clipboard.writeText(text);
			briefCopied = true;
			note('copied brief', text);
			setTimeout(() => {
				briefCopied = false;
			}, 2000);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		}
	}

	function familyIdsFromChecked(): string[] {
		return familyJobIds(checkedPortIdList);
	}

	function startFamilyJob(action: 'start' | 'stop', seeds?: string[]): void {
		const ids = seeds?.length ? familyJobIds(seeds) : familyIdsFromChecked();
		if (!ids.length) return;
		void startPluginJob(leaseBoard?.plugin ?? 'localslip', action, ids, action === 'start' ? 'Start family' : 'Stop family');
	}

	async function startArchive(ids: string[], restore: boolean): Promise<void> {
		if (!ids.length) return;
		const parkIds = restore
			? []
			: [
					...new Set(
						ids.flatMap((id) =>
							familyMemberNames(
								id,
								(leaseBoardAll?.rows ?? []).map((row) => row.id),
							),
						),
					),
				];
		await run(
			restore ? 'planning restore' : 'planning hide',
			async () => {
				const data = (await call('/api/archive', {
					method: 'POST',
					body: JSON.stringify({ ids, restore, apply: false }),
				})) as { rows?: { id: string; action: string; reason?: string }[] };
				const rows = Array.isArray(data.rows) ? data.rows : [];
				const work = rows.filter((row) => row.action !== 'skip').map((row) => row.id);
				const items = [
					...rows.map((row) =>
						row.action === 'skip'
							? `skip ${row.id} — ${row.reason ?? ''}`
							: row.action === 'restore'
								? `restore ${row.id}`
								: `hide ${row.id}`,
					),
					...parkIds.map((id) => `park ${id} — port stays`),
				];
				const canApply = work.length > 0 || parkIds.length > 0;
				note(
					restore
						? `restore plan ${ids.join(', ')} — nothing written`
						: `hide plan ${ids.join(', ')} — nothing written`,
					data,
				);
				offerConfirm({
					title: restore ? 'Restore on Today?' : 'Hide on Today?',
					hint: restore
						? 'Puts these fleet rows back on Today. Folder was never moved. Does not unpark.'
						: 'Hides on Today. Folder and port stay. Matching leases can be parked on the slip (port stays).',
					items: items.length ? items : [restore ? 'Nothing to restore.' : 'Nothing to hide.'],
					itemKeys: [...rows.map((row) => row.id), ...parkIds],
					applyIds: [...work, ...parkIds],
					confirmLabel: restore ? 'Restore' : parkIds.length ? 'Hide and park' : 'Hide',
					canApply,
					run: canApply
						? (included) =>
								void applyArchive(
									work.filter((id) => included.includes(id)),
									restore,
									parkIds.filter((id) => included.includes(id)),
								)
						: undefined,
				});
			},
			planOpts(restore ? 'Restore on Today' : 'Hide on Today', ids),
		);
	}

	async function applyLocalOnly(ids: string[], restore: boolean): Promise<void> {
		if (!ids.length) return;
		await run(restore ? 'including' : 'keeping local', async () => {
			const data = (await call('/api/local-only', {
				method: 'POST',
				body: JSON.stringify({ ids, restore }),
			})) as { ids?: string[] };
			localOnlyIds = Array.isArray(data.ids) ? data.ids : [];
			if (!localOnlyIds.length) showLocalOnly = false;
			note(restore ? `include ${ids.join(', ')}` : `keep local ${ids.join(', ')}`, data);
		});
	}

	async function applyArchive(ids: string[], restore: boolean, parkIds: string[]): Promise<void> {
		const verb = restore ? 'restoring' : 'hiding';
		const label = ids.length
			? bulkProgressLabel(verb, 1, ids.length, ids[0])
			: parkIds.length
				? 'parking'
				: verb;
		await run(label, async () => {
			if (ids.length) {
				const data = (await call('/api/archive', {
					method: 'POST',
					body: JSON.stringify({ ids, restore, apply: true }),
				})) as { ids?: string[] };
				archivedIds = Array.isArray(data.ids) ? data.ids : [];
				note(restore ? `restore ${ids.join(', ')}` : `archive ${ids.join(', ')}`, data);
			}
			if (parkIds.length && leaseBoardAll) {
				await applyPluginItems(leaseBoardAll.plugin, 'park', parkIds);
			}
		});
	}

	async function applyEnroll(paths: string[]): Promise<void> {
		const named = paths.filter(Boolean);
		if (!named.length) {
			error = 'Check at least one scanned folder first.';
			return;
		}
		await run(named.length === 1 ? 'enrolling' : `enrolling ${named.length} projects`, async () => {
			const plan = (await call('/api/enroll', {
				method: 'POST',
				body: JSON.stringify({ paths: named, apply: true }),
			})) as { rows?: { action?: string; id?: string; path?: string; reason?: string }[] };
			const rows = Array.isArray(plan.rows) ? plan.rows : [];
			const added = rows.filter((row) => row.action === 'add');
			const skipped = rows.filter((row) => row.action === 'skip');
			if (!added.length) {
				throw new Error(
					skipped[0]?.reason ?? 'Nothing joined the fleet. The ticked folder was skipped.',
				);
			}
			const fp = (plan as { filepress?: { added?: string[]; error?: string } }).filepress;
			const fpNote = fp?.added?.length
				? `, FilePress listed ${fp.added.length} site${fp.added.length === 1 ? '' : 's'}`
				: fp?.error
					? '; FilePress list unchanged'
					: '';
			note(
				skipped.length
					? `enrolled ${added.length}, skipped ${skipped.length}${fpNote}`
					: `enrolled ${added.length} project${added.length === 1 ? '' : 's'}${fpNote}`,
				plan,
			);
			selectedScan = {};
			candidates = candidates.filter((row) => !added.some((hit) => hit.id === row.id || hit.path === row.path));
			if (!scanCandidates.length) addOpen = false;
			await refresh();
		});
	}

	async function startUnenroll(): Promise<void> {
		if (!checkedIds.length) {
			error = 'Check at least one fleet row first.';
			return;
		}
		const ids = [...checkedIds];
		await run(
			'planning unenroll',
			async () => {
				const plan = await call('/api/unenroll', {
					method: 'POST',
					body: JSON.stringify({ ids, apply: false }),
				});
				const rows = Array.isArray((plan as { rows?: { action?: string; id?: string }[] }).rows)
					? (plan as { rows: { action?: string; id?: string }[] }).rows
					: [];
				const removes = rows.filter((row) => row.action === 'update' && row.id);
				const lined = rowLines(plan);
				const lineKeys = pluginPlanLineKeys(plan);
				note(`unenroll plan — ${ids.length} row(s), nothing written`, plan);
				offerConfirm({
					title: removes.length ? `Remove ${removes.length} project${removes.length === 1 ? '' : 's'} from the fleet?` : 'Nothing to remove',
					hint: removes.length
						? 'Rewrites localhelm.fleet.json without these rows. Never deletes a folder.'
						: 'None of the ticked rows are enrolled.',
					items: lined.length ? lined : ['Nothing to remove.'],
					itemKeys: lined.length && lineKeys?.length === lined.length ? lineKeys : rows.map((row) => row.id ?? ''),
					applyIds: removes.map((row) => row.id as string),
					confirmLabel: removes.length === 1 ? 'Remove from fleet' : `Remove ${removes.length} from fleet`,
					variant: 'danger',
					canApply: removes.length > 0,
					run: (included) => {
						const next = ids.filter((id) => included.includes(id));
						if (next.length) void applyUnenroll(next);
					},
				});
			},
			planOpts('Remove from fleet', ids),
		);
	}

	async function applyUnenroll(ids: string[]): Promise<void> {
		await run(ids.length === 1 ? 'removing from fleet' : `removing ${ids.length} from fleet`, async () => {
			const plan = await call('/api/unenroll', {
				method: 'POST',
				body: JSON.stringify({ ids, apply: true }),
			});
			note(`removed ${ids.length} project(s) from the fleet`, plan);
			selectedIds = {};
			await refresh();
		});
	}

	function setFleetLayout(next: 'list' | 'cards'): void {
		fleetLayout = next;
		try {
			localStorage.setItem('localhelm.fleet.layout', next);
		} catch {
			/* private mode */
		}
	}

	function toggleFleetAll(on: boolean): void {
		const next = { ...selectedIds };
		for (const id of fleetIds) next[id] = on;
		selectedIds = next;
	}

	function boardActions(board: PluginBoard): { id: string; label: string; icon?: string }[] {
		const seen = new Map<string, { id: string; label: string; icon?: string }>();
		for (const row of board.rows) {
			for (const act of row.actions) {
				if (!seen.has(act.id)) seen.set(act.id, { id: act.id, label: act.label, icon: act.icon });
			}
		}
		return [...seen.values()].filter((act) => sitePluginJobVisible(board.plugin, act.id));
	}

	function actionIcon(act: { id: string; icon?: string }): string | null {
		if (act.icon) return act.icon;
		if (act.id === 'sync') return 'lucide:refresh-cw';
		if (act.id === 'push') return 'lucide:upload';
		if (act.id === 'ship') return 'lucide:ship';
		if (act.id === 'start') return 'lucide:play';
		if (act.id === 'stop') return 'lucide:square';
		if (act.id === 'park') return 'lucide:circle-parking';
		if (act.id === 'unpark') return 'lucide:circle-parking-off';
		if (act.id === 'recipe') return 'lucide:save';
		if (act.id === 'quiet') return 'lucide:moon';
		if (act.id === 'recipe-all') return 'lucide:save';
		return null;
	}

	function visibleBoardRows(board: PluginBoard) {
		let rows = showArchived ? board.rows : board.rows.filter((row) => !archiveHidesId(row.id, archivedSet));
		if (showLocalOnly) rows = rows.filter((row) => localOnlyCoversId(row.id, localOnlySet));
		return rows;
	}

	function boardActionIds(board: PluginBoard, action: string): string[] {
		return visibleBoardRows(board)
			.filter((row) => row.actions.some((act) => act.id === action))
			.filter((row) => action !== 'ship' || inShipQueue(row.id))
			.map((row) => row.id);
	}

	function checkedSiteIds(board: PluginBoard, action: string): string[] {
		return boardActionIds(board, action).filter((id) => selectedSites[id]);
	}

	function siteAllChecked(board: PluginBoard): boolean {
		const rows = visibleBoardRows(board);
		return rows.length > 0 && rows.every((row) => selectedSites[row.id]);
	}

	function toggleSiteAll(board: PluginBoard, on: boolean): void {
		const next = { ...selectedSites };
		for (const row of visibleBoardRows(board)) next[row.id] = on;
		selectedSites = next;
	}

	function checkedBoardSiteIds(board: PluginBoard): string[] {
		return visibleBoardRows(board).filter((row) => selectedSites[row.id]).map((row) => row.id);
	}

	function checkedPortIds(board: PluginBoard, action: string): string[] {
		return boardActionIds(board, action).filter((id) => selectedPorts[id]);
	}

	function portAllChecked(rows: { id: string }[]): boolean {
		return rows.length > 0 && rows.every((row) => selectedPorts[row.id]);
	}

	function togglePortAll(rows: { id: string }[], on: boolean): void {
		const next = { ...selectedPorts };
		for (const row of rows) next[row.id] = on;
		selectedPorts = next;
	}

	async function startExport(): Promise<void> {
		await run(
			'planning export',
			async () => {
				const data = (await call('/api/export', { method: 'POST', body: JSON.stringify({ apply: false }) })) as {
					file: string;
				};
				note(`export plan — would write ${data.file}, nothing written`, data);
				offerConfirm({
					title: 'Write the JSON export?',
					hint: 'Overwrites the inventory JSON file. Does not change any project.',
					items: [data.file],
					confirmLabel: 'Write JSON',
					canApply: Boolean(data.file),
					run: () => void applyExport(),
				});
			},
			planOpts('Export'),
		);
	}

	async function applyExport(): Promise<void> {
		await run('writing the JSON export', async () => {
			const data = (await call('/api/export', { method: 'POST', body: JSON.stringify({ apply: true }) })) as {
				file: string;
			};
			note(`export --apply — wrote ${data.file}`, data);
		});
	}

	function gitSummary(row: Project): string {
		return gitSummaryLabel(row);
	}

	function branchCue(row: Project): { current: string; target?: string } | null {
		return gitBranchCue(row.git);
	}

	let fetchPrompted = $state(false);

	function offerFetchRemotes(): void {
		const n = inventory?.projects.length ?? fleetCount;
		if (!n || demoBoard || confirmOpen) return;
		offerConfirm({
			title: 'Fetch remotes?',
			hint: 'Ahead and behind stay on the last fetch. Refresh reads the checkouts on this machine and does not contact origin. Fetch remotes updates every enrolled origin. Nothing is merged or pushed.',
			items: [`${n} repo${n === 1 ? '' : 's'}. This can take a minute.`],
			confirmLabel: 'Fetch remotes',
			canApply: true,
			applyIds: ['fetch-remotes'],
			run: () => {
				void refresh(true);
			},
		});
	}

	$effect(() => {
		if (fetchPrompted || fetchedAt || demoBoard || !statusReady || confirmOpen || busy) return;
		if ((inventory?.projects.length ?? 0) === 0) return;
		fetchPrompted = true;
		offerFetchRemotes();
	});

	function candidateFolderLabel(row: ScanListRow): string {
		const rel = row.path.replace(/\\/g, '/');
		if (!rel || rel === '.') return row.absPath;
		return rel;
	}

	function todayBadges(row: Project): Badge[] {
		const acts = needActions(row);
		return badges(row).filter((badge) => {
			if (badge.text === 'nothing to do') return false;
			if (canCommit(row) && badge.text.startsWith('dirty')) return false;
			if (row.unpublishedAhead && (badge.text.includes('unpublished') || badge.text.includes('never published'))) return false;
			if ((row.git.ahead ?? 0) > 0 && badge.text.includes('to push')) return false;
			if (
				acts.some((act) => act.id === 'pins' || act.id.startsWith('cascade:')) &&
				badge.text.includes('pin')
			)
				return false;
			return true;
		});
	}

	function dirtDetail(row: Project): string {
		const bits = [
			row.git.staged ? `${row.git.staged} staged` : '',
			row.git.unstaged ? `${row.git.unstaged} changed` : '',
			row.git.untracked ? `${row.git.untracked} untracked` : '',
		].filter(Boolean);
		return bits.join(', ');
	}

	type Badge = { text: string; tone: 'ship' | 'warn' | 'bad' | 'info'; title?: string };

	function badges(row: Project): Badge[] {
		const out: Badge[] = [];
		const gitBadge = gitStatusBadge(row.git.error);
		if (gitBadge) out.push(gitBadge);
		if (row.missing) out.push({ text: 'folder missing', tone: 'bad' });
		if (row.unpublishedAhead) {
			const blocked = whyNotPublish(row);
			out.push({
				text: row.npm.latest ? `unpublished ${row.localVersion} (npm ${row.npm.latest})` : `never published ${row.localVersion}`,
				tone: 'ship',
				title: blocked
					? `Local version is ahead of npm, but publish is blocked (${blocked}). Commit or stash leftover files, or fix origin/upstream, then publish.`
					: 'Local version is ahead of npm. Publish will push if needed, then npm publish.',
			});
		}
		if ((row.git.ahead ?? 0) > 0 && row.git.origin) {
			const blocked = whyNotPush(row.git);
			out.push({
				text: `${commitCountLabel(row.git.ahead) || row.git.ahead} to push`,
				tone: blocked ? 'warn' : 'ship',
				title: blocked
					? `Local commits look ahead, but push is blocked (${blocked}).`
					: 'This branch is ahead of origin. Push the commits. Uncommitted files stay local.',
			});
		}
		if (row.git.dirty) out.push({ text: `dirty${dirtDetail(row) ? ` — ${dirtDetail(row)}` : ''}`, tone: 'warn' });
		if (row.git.busy) out.push({ text: `mid-${row.git.busy}`, tone: 'bad' });
		if (row.cascadeBehind) {
			const behind = row.pins.filter((pin) => pin.kind === 'registry' && pin.onLatest === false);
			const names = behind.map((pin) => `${pin.name} ${pin.spec}`).join(', ');
			out.push({
				text: behind.length === 1 ? `${behind[0]?.name} pin behind` : `${behind.length} pins behind`,
				tone: 'warn',
				title: names
					? `${names} in this package.json would not install the latest published version. Cascade from that package to rewrite the pin.`
					: 'A registry pin in this package.json would not install the latest published version.',
			});
		}
		if (row.git.fetchError) {
			out.push({
				text: `remote not read — ${plainGitError(row.git.fetchError)}`,
				tone: 'info',
				title: `Ahead/behind may be stale.\n\n${row.git.fetchError}`,
			});
		}
		if (row.npm.status === 'error') out.push({ text: 'npm lookup failed', tone: 'bad', title: row.npm.error });
		if (row.error) out.push({ text: 'package.json unreadable', tone: 'bad', title: row.error });
		if (out.length === 0) out.push({ text: 'nothing to do', tone: 'info' });
		return out;
	}

	function pinLabel(pin: Pin): string {
		if (pin.kind === 'link' || pin.kind === 'file') return `${pin.name} ${pin.kind}:`;
		return `${pin.name} ${pin.spec}`;
	}

	function pinTone(pin: Pin): string {
		if (pin.kind === 'link' || pin.kind === 'file') return 'pin-local';
		return pin.onLatest === false ? 'pin-behind' : 'pin-ok';
	}

	type NeedAction = { id: string; label: string; title: string; run: () => void; disabled?: boolean };

	function rowBumpKind(row: Project): BumpKind {
		return bumpKind[row.id] ?? 'patch';
	}

	function needActionTitle(id: FleetWriteId, row: Project): string {
		if (id === 'trust') return GIT_TRUST_HINT;
		if (id === 'commit') {
			return 'Reads the dirty files, asks Ollama for a message, then you confirm. git add + git commit only. No push.';
		}
		if (id === 'publish') {
			if (!row.unpublishedAhead) {
				const n = row.commitsSinceNpm ?? 0;
				const next = nextCutVersion(row, rowBumpKind(row));
				const current = row.npm.latest ?? row.localVersion ?? 'this version';
				return `Origin has ${n} commit${n === 1 ? '' : 's'} since npm ${current}. The plan proposes ${next ?? 'the next version'} (${rowBumpKind(row)}). Choose patch, minor, or major in the Publish plan.`;
			}
			return 'Releases an npm package. Builds and verifies the archive before any needed push and publication.';
		}
		if (id === 'push') {
			const commits = commitCountLabel(row.git.ahead);
			return commits
				? `${commits} ahead of origin. Confirm in the modal. Never --force. Uncommitted files stay local.`
				: 'Shows the origin URL and commit count. Confirm in the modal. Never --force.';
		}
		return 'Shows which dependents would get the new pin. Confirm in the modal.';
	}

	function blockedPublishTitle(row: Project): string {
		const blocked = whyNotPublish(row);
		if (blocked === 'dirty') {
			return 'Commit or stash leftover files first. Publish skips a dirty tree so the npm tarball does not include them.';
		}
		if (blocked) return `Publish is blocked (${blocked}). Fix that, then this button turns on.`;
		return needActionTitle('publish', row);
	}

	function blockedPushTitle(row: Project): string {
		const blocked = whyNotPush(row.git);
		if (blocked === 'backup only') {
			return 'This checkout tracks backup (IngotVault), not origin. Helm never pushes the mirror. Add an origin remote if you want Push.';
		}
		if (blocked) return `Push is blocked (${blocked}). Fix that, then this button turns on.`;
		return needActionTitle('push', row);
	}

	function rowRecoveryHint(row: Project): string {
		if (row.unpublishedAhead && inShipQueue(row.id)) return publishRecoveryHint(whyNotPublish(row));
		if ((row.git.ahead ?? 0) > 0) return pushRecoveryHint(whyNotPush(row.git));
		return '';
	}

	function needActions(row: Project): NeedAction[] {
		if (demoBoard || row.pending) return [];
		const pins = cascadeFor(row.id)?.writable ?? 0;
		const acts: NeedAction[] = writesFor(row).map((id) => ({
			id,
			label: fleetWriteLabel(id, row, rowBumpKind(row), pins),
			title: needActionTitle(id, row),
			run: () => {
				if (id === 'trust') void startGitTrust(row.id);
				else if (id === 'commit') void startCommit([row.id]);
				else if (id === 'publish') startPublish([row.id]);
				else if (id === 'push') startPush([row.id]);
				else startCascade(row.id);
			},
		}));
		if (row.unpublishedAhead && inShipQueue(row.id) && !acts.some((act) => act.id === 'publish')) {
			acts.unshift({
				id: 'publish',
				label: fleetWriteLabel('publish', row),
				title: blockedPublishTitle(row),
				run: () => {},
				disabled: true,
			});
		}
		if ((row.git.ahead ?? 0) > 0 && row.git.origin && !acts.some((act) => act.id === 'push')) {
			const pushAct: NeedAction = {
				id: 'push',
				label: fleetWriteLabel('push', row),
				title: blockedPushTitle(row),
				run: () => {},
				disabled: true,
			};
			const afterPub = acts.findIndex((act) => act.id === 'publish');
			if (afterPub >= 0) acts.splice(afterPub + 1, 0, pushAct);
			else acts.unshift(pushAct);
		}
		if (canShip(row) && inShipQueue(row.id) && !acts.some((act) => act.id === 'ship')) {
			acts.push({
				id: 'ship',
				label: 'Ship',
				title: `Runs pnpm ship in ${row.ship?.dir === 'site' ? 'site/' : 'the repo root'} (${row.id}). Confirm in the modal. Not FilePress Land.`,
				run: () => void startShip([row.id]),
			});
		}
		if (needsGlobal(row) && !acts.some((act) => act.id === 'global')) {
			acts.push({
				id: 'global',
				label: globalWriteLabel(row),
				title: row.global?.version
					? `This machine has ${row.npm.name}@${row.global.version}. Confirm updates it with pnpm add -g. Never --force.`
					: `This machine does not have ${row.npm.name ?? row.id} globally. Confirm installs it with pnpm add -g. Never --force.`,
				run: () => void startGlobal([row.id]),
			});
		}
		const projects = inventory?.projects ?? [];
		for (const publisherId of behindPinPublisherIds(row.pins)) {
			if (publisherId === row.id) continue;
			const n = writableCascadeCount(publisherId, projects);
			if (n <= 0) continue;
			if (acts.some((act) => act.id === `cascade:${publisherId}`)) continue;
			acts.push({
				id: `cascade:${publisherId}`,
				label: n === 1 ? `Write ${publisherId} pin` : `Write ${publisherId} pins`,
				title: `Cascade from ${publisherId}: retarget this repo and any other clean dependents to the published version. Confirm in the modal. FilePress sites still use Land / Sync engine.`,
				run: () => void startCascade(publisherId),
			});
		}
		return acts;
	}

	function leftoverBadges(row: Project): Badge[] {
		const acts = needActions(row);
		return badges(row).filter((badge) => {
			if (badge.text === 'nothing to do') return acts.length === 0;
			if (
				!inShipQueue(row.id) &&
				(badge.text.includes('unpublished') || badge.text.includes('never published'))
			)
				return false;
			if (acts.some((act) => act.id === 'publish') && badge.text.includes('unpublished')) return false;
			if (acts.some((act) => act.id === 'push') && badge.text.includes('to push')) return false;
			if (
				acts.some((act) => act.id === 'pins' || act.id.startsWith('cascade:')) &&
				badge.text.includes('pin')
			)
				return false;
			if (acts.some((act) => act.id === 'commit') && badge.text.startsWith('dirty')) return false;
			return true;
		});
	}

	function pluginActionTip(plugin: string, act: { id: string; label: string }): string {
		if (plugin === 'featurefacts' && act.id === 'label') {
			return 'Shows the label and the capability list. Scan refreshes the list. Update label is the only write.';
		}
		return `Shows what ${act.label.toLowerCase()} would do. Confirm in the modal.`;
	}

	function siteBoardHelp(board: PluginBoard): string {
		const bits = [board.note ?? ''];
		if (board.plugin === 'filepress') {
			bits.push(
				'Site names can match a fleet package and still be a different checkout.',
				'Engine is the locked getfilepress version. Sync engine <version> appears only when that site is behind or headers need a merge. Headers and ship stay on the job buttons, not extra columns.',
				'Land syncs getfilepress on the site, then Push → Ship. It does not publish filepress or a matching fleet package.',
				'Keep local leaves the site here to run and Sync. It drops Today Land until you Include. Archive hides the row from Today.',
				'Git push stays on Fleet — that board already shows branch, ahead, and origin.',
			);
		}
		if (board.plugin === 'featurefacts') {
			bits.push(
				'Add repos scans a folder for package.json or git checkouts. Init writes an empty register into each ticked repo. A repo that already has .featurefacts/ stays off that list.',
				'Label shows the rendered card and the capability list. Scan refreshes that list and does not write the label. Update label is the only write. Init does not scan code.',
				'Check several repos, then Scan refreshes those lists together. Label opens them one at a time. Next leaves that file alone.',
			);
		}
		if (board.plugin === 'xfacts') {
			bits.push(
				'This is the enrolled fleet, not a short shelf list. Hidden archived rows stay off.',
				'Check reads labels and does not write. Confirm runs it. Add labels fills a missing AppFacts file, an empty FeatureFacts register, and missing SkillFacts, then commits those files. It leaves an existing label in place and does not push.',
				'Ship runs that repo’s pnpm ship script (wrangler / Pages). Same job as Fleet Ship. Not FilePress Land.',
			);
		}
		bits.push('Check rows, then run a job on the selection.');
		return bits.filter(Boolean).join('\n\n');
	}

	afterNavigate(() => { urlSyncReady = true; });

	onMount(() => {
		const params = new URLSearchParams(window.location.search);
		restoreUrlState(params);
		try {
			const savedNpm = sessionStorage.getItem('localhelm.npmUser');
			if (savedNpm) npmUser = savedNpm;
			const savedLayout = localStorage.getItem('localhelm.fleet.layout');
			if (savedLayout === 'cards' || savedLayout === 'list') fleetLayout = savedLayout;
		} catch {
			/* ignore */
		}
		sessionResultAvailable = Boolean(loadPublishBatch() || loadLandBatch());
		const online = () => void loadActivity(); window.addEventListener('online', online);
		void loadRoster();
		void loadPluginBoards();
		void readQuiet('reading packages', () => loadStatus({ extras: false }));
		return () => { window.removeEventListener('online', online); activityEpoch++; };
	});
</script>

<svelte:head>
	<title>LocalHelm</title>
</svelte:head>

<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape' && activityOpen && !confirmOpen && !addOpen && !addSitesOpen && !addFactsOpen) setActivityOpen(false);
	}}
/>

{#snippet layoutToggle()}
	<div class="layout-toggle" role="group" aria-label="Layout">
		<button type="button" class="chip" class:on={fleetLayout === 'list'} aria-pressed={fleetLayout === 'list'} onclick={() => setFleetLayout('list')}>
			<Icon icon="lucide:list" /> List
		</button>
		<button type="button" class="chip" class:on={fleetLayout === 'cards'} aria-pressed={fleetLayout === 'cards'} onclick={() => setFleetLayout('cards')}>
			<Icon icon="lucide:layout-grid" /> Cards
		</button>
	</div>
{/snippet}

<div class="shell helm-chart">
	<BridgeHeader
		{busy}
		{statusNote}
		error={error || pluginFaultNote}
		staleCount={staleRemoteCount}
		{statusReady}
		reviewCount={todayCount}
		{pluginsReady}
		serveHostPort={serveHeading.hostPort}
		serveNote={serveHeading.note}
		{npmUser}
		{fetchedAt}
		{needChips}
		{fleetCount}
		{hiddenCount}
		gauges={bridgeGauges}
		{activityOpen}
		activityBadge={activityUnseen ? 'new' : entries.length || ''}
		{activitySpark}
		onRefresh={() => void refresh()}
		onPull={() => startPull()}
		onPush={() => startPush()}
		onToggleActivity={() => setActivityOpen(!activityOpen)}
		onWake={() => setActivityOpen(true)}
		{noFleet}
		{demoBoard}
		onLamp={(filter) => {
			setTab('today');
			needFilter = filter;
		}}
		onAdd={() => {
			addOpen = true;
		}}
		onFetchRemotes={() => offerFetchRemotes()}
		onGauge={(id) => {
			if (id === 'fleet') setTab('fleet');
			else if (id === 'sites') setTab('filepress');
			else setTab('localslip');
		}}
	>
		<HelmMenu
			plugins={pluginMetas}
			faults={pluginFaults}
			pendingPlugins={Object.keys(pluginStates).filter((id) => pluginStates[id]?.pending)}
			onRetry={(id) => void loadPluginBoards(id)}
			busy={Boolean(busy)}
			fleetPath={inventory?.manifestPath ?? manifestPath}
			{serveLine}
			{npmUser}
			{fetchedAt}
			{statusReady}
			{briefCopied}
			onToggle={(id, enabled) => void setPluginOn(id, enabled)}
			{demoBoard}
			onCopyBrief={() => void copyBrief()}
			onFetchRemotes={() => refresh(true)}
			onExport={() => void startExport()}
			onToggleDemo={(next) => void setDemoBoard(next)}
			onClearDemo={() => void startClearDemo()}
			onRefresh={() => void refresh()}
			onPull={() => startPull()}
			onPush={() => startPush()}
			onToggleActivity={() => setActivityOpen(!activityOpen)}
			{activityOpen}
			activityBadge={activityUnseen ? 'new' : entries.length || ''}
		/>
	</BridgeHeader>
	{#if unfinishedJobs || jobStorageError}
		<div class="hint" role="status"><button class="btn btn-sm" disabled={Boolean(busy)} onclick={() => jobsOpen = true}>Action results{unfinishedJobs ? ` (${unfinishedJobs} not finished)` : ''}</button> {jobStorageError || 'These failed, were stopped, or lost their connection. Looking at them is optional; new actions do not wait.'}</div>
	{/if}

	<nav class="tabs" aria-label="Dashboard views">
		<button type="button" class="tab" class:active={tab === 'today'} class:hot={todayCount > 0} onclick={() => setTab('today')}>
			<Icon icon="lucide:sun" />
			Today
			{#if todayCount > 0}<span class="count">{todayCount}</span>{/if}
		</button>
		<button type="button" class="tab" class:active={tab === 'fleet'} onclick={() => setTab('fleet')}>
			<Icon icon="lucide:ship" />
			Fleet
			{#if inventory}<span class="count quiet">{inventory.digest.projects}</span>{/if}
		</button>
		{#each pluginTabs as plug (plug.id)}
			<button
				type="button"
				class="tab"
				class:active={canonicalizeTab(tab) === plug.id}
				class:hot={plug.id === 'localslip' && portsNeedingYou.length > 0}
				onclick={() => setTab(plug.id)}
			>
				<Icon icon={pluginTabIcon(plug.id)} />
				{plug.label}
				{#if pluginTabCount(plug.id, pluginBoards)}
					<span class="count quiet">{pluginTabCount(plug.id, pluginBoards)}</span>
				{/if}
			</button>
		{/each}
	</nav>

	<div class="workspace">
	<main class:fill-pane={tab === 'today'}>
		{#if !isCoreTab(tab)}
			{@const companion = canonicalizeTab(tab)}
			<section class="panel hud-frame companion-status">
				<p class="hint" role="status">{companionHint(companion)}</p>
				<button class="btn btn-sm" disabled={Boolean(pluginStates[companion]?.pending)} onclick={() => void loadPluginBoards(companion)}>Refresh {pluginMetas.find((meta) => meta.id === companion)?.label ?? companion}</button>
			</section>
		{/if}
		{#if tab === 'today'}
			<TodayBoard
				bind:needFilter
				busy={Boolean(busy)}
				queueMode={applying}
				{statusReady}
				{pluginsReady}
				{needFilterCounts}
				{needBulkWrites}
				{noFleet}
				{demoBoard}
				{needCommitIds}
				{needPublishIds}
				{needPushIds}
				attentionEmpty={attentionRows.length === 0 && cascadeOnlyRows.length === 0}
				filteredEmpty={filteredAttentionRows.length === 0 && filteredCascadeRows.length === 0}
				{filteredAttentionRows}
				{filteredCascadeRows}
				{todayBadges}
				{rowRecoveryHint}
				{needActions}
				{cascadeFor}
				{gitSummary}
				{branchCue}
				onSwitchBranch={(id) => void startSwitch(id)}
				{portLookCards}
				{chipsFor}
				filepressBoard={filepressBoard ? { ...filepressBoard, rows: visibleSiteRows } : null}
				{sitesNeedingLand}
				{landPendingIds}
				{filepressLandIds}
				{filepressSyncIds}
				{sitesNeedingYou}
				{siteNeedReason}
				{leaseBoard}
				{portFamilyCards}
				{portsNeedingYou}
				onRefreshRow={(id) => void refreshRows([id])}
				onCommit={(ids) => queueWrite('commit', ids, () => void startCommit(ids))}
				onPublish={(ids) => queueWrite('publish', ids, () => void startPublish(ids))}
				onPush={(ids) => queueWrite('push', ids, () => void startPush(ids))}
				onCascade={(id) => void startCascade(id)}
				onLand={(ids) => queueWrite('land', ids, () => void startLand(ids))}
				onSyncEngine={(plugin, ids) => void startPluginJob(plugin, 'sync', ids, 'Sync engine')}
				onSetTab={setTab}
				onOpenCross={openCross}
				onOpenPortsFamily={openPortsFamily}
				onOpenAdd={() => {
					addOpen = true;
				}}
				onOpenPortsStacks={openPortsStacks}
				onClaimLease={(leaseName) => void startPluginJob('localslip', 'claim', [leaseName], 'Lease')}
			/>
		{:else if tab === 'fleet'}
			<div class="fleet-layout">
				<section class="panel hud-frame">
					<div class="section-head">
						<div>
							<h2>Fleet</h2>
							<p class="hint">
								{#if fleetLayout === 'cards'}
									Each project is a card. Cards wrap with the window, about five to ten across on a wide screen. List brings the table back.
								{:else}
									Compare local and published versions, check Git state, and choose a next action. Select rows for bulk actions.
								{/if}
							</p>
						</div>
						{@render layoutToggle()}
					</div>
					<div class="panel-tools">
						<div class="tool-band">
							<SelectionGroups
								groups={selectionGroups}
								checkedIds={matchingGroupIds(checkedIds, fleetRowIds)}
								presentIds={fleetRowIds}
								busy={writesLocked}
								onapply={applyFleetGroup}
								onsave={(name) => saveSelectionGroup(name, matchingGroupIds(checkedIds, fleetRowIds))}
								ondelete={deleteSelectionGroup}
							/>
							{#if localOnlyIds.length}
								<Tooltip title="Local-only rows stay enrolled and usable. This only hides them from Publish, Ship, and Land until you Include.">
									<button type="button" class="chip" class:on={showLocalOnly} aria-pressed={showLocalOnly} onclick={() => (showLocalOnly = !showLocalOnly)}>
										{showLocalOnly ? 'Show all' : `Local only (${localOnlyIds.length})`}
									</button>
								</Tooltip>
							{/if}
							{#if archivedIds.length}
								<Tooltip title="Archived rows stay enrolled. This only changes what Today and Fleet show.">
									<button type="button" class="chip" class:on={showArchived} aria-pressed={showArchived} onclick={() => (showArchived = !showArchived)}>
										{showArchived ? 'Hide archived' : `Archived (${archivedIds.length})`}
									</button>
								</Tooltip>
							{/if}
						</div>
						<div class="tool-band">
							{#snippet fleetWrites()}
								{#if checkedCommitIds.length}
									<Tooltip title="Reads dirty files, asks Ollama for a message, then you confirm. git add + git commit. No push. While a batch is running, this adds the checked repos to the queue.">
										<button class="btn btn-write" disabled={writesLocked} onclick={() => queueWrite('commit', checkedIds, () => void startCommit(checkedIds))}>
											<Icon icon="lucide:git-commit-horizontal" />
											{applying ? 'Queue commit' : 'Commit'} ({checkedCommitIds.length})
										</button>
									</Tooltip>
								{/if}
								{#if checkedIds.length}
									<Tooltip title="Shows the next version, then writes package.json and commits that file. No tag, no push, no publish. While a batch is running, this adds the checked repos to the queue.">
										<button class="btn btn-write" disabled={writesLocked} onclick={() => queueWrite('bump', checkedIds, () => void startBump(checkedIds))}>
											<Icon icon="lucide:chevrons-up" />
											{applying ? 'Queue bump' : 'Bump'} ({checkedIds.length})
										</button>
									</Tooltip>
								{/if}
								{#if checkedPushIds.length}
									<Tooltip title="Shows which checked repos would push to origin. The count is how many are ahead, not how many are checked. Confirm in the modal. Never --force. While a batch is running, this adds the checked repos to the queue.">
										<button class="btn btn-write" disabled={writesLocked} onclick={() => queueWrite('push', checkedIds, () => void startPush(checkedIds))}>
											<Icon icon="lucide:upload" />
											{applying ? 'Queue push' : 'Push'} ({checkedPushIds.length})
										</button>
									</Tooltip>
								{/if}
								{#if checkedPublishIds.length}
									<Tooltip title="Shows bump, push, and npm publish for the checked public packages. Confirm in the modal. While a batch is running, this adds the checked repos to the queue.">
										<button class="btn btn-write" disabled={writesLocked} onclick={() => queueWrite('publish', checkedPublishIds, () => void startPublish(checkedPublishIds))}>
											<Icon icon="lucide:package-up" />
											{applying ? 'Queue publish' : 'Publish'} ({checkedPublishIds.length})
										</button>
									</Tooltip>
								{/if}
								{#if checkedShipIds.length}
									<Tooltip title="Runs pnpm ship for checked repos that have the script (wrangler / Pages). Confirm in the modal. Not FilePress Land. While a batch is running, this adds the checked repos to the queue.">
										<button class="btn btn-write" disabled={writesLocked} onclick={() => queueWrite('ship', checkedShipIds, () => void startShip(checkedShipIds))}>
											<Icon icon="lucide:ship" />
											{applying ? 'Queue ship' : 'Ship'} ({checkedShipIds.length})
										</button>
									</Tooltip>
								{/if}
							{/snippet}
							<div class="toolbar-primary">{@render fleetWrites()}</div>
							<OverflowMenu>
									<div class="toolbar-compact">{@render fleetWrites()}</div>
								{#if checkedIds.length}
									<Tooltip title="Re-read package.json, git, and npm for the checked rows only. Does not fetch remotes or reload Sites/Ports.">
										<button class="btn" disabled={Boolean(busy)} onclick={() => void refreshRows(checkedIds)}>
											<Icon icon="lucide:refresh-cw" />
											Refresh ({checkedIds.length})
										</button>
									</Tooltip>
								{/if}
								<Tooltip title="Scan a folder and pick which projects to enroll.">
									<button class="btn" disabled={Boolean(busy)} onclick={() => (addOpen = true)}>
										<Icon icon="lucide:folder-plus" />
										Add projects
									</button>
								</Tooltip>
								{#if checkedGlobalIds.length}
									<Tooltip title="Installs or updates the checked CLIs on this machine (pnpm add -g). Confirm in the modal. Never --force.">
										<button class="btn btn-write" disabled={Boolean(busy) || demoBoard} onclick={() => void startGlobal(checkedGlobalIds)}>
											<Icon icon="lucide:hard-drive-download" />
											Install global ({checkedGlobalIds.length})
										</button>
									</Tooltip>
								{/if}
								{#if checkedIds.length}
									<Tooltip title="Shows which fleet rows would be removed. Confirm in the modal. Never deletes a folder.">
										<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startUnenroll()}>
											<Icon icon="lucide:folder-minus" />
											Remove ({checkedIds.length})
										</button>
									</Tooltip>
									<Tooltip title={showArchived ? 'Puts checked rows back on Today (fleet writes and site Land). Folder was never moved.' : 'Hides checked rows on Today, including matching -site Land. Folder and port stay.'}>
										<button class="btn" disabled={Boolean(busy)} onclick={() => void startArchive(checkedIds, showArchived)}>
											<Icon icon={showArchived ? 'lucide:archive-restore' : 'lucide:archive'} />
											{showArchived ? 'Restore' : 'Archive'} ({checkedIds.length})
										</button>
									</Tooltip>
									<Tooltip
										title={showLocalOnly
											? 'Puts checked rows back on Publish, Ship, and Today Land. Start, commit, and bump stay as they are.'
											: 'Stays on Fleet and Sites for start, commit, and updates. Drops off Publish, Ship, and Today Land until you Include.'}
									>
										<button class="btn" disabled={Boolean(busy)} onclick={() => void applyLocalOnly(checkedIds, showLocalOnly)}>
											<Icon icon={showLocalOnly ? 'lucide:globe' : 'lucide:house'} />
											{showLocalOnly ? 'Include' : 'Keep local'} ({checkedIds.length})
										</button>
									</Tooltip>
								{/if}
							</OverflowMenu>
						</div>
					</div>

					{#if fleetLayout === 'list'}
					<p class="table-scroll-hint">Next actions are below each project. Scroll right for versions, Git status, and pins.</p>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex (The named scroll region needs keyboard focus for horizontal scrolling.) -->
					<div class="table-wrap" tabindex="0" role="region" aria-label="Fleet projects">
						<table>
							<thead>
								<tr>
									<th class="tick">
										<input
											type="checkbox"
											aria-label="Select all fleet rows"
											checked={fleetAllChecked}
											indeterminate={fleetSomeChecked}
											onchange={(event) => toggleFleetAll(event.currentTarget.checked)}
										/>
									</th>
									<th>project</th>
									<th>version</th>
									<th>git</th>
									<th>fleet pins</th>
									<th class="fleet-actions-cell">needs you</th>
								</tr>
							</thead>
							<tbody>
								{#each visibleProjects as row (row.id)}
									{@const projectMeta = fleetProjectMeta(row.id, row.npm.name, row.path)}
									{@const bumpTo = nextCutVersion(row, rowBumpKind(row))}
									<tr>
										<td class="tick"><input type="checkbox" aria-label={`select ${row.id}`} bind:checked={selectedIds[row.id]} /></td>
										<td class="fleet-identity">
											<div class="project-cell">
												<span class="id">{row.id}</span>
												{#if localOnlyCoversId(row.id, localOnlySet)}
													<span class="chip quiet">local only</span>
												{/if}
												{#if projectMeta}
													<span class="dim small">{projectMeta}</span>
												{/if}
												<CrossChips compact chips={chipsFor(row.id, 'fleet')} onOpen={(kind) => openCross(row.id, kind)} />
												<IconButton
													compact
													icon="lucide:refresh-cw"
													label={`Refresh ${row.id}`}
													title="Re-read this row (package.json, git, npm). Does not fetch remotes or reload Sites/Ports."
													disabled={Boolean(busy)}
													onclick={() => void refreshRows([row.id])}
												/>
												<IconButton
													compact
													icon="lucide:clipboard"
													label={`Copy path for ${row.id}`}
													title={copiedKey === `path:${row.id}` ? 'Copied' : `Copy path\n${row.path}`}
													onclick={() => void copyValue(`path:${row.id}`, row.path)}
												/>
											</div>
											<div class="fleet-mobile-actions">
												<FleetActions id={row.id} actions={needActions(row)} busy={Boolean(busy) || demoBoard || Boolean(row.pending)} kind={rowBumpKind(row)} nextVersion={bumpTo} canBump={!row.missing && !row.error && Boolean(row.localVersion)} hint={rowRecoveryHint(row)} onkind={(kind) => bumpKind = { ...bumpKind, [row.id]: kind }} onbump={() => void startBump([row.id])} />
											</div>
										</td>
										<td class="mono" class:ahead={row.unpublishedAhead}>
											{#if row.pending}
												<CellWait label={`Reading version for ${row.id}`} />
											{:else}
												{#if row.private && !row.missing && !row.error}
													{row.localVersion?.trim() || '—'} · <button type="button" class="private-link"
														aria-label={`Remove npm private flag for ${row.id}`}
														use:tip={packagePrivacyHint()}
														disabled={Boolean(busy) || demoBoard}
														onclick={() => void startPackagePrivacy(row.id)}>private</button>
												{:else}
													{fleetVersionLabel(row)}
												{/if}
												{#if row.npm.name && row.npm.status !== 'none'}
													<a
														class="live-link npm-page"
														href={npmPackageHref(row.npm.name)}
														target="_blank"
														rel="noopener noreferrer"
														aria-label={`Open ${row.npm.name} on npm`}
														use:tip={`Open ${row.npm.name} on npm`}
													><Icon icon="lucide:external-link" /></a>
												{/if}
											{/if}
										</td>
										<td class="small">
											{#if row.pending}<CellWait label={`Reading git for ${row.id}`} />{:else}<GitSummary text={gitSummary(row)} cue={branchCue(row)} dirty={row.git.dirty} busy={Boolean(busy) || demoBoard} onswitch={() => void startSwitch(row.id)} />{/if}
										</td>
										<td>
											{#if row.pending}
												<CellWait label={`Reading pins for ${row.id}`} />
											{:else if row.pins.length}
												<div class="pins">
													{#each row.pins as pin (pin.fromFile + pin.name)}
														<span class={`pin ${pinTone(pin)}`} use:tip={`${pin.fromFile} package.json · ${pin.spec}${pin.note ? ` · ${pin.note}` : ''}`}>
															{pinLabel(pin)}
														</span>
													{/each}
												</div>
											{:else}
												<span class="dim">—</span>
											{/if}
										</td>
										<td class="fleet-actions-cell">
											{#if row.pending}
												<CellWait label={`Reading needs for ${row.id}`} />
											{:else}
												<div class="need-cell">
													<FleetActions id={row.id} actions={needActions(row)} busy={Boolean(busy) || demoBoard} kind={rowBumpKind(row)} nextVersion={bumpTo} canBump={!row.missing && !row.error && Boolean(row.localVersion)} hint={rowRecoveryHint(row)} onkind={(kind) => bumpKind = { ...bumpKind, [row.id]: kind }} onbump={() => void startBump([row.id])} />
													{#each leftoverBadges(row) as badge (badge.text)}
														<Tooltip title={badge.title ?? badge.text}>
															<span class={`badge ${badge.tone}`}>{badge.text}</span>
														</Tooltip>
													{/each}
												</div>
											{/if}
										</td>
									</tr>
								{/each}
								{#if !rosterReady && !inventory}
									<tr><td class="empty" colspan="6"><CellWait label="Reading fleet…" showLabel /></td></tr>
								{:else if !visibleProjects.length}
									<tr>
										<td class="empty" colspan="6">
											{#if showLocalOnly}
												No local-only projects. Check a row and Keep local, or choose Show all.
											{:else if archivedIds.length && !showArchived}
												No visible rows. Open Archived to Restore hidden projects.
											{:else}
												Nothing enrolled yet. Open Add projects, scan a folder, tick the ones you ship, then write.
											{/if}
										</td>
									</tr>
								{/if}
							</tbody>
						</table>
					</div>
					{:else}
					{#if visibleProjects.length}
						<label class="fleet-cards-all">
							<input
								type="checkbox"
								aria-label="Select all fleet rows"
								checked={fleetAllChecked}
								indeterminate={fleetSomeChecked}
								onchange={(event) => toggleFleetAll(event.currentTarget.checked)}
							/>
							Select all
						</label>
					{/if}
					<div class="fleet-cards" role="list">
						{#each visibleProjects as row (row.id)}
							{@const projectMeta = fleetProjectMeta(row.id, row.npm.name, row.path)}
							{@const bumpTo = nextCutVersion(row, rowBumpKind(row))}
							<article class="fleet-card" class:picked={Boolean(selectedIds[row.id])} role="listitem">
								<header class="fleet-card-head">
									<div class="fleet-card-title">
										<input type="checkbox" aria-label={`select ${row.id}`} bind:checked={selectedIds[row.id]} />
										<span class="id">{row.id}</span>
									</div>
									<p class="ver mono" class:ahead={row.unpublishedAhead}>
										{#if row.pending}
											<CellWait label={`Reading version for ${row.id}`} />
										{:else}
											{row.localVersion?.trim() || '—'}
										{/if}
									</p>
								</header>
								<div class="fleet-card-body">
								<div class="fleet-card-tools">
									<CrossChips compact chips={chipsFor(row.id, 'fleet')} onOpen={(kind) => openCross(row.id, kind)} />
									<IconButton
										compact
										icon="lucide:refresh-cw"
										label={`Refresh ${row.id}`}
										title="Re-read this row (package.json, git, npm). Does not fetch remotes or reload Sites/Ports."
										disabled={Boolean(busy)}
										onclick={() => void refreshRows([row.id])}
									/>
									<IconButton
										compact
										icon="lucide:clipboard"
										label={`Copy path for ${row.id}`}
										title={copiedKey === `path:${row.id}` ? 'Copied' : `Copy path\n${row.path}`}
									onclick={() => void copyValue(`path:${row.id}`, row.path)}
								/>
								</div>
								{#if !row.pending && (fleetVersionNote(row) || projectMeta || localOnlyCoversId(row.id, localOnlySet) || (row.npm.name && row.npm.status !== 'none'))}
									<p class="card-facts">
										{#if row.private && !row.missing && !row.error}
											<button type="button" class="private-link"
												aria-label={`Remove npm private flag for ${row.id}`}
												use:tip={packagePrivacyHint()}
												disabled={Boolean(busy) || demoBoard}
												onclick={() => void startPackagePrivacy(row.id)}>private</button>
										{:else if fleetVersionNote(row)}
											<span class:ahead={row.unpublishedAhead}>{fleetVersionNote(row)}</span>
										{/if}
										{#if row.npm.name && row.npm.status !== 'none'}
											<a
												class="live-link npm-page"
												href={npmPackageHref(row.npm.name)}
												target="_blank"
												rel="noopener noreferrer"
												aria-label={`Open ${row.npm.name} on npm`}
												use:tip={`Open ${row.npm.name} on npm`}
											><Icon icon="lucide:external-link" /></a>
										{/if}
										{#if projectMeta}<span>{projectMeta}</span>{/if}
										{#if localOnlyCoversId(row.id, localOnlySet)}<span>local only</span>{/if}
									</p>
								{/if}
								<div class="small">
									{#if row.pending}<CellWait label={`Reading git for ${row.id}`} />{:else}<GitSummary text={gitSummary(row)} cue={branchCue(row)} dirty={row.git.dirty} busy={Boolean(busy) || demoBoard} onswitch={() => void startSwitch(row.id)} />{/if}
								</div>
								{#if row.pending}
									<CellWait label={`Reading pins for ${row.id}`} />
								{:else if row.pins.length}
									<div class="pins">
										{#each row.pins as pin (pin.fromFile + pin.name)}
											<span class={`pin ${pinTone(pin)}`} use:tip={`${pin.fromFile} package.json · ${pin.spec}${pin.note ? ` · ${pin.note}` : ''}`}>
												{pinLabel(pin)}
											</span>
										{/each}
									</div>
								{/if}
								<div class="need">
									{#if row.pending}
										<CellWait label={`Reading needs for ${row.id}`} />
									{:else}
										<FleetActions id={row.id} actions={needActions(row)} busy={Boolean(busy) || demoBoard} kind={rowBumpKind(row)} nextVersion={bumpTo} canBump={!row.missing && !row.error && Boolean(row.localVersion)} hint={rowRecoveryHint(row)} onkind={(kind) => bumpKind = { ...bumpKind, [row.id]: kind }} onbump={() => void startBump([row.id])} />
										{#each leftoverBadges(row) as badge (badge.text)}
											<Tooltip title={badge.title ?? badge.text}>
												<span class={`badge ${badge.tone}`}>{badge.text}</span>
											</Tooltip>
										{/each}
									{/if}
								</div>
								</div>
							</article>
						{:else}
							<p class="empty">
								{#if !rosterReady && !inventory}
									<CellWait label="Reading fleet…" showLabel />
								{:else if showLocalOnly}
									No local-only projects. Check a card and Keep local, or choose Show all.
								{:else if archivedIds.length && !showArchived}
									No visible rows. Open Archived to Restore hidden projects.
								{:else}
									Nothing enrolled yet. Open Add projects, scan a folder, tick the ones you ship, then write.
								{/if}
							</p>
						{/each}
					</div>
					{/if}

					<p class="legend">
						{ACTION_HELP} Every write opens a plan. Publish includes any needed version bump and push.
					</p>
				</section>
			</div>
		{:else if !isPortsPluginTab(tab) && tab !== 'today' && tab !== 'fleet'}
			{#each siteBoards as board (board.plugin + board.title)}
				{@const siteCols = siteTableColumns(board.plugin, board.columns)}
				{@const viewRows = visibleBoardRows(board)}
				{@const checkedOnBoard = checkedBoardSiteIds(board)}
				<section class="panel hud-frame plugin-board">
					<div class="section-head">
						<div>
							<h2>{board.title}</h2>
							<InfoHint
								summary={board.plugin === 'filepress'
									? 'Content sites. Add sites lists folders FilePress does not see as a sibling. Check rows, then Land, Sync, or Ship. Keep local drops Land until you Include; the site stays here to run and update. Archive hides a site from Today until you Restore. Git push is on Fleet.'
									: board.plugin === 'featurefacts'
										? 'Repos with a FeatureFacts register. Label shows the card and the list. Update label is the only write.'
										: 'Check rows, then run a job on the selection.'}
								detail={siteBoardHelp(board)}
							/>
						</div>
						{@render layoutToggle()}
						</div>
					<div class="panel-tools">
						<div class="tool-band">
							<SelectionGroups
								groups={selectionGroups}
								checkedIds={board.rows.filter((row) => selectedSites[row.id]).map((row) => row.id)}
								presentIds={board.rows.map((row) => row.id)}
								busy={writesLocked}
								onapply={(ids) => applySiteGroup(board.rows, ids)}
								onsave={(name) =>
									saveSelectionGroup(
										name,
										board.rows.filter((row) => selectedSites[row.id]).map((row) => row.id),
									)}
								ondelete={deleteSelectionGroup}
							/>
							{#if localOnlyIds.length}
								<Tooltip title="Local-only sites stay on this list. This only hides them from Today Land until you Include.">
									<button type="button" class="chip" class:on={showLocalOnly} aria-pressed={showLocalOnly} onclick={() => (showLocalOnly = !showLocalOnly)}>
										{showLocalOnly ? 'Show all' : `Local only (${localOnlyIds.length})`}
									</button>
								</Tooltip>
							{/if}
							{#if archivedIds.length}
								<Tooltip title={showArchived ? 'Hide archived sites and fleet rows again.' : 'Show archived sites so you can Restore them to Today Land.'}>
									<button type="button" class="chip" class:on={showArchived} aria-pressed={showArchived} onclick={() => (showArchived = !showArchived)}>
										{showArchived ? 'Hide archived' : `Archived (${archivedIds.length})`}
									</button>
								</Tooltip>
							{/if}
						</div>
						<div class="tool-band">
							{#snippet siteWrites()}
								{#if board.plugin === 'filepress'}
									{@const landIds = viewRows
										.filter((row) => selectedSites[row.id] && inShipQueue(row.id))
										.map((row) => row.id)}
									{@const syncIds = viewRows
										.filter((row) => selectedSites[row.id] && siteNeedsEngineSync(row.cells))
										.map((row) => row.id)}
									{#if landIds.length}
										<Tooltip title="Plans Sync → Push → Ship for the checked sites. This count is the checkboxes, not Today’s waiting list. Confirm in the modal. While a batch is running, this adds the checked sites to the queue.">
											<button class="btn btn-write" disabled={Boolean(busy) && !applying} onclick={() => queueWrite('land', landIds, () => void startLand(landIds))}>
												<Icon icon="lucide:plane-landing" />
												{applying ? 'Queue land' : 'Land checked'} ({landIds.length})
											</button>
										</Tooltip>
									{/if}
									{#if syncIds.length}
										<Tooltip title="Retargets getfilepress and merges headers for the checked sites that are behind. Confirm in the modal.">
											<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, 'sync', syncIds, 'Sync engine')}>
												<Icon icon="lucide:refresh-cw" />
												Sync engine ({syncIds.length})
											</button>
										</Tooltip>
									{/if}
								{/if}
								{#if board.plugin === 'featurefacts' && checkedOnBoard.length}
									<Tooltip title="Refreshes the candidate list for each checked repo. Does not write the label and does not confirm capabilities. Confirm in the modal.">
										<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, 'scan', checkedOnBoard, 'Scan')}>
											<Icon icon="lucide:scan" />
											Scan ({checkedOnBoard.length})
										</button>
									</Tooltip>
									<Tooltip title="Opens the label for each checked repo, one at a time. Next leaves that file alone. Update label is the only write.">
										<button class="btn" disabled={Boolean(busy)} onclick={() => startFeatureLabelQueue(checkedOnBoard)}>
											<Icon icon="lucide:tag" />
											Label ({checkedOnBoard.length})
										</button>
									</Tooltip>
								{/if}
								{#each boardActions(board).filter((act) => act.id !== 'label') as act (act.id)}
									{@const ready = checkedSiteIds(board, act.id)}
									{#if ready.length}
										{@const icon = actionIcon(act)}
										{@const bulkLabel = board.plugin === 'xfacts' && act.id === 'refresh' ? 'Add labels' : act.label}
										<Tooltip
											title={board.plugin === 'xfacts' && act.id === 'refresh'
												? 'Writes missing AppFacts, FeatureFacts, and SkillFacts. Leaves an existing label in place. Confirm in the modal.'
												: `Shows what ${act.label.toLowerCase()} would do for the checked sites. Confirm in the modal.`}
										>
											<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, act.id, ready, bulkLabel)}>
												{#if icon}<Icon {icon} />{/if}
												{bulkLabel} ({ready.length})
											</button>
										</Tooltip>
									{/if}
								{/each}
							{/snippet}
							<div class="toolbar-primary">{@render siteWrites()}</div>
							{#if board.plugin === 'filepress' || board.plugin === 'featurefacts' || checkedOnBoard.length}
								<OverflowMenu>
									<div class="toolbar-compact">{@render siteWrites()}</div>
									{#if board.plugin === 'featurefacts'}
										<Tooltip title={demoBoard ? 'Leave demo to init a FeatureFacts register.' : 'Scan a folder for repos with no .featurefacts/ yet. Init writes an empty register. It does not scan code.'}>
											<button class="btn" disabled={Boolean(busy) || demoBoard} onclick={() => openAddFacts()}>
												<Icon icon="lucide:folder-plus" />
												Add repos
											</button>
										</Tooltip>
									{/if}
									{#if board.plugin === 'filepress'}
										<Tooltip title={demoBoard ? 'Leave demo to add FilePress sites.' : 'Scan a folder for getfilepress + filepress.config.ts, then add the ticked sites to FilePress. Workspace siblings already appear.'}>
											<button class="btn" disabled={Boolean(busy) || demoBoard} onclick={() => openAddSites()}>
												<Icon icon="lucide:folder-plus" />
												Add sites
											</button>
										</Tooltip>
									{/if}
									{#if checkedOnBoard.length}
										<Tooltip title={showArchived ? 'Puts checked sites back on Today Land. Folder was never moved.' : 'Hides checked sites from Today Land and this list. Folder and port stay.'}>
											<button class="btn" disabled={Boolean(busy)} onclick={() => void startArchive(checkedOnBoard, showArchived)}>
												<Icon icon={showArchived ? 'lucide:archive-restore' : 'lucide:archive'} />
												{showArchived ? 'Restore' : 'Archive'} ({checkedOnBoard.length})
											</button>
										</Tooltip>
										<Tooltip
											title={showLocalOnly
												? 'Puts checked sites back on Today Land. The folder stays; you can still Sync and run locally either way.'
												: 'Stays on Sites to run and update. Drops off Today Land until you Include.'}
										>
											<button class="btn" disabled={Boolean(busy)} onclick={() => void applyLocalOnly(checkedOnBoard, showLocalOnly)}>
												<Icon icon={showLocalOnly ? 'lucide:globe' : 'lucide:house'} />
												{showLocalOnly ? 'Include' : 'Keep local'} ({checkedOnBoard.length})
											</button>
										</Tooltip>
									{/if}
								</OverflowMenu>
							{/if}
						</div>
					</div>
					{#if fleetLayout === 'list'}
					<div class="table-wrap">
						<table>
							<thead>
								<tr>
									<th class="tick">
										<input
											type="checkbox"
											aria-label={`Select all ${board.title} rows`}
											checked={siteAllChecked(board)}
											indeterminate={viewRows.some((row) => selectedSites[row.id]) && !siteAllChecked(board)}
											onchange={(event) => toggleSiteAll(board, event.currentTarget.checked)}
										/>
									</th>
									<th>{board.rowLabel ?? 'site'}</th>
									{#each siteCols as col (col.id)}
										<th>{col.label}</th>
									{/each}
									<th>plugin jobs</th>
								</tr>
							</thead>
							<tbody>
								{#each viewRows as row (row.id)}
									{@const liveHref = pluginRowOpenHref(row)}
									{@const localHref = siteLocalHref(row.id, leaseBoardAll?.rows ?? [])}
									{@const rowNote = pluginRowNote(board.plugin, row.cells)}
									<tr>
										<td class="tick">
											<input type="checkbox" aria-label={`select ${row.id}`} bind:checked={selectedSites[row.id]} />
										</td>
										<td>
											<div class="project-cell">
												{#if liveHref}
													<a
														class="id live-link"
														href={liveHref}
														target="_blank"
														rel="noopener noreferrer"
														use:tip={`Open ${liveHref} in a new tab`}
													>{row.label ?? row.id}</a>
												{:else}
													<span class="id">{row.label ?? row.id}</span>
												{/if}
												<CrossChips compact chips={chipsFor(row.id, 'sites')} onOpen={(kind) => openCross(row.id, kind)} />
												{#if localOnlyCoversId(row.id, localOnlySet)}
													<span class="chip quiet">local only</span>
												{/if}
												{#if rowNote}<span class="chip quiet">{rowNote}</span>{/if}
											</div>
										</td>
										{#each siteCols as col (col.id)}
											{@const cellLabel = siteCellValue(col.id, row.cells)}
											{@const cellLinks = pluginCellLinks(row, col.id, cellLabel)}
											{@const clip = col.id === 'agent' ? pluginListPreview(cellLinks) : null}
											<td class="small" class:mono={col.id === 'engine'} class:clip={Boolean(clip?.rest)}>
												{#if cellLinks.length}
													{@const shown = clip?.rest ? clip.shown : cellLinks}
													<span class:cell-clip={Boolean(clip?.rest)} use:tip={clip?.tip ?? ''}>
														{#each shown as item, i (`${col.id}:${item.label}:${i}`)}
															{#if i > 0}<span class="dim"> · </span>{/if}
															{#if item.href}
																<a class="live-link" href={item.href} target="_blank" rel="noopener noreferrer" use:tip={`Open ${item.href}`}>{item.label}</a>
															{:else}
																<span>{item.label}</span>
															{/if}
														{/each}
														{#if clip?.rest}<span class="clip-more">+{clip.rest}</span>{/if}
													</span>
												{:else}
													{cellLabel}
												{/if}
											</td>
										{/each}
										<td class="jobs">
											<div class="bump">
												{#if localHref}
													<Tooltip title={`Open ${localHref}`}>
														<a
															class="open-link"
															href={localHref}
															target="localslip-open"
															rel="noopener"
															aria-label={`Open ${row.label ?? row.id} locally`}
														>
															<Icon icon="lucide:square-arrow-out-up-right" />
														</a>
													</Tooltip>
												{/if}
												{#if board.plugin === 'filepress' && inShipQueue(row.id)}
													<Tooltip title="Plans Sync → Push → Ship for this site. Confirm in the modal.">
														<button class="btn btn-sm btn-write" disabled={Boolean(busy)} onclick={() => startLand([row.id])}>
															<Icon icon="lucide:plane-landing" />
															Land
														</button>
													</Tooltip>
												{/if}
												{#if board.plugin === 'filepress' && siteNeedsEngineSync(row.cells)}
													<Tooltip title="Retargets getfilepress and merges headers if needed. Confirm in the modal.">
														<button
															class="btn btn-sm btn-write"
															disabled={Boolean(busy)}
															onclick={() => startPluginJob(board.plugin, 'sync', [row.id], siteSyncLabel(row.cells))}
														>
															<Icon icon="lucide:refresh-cw" />
															{siteSyncLabel(row.cells)}
														</button>
													</Tooltip>
												{/if}
												{#each row.actions.filter((act) => sitePluginJobVisible(board.plugin, act.id) && (act.id !== 'ship' || inShipQueue(row.id))) as act (act.id)}
													{@const icon = actionIcon(act)}
													<Tooltip title={pluginActionTip(board.plugin, act)}>
														<button
															class="btn btn-sm"
															disabled={Boolean(busy)}
															onclick={() => {
																if (board.plugin === 'featurefacts' && act.id === 'label') labelQueue = [];
																startPluginJob(board.plugin, act.id, [row.id], act.label);
															}}
														>
															{#if icon}<Icon {icon} />{/if}
															{act.label}
														</button>
													</Tooltip>
												{/each}
											</div>
										</td>
									</tr>
								{/each}
								{#if !viewRows.length}
									<tr>
										<td class="empty" colspan={siteCols.length + 3}>
											{#if showLocalOnly}
												No local-only sites. Check a row and Keep local, or choose Show all.
											{:else if archivedIds.length && !showArchived}
												No visible rows. Open Archived to Restore hidden sites.
											{:else}
												No rows from this plugin.
											{/if}
										</td>
									</tr>
								{/if}
							</tbody>
						</table>
					</div>
					{:else}
					{#if viewRows.length}
						<label class="fleet-cards-all">
							<input
								type="checkbox"
								aria-label={`Select all ${board.title} rows`}
								checked={siteAllChecked(board)}
								indeterminate={viewRows.some((row) => selectedSites[row.id]) && !siteAllChecked(board)}
								onchange={(event) => toggleSiteAll(board, event.currentTarget.checked)}
							/>
							Select all
						</label>
					{/if}
					<div class="fleet-cards" role="list">
						{#each viewRows as row (row.id)}
							{@const liveHref = pluginRowOpenHref(row)}
							{@const localHref = siteLocalHref(row.id, leaseBoardAll?.rows ?? [])}
							{@const rowNote = pluginRowNote(board.plugin, row.cells)}
							<article class="fleet-card" class:picked={Boolean(selectedSites[row.id])} role="listitem">
								<header class="fleet-card-head">
									<div class="fleet-card-title">
										<input type="checkbox" aria-label={`select ${row.id}`} bind:checked={selectedSites[row.id]} />
										{#if liveHref}
											<a class="id live-link" href={liveHref} target="_blank" rel="noopener noreferrer" use:tip={`Open ${liveHref} in a new tab`}>{row.label ?? row.id}</a>
										{:else}
											<span class="id">{row.label ?? row.id}</span>
										{/if}
									</div>
								</header>
								<div class="fleet-card-body">
									<div class="fleet-card-tools">
										<CrossChips compact chips={chipsFor(row.id, 'sites')} onOpen={(kind) => openCross(row.id, kind)} />
										{#if localOnlyCoversId(row.id, localOnlySet)}<span class="chip quiet">local only</span>{/if}
										{#if rowNote}<span class="chip quiet">{rowNote}</span>{/if}
									</div>
									{#each siteCols as col (col.id)}
										{@const cellLabel = siteCellValue(col.id, row.cells)}
										{@const cellLinks = pluginCellLinks(row, col.id, cellLabel)}
										{@const clip = col.id === 'agent' ? pluginListPreview(cellLinks) : null}
										<p class="card-field">
											<span class="k">{col.label}</span>
											{#if cellLinks.length}
												{@const shown = clip?.rest ? clip.shown : cellLinks}
												<span class:cell-clip={Boolean(clip?.rest)} use:tip={clip?.tip ?? ''}>
													{#each shown as item, i (`${col.id}:${item.label}:${i}`)}
														{#if i > 0}<span class="dim"> · </span>{/if}
														{#if item.href}
															<a class="live-link" href={item.href} target="_blank" rel="noopener noreferrer" use:tip={`Open ${item.href}`}>{item.label}</a>
														{:else}
															<span>{item.label}</span>
														{/if}
													{/each}
													{#if clip?.rest}<span class="clip-more">+{clip.rest}</span>{/if}
												</span>
											{:else}
												{cellLabel}
											{/if}
										</p>
									{/each}
									<div class="card-actions">
										<div class="bump">
											{#if localHref}
												<Tooltip title={`Open ${localHref}`}>
													<a class="open-link" href={localHref} target="localslip-open" rel="noopener" aria-label={`Open ${row.label ?? row.id} locally`}>
														<Icon icon="lucide:square-arrow-out-up-right" />
													</a>
												</Tooltip>
											{/if}
											{#if board.plugin === 'filepress' && inShipQueue(row.id)}
												<Tooltip title="Plans Sync → Push → Ship for this site. Confirm in the modal.">
													<button class="btn btn-sm btn-write" disabled={Boolean(busy)} onclick={() => startLand([row.id])}>
														<Icon icon="lucide:plane-landing" />
														Land
													</button>
												</Tooltip>
											{/if}
											{#if board.plugin === 'filepress' && siteNeedsEngineSync(row.cells)}
												<Tooltip title="Retargets getfilepress and merges headers if needed. Confirm in the modal.">
													<button class="btn btn-sm btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, 'sync', [row.id], siteSyncLabel(row.cells))}>
														<Icon icon="lucide:refresh-cw" />
														{siteSyncLabel(row.cells)}
													</button>
												</Tooltip>
											{/if}
											{#each row.actions.filter((act) => sitePluginJobVisible(board.plugin, act.id) && (act.id !== 'ship' || inShipQueue(row.id))) as act (act.id)}
												{@const icon = actionIcon(act)}
												<Tooltip title={pluginActionTip(board.plugin, act)}>
													<button class="btn btn-sm" disabled={Boolean(busy)} onclick={() => {
														if (board.plugin === 'featurefacts' && act.id === 'label') labelQueue = [];
														startPluginJob(board.plugin, act.id, [row.id], act.label);
													}}>
														{#if icon}<Icon {icon} />{/if}
														{act.label}
													</button>
												</Tooltip>
											{/each}
										</div>
									</div>
								</div>
							</article>
						{:else}
							<p class="empty">
								{#if showLocalOnly}
									No local-only sites. Check a card and Keep local, or choose Show all.
								{:else if archivedIds.length && !showArchived}
									No visible rows. Open Archived to Restore hidden sites.
								{:else}
									No rows from this plugin.
								{/if}
							</p>
						{/each}
					</div>
					{/if}
				</section>
			{:else}
				{@const plugMeta = pluginTabs.find((plug) => plug.id === canonicalizeTab(tab))}
				<section class="panel hud-frame plugin-board">
					<div class="section-head">
						<div>
							<h2>{plugMeta?.label ?? canonicalizeTab(tab)}</h2>
							{#if !pluginsReady}
								<p class="hint">Reading {plugMeta?.label ?? 'plugin'}…</p>
							{:else}
								<p class="hint">{companionHint(canonicalizeTab(tab))}</p>
							{/if}
						</div>
					</div>
					{#if !pluginsReady}
						<div class="table-wrap">
							<table>
								<thead>
									<tr>
										<th class="tick"></th>
										<th>site</th>
										<th>engine</th>
										<th>plugin jobs</th>
									</tr>
								</thead>
								<tbody>
									<tr>
										<td class="empty" colspan="4"><CellWait label={`Reading ${plugMeta?.label ?? 'plugin'}…`} showLabel /></td>
									</tr>
								</tbody>
							</table>
						</div>
					{/if}
				</section>
			{/each}
		{:else if isPortsPluginTab(tab)}
			{#if !pluginsReady && !portBoards.length}
				<section class="panel hud-frame plugin-board">
					<div class="section-head">
						<div>
							<h2>LocalSlip Ports</h2>
							<p class="hint">Reading ports…</p>
						</div>
					</div>
					<div class="table-wrap">
						<table>
							<thead>
								<tr>
									<th class="tick"></th>
									<th>lease</th>
									<th>port</th>
									<th>plugin jobs</th>
								</tr>
							</thead>
							<tbody>
								<tr>
									<td class="empty" colspan="4"><CellWait label="Reading ports…" showLabel /></td>
								</tr>
							</tbody>
						</table>
					</div>
				</section>
			{:else if !portBoards.length}
				<section class="panel hud-frame">
					<h2>LocalSlip Ports</h2>
					<p class="hint">{companionHint('localslip')}</p>
				</section>
			{:else}
				<div class="subtabs" role="tablist" aria-label="Port views">
					<button
						type="button"
						role="tab"
						id="tab-leases"
						aria-controls="pane-ports"
						aria-selected={portPane === 'leases'}
						class:active={portPane === 'leases'}
						onclick={() => setPortPane('leases')}
					>
						Leases
						{#if leaseBoard}<span class="count quiet">{leaseBoard.rows.length}</span>{/if}
					</button>
					<button
						type="button"
						role="tab"
						id="tab-stacks"
						aria-controls="pane-ports"
						aria-selected={portPane === 'stacks'}
						class:active={portPane === 'stacks'}
						onclick={() => setPortPane('stacks')}
					>
						Stacks
						{#if portFamilyCards.length}<span class="count quiet">{portFamilyCards.length}</span>{/if}
					</button>
					<button
						type="button"
						role="tab"
						id="tab-observed"
						aria-controls="pane-ports"
						aria-selected={portPane === 'observed'}
						class:active={portPane === 'observed'}
						onclick={() => setPortPane('observed')}
					>
						Observed
						{#if observedBoard}<span class="count quiet">{observedBoard.rows.length}</span>{/if}
					</button>
				</div>
				{#if portPane === 'stacks'}
					<section class="panel hud-frame plugin-board" id="pane-ports" aria-labelledby="tab-stacks">
						<div class="section-head">
							<div>
								<h2>Stacks</h2>
								<InfoHint
									summary="One row per family. Start and Stop run that family’s leases."
									detail="A stack is fleet + lease ids that share a stem (hyphens fold; -site and -api strip). Each button plans first, then confirm. Claim and release stay on the localslip CLI."
								/>
							</div>
							{@render layoutToggle()}
						</div>
						{#if portFamilyCards.length && fleetLayout === 'list'}
							<div class="table-wrap">
								<table>
									<thead>
										<tr>
											<th>stack</th>
											<th>status</th>
											<th>leases</th>
											<th></th>
										</tr>
									</thead>
									<tbody>
										{#each portFamilyCards as family (family.stem)}
											<tr>
												<td>
													<div class="project-cell">
														<span class="id">{family.label}</span>
													</div>
												</td>
												<td class="small">{family.bits}</td>
												<td class="small dim">{family.leaseIds.join(' · ') || '—'}</td>
												<td>
													<div class="port-actions">
														<Tooltip title="Plans start for every unparked lease in this family. Confirm in the modal.">
															<button
																class="btn btn-sm btn-write"
																disabled={Boolean(busy) || !stackCanStart(family)}
																onclick={() => startFamilyJob('start', family.leaseIds)}
															>
																<Icon icon="lucide:play" />
																Start
															</button>
														</Tooltip>
														<Tooltip title="Plans stop for every unparked lease in this family. Confirm in the modal.">
															<button
																class="btn btn-sm btn-write"
																disabled={Boolean(busy) || !stackCanStop(family)}
																onclick={() => startFamilyJob('stop', family.leaseIds)}
															>
																<Icon icon="lucide:square" />
																Stop
															</button>
														</Tooltip>
													</div>
												</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{:else if portFamilyCards.length}
							<div class="fleet-cards" role="list">
								{#each portFamilyCards as family (family.stem)}
									<article class="fleet-card" role="listitem">
										<header class="fleet-card-head">
											<div class="fleet-card-title">
												<span class="id">{family.label}</span>
											</div>
										</header>
										<div class="fleet-card-body">
											<p class="card-field"><span class="k">status</span>{family.bits}</p>
											<p class="card-field"><span class="k">leases</span>{family.leaseIds.join(' · ') || '—'}</p>
											<div class="card-actions">
												<div class="port-actions">
													<Tooltip title="Plans start for every unparked lease in this family. Confirm in the modal.">
														<button class="btn btn-sm btn-write" disabled={Boolean(busy) || !stackCanStart(family)} onclick={() => startFamilyJob('start', family.leaseIds)}>
															<Icon icon="lucide:play" />
															Start
														</button>
													</Tooltip>
													<Tooltip title="Plans stop for every unparked lease in this family. Confirm in the modal.">
														<button class="btn btn-sm btn-write" disabled={Boolean(busy) || !stackCanStop(family)} onclick={() => startFamilyJob('stop', family.leaseIds)}>
															<Icon icon="lucide:square" />
															Stop
														</button>
													</Tooltip>
												</div>
											</div>
										</div>
									</article>
								{/each}
							</div>
						{:else if pluginsReady}
							<p class="dim small">No stacks yet. A family appears when a fleet row and a lease share a stem.</p>
						{/if}
					</section>
				{:else if visiblePortBoard}
					{@const board = visiblePortBoard}
					{@const leaseActions = portPane === 'leases'}
					{@const portCols = portTableColumns(board.plugin, portPane, board.columns)}
					{@const viewRows = portPane === 'observed' ? observedViewRows : leaseViewRows}
					<section class="panel hud-frame plugin-board" id="pane-ports" aria-labelledby={portPane === 'observed' ? 'tab-observed' : 'tab-leases'}>
						<div class="section-head">
							<div>
								<h2>{board.title}</h2>
								<InfoHint
									summary={leaseActions
										? 'Named leases. Start and Stop run the recipe detached. Stacks live on the Stacks subtab.'
										: 'Observed listeners only. Claim and release stay on the localslip CLI.'}
									detail={board.note}
								/>
							</div>
							{@render layoutToggle()}
						</div>
						{#if leaseActions}
							{@const checkedFamilies = familyIdsFromChecked()}
							<div class="panel-tools">
								<div class="tool-band">
									<SelectionGroups
										groups={selectionGroups}
										checkedIds={board.rows.filter((row) => selectedPorts[row.id]).map((row) => row.id)}
										presentIds={board.rows.map((row) => row.id)}
										busy={Boolean(busy)}
										onapply={(ids) => applyPortGroup(board.rows, ids)}
										onsave={(name) =>
											saveSelectionGroup(
												name,
												board.rows.filter((row) => selectedPorts[row.id]).map((row) => row.id),
											)}
										ondelete={deleteSelectionGroup}
									/>
									{#if parkedLeaseCount}
										<Tooltip title="Parked leases keep their port. Unpark does not start them.">
											<button type="button" class="chip" class:on={showParked} aria-pressed={showParked} onclick={() => (showParked = !showParked)}>
												{showParked ? 'Hide parked' : `Parked (${parkedLeaseCount})`}
											</button>
										</Tooltip>
									{/if}
								</div>
								<div class="tool-band">
									{#snippet portWrites()}
										{#each boardActions(board).filter((act) => act.id !== 'label') as act (act.id)}
											{@const ready = checkedPortIds(board, act.id)}
											{#if (act.id === 'start' || act.id === 'stop') && ready.length}
												{@const icon = actionIcon(act)}
												<Tooltip title={`Shows what ${act.label.toLowerCase()} would do for the checked leases. Confirm in the modal.`}>
													<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, act.id, ready, act.label)}>
														{#if icon}<Icon {icon} />{/if}
														{act.label} ({ready.length})
													</button>
												</Tooltip>
											{/if}
										{/each}
										{#if checkedFamilies.length}
											<Tooltip title="Plans start for every unparked lease in the checked families.">
												<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startFamilyJob('start')}>
													<Icon icon="lucide:play" />
													Start family
												</button>
											</Tooltip>
											<Tooltip title="Plans stop for every unparked lease in the checked families.">
												<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startFamilyJob('stop')}>
													<Icon icon="lucide:square" />
													Stop family
												</button>
											</Tooltip>
										{/if}
									{/snippet}
									<div class="toolbar-primary">{@render portWrites()}</div>
									{#if checkedFamilies.length || boardActions(board).some((act) => (act.id === 'start' || act.id === 'stop') && checkedPortIds(board, act.id).length) || quietSiteIds.length || guessRecipeIds.length || boardActions(board).some((act) => act.id !== 'start' && act.id !== 'stop' && checkedPortIds(board, act.id).length)}
										<OverflowMenu>
											<div class="toolbar-compact">{@render portWrites()}</div>
											{#if quietSiteIds.length}
												<Tooltip title="Stops every listening *-site lease. The dashboard stays up. Confirm lists names.">
													<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, 'quiet', quietSiteIds, 'Quiet sites')}>
														<Icon icon="lucide:moon" />
														Quiet sites ({quietSiteIds.length})
													</button>
												</Tooltip>
											{/if}
											{#if guessRecipeIds.length}
												<Tooltip title="Saves a guessed folder and command for every lease that has none. Does not start.">
													<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, 'recipe-all', guessRecipeIds, 'Save all guesses')}>
														<Icon icon="lucide:save" />
														Save all guesses ({guessRecipeIds.length})
													</button>
												</Tooltip>
											{/if}
											{#each boardActions(board).filter((act) => act.id !== 'label') as act (act.id)}
												{@const ready = checkedPortIds(board, act.id)}
												{#if act.id !== 'start' && act.id !== 'stop' && ready.length}
													{@const icon = actionIcon(act)}
													<Tooltip title={`Shows what ${act.label.toLowerCase()} would do for the checked leases. Confirm in the modal.`}>
														<button class="btn btn-write" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, act.id, ready, act.label)}>
															{#if icon}<Icon {icon} />{/if}
															{act.label} ({ready.length})
														</button>
													</Tooltip>
												{/if}
											{/each}
										</OverflowMenu>
									{/if}
								</div>
							</div>
						{/if}
						{#if leaseActions}
							<PortFilterBar variant="leases" bind:filters={leaseFilters} shown={viewRows.length} total={board.rows.length} />
						{:else}
							<PortFilterBar variant="observed" bind:filters={observedFilters} shown={viewRows.length} total={board.rows.length} />
						{/if}
						{#if fleetLayout === 'list'}
						<div class="table-wrap">
							<table>
								<thead>
									<tr>
										{#if leaseActions}
											<th class="tick">
										<input
											type="checkbox"
											aria-label={`Select all ${board.title} rows`}
											checked={portAllChecked(viewRows)}
											indeterminate={viewRows.some((row) => selectedPorts[row.id]) && !portAllChecked(viewRows)}
											onchange={(event) => togglePortAll(viewRows, event.currentTarget.checked)}
										/>
											</th>
										{/if}
										<th>{board.rowLabel ?? 'name'}</th>
										{#each portCols as col (col.id)}
											<th>{col.label}</th>
										{/each}
										<th></th>
									</tr>
								</thead>
								<tbody>
									{#each viewRows as row (row.id)}
										<tr>
											{#if leaseActions}
												<td class="tick">
													<input type="checkbox" aria-label={`select ${row.id}`} bind:checked={selectedPorts[row.id]} />
												</td>
											{/if}
											<td>
												<div class="project-cell">
													<span class="id">{row.label ?? row.id}</span>
													<CrossChips compact chips={chipsFor(row.id, 'ports')} onOpen={(kind) => openCross(row.id, kind)} />
												</div>
											</td>
											{#each portCols as col (col.id)}
												<td class="small" class:mono={col.id === 'port'}>
													{#if col.id === 'recipe'}
														<Tooltip wide title={healthTip(row)}>{portCellValue(col.id, row.cells)}</Tooltip>
													{:else}
														{portCellValue(col.id, row.cells)}
													{/if}
												</td>
											{/each}
											<td>
												<div class="port-actions">
													{#if row.href}
														<Tooltip title={`Open ${row.href}`}>
															<a
																class="open-link"
																href={row.href}
																target="localslip-open"
																rel="noopener"
																aria-label={`Open ${row.label ?? row.id}`}
															>
																<Icon icon="lucide:square-arrow-out-up-right" />
															</a>
														</Tooltip>
														<Tooltip title={copiedKey === `url:${row.id}` ? 'Copied' : `Copy ${row.href}`}>
															<button type="button" class="btn btn-sm" onclick={() => void copyValue(`url:${row.id}`, row.href ?? '')}>
																Copy
															</button>
														</Tooltip>
													{:else}
														<span class="open-slot" aria-hidden="true"></span>
													{/if}
													{#if leaseActions}
														{#each row.actions as act (act.id)}
															{@const icon = actionIcon(act)}
															<Tooltip title={`Shows what ${act.label.toLowerCase()} would do. Confirm in the modal.`}>
																<button
																	class="btn btn-sm"
																	disabled={Boolean(busy)}
																	onclick={() => startPluginJob(board.plugin, act.id, [row.id], act.label)}
																>
																	{#if icon}<Icon {icon} />{/if}
																	{act.label}
																</button>
															</Tooltip>
														{/each}
													{/if}
												</div>
											</td>
										</tr>
									{/each}
									{#if !viewRows.length}
										<tr>
											<td class="empty" colspan={portCols.length + (leaseActions ? 3 : 2)}>
												{board.rows.length ? (leaseActions ? 'No leases match.' : 'Nothing matches.') : 'Nothing here.'}
											</td>
										</tr>
									{/if}
								</tbody>
							</table>
						</div>
						{:else}
						{#if leaseActions && viewRows.length}
							<label class="fleet-cards-all">
								<input
									type="checkbox"
									aria-label={`Select all ${board.title} rows`}
									checked={portAllChecked(viewRows)}
									indeterminate={viewRows.some((row) => selectedPorts[row.id]) && !portAllChecked(viewRows)}
									onchange={(event) => togglePortAll(viewRows, event.currentTarget.checked)}
								/>
								Select all
							</label>
						{/if}
						<div class="fleet-cards" role="list">
							{#each viewRows as row (row.id)}
								<article class="fleet-card" class:picked={leaseActions && Boolean(selectedPorts[row.id])} role="listitem">
									<header class="fleet-card-head">
										<div class="fleet-card-title">
											{#if leaseActions}
												<input type="checkbox" aria-label={`select ${row.id}`} bind:checked={selectedPorts[row.id]} />
											{/if}
											<span class="id">{row.label ?? row.id}</span>
										</div>
									</header>
									<div class="fleet-card-body">
										<div class="fleet-card-tools">
											<CrossChips compact chips={chipsFor(row.id, 'ports')} onOpen={(kind) => openCross(row.id, kind)} />
										</div>
										{#each portCols as col (col.id)}
											<p class="card-field">
												<span class="k">{col.label}</span>
												{#if col.id === 'recipe'}
													<Tooltip wide title={healthTip(row)}>{portCellValue(col.id, row.cells)}</Tooltip>
												{:else}
													{portCellValue(col.id, row.cells)}
												{/if}
											</p>
										{/each}
										<div class="card-actions">
											<div class="port-actions">
												{#if row.href}
													<Tooltip title={`Open ${row.href}`}>
														<a class="open-link" href={row.href} target="localslip-open" rel="noopener" aria-label={`Open ${row.label ?? row.id}`}>
															<Icon icon="lucide:square-arrow-out-up-right" />
														</a>
													</Tooltip>
													<Tooltip title={copiedKey === `url:${row.id}` ? 'Copied' : `Copy ${row.href}`}>
														<button type="button" class="btn btn-sm" onclick={() => void copyValue(`url:${row.id}`, row.href ?? '')}>
															Copy
														</button>
													</Tooltip>
												{/if}
												{#if leaseActions}
													{#each row.actions as act (act.id)}
														{@const icon = actionIcon(act)}
														<Tooltip title={`Shows what ${act.label.toLowerCase()} would do. Confirm in the modal.`}>
															<button class="btn btn-sm" disabled={Boolean(busy)} onclick={() => startPluginJob(board.plugin, act.id, [row.id], act.label)}>
																{#if icon}<Icon {icon} />{/if}
																{act.label}
															</button>
														</Tooltip>
													{/each}
												{/if}
											</div>
										</div>
									</div>
								</article>
							{:else}
								<p class="empty">{board.rows.length ? (leaseActions ? 'No leases match.' : 'Nothing matches.') : 'Nothing here.'}</p>
							{/each}
						</div>
						{/if}
					</section>
				{/if}
				<p class="dim small port-cli">
					<code>localslip recipe name --cwd PATH</code>
					·
					<code>localslip start name</code>
					·
					<code>localslip stop name</code>
					·
					<code>localslip claim name --port N</code>
				</p>
			{/if}
		{/if}
	</main>

	{#if activityOpen}
		<button type="button" class="drawer-backdrop" aria-label="Close activity" onclick={() => setActivityOpen(false)}></button>
		<aside class="drawer hud-frame" aria-label="Activity">
			<div class="section-head">
				<div>
					<h2><Icon icon="lucide:scroll-text" /> Activity</h2>
					<p class="hint">Plans and results, newest first. Saved in this workspace; queued entries stay in this browser until saved.</p>
				</div>
				<div class="group-buttons">
					{#if entries.length}
						<button class="btn btn-sm" disabled={Boolean(busy) || activityClearing} onclick={() => void clearActivityLog()}>
							<Icon icon="lucide:trash-2" />
							Clear
						</button>
					{/if}
					<button class="btn btn-sm" disabled={Boolean(busy)} onclick={() => { setActivityOpen(false); jobsOpen = true; }}>Action results</button>
					<IconButton icon="lucide:x" label="Close activity" onclick={() => setActivityOpen(false)} />
				</div>
			</div>
			{#if activityPending || activityError || activityBufferError}
				<p class="dim small" role="status">{activityPending ? `${activityPending} Activity ${activityPending === 1 ? 'entry' : 'entries'} waiting to save. ` : ''}{activityBufferError} {activityError}</p>
				<div class="group-buttons">
					<button class="btn btn-sm" disabled={activityClearing} onclick={() => void loadActivity()}>Retry saving Activity</button>
					{#if activityBlocked}
						<button class="btn btn-sm" disabled={activityClearing} onclick={() => { try { activityQueue?.rebase(); showActivityQueue(); void flushActivity(); } catch (err) { activityError = String(err); } }}>Keep queued Activity</button>
						<button class="btn btn-sm" disabled={activityClearing} onclick={() => { try { activityQueue?.discard(); showActivityQueue(); activityError = ''; } catch (err) { activityError = String(err); } }}>Discard queued Activity</button>
					{/if}
				</div>
			{/if}
			{#if entries.length === 0}
				<p class="dim small">Nothing yet.</p>
			{:else}
				<div class="drawer-body">
					<ActivityDayNav days={activityDays} selected={activityDay} onpick={jumpActivityDay} />
					<ul class="log" bind:this={activityLogEl}>
					{#each entries as entry (entry.id ?? entry.at + entry.title + entry.body)}
						<li data-activity-day={activityDayKey(entry.at) ?? undefined}>
							<details>
								<summary>
									<span class="dim small">{entry.time}</span>
									{entry.title}
									{#each activityLinkedIds(entry.title, knownIds) as id (id)}
										<button
											type="button"
											class="xchip"
											onclick={(event) => {
												event.preventDefault();
												event.stopPropagation();
												activityJump(id);
											}}
										>{id}</button>
									{/each}
								</summary>
								<pre>{entry.body}</pre>
							</details>
						</li>
					{/each}
				</ul>
				</div>
			{/if}
		</aside>
	{/if}
	</div>
</div>

<AddProjectsModal bind:open={addOpen} busy={Boolean(busy)} busyLabel={busy}>
	<label for="scan-root">Folder to scan</label>
	<div class="row">
		<input id="scan-root" bind:value={scanRoot} spellcheck="false" />
		<button class="btn" disabled={Boolean(busy)} onclick={() => scan()}><Icon icon="lucide:search" /> Scan</button>
	</div>
	<p class="dim small">Starts as the folder you ran <code>localhelm serve</code> from. Point it at the parent of your repos if they sit one level up.</p>
	{#if scanCandidates.length}
		<p class="hint">{scanCandidates.length} not enrolled yet. Enrolled folders stay off this list.</p>
		<ul class="candidates">
			{#each scanCandidates as row (row.absPath)}
				<li>
					<input
						type="checkbox"
						aria-label={`enroll ${row.id}`}
						checked={Boolean(selectedScan[row.absPath])}
						onchange={(event) => {
							selectedScan = { ...selectedScan, [row.absPath]: event.currentTarget.checked };
						}}
					/>
					<div>
						<div class="id">{row.id}</div>
						{#if candidateFolderLabel(row) !== row.id}
							<div class="path" use:tip={row.absPath}>{candidateFolderLabel(row)}</div>
						{/if}
						<div class="dim small">
							{row.npmName ?? 'no package name'}{row.version ? ` ${row.version}` : ''}{row.git ? ' · git' : ' · no git'}
						</div>
					</div>
				</li>
			{/each}
		</ul>
		<div class="group-buttons">
			<Tooltip title="Writes the ticked folders into localhelm.fleet.json. Does not copy or delete folders.">
				<button
					class="btn btn-write"
					disabled={Boolean(busy) || !checkedScan.length}
					onclick={() =>
						void applyEnroll(
							scanCandidates.filter((row) => selectedScan[row.absPath]).map((row) => row.absPath),
						)}
				>
					<Icon icon="lucide:folder-plus" />
					Add to fleet{checkedScan.length ? ` (${checkedScan.length})` : ''}
				</button>
			</Tooltip>
		</div>
	{:else if candidates.length}
		<p class="dim small">Everything in this scan is already enrolled.</p>
	{:else if !busy}
		<p class="dim small">Scan to list folders that are not enrolled yet. Nothing joins until you Add to fleet.</p>
	{/if}
</AddProjectsModal>

<AddProjectsModal
	bind:open={addSitesOpen}
	busy={Boolean(busy)}
	busyLabel={busy}
	title="Add FilePress sites"
	titleId="add-sites-title"
	hint="Scan the folder that holds the sites. FilePress only lists folders with getfilepress and filepress.config.ts. Tick, then Add sites. Workspace siblings already appear without this."
>
	<label for="site-scan-root">Folder to scan</label>
	<div class="row">
		<input id="site-scan-root" bind:value={siteScanRoot} spellcheck="false" />
		<button class="btn" disabled={Boolean(busy) || demoBoard} onclick={() => void scanFilepressSites()}>
			<Icon icon="lucide:search" /> Scan
		</button>
	</div>
	<p class="dim small">Same parent folder as Add projects is usually right. Nested sites (not next to FilePress) need this extra list.</p>
	{#if siteScanFresh.length}
		<p class="hint">{siteScanFresh.length} not listed yet. Already-listed sites stay off this pick list.</p>
		<ul class="candidates">
			{#each siteScanFresh as row (row.absPath)}
				<li>
					<input
						type="checkbox"
						aria-label={`add ${row.name}`}
						checked={Boolean(selectedSiteScan[row.absPath])}
						onchange={(event) => {
							selectedSiteScan = { ...selectedSiteScan, [row.absPath]: event.currentTarget.checked };
						}}
					/>
					<div>
						<div class="id">{row.name}</div>
						{#if row.path !== row.name}
							<div class="path" use:tip={row.absPath}>{row.path}</div>
						{/if}
						<div class="dim small">
							{row.kind ?? 'site'}{row.url ? ` · ${row.url}` : ''}
						</div>
					</div>
				</li>
			{/each}
		</ul>
		<div class="group-buttons">
			<Tooltip title="Writes the ticked folders into FilePress extras.json. Does not copy or delete folders. Fleet enroll is a separate list.">
				<button
					class="btn btn-write"
					disabled={Boolean(busy) || demoBoard || !checkedSiteScan.length}
					onclick={() => void applyFilepressSites(checkedSiteScan)}
				>
					<Icon icon="lucide:folder-plus" />
					Add sites{checkedSiteScan.length ? ` (${checkedSiteScan.length})` : ''}
				</button>
			</Tooltip>
		</div>
	{:else if siteCandidates.length}
		<p class="dim small">Everything in this scan is already on FilePress Sites.</p>
	{:else if !busy}
		<p class="dim small">Scan to list FilePress sites that are not on the board yet. Nothing joins until you Add sites.</p>
	{/if}
</AddProjectsModal>

<AddProjectsModal
	bind:open={addFactsOpen}
	busy={Boolean(busy)}
	busyLabel={busy}
	title="Add FeatureFacts repos"
	titleId="add-facts-title"
	hint="Scan the folder that holds the repos. A repo is a folder with package.json or git. Tick, then Init. That writes an empty register into the repo. It does not scan the code."
>
	<label for="facts-scan-root">Folder to scan</label>
	<div class="row">
		<input id="facts-scan-root" bind:value={factsScanRoot} spellcheck="false" />
		<button class="btn" disabled={Boolean(busy) || demoBoard} onclick={() => void scanFeaturefactsRepos()}>
			<Icon icon="lucide:search" /> Scan
		</button>
	</div>
	<p class="dim small">Same parent folder as Add projects is usually right. Repos that already have <code>.featurefacts/</code> stay off this list.</p>
	{#if factsScanFresh.length}
		<p class="hint pick-line">
			<span>{factsScanFresh.length} without a register. Already-inited repos stay off this pick list.</span>
			<button type="button" class="btn btn-sm" disabled={Boolean(busy)} onclick={() => {
				selectedFactsScan = Object.fromEntries(factsScanFresh.map((row) => [row.absPath, true]));
			}}>Select all</button>
			<button type="button" class="btn btn-sm" disabled={Boolean(busy) || !checkedFactsScan.length} onclick={() => (selectedFactsScan = {})}>Select none</button>
		</p>
		<ul class="candidates">
			{#each factsScanFresh as row (row.absPath)}
				<li>
					<input
						type="checkbox"
						aria-label={`init ${row.name}`}
						checked={Boolean(selectedFactsScan[row.absPath])}
						onchange={(event) => {
							selectedFactsScan = { ...selectedFactsScan, [row.absPath]: event.currentTarget.checked };
						}}
					/>
					<div>
						<div class="id">{row.name}</div>
						{#if row.path !== row.name}
							<div class="path" use:tip={row.absPath}>{row.path}</div>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		<div class="group-buttons">
			<Tooltip title="Writes an empty .featurefacts/ register into each ticked repo. Does not scan code and does not write a label. Skips a repo that already has a register.">
				<button
					class="btn btn-write"
					disabled={Boolean(busy) || demoBoard || !checkedFactsScan.length}
					onclick={() => void applyFeaturefactsInit(checkedFactsScan)}
				>
					<Icon icon="lucide:folder-plus" />
					Init{checkedFactsScan.length ? ` (${checkedFactsScan.length})` : ''}
				</button>
			</Tooltip>
		</div>
	{:else if factsCandidates.length}
		<p class="dim small">Everything in this scan already has a FeatureFacts register.</p>
	{:else if !busy}
		<p class="dim small">Scan to list repos that are not inited yet. Nothing is written until you Init.</p>
	{/if}
</AddProjectsModal>

<ConfirmModal
	closeLabel={confirmCloseLabel}
	bind:open={confirmOpen}
	title={confirmTitle}
	hint={confirmHint}
	confirmLabel={confirmLabel}
	variant={confirmVariant}
	busy={Boolean(busy)}
	dock={applying}
	busyLabel={jobCancel && busy ? `Stopping after the ones already running… ${busy}` : busy}
	canApply={confirmCanApply}
	canStop={jobCanStop}
	stopping={jobCancel}
	onstop={() => {
		jobCancel = true;
	}}
	items={confirmItems}
	itemKeys={confirmItemKeys}
	itemLabels={confirmItemLabels}
	seedExcluded={confirmSeedExcluded}
	itemPhases={confirmPhases}
	itemKinds={confirmItemKinds}
	failNote={error}
	messageById={confirmMessages}
	diffs={confirmDiffs}
	draftHint={confirmDraftHint}
	draftingIds={confirmDrafting}
	draftNoteById={confirmDraftNotes}
	plannedDraftIds={confirmDraftIds}
	versionIds={confirmVersionKinds}
	versionValue={bumpKind}
	onversion={(id, kind) => {
		bumpKind = { ...bumpKind, [id]: kind };
		void startPublish(lastPublishPlan.map((row) => row.id).filter((item) => !confirmExcluded.includes(item)));
	}}
	onmessagechange={(id, text) => {
		confirmMessages = { ...confirmMessages, [id]: text };
	}}
	ondraft={(id) => {
		confirmMessageTouched = { ...confirmMessageTouched, [id]: true };
	}}
	onretry={(id) => {
		void retryCommitDraft(id);
	}}
	applyIds={confirmWriteIds}
	bind:excludedIds={confirmExcluded}
	altLabel={confirmAltLabel}
	extraLabel={confirmExtraLabel}
	extraHint={confirmExtraHint}
	bind:extraChecked={confirmExtraOn}
	onconfirm={(included) => {
		const fn = confirmRun;
		startConfirmed(fn, included);
	}}
	onalt={(included) => {
		const fn = confirmAlt;
		startConfirmed(fn, included);
	}}
	oncancel={() => {
		const fn = confirmOnCancel;
		confirmOnCancel = null;
		fn?.();
		if (!jobStopped && actionQueue.length) void advanceActionQueue();
	}}
>
	{#if confirmShowOtp}
		<p class="dim small">
			{#if npmUser}
				npm is logged in as <code>{npmUser}</code>.
			{:else}
				npm is not ready. Run <code>localhelm auth</code> and put a granular automation token in your user <code>~/.npmrc</code>.
			{/if}
		</p>
		<label for="publish-otp">Authenticator OTP only if npm asks for a numeric code</label>
		<input id="publish-otp" bind:value={publishOtp} autocomplete="one-time-code" spellcheck="false" placeholder="optional" />
	{/if}
</ConfirmModal>

{#if actionQueue.length || queueHold}
	<div class="action-queue" role="status">
		<p class="action-queue-title">Next</p>
		{#if queueHold}<p class="action-queue-hold">{queueHold}</p>{/if}
		{#each actionQueue as item (item.id)}
			<span class="chip">
				{intentLabel(item)}
				<button type="button" class="queue-remove" aria-label={`Remove ${intentLabel(item)}`} onclick={() => dismissQueued(item.id)}>×</button>
			</span>
		{/each}
		{#if actionQueue.length && !busy && !confirmOpen}
			<button type="button" class="btn btn-sm" onclick={planQueuedNext}>Plan next</button>
		{/if}
	</div>
{/if}

<ActionHistory bind:open={jobsOpen} {jobs} busy={Boolean(busy)} error={jobStorageError} onrefresh={(job) => void reconcileJob(job)} onplan={freshJobPlan} onreview={reviewJob} onreviewall={reviewAllJobs} onstorage={retryJobStorage} sessionResult={sessionResultAvailable} onsession={openSessionResult} />

<FeatureLabelDialog
	bind:open={labelOpen}
	bind:ticked={labelTicked}
	model={labelModel}
	queue={labelQueuePlace(labelQueue, labelModel?.repoId ?? '')}
	busy={Boolean(busy)}
	busyLabel={busy}
	error={labelError}
	onscan={() => {
		if (labelModel) void scanFeatureLabel(labelModel.repoId, labelTicked);
	}}
	onupdate={() => {
		if (labelModel) void updateFeatureLabel(labelModel.repoId, labelTicked);
	}}
	onnext={() => nextFeatureLabel()}
/>


