# Third-party notices

The Moor web app includes the third-party assets below. Code dependencies keep their own licenses in their packages.

## arkworks

- Author: the arkworks contributors
- Source: [arkworks-rs/algebra](https://github.com/arkworks-rs/algebra), the crates `ark-bls12-381`, `ark-ec` and `ark-ff`
  at 0.6.0, with the crates they need. The exact versions are in `packages/shielded/prover/Cargo.lock`.
- License: [MIT](https://github.com/arkworks-rs/algebra/blob/master/LICENSE-MIT) or
  [Apache-2.0](https://github.com/arkworks-rs/algebra/blob/master/LICENSE-APACHE)
- Use: compiled into `packages/shielded/src/groth16-kernel.wasm`, which makes the proofs. It does the last steps of a proof
  and checks it. No changes to the crates.

## Solar icon set

- Author: 480 Design
- Source: [Solar Icons Set on Figma](https://www.figma.com/community/file/1166831539721848736), shipped through the
  [`@solar-icons/react`](https://github.com/saoudi-h/solar-icons) package
- License: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- Changes: none to the drawings. The app picks the Linear and Bold styles, renders them at 24, 32, 48 or 72 px
  (smaller icons come from Heroicons, below), and colours them with CSS. The success check fills the ring of the
  Linear check-circle and animates its stroke.

## Michroma

The typeface of the slogan on the home page.

- Source: https://github.com/googlefonts/Michroma-font, packaged as `@fontsource/michroma`
- License: [SIL Open Font License 1.1](https://openfontlicense.org)
- Copyright: 2011 The Michroma Project Authors

## Heroicons

- Author: Tailwind Labs
- Source: [Heroicons](https://heroicons.com/), shipped through the
  [`@heroicons/react`](https://github.com/tailwindlabs/heroicons) package
- License: [MIT](https://github.com/tailwindlabs/heroicons/blob/master/LICENSE)
- Changes: none to the drawings. The app uses the 20px solid (mini) set for 20 px icons and the 16px solid (micro)
  set for 16 px icons, and colours them with CSS.

## Base UI

- Author: MUI (the Base UI team)
- Source: [Base UI](https://base-ui.com/), shipped through the [`@base-ui/react`](https://github.com/mui/base-ui)
  package, pinned at 1.9.0
- License: [MIT](https://github.com/mui/base-ui/blob/master/LICENSE)
- Use: the Drawer component behind every phone bottom sheet (`src/components/PhoneSheet.tsx`). Only the Drawer is
  imported, and only on phones. No changes to the package; the look comes from `src/chrome.css`.

## Simple Icons

The X, Discord and GitHub marks in `src/components/Socials.tsx` come from [Simple Icons](https://simpleicons.org/),
released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The marks remain trademarks of their
owners.

## Uniswap Interface motion values

- Author: Uniswap Labs
- Source: [Uniswap/interface](https://github.com/Uniswap/interface) at commit `675b2c9`
- License: GPL-3.0-or-later, the same family as this app's GPL-3.0 license
- What we took: timing values only (durations, cubic-bezier curves, press scale and opacity, offsets and stagger), set
  as the motion tokens in `src/index.css` and the presets in `src/lib/motion.ts`. No code was copied. The values
  come from these files:
  - `packages/tailwind/src/animations/curves.ts` (curve table)
  - `packages/mycelium/src/touchable-area/resolve.ts` and `web-transition.ts` (press feedback)
  - `packages/mycelium/src/popover-compat/compile.ts` (popovers)
  - `packages/ui/src/components/modal/AdaptiveWebModalInternals.web.tsx` (dialogs)
  - `packages/mycelium/src/web-bottom-sheet-compat/internals.ts` (phone sheet)
  - `packages/mycelium/src/segmented-control-compat/SegmentedControl.web.tsx` (tab pill)
  - `packages/tailwind/css/compat.css` and `packages/uniswap/src/components/CurrencyInputPanel/hoverStyles.ts`
    (enter, exit and hover-reveal presets)
  - `packages/mycelium/src/height-animator/HeightAnimator.web.tsx` (height changes)
