import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { applySwitch, planSwitch } from '../../../../../src/lib/index.js';
import { errJson, loadRequired, withLockAt } from '$lib/server/helm';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json().catch(() => ({}))) as { apply?: boolean; ids?: string[] };
		const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string' && id.length > 0) : [];
		if (!ids.length) return json({ rows: [], writes: false });
		const loaded = await loadRequired();
		const planned = await planSwitch(loaded, ids);
		const rows = body.apply
			? await withLockAt(loaded.workspaceRoot, async () => planned.map((row) => applySwitch(loaded.workspaceRoot, row)))
			: planned;
		return json({ rows, writes: Boolean(body.apply) });
	} catch (err) {
		return errJson(err);
	}
};
