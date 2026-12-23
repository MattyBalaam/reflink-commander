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
- No database: config lives in `DATA_DIR/config.json`
- Plain JSON endpoints under `/api` (config, list, copy, mkdir)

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
| `DATA_DIR` | `/data` | Where `config.json` is stored |
| `PORT` | `3000` | HTTP port inside the container |

## Behaviour
- **Copy:** `cp -a --reflink=always -- <src> <dest>/<name>`, one item at a time, with a result for each item.
- **Existing target:** skipped, never overwritten.
- **Destination inside the source:** refused.
- **Non-CoW destination** (another filesystem, or a mismatched NOCOW attribute): fails with cp's error, e.g. `Invalid cross-device link`.
- **Folders:** a failed folder copy can leave a partial tree. The result line says so.
- **Move:** after a confirmation, renames the selected items into the destination. Between shared folders (separate Btrfs subvolumes, where renaming isn't possible) it makes a reflink copy, checks the copy matches (entries, sizes, link targets), then deletes the original; if any step fails the original is kept. Never overwrites, never makes a normal copy, and only moves items inside a From folder (never a configured folder itself).
- **Progress:** copies and moves open a dialog with live progress (items, files, data, elapsed, speed, per-item results). **Stop after current item** lets the running item finish and skips the rest. Progress is per item, so a single large folder shows as one step.
- **Find uncopied:** lists files in the current folder (and subfolders) that have no file with the same **name and size** anywhere under any To folder. Moved copies count; renamed ones don't. A To folder inside the source is skipped. Read-only.

## Notes
- Keep a **single** bind mount (`/volume1:/volume1`). Reflinks between two separate bind mounts can fail with `EXDEV`.
- **There is no login.** Anyone who can reach the port can browse and copy anything under `BASE_DIR` (it never deletes or overwrites). Keep it on the LAN; if you publish it through Traefik, put an auth middleware (basic auth, Authelia, etc.) in front.

## Develop
```sh
pnpm install
BASE_DIR=/path/to/test DATA_DIR=./data pnpm dev
pnpm check
```
