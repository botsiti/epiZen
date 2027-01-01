# Finding interface references for Epizen

Start with the task and the smallest interaction that feels awkward. Read [DESIGN.md](../DESIGN.md) for Epizen’s typography, colours and macOS constraints. Compare one or two examples, then try the interaction in the actual pane with the keyboard, pointer and reduced motion.

## Find a pattern in Open UI

Use [Open UI](https://github.com/21ar/open-ui) or its [visual browser](https://openui.lol/). Look up the control in the [tag directory](https://github.com/21ar/open-ui/blob/main/browse/tags.md). [Picker](https://github.com/21ar/open-ui/blob/main/browse/tag-picker-b0220777.md) and [Calendar](https://github.com/21ar/open-ui/blob/main/browse/tag-calendar-adab5090.md) are useful starting points. For a known app or interaction, search the [guide index](https://github.com/21ar/open-ui/blob/main/guides/index.json) and open the matching guide and recording.

| Interaction | Example | What to check in Epizen |
| --- | --- | --- |
| Date entry | [Canopi](https://github.com/21ar/open-ui/blob/main/guides/references/1820891685/DESIGN.md) | Keep the typed date visible as space permits. Distinguish today from the selected day. |
| Switching views | [Amie](https://github.com/21ar/open-ui/blob/main/guides/references/1551272824/DESIGN.md) | Keep the current choice clear and return focus when the picker closes. |
| Actions and input | [Linear](https://github.com/21ar/open-ui/blob/main/guides/references/1379141033/DESIGN.md) | Keep related actions together. Preserve selection when choosing a colour. |
| Year and month | [Fold](https://github.com/21ar/open-ui/blob/main/guides/references/1597364899/DESIGN.md) | Keep the selected month visible when changing the scale. |
| Media details | [Apple Music](https://github.com/21ar/open-ui/blob/main/guides/references/1889105194/DESIGN.md) | Keep artwork and actions easy to locate as optional details expand. |
| Day history | [Habitastic](https://github.com/21ar/open-ui/blob/main/guides/references/1320137824/DESIGN.md) | Keep the active day visible during navigation. |
| Search focus | [Uber](https://github.com/21ar/open-ui/blob/main/guides/references/1920758992/DESIGN.md) | Use a clear, steady focus border in the desktop app. |

## Other sources by task

These repositories came from [Max’s collection](https://x.com/maxinspo/status/2137854867913818434).

- For feedback and small state changes, look at [Affect UI](https://github.com/flohoeller/affectui), [Animate UI](https://github.com/imskyleen/animate-ui) and [Magic UI](https://github.com/magicuidesign/magicui).
- For metrics, compare [NumberFlow](https://github.com/barvian/number-flow) with Epizen’s existing number transitions. Keep figures aligned when their width changes.
- For timing, see [Motion](https://github.com/motiondivision/motion) and [bezier-easing](https://github.com/gre/bezier-easing). Start with the app’s duration and easing tokens.
- For ordering controls, see [dnd kit](https://github.com/clauderic/dnd-kit). Make movement possible from the keyboard.
- For surface and motion studies, see [Liquid Glass React](https://github.com/rdev/liquid-glass-react) and [React Bits](https://github.com/DavidHDev/react-bits). Keep text surfaces quiet and respect the project’s WebKit blur limits.

These are design references. No runtime fetches or added dependencies are needed. Verify changes with demo content in wide and narrow panes, a short window, both appearance modes, and a long title or empty state. Follow [the project checks](../AGENTS.md) before native testing.
