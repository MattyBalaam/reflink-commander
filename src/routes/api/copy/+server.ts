import { handleBatch } from '#lib/server/batch.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ request }) => handleBatch(request, 'copy');
