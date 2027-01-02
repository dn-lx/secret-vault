# DESIGN.md: Secret Vault

The source of truth for how the window looks and speaks. Values live in `ui/styles.css`; change both together.

## Character
A small, quiet desktop tool for one person on one PC. Calm surfaces, one strong action per view, three columns: areas, list, detail.

## Colour
Violet marks passwords, teal marks secrets. `--accent` follows the area.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f6f7f9` | `#101216` | detail pane |
| `--panel` | `#ffffff` | `#171a20` | list, cards, buttons, dialogs |
| `--sidebar` | `#eef0f4` | `#0c0e12` | areas column |
| `--text` | `#171a21` | `#e9ebf0` | body |
| `--muted` | `#596273` | `#98a1b3` | labels, hints, quiet actions |
| `--line` | `#e1e4ea` | `#272b35` | borders |
| `--violet` | `#5b52d6` | `#9d96ff` | passwords accent |
| `--teal` | `#0d7a6c` | `#4fd1bd` | secrets accent |
| `--danger` | `#c0343c` | `#ff7b81` | errors, confirmed deletion |
| `--warn` | `#8a5300` | `#f0b45c` | backup due |

Text contrast is at least 4.5:1. The only gradient is the logo.

## Type
Segoe UI Variable, 14px / 1.45. Titles 22px (entry, editor), 20px (list), 18px (dialog). Labels 12 to 13px. Secrets, variable names and keys in Cascadia Mono.

## Space and shape
Steps of 2, 4, 6, 8, 12, 16, 22, 28px. Radius: 8 buttons and fields, 10 list rows, 12 area buttons, 14 cards, 16 dialogs. Only dialogs and the toast cast a shadow.

## Components
- **Buttons:** 34px high. Primary (accent fill) for the one main action; plain bordered for the rest; `link` for "add" and "generate"; `quiet-danger` for Delete beside Edit; `solid-danger` only to confirm.
- **List row:** avatar, name, second line. The selected row is tinted and shows labelled copy buttons (Username, Password). Other rows show them as icons on hover and focus.
- **Detail:** one card of label and value rows, actions on the right. "Changed yesterday" below, exact time in the tooltip.
- **Forms:** label above, then hint or error under the field it belongs to, linked with `aria-describedby`. Every password field has a Show/Hide toggle.
- **Clipboard countdown:** foot of the list: what was copied and from which entry (one line, ellipsis), time left and a thin bar. "Clearing…" until the app confirms; it goes only when the clipboard is cleared or replaced. On the lock screen it stays, without the entry name. Never a live region.
- **Toast:** short confirmations, bottom centre. Silent on screen when the countdown already shows the same thing.
- **Dialogs:** 460px; Settings 700px in two columns.

## Keyboard
Shortcuts are listed in Settings (`SHORTCUTS` in `app.js`) and named in tooltips. Ctrl+C and Ctrl+B act on the focused list row, otherwise on the entry shown; copying a selection in a shown secret (Ctrl+C, Ctrl+Insert) copies exactly that part, protected like the Copy button. Focus is a 2px accent outline.

## Tone
Plain, short sentences in the second person. Say what happens and what cannot be undone. No scores, praise or exclamation marks. Hints advise and never block.

## Layout, motion, contrast modes
1100×720 by default, 880×560 at least; below 1000px the columns narrow and area subtitles go. Transitions are 120 to 180ms and stop with reduced motion. In `forced-colors`, selection and progress use `Highlight`.

## Rules
No inline styles or scripts, no remote content, no fonts or libraries. A password reaches the window only when it is shown or edited.
