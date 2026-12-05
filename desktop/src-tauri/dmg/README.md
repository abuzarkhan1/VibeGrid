# DMG installer artwork

`background.png` is the Finder window background used for the macOS `.dmg`,
wired up in `src-tauri/tauri.conf.json` under `bundle.macOS.dmg`
(window 640×432 pt at (400, 307), VibeGrid.app at (166, 214),
Applications drop link at (474, 214), icon size 120, text size 12).

The design mirrors the DeepAI Code installer: light grey canvas, soft grey
wave ribbon across the middle, small brand top-left, bold centred headline,
curved arrow between the icons, caption near the bottom.

## How Finder draws the picture

Finder paints the background at its native pixel size interpreted as points,
anchored to the top-left of the content area — it does not scale the image to
the window. The content area is 640×404 pt (the 640×432 window minus the
28 pt title bar, and the artwork's caption sits below that line on purpose so
Finder clips it per window size), so the artwork is authored on a 640×432 pt
canvas with the top 404 pt carrying all content.

To keep text crisp on Retina displays the file is exported at 2× (1280×864 px)
and tagged 144 DPI. Finder then draws it at 640×432 pt, one image pixel per
device pixel on a 2× display. Without the 144 DPI tag a 2× image renders at
double size and the window shows only its top-left quarter.

Keep the canvas light. Finder draws the icon labels in black on a light
window background (in both system appearances), so a dark background makes
the VibeGrid / Applications labels unreadable.

Icons are positioned by Finder, not baked into the image. Both icons sit on
row centre y = 214 with 120 pt icons; the arrow and the headline occupy the
gap between them. If you move `appPosition` / `applicationFolderPosition`,
move the arrow, the wave and the caption too.

## Regenerating

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --disable-gpu --force-device-scale-factor=2 \
  --window-size=640,432 --hide-scrollbars \
  --screenshot=src-tauri/dmg/background.png \
  file:///absolute/path/to/src-tauri/dmg/background.html

sips -s dpiWidth 144 -s dpiHeight 144 src-tauri/dmg/background.png
```

## Notes

- The `background` path in `tauri.conf.json` is resolved relative to the
  config directory (`src-tauri/`), so it must be `dmg/background.png`.
- Tauri's `DmgConfig` cannot set icon size or text size. The physical
  installer is produced by running the generated
  `target/release/bundle/dmg/bundle_dmg.sh` manually with
  `--icon-size 120 --text-size 12` after `tauri build`, or by adding those
  flags to Tauri's invocation.
- Finder stores icon positions and the background alias in the `.DS_Store` of
  the mounted image; they are applied by `create-dmg`'s AppleScript during the
  bundling step, which is skipped when `CI=true` is set (`--skip-jenkins`).
