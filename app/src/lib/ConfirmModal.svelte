<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { commitDraftProgressHint, commitDraftSubjectIds, commitDraftTimedOut, dockProgressLabel } from './confirmProgress';
	import { assignStepOwners, buildConfirmRoster, confirmCountText, confirmGroupId, confirmRosterSelected, type ConfirmRosterStep } from './confirmRoster';
	import Icon from './Icon.svelte';
	import { findNpmPackageLink } from './npmPage';
	import KnightRiderBar from './KnightRiderBar.svelte';

	type Phase = 'pending' | 'current' | 'done' | 'fail';

	type Props = {
		open: boolean;
		title: string;
		hint?: string;
		confirmLabel?: string;
		cancelLabel?: string;
		closeLabel?: string;
		variant?: 'write' | 'danger';
		busy?: boolean;
		busyLabel?: string;
		canApply?: boolean;
		items?: string[];
		itemKeys?: string[];
		/** Visible names, parallel to `items`. The roster shows these instead of the key. */
		itemLabels?: string[];
		/** Keys that start unchecked when this confirm opens. */
		seedExcluded?: string[];
		itemPhases?: Phase[];
		itemKinds?: ('commit' | 'file' | 'link' | undefined)[];
		/** Subject ids this confirm would write (repos, sites, leases). Omit skips. */
		applyIds?: string[];
		excludedIds?: string[];
		failNote?: string;
		messageById?: Record<string, string>;
		diffs?: Record<string, string>;
		draftHint?: string;
		draftingIds?: string[];
		draftNoteById?: Record<string, string>;
		plannedDraftIds?: string[];
		/** Packages whose publish plan includes a version bump. */
		versionIds?: string[];
		versionValue?: Record<string, string>;
		onversion?: (id: string, kind: 'patch' | 'minor' | 'major') => void;
		children?: Snippet;
		onconfirm: (includedIds: string[]) => void;
		onalt?: (includedIds: string[]) => void;
		oncancel?: () => void;
		onstop?: () => void;
		ondraft?: (id: string) => void;
		onretry?: (id: string) => void;
		onmessagechange?: (id: string, text: string) => void;
		altLabel?: string;
		extraLabel?: string;
		extraHint?: string;
		extraChecked?: boolean;
		/** Apply is running, so the board behind the dialog stays usable. */
		dock?: boolean;
		/** Multi-id apply is running; Stop finishes the current item and skips the rest. */
		canStop?: boolean;
		stopping?: boolean;
	};

	let {
		open = $bindable(),
		title,
		hint = '',
		confirmLabel = 'Confirm',
		cancelLabel = 'Cancel',
		closeLabel = 'Close',
		variant = 'write',
		busy = false,
		busyLabel = '',
		canApply = true,
		items = [],
		itemKeys = [],
		itemLabels = [],
		seedExcluded = [],
		itemPhases = [],
		itemKinds = [],
		applyIds = [],
		excludedIds = $bindable<string[]>([]),
		failNote = '',
		messageById = {},
		diffs = {},
		draftHint = '',
		draftingIds = [],
		draftNoteById = {},
		plannedDraftIds = [],
		versionIds = [],
		versionValue = {},
		onversion,
		children,
		onconfirm,
		onalt,
		oncancel,
		onstop,
		ondraft,
		onretry,
		onmessagechange,
		altLabel = '',
		extraLabel = '',
		extraHint = '',
		extraChecked = $bindable(false),
		dock = false,
		canStop = false,
		stopping = false,
	}: Props = $props();

	const failLines = $derived(failNote.split('\n').map((line) => line.trim()).filter(Boolean));
	const showPhases = $derived(itemPhases.some((phase) => phase !== 'pending'));
	const groups = $derived(buildConfirmRoster(items, itemKeys, itemPhases, itemKinds));
	const liveId = $derived(
		groups?.find((group) => group.phase === 'current')?.id ??
			groups?.find((group) => group.phase === 'fail')?.id ??
			null,
	);

	let folded = $state(false);
	let stepMark = $state(0);
	let stepTick = $state(0);
	let spans = $state<Record<string, { started: number; finished?: number }>>({});
	let pinned = $state<string | null>(null);
	let filePick = $state(0);
	let rosterEl = $state<HTMLElement | null>(null);
	let stepListEl = $state<HTMLElement | null>(null);
	const rosterSig = $derived(`${items.join('\n')}\0${itemKeys.join('\n')}`);

	$effect(() => {
		// Phases tick on every step. Reading `groups` here reset a skipped box
		// back to checked while the run continued without that package.
		rosterSig;
		const seed = seedExcluded;
		const resolved = itemKeys.length === items.length ? itemKeys : items.map((_, index) => String(index));
		const ids = [...new Set(resolved.map((key) => confirmGroupId(key)))];
		const keep = untrack(() => pinned);
		if (!keep || !ids.includes(keep)) pinned = null;
		excludedIds = seed.slice();
		filePick = 0;
		spans = {};
	});

	function rosterName(id: string): string {
		const index = itemKeys.findIndex((key) => confirmGroupId(key) === id);
		const label = index >= 0 ? itemLabels[index]?.trim() : '';
		return label || id;
	}

	const selectedId = $derived(groups ? confirmRosterSelected(groups, pinned) : null);
	const selected = $derived(groups?.find((group) => group.id === selectedId) ?? null);
	const draftIds = $derived(
		commitDraftSubjectIds({
			planned: plannedDraftIds,
			pending: draftingIds,
			messages: messageById,
			notes: draftNoteById,
		}),
	);
	const draftId = $derived(selectedId ?? draftIds[0] ?? '');
	const applyPool = $derived(applyIds.length ? applyIds : (groups?.map((group) => group.id) ?? []));
	const includedApply = $derived(applyPool.filter((id) => !excludedIds.includes(id)));
	const canExclude = $derived(Boolean(groups && groups.length >= 2 && applyIds.length >= 2));
	const displayTitle = $derived(canExclude ? confirmCountText(title, includedApply.length, applyPool.length) : title);
	const displayLabel = $derived(
		canExclude ? confirmCountText(confirmLabel, includedApply.length, applyPool.length) : confirmLabel,
	);
	const displayHint = $derived(
		canExclude
			? [hint, 'Uncheck a name to leave it out of this confirm.']
					.filter(Boolean)
					.join(' ')
			: hint,
	);
	const draftsReady = $derived(
		draftIds.filter((id) => !excludedIds.includes(id)).every((id) => Boolean(messageById[id]?.trim())),
	);
	const loneSteps = $derived.by(() => {
		if (groups) return null;
		if (!itemKinds.some((kind) => kind === 'commit' || kind === 'file')) return null;
		return assignStepOwners(
			items.map((text, i) => ({
				text,
				phase: itemPhases[i] ?? 'pending',
				kind: itemKinds[i],
			})),
		);
	});
	const currentSubjectName = $derived.by(() => {
		const current = groups?.find((group) => group.phase === 'current');
		return current ? rosterName(current.id) : '';
	});
	const foldedLine = $derived(
		dockProgressLabel({
			busyLabel,
			title: displayTitle,
			subjects: groups?.map((group) => group.phase),
			subjectName: currentSubjectName,
			steps: groups || loneSteps ? undefined : itemPhases,
		}),
	);

	$effect(() => {
		if (!open || !dock) folded = false;
	});

	const stepWatch = $derived.by(() => {
		const current = itemPhases.findIndex((phase) => phase === 'current');
		return `${busyLabel}\0${current}\0${current >= 0 ? (items[current] ?? '') : ''}`;
	});

	$effect(() => {
		stepWatch;
		stepMark = Date.now();
		stepTick = stepMark;
	});

	$effect(() => {
		if (!dock) return;
		const timer = setInterval(() => {
			stepTick = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	function formatStepAge(ms: number): string {
		const seconds = Math.floor(ms / 1000);
		if (seconds < 5) return '';
		const minutes = Math.floor(seconds / 60);
		const rest = seconds % 60;
		if (minutes < 1) return `${seconds}s on this step`;
		return `${minutes}m ${String(rest).padStart(2, '0')}s on this step`;
	}

	const stepAge = $derived(dock && stepMark ? formatStepAge(stepTick - stepMark) : '');

	const runWatch = $derived(
		[
			...(groups?.map((group) => `g\t${group.id}\t${group.phase}`) ?? []),
			...(groups?.flatMap((group) => group.steps.map((step, index) => `s\t${group.id}:${index}\t${step.phase}`)) ??
				[]),
			...(!groups ? items.map((_, index) => `s\t${index}\t${itemPhases[index] ?? 'pending'}`) : []),
		].join('\n'),
	);

	$effect(() => {
		const sig = runWatch;
		if (!sig) return;
		const now = Date.now();
		const prev = untrack(() => spans);
		const next = { ...prev };
		let changed = false;
		for (const line of sig.split('\n')) {
			const [kind, id, phase] = line.split('\t');
			if (!kind || !id || !phase) continue;
			const key = `${kind}:${id}`;
			const row = next[key];
			if (phase === 'current' && !row) {
				next[key] = { started: now };
				changed = true;
			} else if ((phase === 'done' || phase === 'fail') && row && row.finished == null) {
				next[key] = { ...row, finished: now };
				changed = true;
			}
		}
		if (changed) spans = next;
	});

	function formatDuration(ms: number): string {
		const seconds = Math.max(0, Math.floor(ms / 1000));
		const minutes = Math.floor(seconds / 60);
		const rest = seconds % 60;
		if (minutes < 1) return `${seconds}s`;
		const hours = Math.floor(minutes / 60);
		if (hours < 1) return `${minutes}m ${String(rest).padStart(2, '0')}s`;
		return `${hours}h ${minutes % 60}m`;
	}

	function rowTime(key: string, phase: string): string {
		const span = spans[`g:${key}`] ?? spans[`s:${key}`];
		if (!span?.started) return '';
		const end = span.finished ?? (phase === 'current' ? stepTick || span.started : 0);
		if (!end) return '';
		if (phase === 'current' && end - span.started < 5000) return '';
		return formatDuration(end - span.started);
	}

	const fileKeys = $derived(
		groups && selected
			? selected.steps.map((_, i) => `${selected.id}:${i}`)
			: itemKeys.length === items.length
				? itemKeys
				: items.map((_, i) => String(i)),
	);
	const showFilePick = $derived(Object.keys(diffs).length > 0);
	const fileIndex = $derived(Math.min(filePick, Math.max(0, fileKeys.length - 1)));
	function openedStep(steps: ConfirmRosterStep[], pick: number): number {
		const at = Math.min(Math.max(0, pick), Math.max(0, steps.length - 1));
		const step = steps[at];
		if (step && step.kind !== 'link') return at;
		const commitAt = steps.findIndex((row) => row.kind === 'commit');
		return commitAt >= 0 ? commitAt : at;
	}

	function commitFocus(steps: ConfirmRosterStep[], pick: number): number {
		const focus = openedStep(steps, pick);
		const step = steps[focus];
		if (step?.kind === 'file' && step.owner != null) return step.owner;
		if (step?.kind === 'commit') return focus;
		return steps.findIndex((row) => row.kind === 'commit');
	}

	function filesForCommit(steps: ConfirmRosterStep[], commitAt: number): ConfirmRosterStep[] {
		return steps.filter((row) => row.kind === 'file' && (commitAt < 0 || row.owner === commitAt));
	}

	const fileKey = $derived.by(() => {
		const steps = selected?.steps ?? loneSteps;
		const at = steps?.some((step) => step.kind === 'commit') ? openedStep(steps, fileIndex) : fileIndex;
		return fileKeys[at] ?? '';
	});
	const preview = $derived((fileKey && diffs[fileKey]?.trim()) || '');

	$effect(() => {
		selectedId;
		filePick = 0;
	});
	const liveDraftHint = $derived(
		draftingIds.length || Object.keys(draftNoteById).length
			? commitDraftProgressHint({
					ids: draftIds,
					pending: draftingIds,
					selected: draftId || undefined,
					notes: draftNoteById,
				})
			: draftHint,
	);

	$effect(() => {
		const id = selectedId;
		if (!id || !rosterEl) return;
		const row = rosterEl.querySelector(`[data-roster="${CSS.escape(id)}"]`);
		row?.scrollIntoView({ block: 'nearest' });
	});

	$effect(() => {
		if (!stepListEl) return;
		const current =
			stepListEl.querySelector('li.on') ?? stepListEl.querySelector('li.current');
		current?.scrollIntoView({ block: 'nearest' });
	});

	function pick(id: string): void {
		pinned = id === liveId ? null : id;
	}

	function pickFile(index: number): void {
		filePick = index;
	}

	function setIncluded(id: string, on: boolean): void {
		if (busy) return;
		excludedIds = on ? excludedIds.filter((item) => item !== id) : [...new Set([...excludedIds, id])];
	}

	let dialogEl = $state<HTMLDialogElement | null>(null);
	let suppressClose = false;

	function presentDialog(wantOpen: boolean, wantDock: boolean): void {
		const dialog = dialogEl;
		if (!dialog) return;
		if (!wantOpen) {
			if (dialog.open) dialog.close();
			return;
		}
		const modal = dialog.matches(':modal');
		// close() finishes on a later turn. Opening again in this turn leaves the
		// dialog modal, and the board behind it ignores Queue ship and the rest.
		if (dialog.open && modal === wantDock) {
			suppressClose = true;
			dialog.close();
			return;
		}
		if (!dialog.open) {
			if (wantDock) dialog.show();
			else dialog.showModal();
		}
	}

	$effect(() => {
		presentDialog(open, dock);
	});

	function cancel(): void {
		if (busy) {
			if (canStop && !stopping) onstop?.();
			return;
		}
		open = false;
		oncancel?.();
	}

	function stop(): void {
		if (!canStop || stopping) return;
		onstop?.();
	}

	function confirm(event: MouseEvent): void {
		event.preventDefault();
		event.stopPropagation();
		if (busy) return;
		onconfirm(includedApply);
	}

	function alt(event: MouseEvent): void {
		event.preventDefault();
		event.stopPropagation();
		if (busy) return;
		onalt?.(includedApply);
	}

	function itemLink(item: string): { before: string; href: string; label: string; after: string } | null {
		const match = /(https:\/\/[^\s]+)/.exec(item);
		if (match?.[1] && match.index != null) {
			return {
				before: item.slice(0, match.index),
				href: match[1],
				label: match[1],
				after: item.slice(match.index + match[1].length),
			};
		}
		return findNpmPackageLink(item);
	}

	function phaseMark(phase: Phase) {
		if (phase === 'done') return { icon: 'lucide:check' as const, spin: false };
		if (phase === 'fail') return { icon: 'lucide:x' as const, spin: false };
		if (phase === 'current') return { icon: 'lucide:loader-circle' as const, spin: true };
		return null;
	}
</script>

<dialog
	bind:this={dialogEl}
	class="confirm"
	class:dock
	class:folded={dock && folded}
	class:wide={Boolean(groups) || Boolean(preview)}
	aria-labelledby="confirm-title"
	oncancel={(event) => {
		if (busy || dock) event.preventDefault();
	}}
	onclose={() => {
		if (suppressClose) {
			suppressClose = false;
			if (open) {
				if (dock) dialogEl?.show();
				else dialogEl?.showModal();
			}
			return;
		}
		if (!open) return;
		if (busy) {
			if (dock) dialogEl?.show();
			else dialogEl?.showModal();
			if (canStop && !stopping) onstop?.();
			return;
		}
		open = false;
		oncancel?.();
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && busy) {
			event.preventDefault();
			if (canStop && !stopping) onstop?.();
		}
	}}
>
	<div class="panel hud-frame">
	<div class="body">
		<div class="title-row">
			<h2 id="confirm-title">{dock && folded ? `${foldedLine}${stepAge ? ` · ${stepAge}` : ''}` : displayTitle}</h2>
			{#if dock}
				<button type="button" class="btn fold" aria-expanded={!folded} onclick={() => (folded = !folded)}>
					<Icon icon={folded ? 'lucide:chevron-up' : 'lucide:chevron-down'} />
					{folded ? 'Expand' : 'Collapse'}
				</button>
			{/if}
		</div>
		{#if !(dock && folded)}
		{#if displayHint}
			<p class="hint">{displayHint}</p>
		{/if}
		{#if busy && busyLabel}
			<div class="working" class:solo={!items.length} role="status" aria-live="polite">
				<span class="working-copy">{busyLabel}{stepAge ? ` · ${stepAge}` : ''}</span>
				<KnightRiderBar />
			</div>
		{/if}
		{#if groups && selected}
			<div class="split">
				<div class="roster" bind:this={rosterEl} role="listbox" aria-label="Items in this confirm">
					{#each groups as group (group.id)}
						<div
							class="roster-row"
							class:on={group.id === selectedId}
							class:out={excludedIds.includes(group.id)}
							class:current={group.phase === 'current'}
							class:done={group.phase === 'done'}
							class:fail={group.phase === 'fail'}
							data-roster={group.id}
							role="option"
							aria-selected={group.id === selectedId}
						>
							{#if canExclude && applyPool.includes(group.id)}
								<label class="include">
									<input
										type="checkbox"
										checked={!excludedIds.includes(group.id)}
										disabled={busy}
										aria-label={`Include ${rosterName(group.id)}`}
										onchange={(event) => setIncluded(group.id, event.currentTarget.checked)}
									/>
								</label>
							{/if}
							<button type="button" class="pick" onclick={() => pick(group.id)}>
								<span class="mark" aria-hidden="true">
									{#if phaseMark(group.phase)}
										{@const mark = phaseMark(group.phase)!}
										<Icon icon={mark.icon} class={mark.spin ? 'icon spin' : 'icon'} />
									{:else if draftingIds.includes(group.id)}
										<Icon icon="lucide:loader-circle" class="icon spin" />
									{:else}
										<span class="dot"></span>
									{/if}
								</span>
								<span class="name">{rosterName(group.id)}</span>
								{#if rowTime(group.id, group.phase)}
									<span class="count">{rowTime(group.id, group.phase)}</span>
								{/if}
								{#if group.phase === 'current'}
									<span class="now">now</span>
								{/if}
							{#if group.total > 1}
								{@const commitCount = group.steps.filter((step) => step.kind === 'commit').length}
								<span class="count">{commitCount > 0 ? commitCount : group.phase === 'fail' && group.done === 0 ? group.total : `${group.done}/${group.total}`}</span>
							{/if}
							</button>
						</div>
					{/each}
				</div>
				{#if selected.steps.some((step) => step.kind === 'commit')}
					{@render pushLists(selected.steps)}
				{:else}
				<div class="publish-col">
				<ol class="steps" class:tracked={showPhases} bind:this={stepListEl}>
					{#each selected.steps as step, i (`${selected.id}:${i}:${step.text}`)}
						{@const link = itemLink(step.text)}
						<li
							class:on={showFilePick && fileIndex === i}
							class:current={step.phase === 'current'}
							class:done={step.phase === 'done'}
							class:fail={step.phase === 'fail'}
						>
							{#if showPhases}
								<span class="mark" aria-hidden="true">
									{#if phaseMark(step.phase)}
										{@const mark = phaseMark(step.phase)!}
										<Icon icon={mark.icon} class={mark.spin ? 'icon spin' : 'icon'} />
									{:else}
										<span class="dot"></span>
									{/if}
								</span>
							{/if}
							{#if showFilePick}
								<button type="button" class="file-pick" onclick={() => pickFile(i)}>
									{#if link}
										{link.before}<a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>{link.after}
									{:else}
										{step.text}
									{/if}
								</button>
							{:else}
								<span>
									{#if link}
										{link.before}<a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>{link.after}
									{:else}
										{step.text}
									{/if}
								</span>
							{/if}
							{#if rowTime(`${selected.id}:${i}`, step.phase)}
								<span class="count">{rowTime(`${selected.id}:${i}`, step.phase)}</span>
							{/if}
						</li>
					{/each}
				</ol>
				{#if onversion && selectedId && versionIds.includes(selectedId)}
					<label class="version-kind">Version change
						<select
							aria-label={`Publish version change for ${selectedId}`}
							value={versionValue[selectedId] ?? 'patch'}
							disabled={busy || excludedIds.includes(selectedId)}
							onchange={(event) => {
								const kind = event.currentTarget.value;
								if (kind === 'patch' || kind === 'minor' || kind === 'major') onversion(selectedId, kind);
							}}
						>
							<option value="patch">patch</option>
							<option value="minor">minor</option>
							<option value="major">major</option>
						</select>
					</label>
				{/if}
				</div>
				{/if}
			</div>
		{:else if loneSteps}
			<div class="push-pane">
				{@render pushLists(loneSteps)}
			</div>
		{:else if items.length}
			<ul class:tracked={showPhases} bind:this={stepListEl}>
				{#each items as item, i (`${i}:${item}`)}
					{@const phase = itemPhases[i] ?? 'pending'}
					{@const link = itemLink(item)}
					<li
						class:on={showFilePick && fileIndex === i}
						class:current={phase === 'current'}
						class:done={phase === 'done'}
						class:fail={phase === 'fail'}
					>
						{#if showPhases}
							<span class="mark" aria-hidden="true">
								{#if phaseMark(phase)}
									{@const mark = phaseMark(phase)!}
									<Icon icon={mark.icon} class={mark.spin ? 'icon spin' : 'icon'} />
								{:else}
									<span class="dot"></span>
								{/if}
							</span>
						{/if}
						{#if showFilePick}
							<button type="button" class="file-pick" onclick={() => pickFile(i)}>
								{#if link}
									{link.before}<a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>{link.after}
								{:else}
									{item}
								{/if}
							</button>
						{:else}
							<span>
								{#if link}
									{link.before}<a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>{link.after}
								{:else}
									{item}
								{/if}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{@render diffPreview(preview)}
		{#if failLines.length > 1}
			<ul class="fail-note">
				{#each failLines as line, i (i)}
					<li>{line}</li>
				{/each}
			</ul>
		{:else if failNote}
			<p class="fail-note">{failNote}</p>
		{/if}
		{#if children}
			<div class="extra">{@render children()}</div>
		{/if}
		{#if draftId && draftIds.length}
			<div class="draft">
				<label for="confirm-draft">Commit message</label>
				<span class="draft-side">
					{#if draftIds.length > 1}
						<span class="draft-id">{draftId}</span>
					{/if}
					{#if onretry && commitDraftTimedOut(draftNoteById[draftId]) && !draftingIds.includes(draftId)}
						<button type="button" class="draft-retry" disabled={busy} onclick={() => onretry(draftId)}>Retry</button>
					{/if}
				</span>
			</div>
			{#if liveDraftHint}
				<p class="draft-hint">{liveDraftHint}</p>
			{/if}
			<textarea
				id="confirm-draft"
				rows="4"
				disabled={busy}
				value={messageById[draftId] ?? ''}
				oninput={(event) => {
					onmessagechange?.(draftId, event.currentTarget.value);
					ondraft?.(draftId);
				}}
			></textarea>
		{/if}
		{#if extraLabel}
			<label class="extra-check">
				<input type="checkbox" bind:checked={extraChecked} disabled={busy} />
				<span>
					<span class="extra-label">{extraLabel}</span>
					{#if extraHint}<span class="extra-hint">{extraHint}</span>{/if}
				</span>
			</label>
		{/if}
		<div class="actions">
			<button
				type="button"
				class="btn"
				disabled={busy && (!canStop || stopping)}
				onclick={busy && canStop ? stop : cancel}
			>
				{busy && canStop ? (stopping ? 'Stopping…' : 'Stop') : canApply ? cancelLabel : closeLabel}
			</button>
			{#if canApply && altLabel && onalt}
				<button type="button" class="btn" disabled={busy || !draftsReady} onclick={alt}>{altLabel}</button>
			{/if}
			{#if canApply}
				<button
					type="button"
					class="btn"
					class:danger={variant === 'danger'}
					class:write={variant === 'write'}
					disabled={busy || !draftsReady || (canExclude && includedApply.length === 0)}
					onclick={confirm}
				>
					{busy ? 'Working…' : displayLabel}
				</button>
			{/if}
		</div>
		{:else}
			<div class="working" role="status" aria-live="polite">
				<KnightRiderBar />
			</div>
			{#if canStop}
				<div class="actions">
					<button type="button" class="btn" disabled={stopping} onclick={stop}>
						{stopping ? 'Stopping…' : 'Stop'}
					</button>
				</div>
			{/if}
		{/if}
	</div>
	</div>
</dialog>

{#snippet pushLists(steps: ConfirmRosterStep[])}
	<div class="step-col" bind:this={stepListEl}>
		{#each steps as step, i (`link:${i}:${step.text}`)}
			{#if step.kind === 'link'}
				{@const link = itemLink(step.text)}
				<p class="step-link">
					{#if link}
						{link.before}<a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>{link.after}
					{:else}
						{step.text}
					{/if}
				</p>
			{/if}
		{/each}
		<p class="step-label">Commits</p>
		<ol class="steps">
			{#each steps as step, i (`commit:${i}:${step.text}`)}
				{#if step.kind === 'commit'}
					<li
						class:on={i === commitFocus(steps, fileIndex)}
						class:current={step.phase === 'current'}
						class:done={step.phase === 'done'}
						class:fail={step.phase === 'fail'}
					>
						<button type="button" class="file-pick" onclick={() => pickFile(i)}>{step.text}</button>
					</li>
				{/if}
			{/each}
		</ol>
		<p class="step-label">Files</p>
		<ol class="steps">
			{#each filesForCommit(steps, commitFocus(steps, fileIndex)) as step, n (`file:${n}:${step.text}`)}
				{@const i = steps.indexOf(step)}
				<li class:on={i === openedStep(steps, fileIndex) && steps[i]?.kind === 'file'}>
					<button type="button" class="file-pick" onclick={() => pickFile(i)}>{step.text}</button>
				</li>
			{:else}
				<li class="quiet">No files in this commit.</li>
			{/each}
		</ol>
	</div>
{/snippet}

{#snippet diffPreview(text: string)}
	{#if text}
		<pre class="diff" aria-label="Changed lines">{#each text.split('\n') as line, i (i)}<span
				class:add={line.startsWith('+') && !line.startsWith('+++')}
				class:del={line.startsWith('-') && !line.startsWith('---')}>{line}{'\n'}</span>{/each}</pre>
	{/if}
{/snippet}

<style>
	.confirm {
		position: fixed;
		inset: 0;
		width: 100%;
		max-width: none;
		height: 100%;
		max-height: none;
		margin: 0;
		padding: 1rem;
		border: none;
		background: transparent;
		overflow: auto;
	}

	.confirm:not([open]) {
		display: none;
	}

	.confirm[open] {
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.confirm.dock[open] {
		position: fixed;
		inset: auto 0.75rem 0.75rem auto;
		align-items: stretch;
		justify-content: flex-end;
		width: min(46rem, calc(100vw - 1.5rem));
		height: auto;
		max-height: min(78dvh, 42rem);
		margin: 0;
		padding: 0;
		border: none;
		background: transparent;
		overflow: hidden;
	}

	.confirm.dock .panel {
		width: 100%;
		height: auto;
		max-height: min(78dvh, 42rem);
	}

	.confirm.dock .body {
		overflow: auto;
		padding: 0.7rem 0.85rem 0.7rem;
	}

	.confirm.dock .hint {
		display: none;
	}

	.confirm.dock h2 {
		font-size: 0.95rem;
	}

	.confirm.dock .working {
		gap: 0.25rem;
		margin-top: 0.35rem;
	}

	.confirm.dock .split,
	.confirm.dock .push-pane {
		flex: 0 1 auto;
		min-height: 0;
		max-height: none;
		margin-top: 0.4rem;
		overflow: visible;
	}

	.confirm.dock ul {
		max-height: none;
	}

	.confirm.dock .push-pane {
		display: flex;
		flex-direction: column;
	}

	.confirm.dock .push-pane > .step-col {
		flex: 1 1 auto;
		min-height: 0;
	}

	.confirm.dock .split {
		grid-template-rows: minmax(0, 1fr);
	}

	.confirm.dock .split > .roster,
	.confirm.dock .split > .step-col,
	.confirm.dock .split > .publish-col,
	.confirm.dock .split > ol.steps {
		align-self: stretch;
		height: auto;
		max-height: none;
		min-height: 0;
	}

	.confirm.dock .roster {
		max-height: min(16rem, 34dvh);
	}

	.confirm.dock .step-col ol.steps {
		flex: 0 1 auto;
		min-height: 0;
		max-height: 7.5rem;
	}

	.confirm.dock .publish-col ol.steps {
		flex: 0 1 auto;
		min-height: 0;
		max-height: min(18rem, 40dvh);
	}

	.confirm.dock .file-pick {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.confirm.dock .diff {
		flex: 0 1 auto;
		min-height: 0;
		max-height: 14rem;
	}

	.confirm.dock .actions {
		position: sticky;
		bottom: 0;
		margin-top: 0.65rem;
		padding-top: 0.45rem;
		background: var(--hull);
	}

	.confirm.dock.folded[open] {
		width: min(28rem, calc(100vw - 1.5rem));
	}

	.confirm.dock.folded h2 {
		font-size: 0.84rem;
		line-height: 1.35;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.confirm.dock.folded .working {
		margin-top: 0.45rem;
	}

	.confirm.dock.folded .actions {
		margin-top: 0.45rem;
	}

	.title-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.6rem;
	}

	.title-row h2 {
		flex: 1 1 auto;
		min-width: 0;
	}

	.fold {
		display: inline-flex;
		align-items: center;
		gap: 0.28rem;
		flex: 0 0 auto;
		padding: 0.2rem 0.5rem;
		font-size: 0.75rem;
	}

	.panel {
		--hud-fill: var(--hull);
		display: flex;
		flex-direction: column;
		width: min(36rem, calc(100vw - 2rem));
		max-width: 100%;
		max-height: calc(100dvh - 2rem);
		overflow: hidden;
		border: 1px solid var(--steel);
		border-radius: var(--plate-radius);
		background: var(--hull);
		color: #ececef;
		box-shadow: var(--overlay-glow);
	}

	.wide .panel {
		width: min(48rem, calc(100vw - 2rem));
	}

	.confirm::backdrop {
		background: rgb(3 6 12 / 0.78);
	}

	.body {
		display: flex;
		flex-direction: column;
		min-height: 0;
		flex: 1;
		overflow: auto;
		padding: 1.15rem 1.25rem 1.1rem;
	}


	h2 {
		flex-shrink: 0;
		margin: 0;
		font-size: 1.02rem;
		font-weight: 600;
	}

	.hint {
		flex-shrink: 0;
		margin: 0.4rem 0 0;
		color: var(--dim);
		font-size: 0.82rem;
		line-height: 1.4;
	}

	.working {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 0.4rem;
		flex-shrink: 0;
		margin: 0.75rem 0 0;
		color: #ececef;
		font-size: 0.88rem;
		line-height: 1.4;
	}

	.working.solo {
		min-height: 3.25rem;
		padding: 0.35rem 0 0.15rem;
	}

	.split {
		display: grid;
		grid-template-columns: minmax(10.5rem, 13.5rem) minmax(0, 1fr);
		gap: 0.55rem;
		margin: 0.75rem 0 0;
		flex: 0 0 auto;
		min-height: 7.5rem;
		max-height: 16rem;
		overflow: hidden;
	}

	.split > .roster,
	.split > ol.steps {
		height: 100%;
		max-height: 16rem;
	}

	.split > .step-col {
		height: auto;
		max-height: 16rem;
		align-self: start;
	}

	.step-col {
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		overflow: hidden;
	}

	.push-pane {
		margin: 0.75rem 0 0;
	}

	.step-label {
		flex: 0 0 auto;
		margin: 0.15rem 0 0;
		font-size: 0.68rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--dim);
	}

	.step-link {
		flex: 0 0 auto;
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.35;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.split > .publish-col {
		height: 100%;
		max-height: 16rem;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.publish-col ol.steps {
		flex: 1 1 auto;
		max-height: none;
	}

	.version-kind {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0.15rem 0 0;
		color: var(--dim);
		font-size: 0.75rem;
	}

	.step-col ol.steps {
		flex: 0 1 auto;
		max-height: 5.25rem;
	}

	.step-col li.quiet {
		color: var(--dim);
	}

	.roster,
	ul,
	ol.steps {
		margin: 0;
		padding: 0.45rem;
		min-width: 0;
		min-height: 0;
		overflow-x: hidden;
		overflow-y: auto;
		list-style: none;
		border: 1px solid var(--steel);
		border-radius: var(--plate-radius);
		background: var(--well);
	}

	ul {
		margin: 0.75rem 0 0;
		padding: 0.55rem 0.7rem;
		max-height: 14rem;
		font-size: 0.78rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		line-height: 1.45;
	}

	ol.steps {
		padding: 0.55rem 0.7rem;
		font-size: 0.78rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		line-height: 1.45;
	}

	ol.steps li,
	ul li {
		border-radius: var(--plate-radius-sm);
	}

	ol.steps li.on,
	ul li.on {
		background: rgb(126 244 255 / 0.08);
		color: var(--cyan);
	}

	.file-pick {
		display: block;
		width: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.diff {
		flex-shrink: 0;
		margin: 0.55rem 0 0;
		max-height: 14rem;
		overflow: auto;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--steel);
		border-radius: var(--plate-radius);
		background: var(--well);
		color: #c5d0d8;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.72rem;
		line-height: 1.35;
		white-space: pre;
	}

	.diff .add {
		color: #86efac;
	}

	.diff .del {
		color: #fca5a5;
	}

	.roster-row {
		display: flex;
		align-items: center;
		gap: 0.2rem;
		width: 100%;
		margin: 0;
		padding: 0.1rem 0.15rem 0.1rem 0.25rem;
		border-radius: var(--plate-radius-sm);
		color: #ececef;
		transition:
			background-color var(--hud-fade) ease,
			box-shadow var(--hud-fade) ease;
	}

	.roster-row + .roster-row {
		margin-top: 0.15rem;
	}

	.roster-row.on {
		background: rgb(126 244 255 / 0.08);
		color: var(--cyan);
	}

	.roster-row.out {
		opacity: 0.48;
	}

	.roster-row.out .name {
		text-decoration: line-through;
	}

	.include {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		margin: 0;
		padding: 0.2rem 0.15rem;
		cursor: pointer;
	}

	.include input {
		margin: 0;
		accent-color: var(--gold);
	}

	.pick {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex: 1;
		min-width: 0;
		margin: 0;
		padding: 0.25rem 0.25rem 0.25rem 0.1rem;
		border: 0;
		border-radius: var(--plate-radius-sm);
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 0.8rem;
		text-align: left;
		cursor: pointer;
	}

	.pick:hover {
		background: rgb(201 162 39 / 0.12);
	}

	.roster-row.on .pick:hover {
		background: transparent;
	}

	.roster-row.current {
		color: var(--gold-soft);
	}

	.roster-row.done {
		color: #a7f3d0;
	}

	.roster-row.fail {
		color: #fca5a5;
	}

	.roster-row .name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.now,
	.count {
		flex-shrink: 0;
		font-size: 0.68rem;
		color: var(--dim);
	}

	.roster-row.current .now {
		color: var(--gold-soft);
	}

	li .count {
		margin-left: auto;
	}

	li {
		display: flex;
		align-items: flex-start;
		gap: 0.45rem;
		min-width: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	li a {
		color: var(--gold);
		text-decoration: underline;
		text-underline-offset: 0.12em;
	}

	.tracked li.current {
		color: var(--gold-soft);
	}

	.tracked li.done {
		color: #a7f3d0;
	}

	.tracked li.fail {
		color: #fca5a5;
	}

	.fail-note {
		margin: 0.65rem 0 0;
		color: #fca5a5;
		font-size: 0.8rem;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	ul.fail-note {
		padding-left: 1.1rem;
	}

	ul.fail-note li + li {
		margin-top: 0.45rem;
	}

	.mark {
		flex-shrink: 0;
		width: 0.9rem;
		margin-top: 0.12rem;
		color: inherit;
	}

	.roster-row .mark {
		margin-top: 0;
	}

	.dot {
		display: block;
		width: 0.38rem;
		height: 0.38rem;
		margin: 0.26rem auto 0;
		border-radius: 999px;
		background: var(--steel);
	}

	:global(.spin) {
		animation: spin 0.8s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	li + li {
		margin-top: 0.55rem;
		padding-top: 0.45rem;
		border-top: 1px solid var(--hairline);
	}

	.extra {
		margin-top: 0.75rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.extra-check {
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		margin-top: 0.85rem;
		cursor: pointer;
	}

	.extra-check input {
		margin-top: 0.2rem;
	}

	.extra-label {
		display: block;
		font-size: 0.92rem;
	}

	.extra-hint {
		display: block;
		margin-top: 0.15rem;
		color: var(--dim);
		font-size: 0.78rem;
	}

	.draft {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		margin: 0.85rem 0 0.3rem;
		font-size: 0.78rem;
		color: var(--dim);
	}

	.draft-side {
		margin-left: auto;
		display: flex;
		align-items: baseline;
		gap: 0.55rem;
	}

	.draft-retry {
		padding: 0.05rem 0.45rem;
		border: 1px solid var(--steel);
		border-radius: 0.3rem;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.draft-retry:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.draft-id {
		color: #ececef;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	}

	.draft-hint {
		margin: 0 0 0.35rem;
		font-size: 0.75rem;
		color: var(--dim);
	}

	textarea {
		display: block;
		width: 100%;
		min-height: 5.2rem;
		box-sizing: border-box;
		resize: vertical;
		border: 1px solid var(--steel);
		border-radius: var(--plate-radius);
		background: var(--well);
		color: #ececef;
		padding: 0.45rem 0.55rem;
		font: inherit;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.78rem;
		line-height: 1.4;
	}

	textarea:focus {
		outline: 1px solid var(--gold);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		flex-shrink: 0;
		gap: 0.4rem;
		margin-top: 1rem;
	}

	.btn {
		border: 1px solid var(--steel);
		background: var(--well);
		color: #ececef;
		border-radius: var(--plate-radius);
		padding: 0.35rem 0.7rem;
		font-size: 0.82rem;
		cursor: pointer;
		max-width: 100%;
		white-space: normal;
		text-align: right;
		transition:
			background-color var(--hud-fade) ease,
			border-color var(--hud-fade) ease,
			box-shadow var(--hud-fade) ease,
			color var(--hud-fade) ease;
	}

	.btn:hover:not(:disabled) {
		border-color: var(--cyan-dim);
		background: rgb(126 244 255 / 0.08);
	}

	.btn:disabled {
		opacity: 0.42;
		cursor: not-allowed;
	}

	.btn.write {
		border-color: var(--gold);
		background: rgb(201 162 39 / 0.12);
		color: var(--gold-soft);
	}

	.btn.write:hover:not(:disabled) {
		background: rgb(201 162 39 / 0.22);
		box-shadow: 0 0 10px rgb(201 162 39 / 0.28);
	}

	.btn.danger {
		border-color: var(--alarm);
		background: rgb(248 113 113 / 0.16);
		color: #fecaca;
	}

	.btn.danger:hover:not(:disabled) {
		background: rgb(248 113 113 / 0.28);
		box-shadow: 0 0 10px rgb(248 113 113 / 0.28);
	}

	@media (prefers-reduced-motion: reduce) {
		.roster-row,
		.btn {
			transition: none;
		}
	}

	@media (max-width: 36rem) {
		.split {
			grid-template-columns: 1fr;
			height: min(26rem, calc(100dvh - 14rem));
		}

		.roster {
			max-height: 9rem;
		}
	}
</style>
