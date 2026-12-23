#!/bin/sh
# Create (once) a loop-backed Btrfs image, mount it at $BASE_DIR, seed sample data, start the app.
set -e
IMG=/store/btrfs.img
if [ ! -f "$IMG" ]; then
	truncate -s 1G "$IMG"
	mkfs.btrfs -q "$IMG"
	NEW=1
fi
mkdir -p "$BASE_DIR"
mountpoint -q "$BASE_DIR" || mount -o loop "$IMG" "$BASE_DIR"
if [ -n "$NEW" ]; then
	mkdir -p "$BASE_DIR/photos/2026/december" "$BASE_DIR/backup" "$BASE_DIR/media/movies"
	head -c 100M /dev/urandom > "$BASE_DIR/media/movies/big.bin"
	for i in 1 2 3 4 5; do head -c 2M /dev/urandom > "$BASE_DIR/photos/2026/december/img_$i.jpg"; done
	echo hello > "$BASE_DIR/photos/notes.txt"
	echo secret > "$BASE_DIR/photos/.hidden"
	ln -s /etc "$BASE_DIR/photos/escape-link"
	echo "Seeded sample data in $BASE_DIR"
fi
# Non-Btrfs destination inside BASE_DIR, to see the EXDEV / no-fallback failure:
mkdir -p "$BASE_DIR/tmpfs-dest"
mountpoint -q "$BASE_DIR/tmpfs-dest" || mount -t tmpfs tmpfs "$BASE_DIR/tmpfs-dest"
exec "$@"
