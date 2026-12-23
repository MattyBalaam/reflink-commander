import type { ServerInit } from '@sveltejs/kit/hooks';
import { warnIfDataDirNotWritable } from '#lib/server/config.ts';

/** Runs at server start (adapter-node), so problems show in the container logs straight away. */
export const init: ServerInit = async () => {
	await warnIfDataDirNotWritable();
};
