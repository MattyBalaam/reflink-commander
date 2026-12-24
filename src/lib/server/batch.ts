import { error, json } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import type { BatchAction, BatchEvent, CopyRequest, CopyResponse, CopyResult, PlannedItem } from '#lib/types.ts';
import { recordMove } from './history.ts';
import { exclusive } from './lock.ts';
import { measure } from './measure.ts';
import { moveItem } from './move.ts';
import { protectedFolders } from './rules.ts';
import { resolveSafe, resolveSafeDir, resolveSafeEntry } from './paths.ts';
import { reflinkCopy } from './reflink.ts';

/**
 * Shared handler for /api/copy and /api/move. Items run one at a time, also across requests and
 * watch rules (see lock.ts). Every move result is recorded in the history database.
 * - Accept: application/x-ndjson → streams BatchEvents (plan, start/result per item, end).
 *   POST /api/stop { id } (id from the plan event) or a client disconnect stops it: the current
 *   item finishes and its result is still sent, the rest are not started.
 * - Otherwise → { results } as JSON once everything is done.
 */
export async function handleBatch(request: Request, action: BatchAction): Promise<Response> {
	const body = (await request.json().catch(() => null)) as Partial<CopyRequest> | null;
	if (!body || !Array.isArray(body.sources) || body.sources.length === 0) {
		error(400, 'Expected { sources: string[], dest: string }');
	}
	const dest = await resolveSafeDir(body.dest);
	const raw = body.sources.map(String);
	const runItem = action === 'copy' ? copyRunner(dest) : await moveRunner(dest);

	if (!(request.headers.get('accept') ?? '').includes('application/x-ndjson')) {
		const results: CopyResult[] = [];
		for (const source of raw) results.push(await runItem(await measure(source)));
		return json({ results } satisfies CopyResponse);
	}

	const id = randomUUID();
	const job = { stopped: false };
	let cancelled = false; // client disconnected: nothing more can be sent
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			const send = (event: BatchEvent) => {
				if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
			};
			try {
				const items = await Promise.all(raw.map(measure));
				jobs.set(id, job);
				send({
					type: 'plan',
					id,
					items,
					files: items.reduce((n, i) => n + i.files, 0),
					bytes: items.reduce((n, i) => n + i.bytes, 0)
				});
				for (let index = 0; index < raw.length && !cancelled && !job.stopped; index++) {
					send({ type: 'start', index });
					send({ type: 'result', index, result: await runItem(items[index]) });
				}
				send({ type: 'end', cancelled: cancelled || job.stopped });
			} catch (e) {
				console.error(e);
			} finally {
				jobs.delete(id);
				if (!cancelled) controller.close();
			}
		},
		cancel() {
			cancelled = true; // client went away (Stop or closed tab): finish the current item only
		}
	});

	return new Response(stream, {
		headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
	});
}

/** Running streamed batches, by id, so /api/stop can stop one. */
const jobs = new Map<string, { stopped: boolean }>();

/** Asks a running batch to stop after its current item. Returns false if no such batch is running. */
export function stopBatch(id: string): boolean {
	const job = jobs.get(id);
	if (job) job.stopped = true;
	return !!job;
}

function copyRunner(dest: string) {
	return ({ source: raw }: PlannedItem): Promise<CopyResult> =>
		exclusive(async () => {
			const source = await resolveSafe(raw).catch(failed(raw));
			return typeof source === 'string' ? reflinkCopy(source, dest) : source;
		});
}

async function moveRunner(dest: string) {
	const { fromFolders, all } = await protectedFolders();
	return (item: PlannedItem): Promise<CopyResult> =>
		exclusive(async () => {
			const source = await resolveSafeEntry(item.source).catch(failed(item.source)); // a symlink moves as a link
			const result = typeof source === 'string' ? await moveItem(source, dest, fromFolders, all) : source;
			recordMove({ result, files: item.files, bytes: item.bytes });
			return result;
		});
}

function failed(raw: string) {
	return (e: unknown): CopyResult => ({
		source: raw,
		target: '',
		status: 'failed',
		message: (e as { body?: { message?: string } }).body?.message ?? 'Invalid source',
		ms: 0
	});
}
