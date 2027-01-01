#!/bin/sh
set -eu
root="$1"
mkdir -p "$root/cart/src" "$root/docs" "$root/worktrees"
git init -q --bare "$root/remote.git"
for name in cart docs; do
  git -C "$root/$name" init -q -b main
  git -C "$root/$name" config user.email live@example.com
  git -C "$root/$name" config user.name "Live Desk"
  git -C "$root/$name" config commit.gpgsign false
done
printf 'export const total = (items: number[]) =>\n  items.reduce((sum, item) => sum + item, 0)\n' >"$root/cart/src/cart.ts"
printf '# Cart\n\nA small **shop** cart.\n' >"$root/cart/README.md"
printf 'one\ntwo\nthree\n' >"$root/cart/notes.txt"
git -C "$root/cart" add -A
git -C "$root/cart" commit -qm "Start the cart"
git -C "$root/cart" remote add origin "$root/remote.git"
git -C "$root/cart" push -qu origin main
printf '# Guide\n' >"$root/docs/guide.md"
git -C "$root/docs" add -A
git -C "$root/docs" commit -qm "Start the guide"
printf 'one\ntwo changed\nthree\nfour\n' >"$root/cart/notes.txt"
printf 'new file\n' >"$root/cart/new.txt"
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' | base64 -d >"$root/preview.png"
