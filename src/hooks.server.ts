import { building } from '$app/env';
import type { ServerInit } from '@sveltejs/kit/hooks';
import { warnIfDataDirNotWritable } from '#lib/server/config.ts';
import { startWatching } from '#lib/server/watcher.ts';

/** Runs at server start (adapter-node), so problems show in the container logs straight away. */
export const init: ServerInit = async () => {
	if (building) return; // the build runs the app to analyse it; it must never touch files
	await warnIfDataDirNotWritable();
	startWatching();
};
