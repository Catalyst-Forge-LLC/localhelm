import { JobCancelledError, isJobCancelled } from './jobCancel.js';

export type NamedBatchFailure = { name: string; reason: string };

export type NamedBatchHooks = {
	shouldStop?: () => boolean;
	onStart?: (name: string, index: number, total: number) => void;
	onDone?: (name: string) => void;
	onFail?: (name: string, reason: string) => void;
};

/**
 * Run a named list in order. One item's throw does not skip the rest.
 * Stop still aborts before the next name. JobCancelledError always rethrows.
 */
export async function runNamedBatch(
	names: string[],
	fn: (name: string) => Promise<void>,
	hooks: NamedBatchHooks = {},
): Promise<NamedBatchFailure[]> {
	const failed: NamedBatchFailure[] = [];
	const list = names.filter(Boolean);
	for (let i = 0; i < list.length; i++) {
		const name = list[i]!;
		if (hooks.shouldStop?.()) throw new JobCancelledError(i, list.length);
		hooks.onStart?.(name, i, list.length);
		try {
			await fn(name);
			hooks.onDone?.(name);
		} catch (err) {
			if (isJobCancelled(err)) throw err;
			const reason = err instanceof Error ? err.message : String(err);
			failed.push({ name, reason });
			hooks.onFail?.(name, reason);
		}
	}
	return failed;
}

/** One line per distinct reason. Names that failed the same way share that line. */
export function joinBatchFailures(failed: readonly NamedBatchFailure[]): string {
	const groups = new Map<string, string[]>();
	for (const row of failed) {
		const names = groups.get(row.reason);
		if (names) names.push(row.name);
		else groups.set(row.reason, [row.name]);
	}
	return [...groups.entries()].map(([reason, names]) => `${names.join(', ')}: ${reason}`).join('\n');
}

/** Ids that do not yet have a result row (reload leftover / Land remaining). */
export function remainingAfter(ids: string[], rows: ReadonlyArray<{ id: string }>): string[] {
	const done = new Set(rows.map((row) => row.id));
	return ids.filter((id) => !done.has(id));
}
