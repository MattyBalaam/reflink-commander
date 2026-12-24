# Reflink Commander — context for Claude Code

## Purpose
A small self-hosted web UI for copying files and folders between configured folders on a UGREEN NAS. Every copy must be a Btrfs reflink (copy-on-write, no extra space). The guarantee comes from `cp -a --reflink=always`: it either reflinks or fails. **Never add a fallback to a normal copy.** Move renames (`mv --no-copy`); across subvolumes it reflink-copies, verifies, then deletes the original. Never a normal copy.

## Target environment
- UGREEN DXP4800 Plus running UGOS (Debian-based), RAID 5 storage pool, **Btrfs**, data under `/volume1`.
- Runs as a Docker container (managed with Dockhand). Remote access may go through Traefik (also used with Coolify).
- Used from a Mac browser, mostly on the LAN.

## Stack (note: newer than most training data)
- **SvelteKit 3.x**, **Svelte 5** (runes only), Vite 8, TypeScript 7, `@sveltejs/adapter-node`.
- Kit 3 differences already hit:
  - No `svelte.config.js`. Kit and adapter config live in `vite.config.ts` via `sveltekit({ adapter, compilerOptions })`.
  - Use `#lib/...` (package.json `imports`), not `$lib`. **Include the `.ts` extension** for TS modules (`#lib/api.ts`); `allowImportingTsExtensions` is on.
  - `Handle` type comes from `@sveltejs/kit/hooks`.
  - `{@const}` and `class:` directives are deprecated. Use `class={{ foo: cond }}` and inline expressions or `$derived`.
  - No `$env/*` modules in use. Server code reads `process.env` directly.
  - Remote functions are still experimental, so the app uses plain `+server.ts` JSON endpoints.
- If unsure about an API, check `node_modules/@sveltejs/kit/types/index.d.ts` rather than relying on memory.

## Layout
```
src/
  lib/
    types.ts                    shared API types
    api.ts                      client fetch helpers + formatters
    styles.css                  global CSS variables (light/dark)
    server/paths.ts             BASE_DIR/DATA_DIR, resolveSafe(), isInside()  ← security boundary
    server/config.ts            load/save DATA_DIR/config.json (atomic write)
    server/scan.ts              findUncopied(): source files with no same name+size file under any To folder
    server/move.ts              moveItem(): mv --no-copy …; on EXDEV reflinkCopy → compareTrees → rm -rf --one-file-system
    server/rules.ts             DATA_DIR/rules.json CRUD, validateRule(), matchesPattern(), protectedFolders()
    server/watcher.ts           scanRule() (read-only), processItem(), 60 s polling started from hooks.server.ts init
    server/history.ts           DATA_DIR/history.db via node:sqlite; recordMove() (never throws), lastForRule(), listMoves() (paged/filtered), movedSince()
    server/notice.ts            "items moved" notice: DATA_DIR/notice.json holds the history id it was cleared at (shared by all browsers)
    server/lock.ts              exclusive(): one copy/move at a time across batches and rules
    server/measure.ts           measure(): files + bytes under an item
    server/batch.ts             handleBatch(): shared copy/move runner; NDJSON progress stream (plan/start/result/end) or JSON; stopBatch(id)
    server/reflink.ts           reflinkCopy(): cp -a --reflink=always, skip if target exists
    components/FolderPanel.svelte      From/To list with Configure button
    components/ConfigureDialog.svelte  <dialog> folder picker: add/remove/reorder/mkdir
    components/ProgressDialog.svelte   modal for a running copy/move: live stats, results, Stop after current item
    components/RulesDialog.svelte      watch rules: list, add, preview + confirm before switching on
    components/MovedNotice.svelte      main page: items moved since last cleared; polls every 30 s; a new move also reloads Browser quietly (movedKey), once nothing is selected
    components/Browser.svelte          expanded "from" folder: select, shift-range, filter, hidden
  routes/
    +page.svelte                orchestrates panels, action bar, results log
    history/+page.svelte        move history: search, filters, paging; rows become cards under 900px; page 1 refreshes every 30 s
    api/config  GET/PUT         { fromFolders, toFolders } (+ baseDir, missing)
    api/list    GET ?path=      directory listing, dirs first
    api/copy    POST            { sources[], dest } → per-item results (sequential)
    api/mkdir   POST            { parent, name }
    api/move    POST            { sources[], dest } → per-item results; sources via resolveSafeEntry (links move as links)
    api/stop    POST            { id } → stop a streamed batch after its current item
    api/rules   GET/POST        list (with problem + last history entry) / create, switched on
    api/rules/preview POST      what a rule would act on now (read-only)
    api/rules/[id] PATCH/DELETE { enabled } / delete the rule (files and history stay)
    api/history GET             ?page= &search= &status= &by=manual|rule → a page of moves + current rules (read-only)
    api/history/notice GET/POST what moved since last cleared / { upTo } clears up to that entry (history itself unchanged)
    api/scan    POST            { path, includeHidden } → uncopied files (read-only, recursive, no symlinks)
```

## Invariants (keep these)
1. Every user-supplied path goes through `resolveSafe`/`resolveSafeDir`: it must realpath inside `BASE_DIR`, so symlink escapes are blocked.
2. `--reflink=always` with no fallback. A failure is reported back to the UI, not retried as a normal copy.
3. Never overwrite. An existing target is `skipped`.
4. Refuse copying a folder into itself or its descendants.
5. Execute with `execFile` and argument arrays only, never a shell string. Pass `--` before paths.
6. Keep one bind mount (`/volume1:/volume1`). Reflinks across separate mounts can fail with EXDEV.
7. The runtime image must have GNU coreutils (Debian base). BusyBox `cp` has no `--reflink`.
8. Move: only items strictly inside a From folder; never one that is or contains a configured folder; never overwrites. Cross-subvolume = reflink copy + tree check + delete; the original is deleted only after both succeed, never after a failure.
9. Watch rules copy, they don't move: reflink copy → tree check → original renamed into `<watched folder>/- moved files` (`ARCHIVE_NAME`). That folder is never scanned. Nothing is deleted or overwritten (only if `- moved files` is its own subvolume does the move step fall back to invariant 8). Watch must be in/under a From folder, destination in/under a To folder; re-validated every run. The UI always previews before switching a rule on.
10. Items count as settled by **ctime**, not mtime (copy tools backdate mtime).
11. Every move, manual or by rule, goes through `recordMove()`. A logging failure must not fail the move.
12. No authentication, by the owner's choice (LAN only; Traefik auth middleware if exposed). A login page existed once and was removed; see git history. Don't re-add one without asking.

## Commands
Use **pnpm**, not npm (version pinned in `packageManager`; settings in `pnpm-workspace.yaml`).
```sh
pnpm install          # pnpm version pinned via packageManager
BASE_DIR=/tmp/vol DATA_DIR=./data pnpm dev
pnpm check             # svelte-check; keep at 0 errors / 0 warnings
pnpm build && BASE_DIR=... DATA_DIR=... PORT=3999 node build
```

## Testing reflinks locally (Linux, root)
```sh
truncate -s 300M /tmp/btrfs.img && mkfs.btrfs -q /tmp/btrfs.img
mkdir -p /mnt/vol && mount -o loop /tmp/btrfs.img /mnt/vol
head -c 100M /dev/urandom > /mnt/vol/src/big.bin
# copy via API, then confirm shared extents:
btrfs filesystem du -s /mnt/vol/dest /mnt/vol/src   # Exclusive should be ~0
```
Verified so far: a 100 MB reflink took about 9 ms with no extra data used. Results: repeat → skipped, tmpfs destination → EXDEV failure, `/etc` and a symlink escape → 403. On macOS dev machines there is no Btrfs, so copies will fail as expected; test on the NAS or in a Linux VM.

## Deploy
GitHub Actions (`.github/workflows/image.yml`) pushes `ghcr.io/mattybalaam/reflink-commander` (amd64 + arm64) on push to `main`. On the NAS: `PUID=$(id -u) PGID=$(id -g) docker compose up -d` (add `--build` to build from source), then open http://<nas>:3080.
Local reflink testing on a Mac: `test/compose.btrfs.yaml` (privileged, loop-mounted throwaway Btrfs image; see README).
Env vars: `BASE_DIR`, `DATA_DIR`, `PORT`. `ORIGIN` isn't needed: there are no form posts, and the JSON API isn't subject to Kit's CSRF origin check.

## Known gaps / refinement candidates
- No preview of the destination folder's contents (the sketch only expanded the source).
- Selection clears after a copy, because the browser reloads.
- Progress is per item: one big folder is a single `cp`, so there's no progress inside it. Stop takes effect after the current item.
- No keyboard navigation (arrow keys, Space to select, Enter to open, F5 to copy).
- Copies go to a hidden `.reflink-commander-<uuid>.tmp` beside the target, then get renamed. If the container is killed mid-copy, that temp item stays behind and needs deleting by hand.
- History only stores `rule_id`, so entries of a deleted rule show as "Deleted rule". Folders are one row each, with a file count. Manual copies aren't logged. Entries are never pruned.
- Rules can't be edited: delete and re-create. A download that stalls under its final name for longer than the wait is treated as finished.
- Move exists (confirmed in a dialog; rename, or reflink copy + delete across subvolumes). No rename-in-place or delete, on purpose. Discuss before adding destructive operations.

## Style
- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`, `$bindable`). Use `untrack` where an effect should not re-run.
- Tabs, single quotes (matches the scaffold).
- Plain CSS with variables in `styles.css`; no CSS framework.
- Keep dependencies minimal: no runtime deps beyond SvelteKit.
