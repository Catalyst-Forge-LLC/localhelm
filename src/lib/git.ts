import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { LoadedManifest } from './manifest.js';
import { mapPool } from './npm.js';
import { joinRoot } from './paths.js';
import { pathExists } from './pkg.js';
import type { GitCell } from './types.js';
import { commitCountLabel, plainGitError, whyNotPush } from './writeGate.js';

export const GIT_POOL = 8;

export type GitRun = { ok: boolean; stdout: string; stderr: string };

const READ_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };

function gitResult(status: number | null, stdout: string, stderr: string, error?: Error, args?: string[]): GitRun {
	if (error) return { ok: false, stdout, stderr: error.message };
	if (status !== 0) {
		return { ok: false, stdout, stderr: stderr.trim() || `git ${args?.join(' ') ?? ''} exited ${status}` };
	}
	return { ok: true, stdout, stderr };
}

function spawnGitSync(cwd: string, args: string[], readOnly: boolean): GitRun {
	const result = spawnSync('git', readOnly ? ['--no-optional-locks', '-C', cwd, ...args] : ['-C', cwd, ...args], {
		encoding: 'utf8',
		windowsHide: true,
		env: readOnly ? READ_ENV : process.env,
	});
	return gitResult(result.status, result.stdout ?? '', result.stderr ?? '', result.error, args);
}

function spawnGitAsync(cwd: string, args: string[], readOnly: boolean): Promise<GitRun> {
	return new Promise((resolve) => {
		const child = spawn(
			'git',
			readOnly ? ['--no-optional-locks', '-C', cwd, ...args] : ['-C', cwd, ...args],
			{ windowsHide: true, env: readOnly ? READ_ENV : process.env },
		);
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		child.stdout?.on('data', (chunk: Buffer) => {
			out.push(chunk);
		});
		child.stderr?.on('data', (chunk: Buffer) => {
			err.push(chunk);
		});
		child.on('error', (error) => {
			resolve(gitResult(1, '', '', error, args));
		});
		child.on('close', (code) => {
			resolve(
				gitResult(code, Buffer.concat(out).toString('utf8'), Buffer.concat(err).toString('utf8'), undefined, args),
			);
		});
	});
}

export function runGit(cwd: string, args: string[]): GitRun {
	return spawnGitSync(cwd, args, false);
}

export function runGitAsync(cwd: string, args: string[]): Promise<GitRun> {
	return spawnGitAsync(cwd, args, false);
}

export function runGitRead(cwd: string, args: string[]): GitRun {
	return spawnGitSync(cwd, args, true);
}

export function runGitReadAsync(cwd: string, args: string[]): Promise<GitRun> {
	return spawnGitAsync(cwd, args, true);
}

/** Origin/backup fetch URLs from a git config body. */
export function parseRemoteFetchUrls(config: string): { origin?: string; backup?: string } {
	let section = '';
	let origin: string | undefined;
	let backup: string | undefined;
	for (const raw of config.split(/\r?\n/)) {
		const line = raw.trim();
		const remote = /^\[remote "([^"]+)"\]$/.exec(line);
		if (remote) {
			section = remote[1] ?? '';
			continue;
		}
		if (line.startsWith('[')) {
			section = '';
			continue;
		}
		const url = /^url\s*=\s*(.+)$/.exec(line);
		if (!url || (section !== 'origin' && section !== 'backup')) continue;
		const rawValue = url[1]?.trim();
		const escapes: Record<string, string> = { n: '\n', t: '\t', b: '\b' };
		const value = rawValue?.replace(/^"(.*)"$/, '$1').replace(/\\([\\"ntb])/g, (_, char: string) => escapes[char] ?? char);
		if (!value) continue;
		if (section === 'origin') origin = value;
		if (section === 'backup') backup = value;
	}
	return { origin, backup };
}

export function resolveGitCommonDir(projectRoot: string): string | null {
	const gitPath = path.join(projectRoot, '.git');
	if (!existsSync(gitPath)) return null;
	let gitdir = gitPath;
	if (!statSync(gitPath).isDirectory()) {
		const text = readFileSync(gitPath, 'utf8');
		const marker = /^gitdir:\s*(.+)\s*$/m.exec(text);
		if (!marker?.[1]) return null;
		gitdir = path.isAbsolute(marker[1].trim()) ? marker[1].trim() : path.resolve(projectRoot, marker[1].trim());
	}
	const commonFile = path.join(gitdir, 'commondir');
	if (existsSync(commonFile)) {
		return path.resolve(gitdir, readFileSync(commonFile, 'utf8').trim());
	}
	return gitdir;
}

/** `origin/main` from `ref: refs/remotes/origin/main`. */
export function parseOriginHead(text: string): string | undefined {
	const ref = /^ref:\s+refs\/remotes\/origin\/(\S+)\s*$/m.exec(text.trim());
	const name = ref?.[1];
	if (!name || !safeBranchName(name)) return undefined;
	return name;
}

/** Prefer main, then master, from short ref names such as `main` or `origin/main`. */
export function defaultBranchFromRefs(names: readonly string[]): string | undefined {
	const set = new Set(names.map((name) => name.trim()).filter(Boolean));
	if (set.has('origin/main') || set.has('main')) return 'main';
	if (set.has('origin/master') || set.has('master')) return 'master';
	return undefined;
}

/** Branch names we will pass to `git switch`. Rejects options, traversal, and reflog syntax. */
export function safeBranchName(name: string): string | undefined {
	if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(name)) return undefined;
	if (name.includes('..') || name.endsWith('/') || name.endsWith('.lock')) return undefined;
	return name;
}

function originHeadAt(gitdir: string): string | undefined {
	const file = path.join(gitdir, 'refs', 'remotes', 'origin', 'HEAD');
	if (!existsSync(file)) return undefined;
	return parseOriginHead(readFileSync(file, 'utf8'));
}

function defaultBranchOf(projectRoot: string): string | undefined {
	const gitdir = resolveGitCommonDir(projectRoot);
	const fromHead = gitdir ? originHeadAt(gitdir) : undefined;
	if (fromHead) return fromHead;
	const refs = runGitRead(projectRoot, [
		'for-each-ref',
		'--format=%(refname:short)',
		'refs/heads/main',
		'refs/heads/master',
		'refs/remotes/origin/main',
		'refs/remotes/origin/master',
	]);
	if (!refs.ok) return undefined;
	return defaultBranchFromRefs(refs.stdout.split(/\r?\n/));
}

async function defaultBranchOfAsync(projectRoot: string): Promise<string | undefined> {
	const gitdir = resolveGitCommonDir(projectRoot);
	if (gitdir) {
		try {
			const fromHead = parseOriginHead(await readFile(path.join(gitdir, 'refs', 'remotes', 'origin', 'HEAD'), 'utf8'));
			if (fromHead) return fromHead;
		} catch {
			// No origin/HEAD yet. Fall through to local main/master.
		}
	}
	const refs = await runGitReadAsync(projectRoot, [
		'for-each-ref',
		'--format=%(refname:short)',
		'refs/heads/main',
		'refs/heads/master',
		'refs/remotes/origin/main',
		'refs/remotes/origin/master',
	]);
	if (!refs.ok) return undefined;
	return defaultBranchFromRefs(refs.stdout.split(/\r?\n/));
}

function withDefaultBranch(cell: GitCell, defaultBranch: string | undefined): GitCell {
	if (!cell.repo || cell.error || !defaultBranch) return cell;
	return { ...cell, defaultBranch };
}

function remotesFromConfig(projectRoot: string): { origin?: string; backup?: string } {
	const gitdir = resolveGitCommonDir(projectRoot);
	if (!gitdir) return {};
	const file = path.join(gitdir, 'config');
	if (!existsSync(file)) return {};
	return parseRemoteFetchUrls(readFileSync(file, 'utf8'));
}

async function remotesFromConfigAsync(projectRoot: string): Promise<{ origin?: string; backup?: string }> {
	const gitPath = path.join(projectRoot, '.git');
	try {
		const gitStat = await stat(gitPath);
		let gitdir = gitPath;
		if (!gitStat.isDirectory()) {
			const text = await readFile(gitPath, 'utf8');
			const marker = /^gitdir:\s*(.+)\s*$/m.exec(text);
			if (!marker?.[1]) return {};
			gitdir = path.isAbsolute(marker[1].trim()) ? marker[1].trim() : path.resolve(projectRoot, marker[1].trim());
		}
		try {
			const common = (await readFile(path.join(gitdir, 'commondir'), 'utf8')).trim();
			gitdir = path.resolve(gitdir, common);
		} catch {
			// Regular repo: gitdir is already the common dir.
		}
		return parseRemoteFetchUrls(await readFile(path.join(gitdir, 'config'), 'utf8'));
	} catch {
		return {};
	}
}

function parseAheadBehind(header: string): { ahead: number | null; behind: number | null } {
	const ahead = /ahead (\d+)/.exec(header);
	const behind = /behind (\d+)/.exec(header);
	const hasUpstream = header.includes('...');
	return {
		ahead: ahead ? Number(ahead[1]) : hasUpstream ? 0 : null,
		behind: behind ? Number(behind[1]) : hasUpstream ? 0 : null,
	};
}

function fetchFailedReason(fetched: GitRun): string | undefined {
	if (!fetched.ok && !/no such remote|does not exist/i.test(fetched.stderr)) return fetched.stderr;
	return undefined;
}

function gitFromStatus(
	status: GitRun,
	remotes: { origin?: string; backup?: string },
	fetchError?: string,
): GitCell {
	if (!status.ok) {
		if (/not a git repository/i.test(status.stderr)) {
			return { repo: false, dirty: false, staged: 0, unstaged: 0, untracked: 0, ahead: null, behind: null };
		}
		return {
			repo: true,
			dirty: false,
			staged: 0,
			unstaged: 0,
			untracked: 0,
			ahead: null,
			behind: null,
			...(fetchError ? { fetchError } : {}),
			error: status.stderr,
		};
	}

	const lines = status.stdout.split(/\r?\n/).filter((line) => line.length > 0);
	const header = lines[0] ?? '';
	const body = lines.slice(1);
	let staged = 0;
	let unstaged = 0;
	let untracked = 0;
	for (const line of body) {
		if (line.startsWith('??')) {
			untracked += 1;
			continue;
		}
		const x = line[0] ?? ' ';
		const y = line[1] ?? ' ';
		if (x !== ' ' && x !== '?') staged += 1;
		if (y !== ' ' && y !== '?') unstaged += 1;
	}

	const origin = remotes.origin;
	const backup = remotes.backup;

	const detached = /HEAD \(no branch\)|detached/i.test(header);
	const branchMatch = /^## ([^.[\s]+)/.exec(header);
	const { ahead, behind } = parseAheadBehind(header);
	let busy: string | undefined;
	if (header.includes('revert')) busy = 'revert';
	if (/rebasing|rebase/i.test(header)) busy = 'rebase';
	if (/merging|merge/i.test(header)) busy = 'merge';

	return {
		repo: true,
		branch: detached ? undefined : branchMatch?.[1],
		dirty: staged + unstaged + untracked > 0,
		staged,
		unstaged,
		untracked,
		ahead,
		behind,
		origin,
		backup,
		detached,
		busy,
		...(fetchError ? { fetchError } : {}),
	};
}

export function readGit(projectRoot: string, fetch = false): GitCell {
	// A failed fetch must not hide the local truth (branch, dirt, ahead/behind).
	let fetchError: string | undefined;
	if (fetch) fetchError = fetchFailedReason(runGit(projectRoot, ['fetch', '--quiet', 'origin']));
	const status = runGitRead(projectRoot, ['status', '--porcelain=v1', '-b']);
	const remotes = status.ok ? remotesFromConfig(projectRoot) : {};
	const cell = gitFromStatus(status, remotes, fetchError);
	return withDefaultBranch(cell, cell.repo && !cell.error ? defaultBranchOf(projectRoot) : undefined);
}

export async function readGitAsync(projectRoot: string, fetch = false): Promise<GitCell> {
	let fetchError: string | undefined;
	if (fetch) fetchError = fetchFailedReason(await runGitAsync(projectRoot, ['fetch', '--quiet', 'origin']));
	const status = await runGitReadAsync(projectRoot, ['status', '--porcelain=v1', '-b']);
	const remotes = status.ok ? await remotesFromConfigAsync(projectRoot) : {};
	const cell = gitFromStatus(status, remotes, fetchError);
	return withDefaultBranch(cell, cell.repo && !cell.error ? await defaultBranchOfAsync(projectRoot) : undefined);
}

async function resolveVersionCommit(cwd: string, version: string): Promise<string | null> {
	for (const ref of [`v${version}`, version]) {
		const tag = await runGitReadAsync(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
		if (tag.ok) {
			const hash = tag.stdout.trim();
			if (hash) return hash;
		}
	}
	for (const needle of [`"version": "${version}"`, `"version":"${version}"`]) {
		const found = await runGitReadAsync(cwd, ['log', '-1', '--format=%H', '-S', needle, '--', 'package.json']);
		if (found.ok) {
			const hash = found.stdout.trim();
			if (hash) return hash;
		}
	}
	return null;
}

/** Commits on origin/<branch> after the last bump of this version (or v-tag). Null if unknown. */
export async function countCommitsSinceVersion(cwd: string, version: string, branch?: string): Promise<number | null> {
	const ver = version.trim();
	if (!ver || !branch) return null;
	const base = await resolveVersionCommit(cwd, ver);
	if (!base) return null;
	const tipRef = `origin/${branch}`;
	const counted = await runGitReadAsync(cwd, ['rev-list', '--count', `${base}..${tipRef}`]);
	if (!counted.ok) return null;
	const n = Number(counted.stdout.trim());
	return Number.isFinite(n) ? n : null;
}

export type PushAheadCommit = { hash: string; subject: string; files?: PushAheadFile[] };
export type PushAheadFile = { code: string; path: string; from?: string };

export type GitJobRow = {
	id: string;
	path: string;
	action: 'fetch' | 'pull' | 'push' | 'skip';
	reason?: string;
	stdout?: string;
	stderr?: string;
	remote?: string;
	origin?: string;
	branch?: string;
	ahead?: number | null;
	/** Commits that would be pushed (`@{upstream}..HEAD`). */
	commits?: PushAheadCommit[];
	/** Files in that range. Uncommitted work is not included. */
	files?: PushAheadFile[];
	/** `commit:<hash>` and `file:<hash>:<path>` → clipped unified diff. */
	diffs?: Record<string, string>;
};

const PUSH_PREVIEW_CAP = 40;
const PUSH_PREVIEW_LINES = 80;

function clipPreview(text: string): string {
	const rows = text.split(/\r?\n/);
	if (rows.length <= PUSH_PREVIEW_LINES) return text;
	return `${rows.slice(0, PUSH_PREVIEW_LINES).join('\n')}\n… truncated`;
}

/** `git log --format=%h%x09%s` */
export function parsePushLog(stdout: string): PushAheadCommit[] {
	const out: PushAheadCommit[] = [];
	for (const line of stdout.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const tab = line.indexOf('\t');
		if (tab < 1) continue;
		const hash = line.slice(0, tab).trim();
		const subject = line.slice(tab + 1).trim();
		if (hash && subject) out.push({ hash, subject });
	}
	return out;
}

/** `git diff --name-status` lines, including renames. */
export function parseNameStatus(stdout: string): PushAheadFile[] {
	const out: PushAheadFile[] = [];
	for (const line of stdout.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const parts = line.split('\t');
		const code = (parts[0] ?? '').trim().replace(/\d+$/, '') || 'M';
		if (parts.length >= 3 && parts[1] && parts[2]) {
			out.push({ code, from: parts[1], path: parts[2] });
		} else if (parts[1]) {
			out.push({ code, path: parts[1] });
		}
	}
	return out;
}

async function pushAheadPreview(abs: string): Promise<Pick<GitJobRow, 'commits' | 'files' | 'diffs'>> {
	const range = '@{upstream}..HEAD';
	const [log, names] = await Promise.all([
		runGitReadAsync(abs, ['log', '--reverse', '-n', String(PUSH_PREVIEW_CAP), '--format=%h%x09%s', range]),
		runGitReadAsync(abs, ['diff', '--name-status', '--find-renames', range]),
	]);
	const commits = log.ok ? parsePushLog(log.stdout).slice(0, PUSH_PREVIEW_CAP) : [];
	const diffs: Record<string, string> = {};
	const files: PushAheadFile[] = [];
	for (const commit of commits) {
		const [show, listed] = await Promise.all([
			runGitReadAsync(abs, ['show', '--no-color', '--format=medium', '--find-renames', commit.hash]),
			runGitReadAsync(abs, ['diff-tree', '--no-commit-id', '--name-status', '--find-renames', '--root', '-r', commit.hash]),
		]);
		commit.files = listed.ok ? parseNameStatus(listed.stdout).slice(0, PUSH_PREVIEW_CAP) : [];
		for (const file of commit.files) {
			if (!files.some((row) => row.path === file.path && row.code === file.code)) files.push(file);
		}
		diffs[`commit:${commit.hash}`] = clipPreview((show.ok ? show.stdout : show.stderr).trim() || commit.subject);
		for (const file of commit.files) {
			const paths = file.from ? [file.from, file.path] : [file.path];
			const one = await runGitReadAsync(abs, ['show', '--no-color', '--format=', '--find-renames', commit.hash, '--', ...paths]);
			const body = one.ok ? one.stdout.trim() : '';
			diffs[`file:${commit.hash}:${file.path}`] = clipPreview(body || `${file.code}  ${file.path}\n(no text diff)`);
		}
	}
	const ranged = names.ok ? parseNameStatus(names.stdout) : [];
	return { commits, files: files.length ? files.slice(0, PUSH_PREVIEW_CAP) : ranged.slice(0, PUSH_PREVIEW_CAP), diffs };
}

export function requirePushIds(ids: string[]): string[] {
	const named = ids.map((id) => id.trim()).filter((id) => id.length > 0);
	if (named.length === 0) {
		throw new Error('name the project id(s) to push. LocalHelm will not push the whole fleet in one apply.');
	}
	return named;
}

export async function planFetch(
	loaded: LoadedManifest,
	onlyIds?: string[],
	onProgress?: (progress: { phase: 'checking'; done: number; total: number; id: string }) => void,
): Promise<GitJobRow[]> {
	const only = onlyIds?.length ? new Set(onlyIds) : null;
	const listed = loaded.manifest.projects.filter((project) => !only || only.has(project.id));
	const total = listed.length;
	let done = 0;
	return mapPool(listed, GIT_POOL, async (project) => {
		const abs = joinRoot(loaded.workspaceRoot, project.path);
		let row: GitJobRow;
		if (!(await pathExists(abs))) {
			row = { id: project.id, path: project.path, action: 'skip', reason: 'missing' };
		} else {
			const git = await readGitAsync(abs);
			if (!git.repo) row = { id: project.id, path: project.path, action: 'skip', reason: 'no git' };
			else if (!git.origin) row = { id: project.id, path: project.path, action: 'skip', reason: 'no origin' };
			else row = { id: project.id, path: project.path, action: 'fetch' };
		}
		done += 1;
		onProgress?.({ phase: 'checking', done, total, id: project.id });
		return row;
	});
}

export function applyFetch(workspaceRoot: string, row: GitJobRow): GitJobRow {
	if (row.action !== 'fetch') return row;
	const abs = joinRoot(workspaceRoot, row.path);
	const result = runGit(abs, ['fetch', 'origin']);
	return { ...row, stdout: result.stdout.trim(), stderr: result.stderr, reason: result.ok ? 'fetched' : result.stderr };
}

export async function applyFetchAsync(workspaceRoot: string, row: GitJobRow): Promise<GitJobRow> {
	if (row.action !== 'fetch') return row;
	const abs = joinRoot(workspaceRoot, row.path);
	const result = await runGitAsync(abs, ['fetch', 'origin']);
	return { ...row, stdout: result.stdout.trim(), stderr: result.stderr, reason: result.ok ? 'fetched' : result.stderr };
}

export async function applyFetches(
	workspaceRoot: string,
	rows: GitJobRow[],
	concurrency = GIT_POOL,
	onProgress?: (progress: { phase: 'fetching'; done: number; total: number; id: string }) => void,
): Promise<GitJobRow[]> {
	const total = rows.length;
	let done = 0;
	return mapPool(rows, concurrency, async (row) => {
		const result = await applyFetchAsync(workspaceRoot, row);
		done += 1;
		onProgress?.({ phase: 'fetching', done, total, id: row.id });
		return result;
	});
}

export async function planPull(loaded: LoadedManifest, onlyIds?: string[]): Promise<GitJobRow[]> {
	const only = onlyIds?.length ? new Set(onlyIds) : null;
	const listed = loaded.manifest.projects.filter((project) => !only || only.has(project.id));
	return mapPool(listed, GIT_POOL, async (project) => {
		const abs = joinRoot(loaded.workspaceRoot, project.path);
		if (!(await pathExists(abs))) {
			return { id: project.id, path: project.path, action: 'skip' as const, reason: 'missing' };
		}
		const git = await readGitAsync(abs);
		if (!git.repo) return { id: project.id, path: project.path, action: 'skip' as const, reason: 'no git' };
		if (git.dirty) return { id: project.id, path: project.path, action: 'skip' as const, reason: 'dirty' };
		if (git.busy) return { id: project.id, path: project.path, action: 'skip' as const, reason: git.busy };
		if (!git.origin) return { id: project.id, path: project.path, action: 'skip' as const, reason: 'no origin' };
		if (git.behind == null) return { id: project.id, path: project.path, action: 'skip' as const, reason: 'no upstream' };
		if (git.behind === 0) return { id: project.id, path: project.path, action: 'skip' as const, reason: 'not behind' };
		if ((git.ahead ?? 0) > 0) return { id: project.id, path: project.path, action: 'skip' as const, reason: 'diverged' };
		return { id: project.id, path: project.path, action: 'pull' as const };
	});
}

export function applyPull(workspaceRoot: string, row: GitJobRow): GitJobRow {
	if (row.action !== 'pull') return row;
	const abs = joinRoot(workspaceRoot, row.path);
	const result = runGit(abs, ['pull', '--ff-only']);
	return {
		...row,
		stdout: result.stdout.trim(),
		stderr: result.stderr,
		reason: result.ok ? 'pulled ff-only' : result.stderr,
	};
}

async function planPushOne(id: string, relPath: string, abs: string, preview: boolean): Promise<GitJobRow> {
	const git = await readGitAsync(abs);
	const base: GitJobRow = {
		id,
		path: relPath,
		action: 'skip',
		origin: git.origin,
		branch: git.branch,
		ahead: git.ahead,
		remote: 'origin',
	};
	const blocked = whyNotPush(git);
	if (blocked) return { ...base, reason: blocked };
	const dirt = git.dirty ? ' · uncommitted files stay local' : '';
	const ahead = preview ? await pushAheadPreview(abs) : {};
	return {
		...base,
		action: 'push',
		reason: `${commitCountLabel(git.ahead) || git.ahead} on ${git.branch} → ${git.origin}${dirt}`,
		...ahead,
	};
}

export async function planPush(
	loaded: LoadedManifest,
	onlyIds?: string[],
	opts?: { preview?: boolean },
): Promise<GitJobRow[]> {
	const ids = onlyIds?.length ? onlyIds : loaded.manifest.projects.map((project) => project.id);
	const preview = opts?.preview !== false;
	return mapPool(ids, GIT_POOL, async (id) => {
		const project = loaded.manifest.projects.find((row) => row.id === id);
		if (!project) return { id, path: '', action: 'skip' as const, reason: 'not enrolled' };
		const abs = joinRoot(loaded.workspaceRoot, project.path);
		if (!(await pathExists(abs))) {
			return { id: project.id, path: project.path, action: 'skip' as const, reason: 'missing' };
		}
		return planPushOne(project.id, project.path, abs, preview);
	});
}

export type SwitchJobRow = {
	id: string;
	path: string;
	action: 'switch' | 'skip';
	from?: string;
	to?: string;
	reason?: string;
};

async function planSwitchOne(id: string, relPath: string, abs: string): Promise<SwitchJobRow> {
	const git = await readGitAsync(abs);
	const base: SwitchJobRow = { id, path: relPath, action: 'skip' };
	if (!git.repo) return { ...base, reason: 'no git' };
	if (git.error) return { ...base, reason: plainGitError(git.error) };
	if (git.busy) return { ...base, reason: git.busy };
	const target = safeBranchName(git.defaultBranch ?? '');
	if (!target) return { ...base, reason: 'no default branch' };
	const from = git.detached || !git.branch ? 'detached' : git.branch;
	if (from === target) return { ...base, from, to: target, reason: `already on ${target}` };
	if (git.dirty) return { ...base, from, to: target, reason: 'dirty' };
	return { ...base, action: 'switch', from, to: target, reason: `${from} → ${target}` };
}

export async function planSwitch(loaded: LoadedManifest, onlyIds: string[]): Promise<SwitchJobRow[]> {
	return mapPool(onlyIds, GIT_POOL, async (id) => {
		const project = loaded.manifest.projects.find((row) => row.id === id);
		if (!project) return { id, path: '', action: 'skip' as const, reason: 'not enrolled' };
		const abs = joinRoot(loaded.workspaceRoot, project.path);
		if (!(await pathExists(abs))) {
			return { id: project.id, path: project.path, action: 'skip' as const, reason: 'missing' };
		}
		return planSwitchOne(project.id, project.path, abs);
	});
}

export function applySwitch(workspaceRoot: string, row: SwitchJobRow): SwitchJobRow {
	if (row.action !== 'switch' || !row.to) return row;
	const target = safeBranchName(row.to);
	if (!target) return { ...row, action: 'skip', reason: 'no default branch' };
	const abs = joinRoot(workspaceRoot, row.path);
	const git = readGit(abs);
	if (git.dirty) return { ...row, action: 'skip', reason: 'dirty' };
	if (git.busy) return { ...row, action: 'skip', reason: git.busy };
	const from = git.detached || !git.branch ? 'detached' : git.branch;
	if (from === target) return { ...row, action: 'skip', from, to: target, reason: `already on ${target}` };
	const local = runGitRead(abs, ['show-ref', '--verify', '--quiet', `refs/heads/${target}`]);
	const result = local.ok
		? runGit(abs, ['switch', target])
		: runGit(abs, ['switch', '--track', `origin/${target}`]);
	if (!result.ok) return { ...row, action: 'skip', reason: plainGitError(result.stderr || result.stdout) };
	return { ...row, from, to: target, reason: `switched to ${target}` };
}

export function applyPush(workspaceRoot: string, row: GitJobRow): GitJobRow {
	if (row.action !== 'push') return row;
	if (!row.branch) return { ...row, action: 'skip', reason: 'no branch' };
	const abs = joinRoot(workspaceRoot, row.path);
	// origin + current branch only. Never --force, never backup, never extra remotes.
	const result = runGit(abs, ['push', 'origin', row.branch]);
	return {
		...row,
		stdout: result.stdout.trim(),
		stderr: result.stderr,
		reason: result.ok ? 'pushed' : plainGitError(result.stderr),
	};
}
