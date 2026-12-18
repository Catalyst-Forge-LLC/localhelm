import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
	applyFetches,
	applyPush,
	countCommitsSinceVersion,
	parseRemoteFetchUrls,
	parseOriginHead,
	defaultBranchFromRefs,
	safeBranchName,
	planSwitch,
	applySwitch,
	planFetch,
	planPull,
	parseNameStatus,
	parsePushLog,
	planPush,
	readGit,
	readGitAsync,
	requirePushIds,
	runGit,
	runGitAsync,
} from './git.js';
import type { LoadedManifest } from './manifest.js';

async function gitRepo(dir: string): Promise<void> {
	assert.equal(runGit(dir, ['init']).ok, true);
	assert.equal(runGit(dir, ['config', 'user.email', 'localhelm@test']).ok, true);
	assert.equal(runGit(dir, ['config', 'user.name', 'LocalHelm Test']).ok, true);
	await writeFile(path.join(dir, 'README.md'), 'hello\n');
	assert.equal(runGit(dir, ['add', 'README.md']).ok, true);
	assert.equal(runGit(dir, ['commit', '-m', 'init']).ok, true);
}

describe('default branch', () => {
	it('reads origin/HEAD and prefers main over master', () => {
		assert.equal(parseOriginHead('ref: refs/remotes/origin/main\n'), 'main');
		assert.equal(parseOriginHead('ref: refs/remotes/origin/feature/foo\n'), 'feature/foo');
		assert.equal(parseOriginHead('not a ref\n'), undefined);
		assert.equal(defaultBranchFromRefs(['origin/master', 'master']), 'master');
		assert.equal(defaultBranchFromRefs(['main', 'origin/master']), 'main');
		assert.equal(safeBranchName('main'), 'main');
		assert.equal(safeBranchName('-main'), undefined);
		assert.equal(safeBranchName('foo..bar'), undefined);
	});

	it('switches a clean feature branch back and refuses a dirty tree', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-switch-'));
		const repo = path.join(root, 'haulout');
		await mkdir(repo);
		await gitRepo(repo);
		const base = runGit(repo, ['branch', '--show-current']).stdout.trim();
		assert.equal(runGit(repo, ['switch', '-c', 'feature']).ok, true);
		const loaded: LoadedManifest = {
			manifestPath: path.join(root, 'localhelm.fleet.json'),
			workspaceRoot: root,
			manifest: { workspaceRoot: '.', projects: [{ id: 'haulout', path: 'haulout' }] },
		};
		const planned = await planSwitch(loaded, ['haulout']);
		assert.equal(planned[0]?.action, 'switch');
		assert.equal(planned[0]?.from, 'feature');
		assert.equal(planned[0]?.to, base);
		const applied = applySwitch(root, planned[0]!);
		assert.equal(applied.reason, `switched to ${base}`);
		assert.equal(runGit(repo, ['branch', '--show-current']).stdout.trim(), base);

		assert.equal(runGit(repo, ['switch', 'feature']).ok, true);
		await writeFile(path.join(repo, 'dirty.txt'), 'x\n');
		const dirty = await planSwitch(loaded, ['haulout']);
		assert.equal(dirty[0]?.action, 'skip');
		assert.equal(dirty[0]?.reason, 'dirty');
		assert.equal(runGit(repo, ['branch', '--show-current']).stdout.trim(), 'feature');
	});
});

describe('push ahead preview', () => {
	it('parses commit subjects and name-status lines', () => {
		assert.deepEqual(parsePushLog('abc1234\tHelm: update getfilepress to 0.1.47.\n'), [
			{ hash: 'abc1234', subject: 'Helm: update getfilepress to 0.1.47.' },
		]);
		assert.deepEqual(parseNameStatus('M\tsite/package.json\nR100\told.ts\tnew.ts\n'), [
			{ code: 'M', path: 'site/package.json' },
			{ code: 'R', from: 'old.ts', path: 'new.ts' },
		]);
	});
});

describe('git remotes from config', () => {
	it('reads origin and backup fetch urls', () => {
		const remotes = parseRemoteFetchUrls(`
[core]
	bare = false
[remote "origin"]
	url = https://github.com/acme/widget.git
	fetch = +refs/heads/*:refs/remotes/origin/*
[remote "backup"]
	url = https://example.com/widget.git
	fetch = +refs/heads/*:refs/remotes/backup/*
`);
		assert.equal(remotes.origin, 'https://github.com/acme/widget.git');
		assert.equal(remotes.backup, 'https://example.com/widget.git');
	});
});

describe('git jobs', () => {
	it('plans fetch for named ids only', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-fetch-ids-'));
		const loaded: LoadedManifest = {
			manifestPath: path.join(root, 'localhelm.fleet.json'),
			workspaceRoot: root,
			manifest: {
				workspaceRoot: '.',
				projects: [
					{ id: 'alpha', path: 'alpha' },
					{ id: 'beta', path: 'beta' },
				],
			},
		};
		const rows = await planFetch(loaded, ['beta']);
		assert.deepEqual(
			rows.map((row) => row.id),
			['beta'],
		);
	});

	it('skips fetch and pull without origin', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-git-'));
		const pkgDir = path.join(root, 'widget');
		await mkdir(pkgDir);
		await gitRepo(pkgDir);
		const loaded: LoadedManifest = {
			manifestPath: path.join(root, 'localhelm.fleet.json'),
			workspaceRoot: root,
			manifest: { workspaceRoot: '.', projects: [{ id: 'widget', path: 'widget' }] },
		};
		const notes: string[] = [];
		const fetchRows = await planFetch(loaded, undefined, (progress) => {
			notes.push(`${progress.phase} ${progress.done}/${progress.total} ${progress.id}`);
		});
		assert.equal(fetchRows[0]?.action, 'skip');
		assert.equal(fetchRows[0]?.reason, 'no origin');
		assert.deepEqual(notes, ['checking 1/1 widget']);
		const pullRows = await planPull(loaded);
		assert.equal(pullRows[0]?.action, 'skip');
		assert.equal(pullRows[0]?.reason, 'no origin');
		const pushRows = await planPush(loaded);
		assert.equal(pushRows[0]?.action, 'skip');
		assert.equal(pushRows[0]?.reason, 'no origin');
	});

	it('keeps local state when a fetch fails', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-fetchfail-'));
		await gitRepo(root);
		assert.equal(runGit(root, ['remote', 'add', 'origin', path.join(root, 'no-such-remote.git')]).ok, true);
		await writeFile(path.join(root, 'scratch.txt'), 'dirty\n');
		const cell = readGit(root, true);
		assert.equal(cell.repo, true);
		assert.equal(cell.dirty, true);
		assert.ok(cell.branch);
		assert.ok(cell.fetchError);
		assert.equal(cell.error, undefined);
		const asyncCell = await readGitAsync(root, true);
		assert.equal(asyncCell.repo, true);
		assert.equal(asyncCell.dirty, true);
		assert.ok(asyncCell.fetchError);
	});

	it('applies skip fetch rows and runs git async', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-fetch-pool-'));
		const status = await runGitAsync(root, ['--version']);
		assert.equal(status.ok, true);
		const notes: string[] = [];
		const rows = await applyFetches(
			root,
			[
				{ id: 'missing', path: 'nope', action: 'skip', reason: 'missing' },
				{ id: 'also', path: 'also', action: 'skip', reason: 'no origin' },
			],
			2,
			(progress) => notes.push(`${progress.done}/${progress.total} ${progress.id}`),
		);
		assert.deepEqual(
			rows.map((row) => row.reason),
			['missing', 'no origin'],
		);
		assert.equal(notes.length, 2);
		assert.deepEqual(
			notes.map((line) => line.replace(/^\d\/2 /, '')).sort(),
			['also', 'missing'],
		);
	});

	it('requires named ids before apply', () => {
		assert.throws(() => requirePushIds([]), /name the project id/);
		assert.deepEqual(requirePushIds([' localhelm ', 'filepress']), ['localhelm', 'filepress']);
	});

	it('skips not-ahead and unknown ids; pushes ahead commits even when the tree is dirty', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-push-'));
		const bare = path.join(root, 'origin.git');
		await mkdir(bare);
		assert.equal(runGit(bare, ['init', '--bare']).ok, true);
		const pkgDir = path.join(root, 'widget');
		await mkdir(pkgDir);
		await gitRepo(pkgDir);
		assert.equal(runGit(pkgDir, ['remote', 'add', 'origin', bare]).ok, true);
		assert.equal(runGit(pkgDir, ['push', '-u', 'origin', 'HEAD']).ok, true);

		const loaded: LoadedManifest = {
			manifestPath: path.join(root, 'localhelm.fleet.json'),
			workspaceRoot: root,
			manifest: { workspaceRoot: '.', projects: [{ id: 'widget', path: 'widget' }] },
		};
		assert.equal((await planPush(loaded))[0]?.reason, 'not ahead');

		await writeFile(path.join(pkgDir, 'README.md'), 'hello\nmore\n');
		assert.equal((await planPush(loaded))[0]?.reason, 'not ahead');

		assert.equal(runGit(pkgDir, ['add', 'README.md']).ok, true);
		assert.equal(runGit(pkgDir, ['commit', '-m', 'ahead']).ok, true);
		await writeFile(path.join(pkgDir, 'scratch.txt'), 'still dirty\n');
		const planned = await planPush(loaded, ['widget']);
		assert.equal(planned[0]?.action, 'push');
		assert.match(planned[0]?.reason ?? '', /on /);
		assert.match(planned[0]?.reason ?? '', /uncommitted files stay local/);
		assert.equal(planned[0]?.remote, 'origin');
		assert.equal(planned[0]?.commits?.[0]?.subject, 'ahead');
		assert.equal(planned[0]?.commits?.[0]?.files?.some((file) => file.path === 'README.md' && file.code === 'M'), true);
		assert.equal(planned[0]?.files?.some((file) => file.path === 'README.md' && file.code === 'M'), true);
		assert.equal(planned[0]?.files?.some((file) => file.path === 'scratch.txt'), false);
		const aheadHash = planned[0]?.commits?.[0]?.hash;
		assert.match(planned[0]?.diffs?.[`commit:${aheadHash}`] ?? '', /ahead/);
		assert.match(planned[0]?.diffs?.[`file:${aheadHash}:README.md`] ?? '', /more/);

		const unknown = await planPush(loaded, ['nope']);
		assert.equal(unknown[0]?.reason, 'not enrolled');

		const applied = applyPush(root, planned[0]!);
		assert.equal(applied.reason, 'pushed');
		assert.equal((await planPush(loaded))[0]?.reason, 'not ahead');
	});

	it('counts origin commits after the last package.json version bump', async () => {
		const root = await mkdtemp(path.join(tmpdir(), 'localhelm-since-npm-'));
		const bare = path.join(root, 'origin.git');
		await mkdir(bare);
		assert.equal(runGit(bare, ['init', '--bare']).ok, true);
		const pkgDir = path.join(root, 'widget');
		await mkdir(pkgDir);
		assert.equal(runGit(pkgDir, ['init']).ok, true);
		assert.equal(runGit(pkgDir, ['config', 'user.email', 'localhelm@test']).ok, true);
		assert.equal(runGit(pkgDir, ['config', 'user.name', 'LocalHelm Test']).ok, true);
		await writeFile(path.join(pkgDir, 'package.json'), '{\n  "name": "widget",\n  "version": "1.0.0"\n}\n');
		assert.equal(runGit(pkgDir, ['add', 'package.json']).ok, true);
		assert.equal(runGit(pkgDir, ['commit', '-m', 'v1.0.0']).ok, true);
		assert.equal(runGit(pkgDir, ['remote', 'add', 'origin', bare]).ok, true);
		assert.equal(runGit(pkgDir, ['push', '-u', 'origin', 'HEAD']).ok, true);
		const branch = runGit(pkgDir, ['branch', '--show-current']).stdout.trim();
		assert.equal(await countCommitsSinceVersion(pkgDir, '1.0.0', branch), 0);

		await writeFile(path.join(pkgDir, 'note.txt'), 'work\n');
		assert.equal(runGit(pkgDir, ['add', 'note.txt']).ok, true);
		assert.equal(runGit(pkgDir, ['commit', '-m', 'work']).ok, true);
		assert.equal(await countCommitsSinceVersion(pkgDir, '1.0.0', branch), 0);
		assert.equal(runGit(pkgDir, ['push']).ok, true);
		assert.equal(await countCommitsSinceVersion(pkgDir, '1.0.0', branch), 1);
	});
});
