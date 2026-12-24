/** Returns a function that runs async tasks strictly one after another. */
export function createLock() {
	let tail: Promise<unknown> = Promise.resolve();
	return <T>(task: () => Promise<T>): Promise<T> => {
		const run = tail.then(task);
		tail = run.catch(() => {});
		return run;
	};
}

/** Held for each single copy or move, so manual batches and watch rules never act at the same time. */
export const exclusive = createLock();
