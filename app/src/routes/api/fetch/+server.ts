import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { applyFetches, fetchProgressLabel, planFetch } from '../../../../../src/lib/index.js';
import { GIT_POOL } from '../../../../../src/lib/git.js';
import { errJson, withJobLock } from '$lib/server/helm';

function progressResponse(work: (send: (obj: unknown) => void) => Promise<void>): Response {
	const stream = new ReadableStream({
		async start(controller) {
			const enc = new TextEncoder();
			const send = (obj: unknown): void => {
				controller.enqueue(enc.encode(`${JSON.stringify(obj)}\n`));
			};
			try {
				await work(send);
			} catch (err) {
				send({ type: 'error', error: err instanceof Error ? err.message : String(err) });
			} finally {
				controller.close();
			}
		},
	});
	return new Response(stream, {
		headers: {
			'content-type': 'application/x-ndjson; charset=utf-8',
			'cache-control': 'no-store',
		},
	});
}

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => ({}))) as { ids?: string[]; progress?: boolean };
		const ids = body.ids?.length ? body.ids : undefined;
		if (body.progress !== true) {
			return json(
				await withJobLock(async (loaded) => {
					const planned = await planFetch(loaded, ids);
					const rows = await applyFetches(loaded.workspaceRoot, planned);
					return { rows };
				}),
			);
		}
		return progressResponse(async (send) => {
			const result = await withJobLock(async (loaded) => {
				const planned = await planFetch(loaded, ids, (progress) => {
					send({ type: 'progress', label: fetchProgressLabel(progress) });
				});
				const rows = await applyFetches(loaded.workspaceRoot, planned, GIT_POOL, (progress) => {
					send({ type: 'progress', label: fetchProgressLabel(progress) });
				});
				return { rows };
			});
			send({ type: 'result', ...result });
		});
	} catch (err) {
		return errJson(err);
	}
};
