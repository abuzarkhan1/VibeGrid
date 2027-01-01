# Design evidence

The coded screens are the design source. Colours, type, spacing and motion live in `mobile/src/ui/`. The playground at `mobile/src/dev/Playground.tsx` shows each component in every state.

Make the pictures again at any time. They use demo data only:

```sh
cd mobile
npm run web
npm run screens
```

## Reviewed so far, in a desktop browser

| Set | Screens | Result |
|---|---|---|
| Dark, 360 × 800 | All | Opens, no clipped controls seen |
| Light, 360 × 800 | A selection | Good |
| Text at 200% | A selection | Fixed clipped titles and rows |
| Tablet, 700 × 800 and 1100 × 760 | A selection | Rail and two panes work |

A browser is not a phone. It does not show Android fonts, system bars, the keyboard, the camera or real motion.

## Still needed before release

- Every shipped screen on a phone in light, dark and AMOLED, at normal and 200% text, and right to left
- Recordings of the main journeys, with normal and reduced motion
- TalkBack, keyboard and pointer passes
- Icon previews in circle, squircle and rounded square masks
- A named reviewer for each screen

## Where ideas came from

[Section 17 of the plan](../../superpowers/plans/2026-12-31-vibegrid-android-tailscale.md) compares two public products and records what to adopt, improve and avoid. No assets, text or layouts were copied. The timings here are our own.
