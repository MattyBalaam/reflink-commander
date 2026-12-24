# Reflink Commander

Small SvelteKit web app for the UGREEN NAS (UGOS, Btrfs). It copies files and folders between folders you configure, using `cp -a --reflink=always`. A copy either shares extents with the source and uses no extra space, or it fails. It never silently makes a full copy.

```
┌ From folders ─ Configure ┐  ┌ To folders ─ Configure ┐
│ ▸ films   /volume1/media │  │ ◂ backup  /volume1/bak │
└──────────────────────────┘  └────────────────────────┘
 films → backup                       [Reflink copy 3 items]
┌ /volume1/media/films ─────────────────── Filter  ↻ ──┐
│ ☐ 📁 Holiday                                         │
│ ☑ 📄 big.mkv                     100 MB  23 Dec 2026 │
└──────────────────────────────────────────────────────┘
 Results: COPIED big.mkv → /volume1/bak/big.mkv   9 ms
```

## Stack
- SvelteKit 3 + Svelte 5 (runes), `@sveltejs/adapter-node`
- Settings in `DATA_DIR/config.json` and `rules.json`; move history in `DATA_DIR/history.db` (SQLite, built into Node); `notice.json` remembers when the moved-items notice was cleared
- Plain JSON endpoints under `/api` (config, list, copy, move, rules, history, mkdir)

## Run on the NAS
GitHub Actions publishes `ghcr.io/mattybalaam/reflink-commander` (amd64 + arm64) on every push to `main`.
```sh
# put compose.yaml on the NAS, then:
PUID=$(id -u) PGID=$(id -g) docker compose up -d
# update: docker compose pull && docker compose up -d
# open http://<nas-ip>:3080
```
The data folder must be writable by the container user. If Docker creates it, it's owned by root and saving settings fails; fix with `sudo chown -R <uid>:<gid> <data folder>` (the app logs this exact command at startup when it's needed).

Or add it as a stack in Dockhand using `compose.yaml`. To build from source instead, clone the repo and use `docker compose up -d --build`.

## Test reflinks on a Mac
Docker Desktop's Linux VM supports Btrfs. `test/compose.btrfs.yaml` runs the app privileged on a loop-mounted, throwaway Btrfs image with sample data:
```sh
docker compose -f compose.yaml build   # optional: use local code instead of the published image
docker compose -f test/compose.btrfs.yaml up --build -d   # http://localhost:3080
docker compose -f test/compose.btrfs.yaml down -v         # -v deletes the Btrfs image
```

## Environment
| Var | Default | Purpose |
|---|---|---|
| `BASE_DIR` | `/volume1` | Every path must resolve inside this, symlinks included |
| `DATA_DIR` | `/data` | Where settings, rules and move history are stored |
| `PORT` | `3000` | HTTP port inside the container |

## Behaviour
- **Copy:** `cp -a --reflink=always -- <src> <dest>/<name>`, one item at a time, with a result for each item.
- **Existing target:** skipped, never overwritten.
- **Destination inside the source:** refused.
- **Non-CoW destination** (another filesystem, or a mismatched NOCOW attribute): fails with cp's error, e.g. `Invalid cross-device link`.
- **Failed copies:** copies are made under a temporary hidden name and renamed when complete, so a failure leaves no partial target.
- **Move:** after a confirmation, renames the selected items into the destination. Between shared folders (separate Btrfs subvolumes, where renaming isn't possible) it makes a reflink copy, checks the copy matches (entries, sizes, link targets), then deletes the original; if any step fails the original is kept. Never overwrites, never makes a normal copy, and only moves items inside a From folder (never a configured folder itself).
- **Watch rules:** a rule checks a folder every minute. Each file or folder directly inside it is reflink-copied to the destination (folders whole) once unchanged for a set time (5 minutes by default), and the original is then put in `- moved files` inside the watched folder. That folder is created when needed and never watched. A preview lists what will be processed before a rule is switched on. Hidden files, symlinks and unfinished downloads (`.part`, `.crdownload`, …) are left alone, and existing targets are never overwritten.
- **History:** every move, manual or by a rule, is logged in `history.db`: when, from, to, size, file count and result. The **History** button opens it, newest first, with search on the from and to paths and filters for result and manual/rule. For rule moves it also shows where the original was put. A rule that has since been deleted shows as "Deleted rule".
- **Moved-items notice:** when anything has been moved, manually or by a rule, a panel at the top of the main page says how many items and which was latest. It stays until you press **Clear**, which clears it in every browser and leaves the history as it is. Skipped and failed items aren't counted.
- **Automatic updates:** the moved-items notice, the folder listing and the first page of the history update within about 30 seconds of a move by a watch rule or another browser. The listing waits while anything is selected.
- **Progress:** copies and moves open a dialog with live progress (items, files, data, elapsed, speed, per-item results). **Stop after current item** lets the running item finish and skips the rest. Progress is per item, so a single large folder shows as one step.
- **Find uncopied:** lists files in the current folder (and subfolders) that have no file with the same **name and size** anywhere under any To folder. Moved copies count; renamed ones don't. A To folder inside the source is skipped. Read-only.

## Notes
- Keep a **single** bind mount (`/volume1:/volume1`). Reflinks between two separate bind mounts can fail with `EXDEV`.
- **There is no login.** Anyone who can reach the port can browse, copy and move files under `BASE_DIR`, and set up watch rules that keep running. Keep it on the LAN; if you publish it through Traefik, put an auth middleware (basic auth, Authelia, etc.) in front.

## Develop
```sh
pnpm install
BASE_DIR=/path/to/test DATA_DIR=./data pnpm dev
pnpm check
```
