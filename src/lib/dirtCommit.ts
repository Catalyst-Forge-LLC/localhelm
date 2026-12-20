import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
	lastScan,
	ollamaBaseUrl as ollanetHostUrl,
	ollamaChat,
	ollamaTags,
	resolveTarget,
	scanNetwork,
	type ScannedServer,
} from 'ollanet';
import { commitPaths } from './commit.js';
import { runGit } from './git.js';
import type { LoadedManifest } from './manifest.js';
import { joinRoot, toPosix } from './paths.js';
import { pathExists } from './pkg.js';

const DIFF_LIMIT = 12_000;
const UNTRACKED_PREVIEW = 40;
const PREVIEW_FILE_LINES = 80;
const TAGS_MS = 8_000;
const OLLAMA_MS = 60_000;
const OLLAMA_RETRY_MS = 180_000;

export type CommitDraftApi = {
	lastScan?: () => Promise<{ servers: ScannedServer[] } | null>;
	scanNetwork?: (opts: { lanScan?: boolean; save?: boolean }) => Promise<{ servers: ScannedServer[] }>;
	resolveTarget?: typeof resolveTarget;
	ollamaTags?: typeof ollamaTags;
	ollamaChat?: typeof ollamaChat;
};

export type DirtFile = {
	path: string;
	from?: string;
	code: string;
	skip?: string;
};

export type DirtCommitRow = {
	id: string;
	path: string;
	action: 'commit' | 'skip';
	reason?: string;
	files: DirtFile[];
	/** Path → short text diff. Ready before an Ollama draft. Secrets stay out. */
	diffs?: Record<string, string>;
	message: string;
	suggestSource?: 'ollama' | 'fallback';
	suggestNote?: string;
	suggestModel?: string;
	suggestHost?: string;
};

export type DirtCommitPlan = {
	rows: DirtCommitRow[];
	writes: boolean;
	draftDestination?: string;
};

const SECRET_SKIP: Array<{ test: (rel: string) => boolean; reason: string }> = [
	{ test: (rel) => /(^|\/)\.env($|\.)/i.test(rel), reason: 'looks like a secret' },
	{ test: (rel) => /\.pem$/i.test(rel), reason: 'looks like a secret' },
	{ test: (rel) => /(^|\/)id_rsa(\.|$)/i.test(rel), reason: 'looks like a secret' },
	{ test: (rel) => /(^|\/)credentials\.json$/i.test(rel), reason: 'looks like a secret' },
	{ test: (rel) => /(^|\/)\.npmrc$/i.test(rel), reason: 'may hold an npm token' },
];

export function requireCommitIds(ids: string[]): string[] {
	const named = ids.map((id) => id.trim()).filter((id) => id.length > 0);
	if (named.length === 0) {
		throw new Error('name the project id(s) to commit. LocalHelm will not commit the whole fleet in one apply.');
	}
	return named;
}

export function secretCommitSkip(rel: string): string | undefined {
	const posix = toPosix(rel).replace(/^\.\//, '');
	return SECRET_SKIP.find((rule) => rule.test(posix))?.reason;
}

function stripTrailingNuls(text: string): string {
	let end = text.length;
	while (end > 0 && text.charCodeAt(end - 1) === 0) end -= 1;
	return text.slice(0, end);
}

function splitRenameArrow(rest: string): { from: string; to: string } {
	const sep = ' -> ';
	const at = rest.lastIndexOf(sep);
	if (at < 0) return { from: rest, to: rest };
	return { from: rest.slice(0, at), to: rest.slice(at + sep.length) };
}

export function parseStatusPorcelain(stdout: string): DirtFile[] {
	const raw = stripTrailingNuls(stdout);
	if (!raw) return [];
	const parts = raw.includes('\0') ? raw.split('\0') : raw.split(/\r?\n/).filter(Boolean);
	const files: DirtFile[] = [];
	for (let i = 0; i < parts.length; i++) {
		const entry = parts[i];
		if (!entry) continue;
		const code = entry.slice(0, 2);
		const rest = entry.slice(3);
		if (!rest || code.length < 2) continue;
		if (code[0] === 'R' || code[0] === 'C') {
			let to = '';
			let from = rest;
			if (raw.includes('\0') && parts[i + 1]) {
				to = parts[++i] ?? '';
			} else {
				const arrow = splitRenameArrow(rest);
				from = arrow.from;
				to = arrow.to;
			}
			if (!to) continue;
			files.push({ code, path: toPosix(to), from: toPosix(from) });
			continue;
		}
		files.push({ code, path: toPosix(rest) });
	}
	return files.map((file) => {
		const skip = secretCommitSkip(file.path) ?? (file.from ? secretCommitSkip(file.from) : undefined);
		return skip ? { ...file, skip } : file;
	});
}

export function fallbackCommitMessage(files: readonly DirtFile[]): string {
	const named = files.filter((file) => !file.skip).map((file) => file.path.split('/').pop() ?? file.path);
	if (named.length === 0) return 'Save local work.';
	if (named.length === 1) return `Update ${named[0]}.`;
	if (named.length === 2) return `Update ${named[0]} and ${named[1]}.`;
	return `Update ${named[0]} and ${named.length - 1} other files.`;
}

export function dirtFileLine(file: DirtFile): string {
	const mark = file.code.trim() || '??';
	if (file.skip) return `skip  ${file.path}  (${file.skip})`;
	if (file.from) return `${mark}  ${file.from} → ${file.path}`;
	return `${mark}  ${file.path}`;
}

export function isLocalOllanetServer(server: Pick<ScannedServer, 'self' | 'source'>): boolean {
	return server.self === true || server.source === 'localhost';
}

export function pickOllanetServer(servers: readonly ScannedServer[]): ScannedServer | undefined {
	const ok = servers.filter((server) =>
		(!('backend' in server) || server.backend !== 'openai')
		&& server.models.some((model) => model.name.trim()),
	);
	return ok.find((server) => !isLocalOllanetServer(server)) ?? ok[0];
}

export function ollanetMachineLabel(server: ScannedServer): string {
	if (isLocalOllanetServer(server)) return 'localhost';
	return (server.dnsName || server.hostname || server.ip).trim();
}

export async function discoverOllanetServer(
	api: CommitDraftApi = {},
	opts: { lanScan?: boolean } = {},
): Promise<ScannedServer | { error: string }> {
	const scan = api.scanNetwork ?? scanNetwork;
	const cachedFn = api.lastScan ?? lastScan;
	try {
		const live = await scan({ lanScan: false, save: false });
		const livePick = pickOllanetServer(live.servers);
		if (livePick) return livePick;

		const cached = await cachedFn();
		const cacheRemote = cached
			? pickOllanetServer(cached.servers.filter((server) => !isLocalOllanetServer(server)))
			: undefined;
		if (cacheRemote) return cacheRemote;

		if (opts.lanScan === true) {
			const lan = await scan({ lanScan: true, save: false });
			const lanPick = pickOllanetServer(lan.servers);
			if (lanPick) return lanPick;
		}
	} catch (err) {
		return { error: err instanceof Error ? err.message : String(err) };
	}
	return { error: 'ollanet found no Ollama host. Start Ollama locally, or run ollanet scan.' };
}

export function cleanSuggestedMessage(raw: string): string {
	let text = raw.trim();
	text = text.replace(/^```(?:\w+)?\s*/i, '').replace(/\s*```$/i, '');
	text = text.replace(/^["']|["']$/g, '');
	const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
	while (lines[0] && /^(here('s| is) (a |the )?commit message|commit message:)/i.test(lines[0].trim())) {
		lines.shift();
		if (lines[0] === '') lines.shift();
	}
	return lines.join('\n').trim();
}

async function draftViaChat(
	baseUrl: string,
	model: string,
	prompt: string,
	api: CommitDraftApi,
	timeoutMs: number,
): Promise<{ message: string; model: string } | { error: string }> {
	const chat = api.ollamaChat ?? ollamaChat;
	const result = await chat({
		baseUrl,
		model,
		messages: [{ role: 'user', content: prompt }],
		stream: false,
		settings: { temperature: 0.2, num_predict: 160, think: false },
		writeStdout: false,
		timeoutMs,
	});
	const message = cleanSuggestedMessage(result.content);
	if (!message) return { error: 'Ollama returned an empty message.' };
	return { message, model };
}

async function draftWithChatModel(
	baseUrl: string,
	models: readonly string[],
	prompt: string,
	api: CommitDraftApi,
	timeoutMs: number,
): Promise<{ message: string; model: string } | { error: string }> {
	let skipped = '';
	for (const model of models) {
		try {
			const drafted = await draftViaChat(baseUrl, model, prompt, api, timeoutMs);
			if (!('error' in drafted)) return drafted;
			if (!chatUnsupported(drafted.error)) return drafted;
			skipped = drafted.error;
		} catch (err) {
			const text = err instanceof Error ? err.message : String(err);
			if (!chatUnsupported(text)) throw err;
			skipped = text;
		}
	}
	if (skipped) return { error: `${models[models.length - 1] ?? 'That model'} does not chat. Set LOCALHELM_OLLAMA_MODEL to a chat model.` };
	return { error: 'Ollama has no chat model. Set LOCALHELM_OLLAMA_MODEL, or run ollama pull llama3.2.' };
}

/** Embedding packages answer `/api/embed`, and Ollama rejects them on `/api/chat`. */
export function embeddingModelName(name: string): boolean {
	return /embed/i.test(name.trim());
}

function chatModelNames(names: readonly (string | undefined)[]): string[] {
	return names.map((name) => name?.trim() ?? '').filter((name) => name && !embeddingModelName(name));
}

function chatUnsupported(text: string): boolean {
	return /does not support chat/i.test(text);
}

function noChatModelError(listed: readonly (string | undefined)[]): string {
	const names = listed.map((name) => name?.trim() ?? '').filter(Boolean);
	if (!names.length) return 'Ollama has no model. Run ollama pull llama3.2.';
	return `Ollama has no chat model. ${names.join(', ')} cannot chat. Set LOCALHELM_OLLAMA_MODEL to a chat model, or run ollama pull llama3.2.`;
}

/** Display the selected destination before any repository content is sent. */
export function commitDraftDestination(): string {
	const url = (process.env.LOCALHELM_OLLAMA_URL ?? '').trim();
	if (url) {
		try { return new URL(url).host; } catch { return 'invalid configured Ollama URL'; }
	}
	return (process.env.LOCALHELM_OLLAMA_MACHINE ?? '').trim() || '127.0.0.1:11434';
}

export async function ollamaCommitMessage(
	prompt: string,
	api: CommitDraftApi = {},
	timeoutMs = OLLAMA_MS,
): Promise<{ message: string; model: string; host: string } | { error: string }> {
	try {
		const machineEnv = (process.env.LOCALHELM_OLLAMA_MACHINE ?? '').trim();
		const modelEnv = (process.env.LOCALHELM_OLLAMA_MODEL ?? '').trim();
		const urlEnv = (process.env.LOCALHELM_OLLAMA_URL ?? '').trim().replace(/\/$/, '');
		const tags = api.ollamaTags ?? ollamaTags;

		if (modelEnv && embeddingModelName(modelEnv)) {
			return { error: `${modelEnv} embeds text and cannot draft a commit. Set LOCALHELM_OLLAMA_MODEL to a chat model.` };
		}

		if (urlEnv) {
			const listed = modelEnv ? [] : await tags(urlEnv, TAGS_MS);
			const models = modelEnv ? [modelEnv] : chatModelNames(listed.map((item) => item.name));
			if (!models.length) return { error: noChatModelError(listed.map((item) => item.name)) };
			const drafted = await draftWithChatModel(urlEnv, models, prompt, api, timeoutMs);
			if ('error' in drafted) return drafted;
			return { ...drafted, host: commitDraftDestination() };
		}

		if (machineEnv) {
			const host = await (api.resolveTarget ?? resolveTarget)(machineEnv);
			if ('backend' in host && host.backend === 'openai') {
				return { error: `Commit drafting requires an Ollama endpoint. ${machineEnv} resolved to an OpenAI-compatible server on port ${host.port}. Choose the Ollama host:port or set LOCALHELM_OLLAMA_URL.` };
			}
			const base = ollanetHostUrl(host);
			const listed = modelEnv ? [] : await tags(base, TAGS_MS);
			const models = modelEnv ? [modelEnv] : chatModelNames(listed.map((item) => item.name));
			if (!models.length) return { error: noChatModelError(listed.map((item) => item.name)).replace('Ollama has', `Ollama on ${machineEnv} has`) };
			const drafted = await draftWithChatModel(base, models, prompt, api, timeoutMs);
			if ('error' in drafted) return drafted;
			const label = host.isSelf || host.source === 'localhost' ? 'localhost' : host.dnsName || host.hostname || host.ip;
			return { ...drafted, host: label };
		}

		// Discovery lists possibilities; it does not authorize sending repository text.
		// A remote destination must be selected explicitly with MACHINE or URL.
		const base = 'http://127.0.0.1:11434';
		const listed = modelEnv ? [] : await tags(base, TAGS_MS);
		const models = modelEnv ? [modelEnv] : chatModelNames(listed.map((item) => item.name));
		if (!models.length) return { error: noChatModelError(listed.map((item) => item.name)) };
		const drafted = await draftWithChatModel(base, models, prompt, api, timeoutMs);
		if ('error' in drafted) return drafted;
		return { ...drafted, host: '127.0.0.1:11434' };
	} catch (err) {
		const text = err instanceof Error ? err.message : String(err);
		if (/abort|timeout|timed out/i.test(text)) {
			const secs = Math.round(timeoutMs / 1000);
			const retry = timeoutMs <= OLLAMA_MS ? ' Retry waits 3 minutes.' : '';
			return { error: `Prompt timed out after ${secs}s.${retry}` };
		}
		if (/fetch|ECONNREFUSED|ENOTFOUND|offline/i.test(text)) {
			return { error: 'Could not reach the selected Ollama host. Start Ollama locally or set LOCALHELM_OLLAMA_MACHINE / LOCALHELM_OLLAMA_URL. Fallback message retained.' };
		}
		return { error: text };
	}
}

function clipPreview(text: string, maxLines: number): { text: string; lines: number; clipped: boolean } {
	const rows = text.split(/\r?\n/);
	if (rows.length <= maxLines) return { text, lines: rows.length, clipped: false };
	return { text: `${rows.slice(0, maxLines).join('\n')}\n… truncated`, lines: maxLines + 1, clipped: true };
}

export function formatUntrackedPreview(rel: string, raw: string): string {
	const rows = raw.split(/\r?\n/);
	const keep = rows.slice(0, PREVIEW_FILE_LINES);
	const body = keep.map((line) => `+${line}`).join('\n');
	const tail = rows.length > keep.length ? '\n… truncated' : '';
	return `diff --git a/${rel} b/${rel}\nnew file mode 100644\n${body}${tail}`;
}

async function oneFileDiff(repoRoot: string, file: DirtFile): Promise<string> {
	if (file.skip) return `(skipped — ${file.skip})`;
	if (file.code.includes('?')) {
		const abs = path.join(repoRoot, file.path);
		try {
			const raw = await readFile(abs);
			if (raw.includes(0)) return `Binary file ${file.path}`;
			return clipPreview(formatUntrackedPreview(file.path, raw.toString('utf8')), PREVIEW_FILE_LINES).text;
		} catch {
			return `${file.path}  (unreadable)`;
		}
	}
	const paths = file.from ? [file.from, file.path] : [file.path];
	const diff = runGit(repoRoot, ['diff', '--no-color', '--find-renames', 'HEAD', '--', ...paths]);
	const body = diff.ok ? diff.stdout.trim() : '';
	return clipPreview(body || `${dirtFileLine(file)}\n(no text diff)`, PREVIEW_FILE_LINES).text;
}

/** One short unified diff per dirty path. Does not wait on Ollama. */
export async function commitDiffPreview(
	repoRoot: string,
	files: readonly DirtFile[],
): Promise<Record<string, string>> {
	const out: Record<string, string> = {};
	for (const file of files) {
		out[file.path] = await oneFileDiff(repoRoot, file);
	}
	return out;
}

async function listDirtyFiles(repoRoot: string): Promise<{ files: DirtFile[]; error?: string }> {
	const status = runGit(repoRoot, ['status', '--porcelain=v1', '-z']);
	if (!status.ok) return { files: [], error: status.stderr || 'git status failed' };
	return { files: parseStatusPorcelain(status.stdout) };
}

async function changePrompt(repoRoot: string, files: DirtFile[]): Promise<string> {
	const included = files.filter((file) => !file.skip);
	const paths = included.flatMap((file) => (file.from ? [file.from, file.path] : [file.path]));
	const lines = ['Write a git commit message for these changes.', 'Output only the message: one subject line, then an optional blank line and a short body.', 'No quotes, no markdown, no preamble.', '', 'Files:'];
	for (const file of included) lines.push(dirtFileLine(file));
	if (paths.length) {
		const diff = runGit(repoRoot, ['diff', 'HEAD', '--', ...paths]);
		if (diff.ok && diff.stdout.trim()) {
			lines.push('', 'Diff:', diff.stdout.trim().slice(0, DIFF_LIMIT));
		}
	}
	for (const file of included) {
		if (file.code !== '??') continue;
		const abs = path.join(repoRoot, file.path);
		try {
			const raw = await readFile(abs, 'utf8');
			if (raw.includes('\0')) continue;
			const preview = raw.split(/\r?\n/).slice(0, UNTRACKED_PREVIEW).join('\n');
			lines.push('', `New file ${file.path}:`, preview.slice(0, 2_000));
		} catch {
			/* binary or unreadable */
		}
	}
	return lines.join('\n');
}

async function suggestFor(
	repoRoot: string,
	files: DirtFile[],
	api: CommitDraftApi,
	timeoutMs: number,
): Promise<Pick<DirtCommitRow, 'message' | 'suggestSource' | 'suggestNote' | 'suggestModel' | 'suggestHost'>> {
	const fallback = fallbackCommitMessage(files);
	const included = files.filter((file) => !file.skip);
	if (!included.length) {
		return { message: fallback, suggestSource: 'fallback', suggestNote: 'Nothing safe to send to Ollama.' };
	}
	const drafted = await ollamaCommitMessage(await changePrompt(repoRoot, files), api, timeoutMs);
	if ('error' in drafted) {
		return { message: fallback, suggestSource: 'fallback', suggestNote: drafted.error };
	}
	return {
		message: drafted.message,
		suggestSource: 'ollama',
		suggestModel: drafted.model,
		suggestHost: drafted.host,
	};
}

function projectAbs(loaded: LoadedManifest, rel: string): string {
	return joinRoot(loaded.workspaceRoot, rel);
}

export async function planDirtCommit(
	loaded: LoadedManifest,
	ids: string[],
	opts: { suggest?: boolean; longWait?: boolean; draft?: CommitDraftApi } = {},
): Promise<DirtCommitPlan> {
	const named = requireCommitIds(ids);
	const draft = opts.draft ?? {};
	const timeoutMs = opts.longWait ? OLLAMA_RETRY_MS : OLLAMA_MS;
	const rows: DirtCommitRow[] = [];
	for (const id of named) {
		const project = loaded.manifest.projects.find((row) => row.id === id);
		if (!project) {
			rows.push({ id, path: '', action: 'skip', reason: 'not enrolled', files: [], message: '' });
			continue;
		}
		const abs = projectAbs(loaded, project.path);
		if (!(await pathExists(abs))) {
			rows.push({ id, path: project.path, action: 'skip', reason: 'missing', files: [], message: '' });
			continue;
		}
		const listed = await listDirtyFiles(abs);
		if (listed.error) {
			rows.push({ id, path: project.path, action: 'skip', reason: listed.error, files: [], message: '' });
			continue;
		}
		const included = listed.files.filter((file) => !file.skip);
		if (!included.length) {
			rows.push({
				id,
				path: project.path,
				action: 'skip',
				reason: listed.files.length ? 'only secret-looking files are dirty' : 'clean',
				files: listed.files,
				message: '',
			});
			continue;
		}
		const suggestion = opts.suggest
			? await suggestFor(abs, listed.files, draft, timeoutMs)
			: { message: fallbackCommitMessage(listed.files), suggestSource: 'fallback' as const };
		rows.push({
			id,
			path: project.path,
			action: 'commit',
			files: listed.files,
			diffs: await commitDiffPreview(abs, listed.files),
			...suggestion,
		});
	}
	return { rows, writes: false, draftDestination: commitDraftDestination() };
}

export function applyDirtCommit(
	loaded: LoadedManifest,
	row: DirtCommitRow,
	message: string,
): DirtCommitRow {
	const text = message.trim();
	if (row.action !== 'commit') return row;
	if (!text) return { ...row, action: 'skip', reason: 'empty commit message' };
	const project = loaded.manifest.projects.find((item) => item.id === row.id);
	if (!project) return { ...row, action: 'skip', reason: 'not enrolled' };
	const abs = projectAbs(loaded, project.path);
	const files = row.files.filter((file) => !file.skip);
	const rels = files.flatMap((file) => (file.from ? [file.from, file.path] : [file.path]));
	const committed = commitPaths(
		abs,
		rels.map((rel) => path.join(abs, rel)),
		text,
	);
	if (!committed.ok) return { ...row, action: 'skip', reason: committed.error ?? 'git commit failed', message: text };
	return { ...row, action: 'commit', message: text, reason: undefined };
}
