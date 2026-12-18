import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	canPublish,
	canGlobal,
	canShip,
	commitCountLabel,
	confirmNamedLine,
	globalInstallLine,
	isNpmNotReadyReason,
	npmNotReadyReason,
	npmNotReadyTitle,
	globalWriteLabel,
	shipConfirmLine,
	needsGlobal,
	fleetWriteIds,
	fleetWriteLabel,
	checkoutNotice,
	gitBranchCue,
	gitSummaryLabel,
	landPluginApplyOk,
	plainGitError,
	plainPluginError,
	plainCommitError,
	plainPublishError,
	publishApplyTitle,
	orderPublishResults,
	publishResultHint,
	publishResultPhase,
	publishResultTitle,
	publishResultLine,
	behindPinPublisherIds,
	isPublishedReason,
	publishApplyHadFailure,
	canSkipPublishResultsForGlobalInstall,
	whyNotPublish,
	whyNotPush,
	writableCascadeCount,
	type PublishGateRow,
} from './writeGate.js';
import { depUpdateProjectIds, globalDepUpdateCheck } from './fleetWrites.js';

function git(partial: Partial<PublishGateRow['git']> = {}): PublishGateRow['git'] {
	return {
		repo: true,
		dirty: false,
		ahead: 0,
		behind: 0,
		branch: 'main',
		origin: 'https://example.com/x.git',
		...partial,
	};
}

function row(partial: Partial<PublishGateRow> = {}): PublishGateRow {
	return {
		missing: false,
		private: false,
		unpublishedAhead: false,
		localVersion: '1.0.0',
		npm: { name: 'widget', latest: '1.0.0', status: 'ok' },
		git: git(),
		...partial,
	};
}

describe('gitSummaryLabel', () => {
	it('says commits are waiting even when the row leads with Commit', () => {
		const dirtyAhead = row({ git: git({ dirty: true, ahead: 3 }) });
		assert.deepEqual(fleetWriteIds(dirtyAhead), ['commit', 'push']);
		assert.equal(gitSummaryLabel(dirtyAhead), 'main · dirty · 3 commits to push');
		assert.equal(gitSummaryLabel(row({ git: git({ ahead: 1 }) })), 'main · clean · 1 commit to push');
	});

	it('names behind, diverged, and in sync', () => {
		assert.equal(gitSummaryLabel(row()), 'main · clean · in sync');
		assert.equal(gitSummaryLabel(row({ git: git({ behind: 2 }) })), 'main · clean · 2 behind origin');
		assert.equal(
			gitSummaryLabel(row({ git: git({ dirty: true, ahead: 1, behind: 4 }) })),
			'main · dirty · 1 commit to push · 4 behind origin',
		);
	});

	it('does not call a branch in sync when origin was never compared', () => {
		assert.equal(gitSummaryLabel(row({ git: git({ ahead: null, behind: null }) })), 'main · clean · no upstream');
		assert.equal(
			gitSummaryLabel(row({ git: git({ branch: undefined, detached: true, ahead: null, behind: null }) })),
			'detached · clean',
		);
		assert.equal(gitSummaryLabel(row({ git: git({ origin: undefined }) })), 'main · clean · no origin');
		assert.equal(
			gitSummaryLabel(row({ git: git({ origin: undefined, backup: 'D:/mirrors/x.git' }) })),
			'main · clean · backup only',
		);
	});

	it('flags a checkout that is not the default branch', () => {
		assert.equal(gitBranchCue(git()), null);
		assert.deepEqual(gitBranchCue(git({ branch: 'feature', defaultBranch: 'main' })), {
			current: 'feature',
			target: 'main',
		});
		assert.deepEqual(gitBranchCue(git({ branch: undefined, detached: true, defaultBranch: 'main' })), {
			current: 'detached',
			target: 'main',
		});
		assert.equal(
			checkoutNotice([
				{ id: 'haulout', git: git({ branch: 'feature', defaultBranch: 'main' }) },
				{ id: 'localhelm', git: git() },
			]),
			'haulout is on feature, not main. localhelm is on main',
		);
	});

	it('keeps the plain states for a missing folder, a non-repo, and a git error', () => {
		assert.equal(gitSummaryLabel(row({ missing: true })), 'folder missing');
		assert.equal(gitSummaryLabel(row({ git: git({ repo: false }) })), 'not a git repo');
		const failed = row({ git: git({ error: 'fatal: detected dubious ownership in repository' }) });
		assert.equal(gitSummaryLabel(failed), plainGitError('fatal: detected dubious ownership in repository'));
	});
});

describe('plainGitError', () => {
	it('shortens SSH publickey denial', () => {
		assert.equal(
			plainGitError('git@github.com: Permission denied (publickey).\r\nfatal: Could not read from remote repository.'),
			'origin rejected the SSH key',
		);
	});
});

describe('plainPluginError', () => {
	it('keeps a FilePress assertion and drops the Vite build dump', () => {
		const raw = [
			'smellcheck ship pnpm ship in smellcheck\\site',
			'\u001b[36mvite v8.2.2 \u001b[32mbuilding client environment for production...\u001b[39m',
			'✓ 199 modules transformed.',
			'Wrote site to "Z:\\workspace\\smellcheck\\site\\build"',
			'ELIFECYCLE  Command failed with exit code 1.',
			'filepress: Genie leaked into the static build (dev-only).',
			'_app\\immutable\\chunks\\BaPzVmF0.js: GeniePanel',
			'smellcheck ship failed (exit 1)',
		].join('\n');
		assert.equal(plainPluginError(raw), 'filepress: Genie leaked into the static build (dev-only).');
	});

	it('does not treat a shelf version warning as a FilePress failure', () => {
		const raw = [
			'warn  FilePress: directory says v0.1.50, npm getfilepress is 0.1.51',
			'check-facts: 28 tools agree with their records (1 warning(s)).',
			'error Production migrations are pending: 0002.sql. Run pnpm db:migrate:production, then retry Ship.',
		].join('\n');
		assert.equal(
			plainPluginError(raw),
			'error Production migrations are pending: 0002.sql. Run pnpm db:migrate:production, then retry Ship.',
		);
	});

	it('keeps a ship script sentence instead of the pnpm command echo', () => {
		const raw = [
			'Stop the Catalyst Forge dev server on port 6173 before building; it shares .svelte-kit with Ship. Then run this command again.',
			'ELIFECYCLE  Command failed with exit code 1.',
			'> catalyst-forge@0.0.0 ship Z:\\workspace\\catalyst-forge',
			'> node scripts/ship.mjs',
		].join('\n');
		assert.equal(
			plainPluginError(raw),
			'Stop the Catalyst Forge dev server on port 6173 before building; it shares .svelte-kit with Ship. Then run this command again.',
		);
	});

	it('keeps a short push failure', () => {
		assert.equal(plainPluginError('aibreze-site push failed'), 'aibreze-site push failed');
	});

	it('prefers the pnpm line over update failed (exit 1)', () => {
		const raw = [
			'localslip   update   pnpm update getfilepress  (0.1.11 → 0.1.28)',
			'npm warn Unknown env config "python".',
			'ERR_PNPM_NO_MATCHING_VERSION No matching version found for getfilepress@0.1.28',
			'localslip   update   failed (exit 1)',
		].join('\n');
		assert.equal(
			plainPluginError(raw),
			'ERR_PNPM_NO_MATCHING_VERSION No matching version found for getfilepress@0.1.28',
		);
	});
});

describe('plainPublishError', () => {
	it('skips npmrc warnings and keeps the provenance gate', () => {
		const raw = [
			'npm warn Unknown env config "auto-install-peers". This will error in a future major version of npm.',
			'Provenance only works in GitHub Actions (OIDC). A laptop publish fails with: Automatic provenance generation not supported for provider: null.',
			'Ship 1.1.4 from CI: push, then cut GitHub Release v1.1.4.',
		].join('\n');
		assert.match(plainPublishError(raw), /Provenance only works in GitHub Actions/);
	});

	it('names a skill-facts version miss', () => {
		const raw = [
			'npm warn Unknown env config "python".',
			'AssertionError [ERR_ASSERTION]: The input did not match the regular expression /version: "0.1.10"/. Input:',
			'',
			'---',
			'version: "0.1.9"',
		].join('\n');
		assert.equal(plainPublishError(raw), 'skill facts still 0.1.9 (package 0.1.10)');
	});

	it('does not collapse a test script to prepublish failed: failed', () => {
		const raw = [
			'npm notice',
			'npm notice package: detangler@0.1.8',
			'npm error command failed',
			'npm error command C:\\Windows\\system32\\cmd.exe /d /s /c pnpm test',
			'# fail 2',
		].join('\n');
		assert.equal(plainPublishError(raw), 'pnpm test failed (2 tests)');
	});
});

describe('plainCommitError', () => {
	it('names a gitignored path', () => {
		const raw = [
			'The following paths are ignored by one of your .gitignore files:',
			'site/static/skills',
			'hint: Use -f if you really want to add them.',
		].join('\n');
		assert.equal(plainCommitError(raw), 'site/static/skills is gitignored');
	});
});

describe('publishApplyTitle', () => {
	it('names failed ids so Activity chips can jump', () => {
		const title = publishApplyTitle([
			{ id: 'coldeye', reason: 'published coldeye@0.1.1' },
			{ id: 'aibreze', reason: 'skill facts still 0.1.9 (package 0.1.10)' },
			{ id: 'finetuna', reason: 'Provenance only works in GitHub Actions (OIDC).' },
		]);
		assert.equal(title, 'publish --apply — 1 published, 2 failed: aibreze, finetuna');
		assert.equal(
			publishApplyTitle([{ id: 'finetuna', reason: 'open GitHub Publish finetuna@1.1.5  https://github.com/x/y/actions/workflows/publish.yml' }]),
			'publish --apply — 1 opened GitHub',
		);
		assert.equal(
			publishResultLine({ id: 'aibreze', reason: 'skill facts still 0.1.9 (package 0.1.10)' }),
			'aibreze  skill facts still 0.1.9 (package 0.1.10)',
		);
		const mixed = orderPublishResults([
			{ id: 'forgetrail', reason: 'published forgetrail@0.4.7' },
			{ id: 'coldeye', reason: 'commit: site/static/skills is gitignored' },
			{ id: 'finetuna', reason: 'open GitHub Publish finetuna@1.1.8  https://example.test' },
		]);
		assert.deepEqual(
			mixed.map((row) => row.id),
			['coldeye', 'finetuna', 'forgetrail'],
		);
		assert.equal(publishResultTitle(mixed), '1 of 3 failed');
		assert.match(publishResultHint(mixed), /Failed names are first/);
		assert.equal(publishResultPhase(mixed[0]?.reason), 'fail');
		assert.equal(publishResultPhase(mixed[2]?.reason), 'done');
	});
});

describe('isPublishedReason', () => {
	it('treats GitHub OIDC success as published so a batch can continue', () => {
		assert.equal(isPublishedReason('published foo@1.0.0'), true);
		assert.equal(isPublishedReason('open GitHub Publish foo@1.0.0  https://example.test'), true);
		assert.equal(isPublishedReason('dirty'), false);
		assert.equal(isPublishedReason(undefined), false);
		assert.equal(
			publishApplyHadFailure([
				{ action: 'skip', reason: 'already on npm' },
				{ action: 'publish', reason: 'open GitHub Publish foo@1.0.0  https://example.test' },
			]),
			false,
		);
		assert.equal(publishApplyHadFailure([{ action: 'publish', reason: 'prepublish failed' }]), true);
	});
});

describe('behindPinPublisherIds', () => {
	it('lists enrolled publishers for behind registry pins', () => {
		assert.deepEqual(
			behindPinPublisherIds([
				{ kind: 'registry', onLatest: false, targetId: 'ollanet' },
				{ kind: 'registry', onLatest: false, targetId: 'ollanet' },
				{ kind: 'registry', onLatest: true, targetId: 'filepress' },
				{ kind: 'link', onLatest: false, targetId: 'smellcheck' },
				{ kind: 'registry', onLatest: false },
			]),
			['ollanet'],
		);
	});
});

describe('canSkipPublishResultsForGlobalInstall', () => {
	it('skips only when every row reached npm on the laptop', () => {
		assert.equal(canSkipPublishResultsForGlobalInstall([{ reason: 'published foo@1.0.0' }]), true);
		assert.equal(
			canSkipPublishResultsForGlobalInstall([
				{ reason: 'open GitHub Publish bar@1.0.0  https://example.test' },
			]),
			false,
		);
		assert.equal(
			canSkipPublishResultsForGlobalInstall([
				{ reason: 'published foo@1.0.0' },
				{ reason: 'open GitHub Publish bar@1.0.0  https://example.test' },
			]),
			false,
		);
		assert.equal(
			canSkipPublishResultsForGlobalInstall([{ reason: 'published foo@1.0.0' }, { reason: 'dirty' }]),
			false,
		);
		assert.equal(canSkipPublishResultsForGlobalInstall([]), false);
	});
});

describe('whyNotPush', () => {
	it('allows ahead commits on a dirty tree', () => {
		assert.equal(whyNotPush(git({ ahead: 2, dirty: true })), undefined);
	});

	it('skips not-ahead, diverged, and no-origin', () => {
		assert.equal(whyNotPush(git({ ahead: 0 })), 'not ahead');
		assert.equal(whyNotPush(git({ ahead: 1, behind: 1 })), 'diverged');
		assert.equal(whyNotPush(git({ ahead: 1, origin: undefined })), 'no origin');
		assert.equal(
			whyNotPush(git({ ahead: 1, origin: undefined, backup: 'D:/git-mirrors/x.git' })),
			'backup only',
		);
	});
});

describe('whyNotPublish', () => {
	it('skips dirty even when unpublished-ahead', () => {
		assert.equal(whyNotPublish(row({ unpublishedAhead: true, git: git({ dirty: true, ahead: 2 }) })), 'dirty');
	});

	it('skips unpublished-ahead that cannot push', () => {
		assert.equal(
			whyNotPublish(row({ unpublishedAhead: true, git: git({ ahead: 1, behind: 1 }) })),
			'diverged',
		);
		assert.equal(
			whyNotPublish(row({ unpublishedAhead: true, git: git({ ahead: 1, origin: undefined }) })),
			'no origin',
		);
		assert.equal(
			whyNotPublish(
				row({
					unpublishedAhead: true,
					git: git({ ahead: 1, origin: undefined, backup: 'D:/git-mirrors/x.git' }),
				}),
			),
			'backup only',
		);
	});

	it('allows unpublished-ahead with a clean tree and no extra push', () => {
		assert.equal(whyNotPublish(row({ unpublishedAhead: true, git: git({ ahead: 0 }) })), undefined);
	});

	it('skips a bump-publish when origin has nothing since the last npm version', () => {
		assert.equal(whyNotPublish(row({ commitsSinceNpm: 0 })), 'nothing to publish');
		assert.equal(whyNotPublish(row({ commitsSinceNpm: 3 })), undefined);
		assert.equal(whyNotPublish(row({ unpublishedAhead: true, commitsSinceNpm: 0 })), undefined);
	});
});

describe('fleetWriteIds', () => {
	it('offers trust only for an ownership error, including private development packages', () => {
		const error = "fatal: detected dubious ownership in repository at '/repo'";
		const blocked = row({ private: true, git: git({ error, dirty: true, ahead: 3 }) });
		assert.deepEqual(fleetWriteIds(blocked, 2), ['trust']);
		assert.equal(fleetWriteLabel('trust', blocked), 'Trust this directory');
		assert.deepEqual(fleetWriteIds(row({ git: git({ error: 'fatal: permission denied' }) })), []);
	});
	it('offers one Publish for a version bump with origin commits', () => {
		const next = row({ commitsSinceNpm: 4 });
		assert.equal(canPublish(next), true);
		assert.deepEqual(fleetWriteIds(next), ['publish']);
		assert.equal(fleetWriteLabel('publish', next), 'Publish 1.0.1 · 4 commits');
		assert.equal(fleetWriteLabel('publish', next, 'minor'), 'Publish 1.1.0 · 4 commits');
		assert.equal(fleetWriteLabel('publish', row({ commitsSinceNpm: 1 })), 'Publish 1.0.1 · 1 commit');
		assert.equal(fleetWriteLabel('publish', row({ unpublishedAhead: true, git: git({ ahead: 0 }) })), 'Publish 1.0.0');
		assert.equal(fleetWriteLabel('push', row({ git: git({ ahead: 3 }) })), 'Push 3 commits');
		assert.equal(fleetWriteLabel('push', row({ git: git({ ahead: 1 }) })), 'Push 1 commit');
		assert.equal(fleetWriteLabel('pins', next, 'patch', 1), 'Write 1 pin');
		assert.equal(fleetWriteLabel('pins', next, 'patch', 2), 'Write 2 pins');
		assert.equal(commitCountLabel(1), '1 commit');
		assert.equal(commitCountLabel(11), '11 commits');
		assert.deepEqual(fleetWriteIds(row({ commitsSinceNpm: 0 })), []);
		assert.deepEqual(fleetWriteIds(row({ unpublishedAhead: true, git: git({ ahead: 0 }) })), ['publish']);
	});

	it('keeps Push and Publish together when both apply', () => {
		const both = row({ commitsSinceNpm: 2, git: git({ ahead: 3 }) });
		assert.deepEqual(fleetWriteIds(both), ['publish', 'push']);
	});

	it('offers Commit first when the tree is dirty', () => {
		assert.deepEqual(fleetWriteIds(row({ git: git({ dirty: true }) })), ['commit']);
		assert.equal(fleetWriteLabel('commit', row({ git: git({ dirty: true }) })), 'Commit');
	});
});

describe('globalDepUpdateCheck', () => {
	const projects = [
		{ id: 'lib', missing: false, git: { dirty: false }, pins: [] },
		{
			id: 'site',
			missing: false,
			git: { dirty: false },
			pins: [{ targetId: 'lib', kind: 'registry', spec: '0.1.40' }],
		},
		{
			id: 'covered',
			missing: false,
			git: { dirty: false },
			pins: [{ targetId: 'lib', kind: 'registry', spec: '^0.1.40' }],
		},
		{
			id: 'dirty-site',
			missing: false,
			git: { dirty: true },
			pins: [{ targetId: 'lib', kind: 'registry', spec: '0.1.40' }],
		},
		{
			id: 'linked',
			missing: false,
			git: { dirty: false },
			pins: [{ targetId: 'lib', kind: 'link', spec: 'link:../lib' }],
		},
	];

	it('lists clean projects that depend on the package', () => {
		assert.deepEqual(depUpdateProjectIds('lib', '0.1.47', projects), ['site', 'covered']);
		const offer = globalDepUpdateCheck([{ id: 'lib', npm: 'getfilepress', version: '0.1.47' }], projects);
		assert.match(offer?.label ?? '', /Also update 2 projects that depend on getfilepress/);
		assert.match(offer?.hint ?? '', /site, covered/);
		assert.match(offer?.hint ?? '', /Dirty trees are skipped/);
		assert.equal(globalDepUpdateCheck([{ id: 'other', npm: 'other', version: '1.0.0' }], projects), null);
	});
});

describe('writableCascadeCount', () => {
	it('counts only registry pins on clean consumers', () => {
		const projects = [
			{ id: 'lib', missing: false, git: { dirty: false }, pins: [] },
			{
				id: 'app',
				missing: false,
				git: { dirty: false },
				pins: [{ targetId: 'lib', kind: 'registry', onLatest: false }],
			},
			{
				id: 'dirty-app',
				missing: false,
				git: { dirty: true },
				pins: [{ targetId: 'lib', kind: 'registry', onLatest: false }],
			},
			{
				id: 'linked',
				missing: false,
				git: { dirty: false },
				pins: [{ targetId: 'lib', kind: 'link', onLatest: false }],
			},
		];
		assert.equal(writableCascadeCount('lib', projects), 1);
	});
});

describe('needsGlobal', () => {
	it('is optional and never a gold write', () => {
		const cli = {
			missing: false,
			private: false,
			unpublishedAhead: false,
			localVersion: '0.2.0',
			npm: { name: 'localhelm', latest: '0.2.0' },
			bin: ['localhelm'],
			global: { version: null as string | null },
		};
		assert.equal(canGlobal(cli), true);
		assert.equal(needsGlobal(cli), true);
		assert.equal(globalWriteLabel(cli), 'Install global 0.2.0');
		assert.equal(needsGlobal({ ...cli, global: { version: '0.2.0' } }), false);
		assert.equal(globalWriteLabel({ ...cli, global: { version: '0.1.9' } }), 'Update global 0.2.0');
		assert.equal(canGlobal({ ...cli, bin: [] }), false);
		assert.equal(needsGlobal({ ...cli, private: true }), false);
		assert.ok(!fleetWriteIds(row()).includes('global' as never));
	});
});

describe('confirmNamedLine', () => {
	it('omits the id for one subject and keeps it when several are listed', () => {
		assert.equal(confirmNamedLine('localhelm', 'pnpm run ship (root)', false), 'pnpm run ship (root)');
		assert.equal(confirmNamedLine('localhelm', 'pnpm run ship (root)', true), 'localhelm  pnpm run ship (root)');
		assert.equal(shipConfirmLine({ id: 'localhelm', action: 'ship', dir: 'root' }, false), 'pnpm run ship (root)');
		assert.equal(shipConfirmLine({ id: 'pages', action: 'ship', dir: 'site' }, true), 'pages  pnpm run ship (site/)');
		assert.equal(
			globalInstallLine({ id: 'localhelm', action: 'global', npm: 'localhelm', version: '0.1.11' }, false),
			'pnpm add -g localhelm@0.1.11',
		);
		assert.equal(
			globalInstallLine(
				{ id: 'filepress', action: 'global', npm: 'getfilepress', version: '0.1.29', have: '0.1.28' },
				true,
			),
			'filepress  pnpm add -g getfilepress@0.1.29 (have 0.1.28)',
		);
		assert.equal(npmNotReadyReason('localhelm', '0.1.12'), 'localhelm@0.1.12 is not on npm yet');
		assert.equal(isNpmNotReadyReason('localhelm@0.1.12 is not on npm yet'), true);
		assert.equal(npmNotReadyTitle([{ npm: 'localhelm', version: '0.1.12' }]), 'npm does not have localhelm@0.1.12 yet');
		assert.equal(
			npmNotReadyTitle([
				{ npm: 'localhelm', version: '0.1.12' },
				{ npm: 'localslip', version: '0.2.0' },
			]),
			'npm does not have 2 new versions yet',
		);
	});
});

describe('canShip', () => {
	it('is optional and never a gold write', () => {
		assert.equal(canShip({ missing: false, ship: { dir: 'root' } }), true);
		assert.equal(canShip({ missing: false, ship: { dir: 'site' } }), true);
		assert.equal(canShip({ missing: true, ship: { dir: 'root' } }), false);
		assert.equal(canShip({ missing: false }), false);
		assert.ok(!fleetWriteIds(row()).includes('ship' as never));
	});
});

describe('landPluginApplyOk', () => {
	it('reads FilePress results and xFacts rows', () => {
		assert.deepEqual(landPluginApplyOk({ results: [{ id: 'site', ok: true }] }), { ok: true, reason: 'done' });
		assert.equal(
			landPluginApplyOk({
				rows: [{ id: 'x-facts', ok: false, detail: '✘ [ERROR] Authentication error [code: 10000]' }],
			}).ok,
			false,
		);
		assert.match(
			landPluginApplyOk({
				rows: [{ id: 'x-facts', ok: false, detail: '✘ [ERROR] Authentication error [code: 10000]' }],
			}).reason,
			/Authentication error/,
		);
	});
});
