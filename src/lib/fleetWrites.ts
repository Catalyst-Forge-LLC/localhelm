import { bumpTriple, compareSemver, type BumpKind } from './semver.js';
import { isGitOwnershipError } from './gitTrustDisplay.js';
import { plainGitError } from './plainError.js';

/** Git fields the dashboard and plans both have. No Node imports — safe for the Svelte bundle. */
export type GateGit = {
	repo: boolean;
	dirty?: boolean;
	busy?: string;
	detached?: boolean;
	origin?: string;
	/** IngotVault / local mirror. Never treated as origin. */
	backup?: string;
	branch?: string;
	defaultBranch?: string;
	ahead: number | null;
	behind: number | null;
	error?: string;
};

export type PublishGateRow = {
	missing: boolean;
	private: boolean;
	error?: string;
	unpublishedAhead: boolean;
	localVersion: string | null;
	npm: { name?: string; latest?: string; status: string; error?: string };
	git: GateGit;
	/** Origin commits after the published version. 0 means Publish would bump with no new work. */
	commitsSinceNpm?: number | null;
};

/** Same skips as planPushOne. Dirty is not a skip — uncommitted files stay local. */
export function whyNotPush(git: GateGit): string | undefined {
	if (!git.repo) return 'no git';
	if (git.error) return git.error;
	if (git.detached) return 'detached';
	if (git.busy) return git.busy;
	if (!git.origin) return git.backup ? 'backup only' : 'no origin';
	if (!git.branch) return 'no branch';
	if (git.ahead == null || git.behind == null) return 'no upstream';
	if (git.behind > 0) return 'diverged';
	if (git.ahead === 0) return 'not ahead';
	return undefined;
}

/** Same skips as planPublishOne. Dirty still skips — publish would ship without leftover files. */
export function whyNotPublish(row: PublishGateRow, kind: BumpKind = 'patch'): string | undefined {
	if (row.missing) return 'folder missing';
	if (row.private) return 'private';
	if (row.error) return row.error;
	if (!row.npm.name) return 'no npm package name';
	if (!row.localVersion) return 'no local version';
	if (row.npm.status === 'error') return row.npm.error ?? 'npm lookup failed';
	if (row.npm.status === 'private') return 'private';
	if (!row.git.repo) return 'not a git repo';
	if (row.git.error) return row.git.error;
	if (row.git.busy) return `mid-${row.git.busy}`;
	if (row.git.detached) return 'detached';
	if (row.git.dirty) return 'dirty';

	const neverPublished = row.npm.status === 'none';
	if (!neverPublished && row.npm.latest) {
		const cmp = compareSemver(row.localVersion, row.npm.latest);
		if (cmp !== null && cmp < 0) return 'local is behind npm';
	}

	const needsBump = !neverPublished && !row.unpublishedAhead;
	if (needsBump) {
		if (row.commitsSinceNpm === 0) return 'nothing to publish';
		try {
			bumpTriple(row.localVersion, kind);
		} catch (err) {
			return err instanceof Error ? err.message : String(err);
		}
	}

	const needsPush = needsBump || (row.git.ahead ?? 0) > 0;
	if (needsPush) {
		if (!row.git.origin) return row.git.backup ? 'backup only' : 'no origin';
		if (!row.git.branch) return 'no branch';
		if (row.git.ahead == null || row.git.behind == null) return 'no upstream';
		if (row.git.behind > 0) return 'diverged';
	}
	return undefined;
}

/** Same gate as the publish plan: unpublished-ahead or a version bump with new origin commits. */
export function canPublish(row: PublishGateRow, kind: BumpKind = 'patch'): boolean {
	return !whyNotPublish(row, kind);
}

export const FLEET_WRITE_ORDER = ['trust', 'commit', 'publish', 'push', 'pins'] as const;
export type FleetWriteId = (typeof FLEET_WRITE_ORDER)[number];

export function canCommit(row: { missing?: boolean; git: GateGit }): boolean {
	if (row.missing) return false;
	if (!row.git.repo) return false;
	if (row.git.error) return false;
	if (row.git.busy) return false;
	return Boolean(row.git.dirty);
}

/** Optional deploy. Not a gold Today need — private sites can always ship. */
export function canShip(row: { missing?: boolean; ship?: { dir: string } }): boolean {
	return Boolean(!row.missing && row.ship);
}

export type GlobalGateRow = {
	missing?: boolean;
	private?: boolean;
	unpublishedAhead?: boolean;
	localVersion: string | null;
	npm: { name?: string; latest?: string };
	bin?: string[];
	global?: { version: string | null };
};

export function canGlobal(row: GlobalGateRow): boolean {
	return Boolean(!row.missing && !row.private && row.npm.name && row.bin?.length);
}

export function globalTargetVersion(row: GlobalGateRow): string | undefined {
	if (row.unpublishedAhead && row.localVersion) return row.localVersion;
	return row.npm.latest ?? row.localVersion ?? undefined;
}

/** Global copy missing or behind the version this machine should run. Not a gold Today need. */
export function needsGlobal(row: GlobalGateRow): boolean {
	if (!canGlobal(row)) return false;
	const want = globalTargetVersion(row);
	if (!want) return false;
	return (row.global?.version ?? null) !== want;
}

export function globalWriteLabel(row: GlobalGateRow): string {
	const want = globalTargetVersion(row);
	const have = row.global?.version;
	if (want && have) return `Update global ${want}`;
	if (want) return `Install global ${want}`;
	return 'Install global';
}

export type GlobalInstallLineRow = {
	id: string;
	action?: string;
	reason?: string;
	npm?: string;
	version?: string | null;
	have?: string | null;
};

/** Prefix the id only when several subjects are listed. A lone `localhelm  pnpm …` reads like a CLI. */
export function confirmNamedLine(id: string, detail: string, named: boolean): string {
	return named ? `${id}  ${detail}` : detail;
}

export function shipConfirmLine(
	row: { id: string; action?: string; reason?: string; dir?: 'root' | 'site' },
	named: boolean,
): string {
	if (row.action && row.action !== 'ship') return `${row.id}  ${row.reason ?? 'skipped'}`;
	const where = row.dir === 'site' ? 'site/' : 'root';
	return confirmNamedLine(row.id, `pnpm run ship (${where})`, named);
}

export function globalInstallLine(row: GlobalInstallLineRow, named = false): string {
	if (row.action && row.action !== 'global') return `${row.id}  ${row.reason ?? 'skipped'}`;
	const name = row.npm ?? row.id;
	const spec = `${name}@${row.version ?? '?'}`;
	const have = row.have ? ` (have ${row.have})` : '';
	return confirmNamedLine(row.id, `pnpm add -g ${spec}${have}`, named);
}

export function npmNotReadyReason(name: string, version: string): string {
	return `${name}@${version} is not on npm yet`;
}

export function isNpmNotReadyReason(reason: string | undefined): boolean {
	return Boolean(reason?.includes(' is not on npm yet'));
}

export function npmNotReadyTitle(rows: ReadonlyArray<{ npm?: string; version?: string | null }>): string {
	if (rows.length === 1) {
		const row = rows[0];
		return `npm does not have ${row?.npm ?? 'package'}@${row?.version ?? '?'} yet`;
	}
	return `npm does not have ${rows.length} new versions yet`;
}

export const NPM_NOT_READY_HINT =
	'A new publish can take a minute to show up. Wait for the registry, or try again now.';

export function npmNotReadyHint(): string {
	return NPM_NOT_READY_HINT;
}

/** Writes Today and Fleet both offer. Order is the gold-write priority. */
export function fleetWriteIds(row: PublishGateRow, writablePins = 0): FleetWriteId[] {
	if (row.git.error) return !row.missing && row.git.repo && isGitOwnershipError(row.git.error) ? ['trust'] : [];
	const ids: FleetWriteId[] = [];
	if (canCommit(row)) ids.push('commit');
	if (canPublish(row)) ids.push('publish');
	if ((row.git.ahead ?? 0) > 0 && !whyNotPush(row.git)) ids.push('push');
	if (writablePins > 0) ids.push('pins');
	return ids;
}

export function nextCutVersion(row: PublishGateRow, kind: BumpKind = 'patch'): string | undefined {
	if (!row.localVersion) return undefined;
	try {
		return bumpTriple(row.localVersion, kind);
	} catch {
		return undefined;
	}
}

/** Bare integers on writes are commit counts. Selected-row counts stay in parentheses. */
export function commitCountLabel(n: number | null | undefined): string {
	if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
	return `${n} commit${n === 1 ? '' : 's'}`;
}

/**
 * One git line for a row: branch, dirt, then how the branch stands against origin.
 * A row offers one main action, so a dirty repo shows Commit; this line still has to say commits are waiting.
 */
export function gitSummaryLabel(row: { missing?: boolean; git: GateGit }): string {
	const git = row.git;
	if (row.missing) return 'folder missing';
	if (!git.repo) return 'not a git repo';
	if (git.error) return plainGitError(git.error);
	const parts = [git.branch ?? 'detached', git.dirty ? 'dirty' : 'clean'];
	if (!git.origin) parts.push(git.backup ? 'backup only' : 'no origin');
	else if (git.ahead == null || git.behind == null) {
		if (git.branch && !git.detached) parts.push('no upstream');
	} else if (!git.ahead && !git.behind) parts.push('in sync');
	else {
		if (git.ahead) parts.push(`${commitCountLabel(git.ahead)} to push`);
		if (git.behind) parts.push(`${git.behind} behind origin`);
	}
	return parts.join(' · ');
}

/**
 * A checkout that is not the repo's default branch.
 * `current` is the branch name, or `detached` when HEAD is not a branch.
 * `target` is set when we know which branch to check out.
 */
export function gitBranchCue(git: GateGit): { current: string; target?: string } | null {
	if (!git.repo || git.error) return null;
	const target = git.defaultBranch?.trim() || undefined;
	if (git.detached || !git.branch) {
		return target ? { current: 'detached', target } : { current: 'detached' };
	}
	if (!target || git.branch === target) return null;
	return { current: git.branch, target };
}

/** One sentence per repo for Ship and Publish confirms. Names the branch, and the default when they differ. */
export function checkoutNotice(rows: { id: string; git?: GateGit }[]): string {
	const lines: string[] = [];
	for (const row of rows) {
		const git = row.git;
		if (!git?.repo || git.error) continue;
		const cue = gitBranchCue(git);
		if (cue?.target) lines.push(`${row.id} is on ${cue.current}, not ${cue.target}`);
		else if (git.branch) lines.push(`${row.id} is on ${git.branch}`);
		else if (git.detached) lines.push(`${row.id} is detached`);
	}
	return lines.join('. ');
}

export function fleetWriteLabel(
	id: FleetWriteId,
	row: PublishGateRow,
	kind: BumpKind = 'patch',
	writablePins = 0,
): string {
	if (id === 'trust') return 'Trust this directory';
	if (id === 'commit') return 'Commit';
	if (id === 'publish') {
		const version = row.unpublishedAhead
			? (row.localVersion ?? '')
			: (nextCutVersion(row, kind) ?? row.localVersion ?? '');
		const commits = row.unpublishedAhead ? '' : commitCountLabel(row.commitsSinceNpm);
		if (version && commits) return `Publish ${version} · ${commits}`;
		if (version) return `Publish ${version}`;
		if (commits) return `Publish · ${commits}`;
		return 'Publish';
	}
	if (id === 'push') {
		const commits = commitCountLabel(row.git.ahead);
		return commits ? `Push ${commits}` : 'Push';
	}
	if (writablePins === 1) return 'Write 1 pin';
	if (writablePins > 1) return `Write ${writablePins} pins`;
	return 'Write pins';
}

type CascadeConsumer = {
	id: string;
	missing: boolean;
	git: { dirty: boolean; busy?: string };
	pins: Array<{ targetId?: string; kind: string; onLatest?: boolean; spec?: string }>;
};

/** Clean projects whose registry pin does not already allow `version`. Dirty trees are left out. */
export function depUpdateProjectIds(
	publisherId: string,
	version: string,
	projects: CascadeConsumer[],
): string[] {
	const ids: string[] = [];
	for (const consumer of projects) {
		if (consumer.id === publisherId) continue;
		if (consumer.missing || consumer.git.dirty || consumer.git.busy) continue;
		const needs = consumer.pins.some(
			(pin) => pin.targetId === publisherId && pin.kind === 'registry' && Boolean(pin.spec),
		);
		if (needs) ids.push(consumer.id);
	}
	return ids;
}

export function globalDepUpdateCheck(
	installs: Array<{ id: string; npm?: string; version?: string | null }>,
	projects: CascadeConsumer[],
): { label: string; hint: string } | null {
	const touched: { name: string; ids: string[] }[] = [];
	for (const row of installs) {
		if (!row.version) continue;
		const ids = depUpdateProjectIds(row.id, row.version, projects);
		if (!ids.length) continue;
		touched.push({ name: row.npm ?? row.id, ids });
	}
	const total = touched.reduce((sum, row) => sum + row.ids.length, 0);
	if (!total) return null;
	const noun = total === 1 ? 'project' : 'projects';
	const verb = total === 1 ? 'depends' : 'depend';
	const who = touched.length === 1 ? touched[0].name : 'these packages';
	const listed =
		touched.length === 1
			? touched[0].ids.join(', ')
			: touched.map((row) => `${row.name} (${row.ids.join(', ')})`).join(' · ');
	return {
		label: `Also update ${total} ${noun} that ${verb} on ${who}`,
		hint:
			listed.length <= 180
				? `${listed}. Writes pins and lockfiles, then commits those files. A range that already allows this version only refreshes the lockfile. Dirty trees are skipped.`
				: 'Writes pins and lockfiles, then commits those files. A range that already allows this version only refreshes the lockfile. Dirty trees are skipped.',
	};
}

/** Registry pins the cascade plan would actually retarget (clean consumer, not link:/file:). */
export function writableCascadeCount(publisherId: string, projects: CascadeConsumer[]): number {
	let n = 0;
	for (const consumer of projects) {
		if (consumer.id === publisherId) continue;
		if (consumer.missing || consumer.git.dirty || consumer.git.busy) continue;
		for (const pin of consumer.pins) {
			if (pin.targetId === publisherId && pin.kind === 'registry' && pin.onLatest === false) n += 1;
		}
	}
	return n;
}

/** Enrolled publishers whose registry pin on this consumer is behind npm latest. */
export function behindPinPublisherIds(
	pins: ReadonlyArray<{ kind: string; onLatest?: boolean; targetId?: string }>,
): string[] {
	const ids: string[] = [];
	const seen = new Set<string>();
	for (const pin of pins) {
		if (pin.kind !== 'registry' || pin.onLatest !== false || !pin.targetId) continue;
		if (seen.has(pin.targetId)) continue;
		seen.add(pin.targetId);
		ids.push(pin.targetId);
	}
	return ids;
}
