export type FleetVersionRow = {
	localVersion: string | null;
	private: boolean;
	unpublishedAhead?: boolean;
	npm: { status: string; latest?: string; error?: string };
};

export function fleetProjectMeta(id: string, npmName: string | undefined, path: string): string | null {
	const name = (npmName ?? '').trim();
	if (name && name.toLowerCase() !== id.toLowerCase()) return name;
	if (!name && path.trim()) return path;
	return null;
}

export function fleetVersionNote(row: FleetVersionRow): string | null {
	const local = (row.localVersion ?? '').trim();
	if (row.private) return 'private';
	if (row.npm.status === 'error') return 'lookup failed';
	if (row.npm.status === 'none') return 'not published';
	const latest = (row.npm.latest ?? '').trim();
	if (row.npm.status === 'ok' && latest && latest !== local) return `npm ${latest}`;
	return null;
}

/** Situation lamps: same lists as Today’s write buttons, plus unavailable status. */
export type HeaderNeedCounts = {
	publish: number;
	push: number;
	pins: number;
	dirty: number;
	missing: number;
	npmErrors: number;
	gitErrors?: number;
};

export type HeaderNeedChip = {
	id: string;
	label: string;
	count: number;
	word: string;
	tone: 'hot' | 'warm' | 'bad';
	tab: 'today' | 'fleet';
	need: 'all' | 'publish' | 'push' | 'pins';
};

function needChip(
	id: HeaderNeedChip['id'],
	count: number,
	word: string,
	tone: HeaderNeedChip['tone'],
	need: HeaderNeedChip['need'],
): HeaderNeedChip {
	return { id, label: `${count} ${word}`, count, word, tone, tab: 'today', need };
}

/** Header only shows work. Zero counts stay off the chrome. */
export function headerNeedChips(counts: HeaderNeedCounts): HeaderNeedChip[] {
	const chips: HeaderNeedChip[] = [];
	if (counts.publish > 0) {
		chips.push(needChip('publish', counts.publish, 'publish', 'hot', 'publish'));
	}
	if (counts.push > 0) {
		chips.push(needChip('push', counts.push, 'push', 'hot', 'push'));
	}
	if (counts.dirty > 0) {
		chips.push(needChip('dirty', counts.dirty, 'dirty', 'warm', 'all'));
	}
	if (counts.pins > 0) {
		chips.push(
			needChip('pins', counts.pins, counts.pins === 1 ? 'pin behind' : 'pins behind', 'warm', 'pins'),
		);
	}
	if (counts.missing > 0) {
		chips.push(needChip('missing', counts.missing, 'missing', 'bad', 'all'));
	}
	if (counts.npmErrors > 0) {
		chips.push(needChip('npm', counts.npmErrors, 'npm errors', 'bad', 'all'));
	}
	const gitErrors = counts.gitErrors ?? 0;
	if (gitErrors > 0) {
		chips.push(needChip('git', gitErrors, gitErrors === 1 ? 'Git error' : 'Git errors', 'bad', 'all'));
	}
	return chips;
}

export type BridgeIdleInput = {
	fleetCount: number;
	hiddenCount?: number;
	fetchedAt: string | null;
	staleCount?: number;
	npmUser: string | null;
	/** No manifest, or a manifest with zero rows. Not “all archived.” */
	noFleet?: boolean;
	demo?: boolean;
};

export type BridgeGauge = {
	id: 'fleet' | 'sites' | 'slips';
	label: string;
	count: number;
	need: number;
};

/** Need share of the count, 0..1. Empty sets stay 0 (quiet ring). */
export function bridgeGaugeFrac(count: number, need: number): number {
	if (count <= 0) return 0;
	return Math.min(1, Math.max(0, need / count));
}

/** Circumference of the 14px-radius HUD dial. */
export const BRIDGE_GAUGE_C = 2 * Math.PI * 14;

export type FetchProgress = {
	phase: 'checking' | 'fetching';
	done: number;
	total: number;
	id: string;
};

/** Keel and confirm copy while origins are checked, then fetched. Counts are 1-based. */
export function fetchProgressLabel(progress: FetchProgress): string {
	const verb = progress.phase === 'checking' ? 'checking origins' : 'fetching remotes';
	return `${verb} (${progress.done} of ${progress.total}) · ${progress.id}`;
}

function fetchFailureLine(reason: string | undefined): string {
	const text = (reason ?? 'fetch failed')
		.split(/\r?\n/)
		.map((part) => part.trim())
		.find((part) => part && !/^to (?:https?:\/\/|git@)/i.test(part));
	return (text || 'fetch failed').slice(0, 180);
}

/** Null when every fetch row was fetched. Skips (no origin, no git) are not failures. */
export function fetchFailureSummary(rows: { id?: string; action?: string; reason?: string }[]): string | null {
	const failed = rows.filter((row) => row.action === 'fetch' && row.reason !== 'fetched' && row.id);
	if (!failed.length) return null;
	const shown = failed.slice(0, 3).map((row) => `${row.id}: ${fetchFailureLine(row.reason)}`);
	const more = failed.length > shown.length ? ` · ${failed.length - shown.length} more` : '';
	const noun = failed.length === 1 ? 'remote did not fetch' : 'remotes did not fetch';
	return `${failed.length} ${noun}. ${shown.join(' · ')}${more}`;
}

export type BridgeIdlePart = { text: string; action?: 'fetch-remotes' };

/** Keel idle pieces. Order: Fleet N · hidden · remotes · stale · npm */
export function bridgeIdleParts(input: BridgeIdleInput): BridgeIdlePart[] {
	if (input.noFleet) {
		return [
			{
				text: input.demo ? 'Demo · No fleet yet · Add projects on Today' : 'No fleet yet · Add projects on Today',
			},
		];
	}
	const parts: BridgeIdlePart[] = [
		{ text: input.demo ? `Demo · Fleet ${input.fleetCount}` : `Fleet ${input.fleetCount}` },
	];
	if ((input.hiddenCount ?? 0) > 0) parts.push({ text: `${input.hiddenCount} hidden` });
	parts.push(
		input.fetchedAt
			? { text: `remotes fetched ${input.fetchedAt}` }
			: { text: 'remotes not fetched this session', action: 'fetch-remotes' },
	);
	if ((input.staleCount ?? 0) > 0) parts.push({ text: `${input.staleCount} could not be read` });
	parts.push({ text: input.npmUser ? `npm ${input.npmUser}` : 'npm not signed in' });
	return parts;
}

/** Keel idle copy. Order: Fleet N · hidden · remotes · stale · npm */
export function bridgeIdleLine(input: BridgeIdleInput): string {
	return bridgeIdleParts(input)
		.map((part) => part.text)
		.join(' · ');
}

export function bridgeServeHeading(input: {
	host: string | null;
	port: string | null;
	portSource: string | null;
}): { hostPort: string; note: string } {
	if (!input.port) return { hostPort: '', note: '' };
	const allIfaces = !input.host || input.host === '0.0.0.0' || input.host === '::';
	const hostPort = allIfaces ? `:${input.port}` : `${input.host}:${input.port}`;
	const note =
		input.portSource === 'localslip'
			? 'port leased from LocalSlip'
			: input.portSource === 'flag'
				? '--port'
				: allIfaces
					? 'on all interfaces'
					: '';
	return { hostPort, note };
}

export function fleetVersionLabel(row: FleetVersionRow): string {
	const local = (row.localVersion ?? '').trim() || '—';
	const note = fleetVersionNote(row);
	return note ? `${local} · ${note}` : local;
}
