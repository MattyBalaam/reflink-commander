import { error, json } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { BatchAction, BatchEvent, CopyRequest, CopyResponse, CopyResult, PlannedItem } from '#lib/types.ts';
import { loadConfig } from './config.ts';
import { moveItem } from './move.ts';
import { resolveSafe, resolveSafeDir, resolveSafeEntry } from './paths.ts';
import { reflinkCopy } from './reflink.ts';

/**
 * Shared handler for /api/copy and /api/move. Items run one at a time.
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
		for (const source of raw) results.push(await runItem(source));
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
					send({ type: 'result', index, result: await runItem(raw[index]) });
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
	return async (raw: string): Promise<CopyResult> => {
		const source = await resolveSafe(raw).catch(failed(raw));
		return typeof source === 'string' ? reflinkCopy(source, dest) : source;
	};
}

async function moveRunner(dest: string) {
	const config = await loadConfig();
	const real = async (list: string[]) =>
		(await Promise.all(list.map((p) => resolveSafe(p).catch(() => null)))).filter((p): p is string => p !== null);
	const fromFolders = await real(config.fromFolders);
	const configured = [...fromFolders, ...(await real(config.toFolders))];
	return async (raw: string): Promise<CopyResult> => {
		const source = await resolveSafeEntry(raw).catch(failed(raw)); // a symlink moves as a link
		return typeof source === 'string' ? moveItem(source, dest, fromFolders, configured) : source;
	};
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

/** Counts files and bytes under a source, without following symlinks. Errors count as empty. */
async function measure(raw: string): Promise<PlannedItem> {
	const item: PlannedItem = { source: raw, files: 0, bytes: 0 };
	let root: string;
	try {
		root = await resolveSafeEntry(raw);
	} catch {
		return item;
	}
	const stack = [root];
	while (stack.length) {
		const p = stack.pop()!;
		const s = await lstat(p).catch(() => null);
		if (!s) continue;
		if (s.isFile()) {
			item.files++;
			item.bytes += s.size;
		} else if (s.isDirectory()) {
			const names = await readdir(p).catch(() => [] as string[]);
			for (const n of names) stack.push(path.join(p, n));
		}
	}
	return item;
}
