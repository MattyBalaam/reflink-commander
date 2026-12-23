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
| `ORIGIN` | – | Public URL, e.g. `https://files.example.co.uk`. adapter-node needs it |
| `AUTH_DISABLED` | unset | `true` turns the login off. Only behind a proxy that already authenticates |

## Login
No credentials go in the compose file. On first start the container logs a one-time **setup code**:
```
  Open the app and enter this setup code: K7QX2-M9RTA
```
Open the app, enter the code and choose a username and password. The password is stored as a scrypt hash in `DATA_DIR/auth.json` (mode 600); sessions are signed cookies that last 30 days. Failed logins are limited to 10 per 15 minutes per client address.

**Forgot the password?** Delete `auth.json` from the data folder and restart the container; a new setup code is logged.

`ORIGIN` must match the URL you open (scheme, host, port). The session cookie is only marked `Secure` when that URL is `https://`.

## Behaviour
- **Copy:** `cp -a --reflink=always -- <src> <dest>/<name>`, one item at a time, with a result for each item.
- **Existing target:** skipped, never overwritten.
- **Destination inside the source:** refused.
- **Non-CoW destination** (another filesystem, or a mismatched NOCOW attribute): fails with cp's error, e.g. `Invalid cross-device link`.
- **Folders:** a failed folder copy can leave a partial tree. The result line says so.

## Notes
- Keep a **single** bind mount (`/volume1:/volume1`). Reflinks between two separate bind mounts can fail with `EXDEV`.
- It can read and write everything under `BASE_DIR` with the container user's permissions. Use HTTPS (e.g. Traefik) for anything beyond the LAN, so the login isn't sent in plain text.

## Develop
```sh
pnpm install
BASE_DIR=/path/to/test DATA_DIR=./data pnpm dev
pnpm check
```
