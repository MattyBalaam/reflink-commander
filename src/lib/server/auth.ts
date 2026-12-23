import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.ts';

/**
 * Single-user login, set up in the browser on first run.
 *
 * - DATA_DIR/auth.json holds the username, a scrypt password hash and the session-signing secret.
 *   Delete it and restart the container to reset the login.
 * - Until it exists, /setup asks for a one-time code that is printed to the container logs,
 *   so whoever can read the logs (you) is the only one who can claim the instance.
 * - Sessions are stateless HMAC-signed cookies; changing the secret logs everyone out.
 * - AUTH_DISABLED=true turns all of this off (only for use behind a proxy that authenticates).
 */

const AUTH_FILE = path.join(DATA_DIR, 'auth.json');
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 64;

export const SESSION_COOKIE = 'rc_session';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
export const MIN_PASSWORD = 10;
export const AUTH_DISABLED = /^(1|true|yes)$/i.test(process.env.AUTH_DISABLED ?? '');

interface AuthFile {
	username: string;
	salt: string; // base64
	hash: string; // base64
	secret: string; // base64, signs session cookies
}

let cached: AuthFile | null | undefined; // undefined = not read yet
let setupCode: string | null = null;

async function readAuth(): Promise<AuthFile | null> {
	if (cached !== undefined) return cached;
	try {
		const raw = JSON.parse(await readFile(AUTH_FILE, 'utf8'));
		if ([raw.username, raw.salt, raw.hash, raw.secret].every((v) => typeof v === 'string')) {
			cached = raw as AuthFile;
			return cached;
		}
		console.error(`[auth] ${AUTH_FILE} is malformed; delete it and restart to set up again.`);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
	}
	// Not set up yet: don't cache null, so a file restored by hand is picked up.
	return null;
}

export async function isSetUp(): Promise<boolean> {
	return (await readAuth()) !== null;
}

/** Generates (once per process) and logs the code needed to complete /setup. */
export function announceSetupCode(): void {
	if (setupCode) return;
	const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
	const bytes = randomBytes(10);
	const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
	setupCode = `${chars.slice(0, 5)}-${chars.slice(5)}`;
	console.log(
		[
			'',
			'================================================================',
			'  Reflink Commander is not set up yet.',
			`  Open the app and enter this setup code: ${setupCode}`,
			'  (A new code is generated each time the container starts.)',
			'================================================================',
			''
		].join('\n')
	);
}

export function checkSetupCode(given: string): boolean {
	if (!setupCode) return false;
	return safeEqual(normaliseCode(given), normaliseCode(setupCode));
}

function normaliseCode(code: string): string {
	return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function createAccount(username: string, password: string): Promise<void> {
	const salt = randomBytes(16);
	const auth: AuthFile = {
		username,
		salt: salt.toString('base64'),
		hash: (await derive(password, salt)).toString('base64'),
		secret: randomBytes(32).toString('base64')
	};
	await mkdir(DATA_DIR, { recursive: true });
	// 'wx' fails if the file already exists, so two racing setups can't both win.
	await writeFile(AUTH_FILE, JSON.stringify(auth, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
	cached = auth;
	setupCode = null;
}

export async function verifyLogin(username: string, password: string): Promise<boolean> {
	const auth = await readAuth();
	if (!auth) return false;
	const hash = await derive(password, Buffer.from(auth.salt, 'base64'));
	// Check both, always, so timing doesn't reveal which one was wrong.
	const userOk = safeEqual(username, auth.username);
	const passOk = timingSafeEqual(hash, Buffer.from(auth.hash, 'base64'));
	return userOk && passOk;
}

export async function createSession(): Promise<string> {
	const auth = await readAuth();
	if (!auth) throw new Error('Not set up');
	const expires = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
	const payload = `${auth.username}.${expires}`;
	return `${Buffer.from(payload).toString('base64url')}.${sign(payload, auth.secret)}`;
}

/** Returns the username for a valid, unexpired session cookie, else null. */
export async function readSession(token: string | undefined): Promise<string | null> {
	if (!token) return null;
	const auth = await readAuth();
	if (!auth) return null;
	const [encoded, signature] = token.split('.');
	if (!encoded || !signature) return null;
	const payload = Buffer.from(encoded, 'base64url').toString('utf8');
	if (!safeEqual(signature, sign(payload, auth.secret))) return null;
	const dot = payload.lastIndexOf('.');
	const username = payload.slice(0, dot);
	const expires = Number(payload.slice(dot + 1));
	if (username !== auth.username || !(expires > Date.now() / 1000)) return null;
	return username;
}

function sign(payload: string, secret: string): string {
	return createHmac('sha256', Buffer.from(secret, 'base64')).update(payload).digest('base64url');
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
	return new Promise((resolve, reject) =>
		scrypt(password.normalize('NFKC'), salt, KEY_LEN, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)))
	);
}

function safeEqual(a: string, b: string): boolean {
	const ab = Buffer.from(a);
	const bb = Buffer.from(b);
	return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ---- brute-force throttle (per client address, in memory) ----

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; first: number }>();

/** Seconds until this client may try again, or 0 if allowed. */
export function throttled(client: string): number {
	const entry = failures.get(client);
	if (!entry) return 0;
	const age = Date.now() - entry.first;
	if (age > WINDOW_MS) {
		failures.delete(client);
		return 0;
	}
	return entry.count >= MAX_FAILURES ? Math.ceil((WINDOW_MS - age) / 1000) : 0;
}

export function recordFailure(client: string): void {
	const entry = failures.get(client);
	if (!entry || Date.now() - entry.first > WINDOW_MS) failures.set(client, { count: 1, first: Date.now() });
	else entry.count++;
}

export function clearFailures(client: string): void {
	failures.delete(client);
}
