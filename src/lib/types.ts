export type FleetManifest = {
	$schema?: string;
	workspaceRoot: '.';
	projects: FleetProject[];
};

export type FleetProject = {
	id: string;
	path: string;
	npm?: string;
	group?: string;
};

export type ScanCandidate = {
	path: string;
	id: string;
	git: boolean;
	npmName?: string;
	version?: string;
	private?: boolean;
	filepressSite?: boolean;
	/** Absolute path. Dashboard scan adds this; CLI JSON may omit it. */
	absPath?: string;
};

export type PinKind = 'registry' | 'link' | 'file' | 'workspace' | 'git';

export type PinEdge = {
	fromId: string;
	fromFile: 'root' | 'site';
	name: string;
	spec: string;
	kind: PinKind;
	targetId?: string;
	onLatest?: boolean;
	note?: string;
};

export type GitCell = {
	repo: boolean;
	branch?: string;
	/** `origin/HEAD` when that ref exists, otherwise `main`, then `master`. */
	defaultBranch?: string;
	dirty: boolean;
	staged: number;
	unstaged: number;
	untracked: number;
	ahead: number | null;
	behind: number | null;
	origin?: string;
	backup?: string;
	detached?: boolean;
	busy?: string;
	fetchError?: string;
	error?: string;
};

export type NpmCell = {
	name?: string;
	latest?: string;
	status: 'ok' | 'private' | 'none' | 'error';
	error?: string;
};

export type ProjectStatus = {
	release?: import('./releaseTypes.js').ReleaseTarget;
	id: string;
	path: string;
	absPath: string;
	/** Dashboard-only: roster shell before status lands. */
	pending?: boolean;
	missing: boolean;
	localVersion: string | null;
	private: boolean;
	npm: NpmCell;
	git: GitCell;
	pins: PinEdge[];
	cascadeBehind: number;
	unpublishedAhead: boolean;
	/** Commits on origin after the last local/npm version bump (or v-tag). Null if we cannot tell. */
	commitsSinceNpm?: number | null;
	/** Present when root or site/package.json has scripts.ship (wrangler, Pages, …). Not FilePress Land. */
	ship?: { dir: 'root' | 'site' };
	/** CLI names from package.json bin. Empty/missing means not a global-install candidate. */
	bin?: string[];
	/** This machine's global copy of npm.name, if any. */
	global?: { version: string | null };
	error?: string;
};

export type FleetDigest = {
	projects: number;
	dirty: number;
	unpublishedAhead: number;
	cascadeBehind: number;
	missing: number;
	npmErrors: number;
};

export type FleetInventory = {
	workspaceRoot: string;
	manifestPath: string;
	digest: FleetDigest;
	projects: ProjectStatus[];
};

export type EnrollPlanRow = {
	action: 'add' | 'skip' | 'update';
	id: string;
	path: string;
	npm?: string;
	group?: string;
	reason?: string;
};

export type EnrollPlan = {
	manifestPath: string;
	rows: EnrollPlanRow[];
	writes: boolean;
	/** Set after apply when FilePress listed sites under the new folders. */
	filepress?: {
		added: string[];
		already: string[];
		error?: string;
	};
};
