# Design brief — PowerCore merge + usability redesign (Omarchy 4.6)

You are the designer agent for **PowerCore** (`gdeyoung.powercore` v0.5.1), an
Omarchy desktop bar plugin (Arch/Hyprland, Quickshell QML). The owner asked for
the new stock 4.6 capabilities to be merged into his custom plugins and said,
verbatim: "That may require you to redesign the layout like a power core or some
of the other things. Do a usability and use your UX agents to do any redesigns
to improve the UX and UI and usability to make it easy. So you have to click
multiple times and do something."

Deliver a concrete, implementable redesign spec for the whole panel popup
(primary scope) plus the bar widget label (secondary, only if the panel change
requires it).

**Deliverable**: write `~/work/omarchy-powercore/design/merge-4.6-ux-spec.md`.
Spec contents: (1) ASCII layout sketch at ~560 px popup width; (2) element
tree in QML terms (Row/Column/Rectangle/Text structure); (3) EVERY state
spelled out — see the state list below — each with exact visible text
strings, color roles, and which controls are enabled; (4) typography scale
(which Style.font.* role per element), spacing rhythm in Style.space() units,
corner radii; (5) color decisions: prefer theme tokens (Commons.Color.accent /
.urgent, Style.normalBorderFor / hoverFillFor / selectedFillFor helpers) — any
literal hex must be justified and theme-degradable; (6) motion notes (QML
Behavior/PropertyAnimation only); (7) a short rationale per major decision
citing a named UX principle (NN/g, Fitts, Gestalt, Hick, WCAG); (8) a click
budget table (task -> clicks after the panel is open, today vs after).
Max 250 lines. Match the house style of `design/lid-ux-spec.md` in the same
repo. Do NOT edit any other file in the repo.

**Inputs to study first** (look before writing):
- Screenshots: `~/.hermes/cache/scratch/omarchy-upgrade-20261212/ux/powercore-crop.png`
  (LIVE capture today, 2x scale, current v0.5.1 panel, plugged in at 91 %);
  `docs/panel.png` and `docs/bar.png` in the repo (older marketing shots, the
  panel has grown since).
- Current code (repo `~/work/omarchy-powercore/`):
  - `Panel.qml` (1405 lines): panel root 635, keyCatcher 647, column 659;
    hero 665-732; progress bar 733-779; stats 780-812; draw source note
    813-883; lid close behavior 884-~1240; per-source profile blocks
    (Repeater at 1244, header via `Model.sourceHeader` 1263, profile
    segmented control 1274, delay dropdowns 1308); keyboard backlight per
    source 1343-1405.
  - `Model.js` (833 lines, pure): `sourceHeader` 176, `lidModeLabel` 385,
    `lidModeSummary` 394, `drainSummary` 458, `lidDelayOptions` 490,
    `delayOptions` 704, `profileOptions` 733, `heroTitle` 563, `modeLabel` 572 ...
  - `Service.qml` (1141 lines): persistence (`readSettings` 71,
    `saveSettings` 88), verbs `setProfile` 325, `setLidMode` 534,
    `setLidDelay` 540, `applyLid` 560, `testHibernate` 578, `setKbd` 619,
    `setChargeLimit` 836, `setDelay` 1024.
  - README "Panel" (127-135), "Lid close behavior" (136-155), "Battery
    protection on ASUS" (165-172).
- Reference implementation (READ-ONLY stock code, do not edit or copy files
  wholesale):  `/usr/share/omarchy/shell/plugins/panels/power/Panel.qml`
  (1051 lines: hero 499, progress bar 567, stats 619, "Last 24 hours"
  711-834, battery saver 835, profile picker 967) and `Model.js` there
  (`usageChart` 187-246, `formatSleepShort` 133, `isLowS0ix` 152).
- Theme system: `/usr/share/omarchy/shell/Commons/Style.qml` and `Color.qml`
  (the ONLY sanctioned design tokens). Shared components you may specify:
  `/usr/share/omarchy/shell/Ui/` (PanelHero, PanelSectionHeader,
  PanelSlider, PanelActionButton, PopupMenuRow, HeroButton, Toggle,
  ToggleSwitch, Dropdown, NumberField, PanelToolTip, PanelSeparator,
  WheelScroll, KeyboardPanel). Plugins import them with
  `import qs.Ui` / `import qs.Commons`.

## New stock capability to merge: 24-hour battery history

ADOPT (named idioms from the stock panel):
- The 24-column "Last 24 hours" chart: one column per hour, a battery-level
  bar, a strip for the part of the hour on external power, a strip for
  screen-on time; hover tooltip with the hour range and
  gained/used; summary rows for screen-on time and battery used.
- Data contract (already live on this machine, do NOT re-implement
  recording): the stock battery service writes
  `~/.local/state/omarchy/battery/usage.json` as hour buckets
  `{"<epochHour>":{"screen":<sec>,"plugged":<sec>,"used":<battery% used>,"level":<% at bucket end>}}`.
  Stock `Model.usageChart(usage, nowSeconds)` (power/Model.js 187-246) is a
  pure function turning that map into `{columns:[{start, level, change,
  screen, plugged}], screen:<totalSeconds>, used:<%>}`. The spec should
  state that PowerCore ports this pure function + reads the file, and what
  the panel shows when the file is missing or has fewer than 24 buckets
  (fresh install).

DO-NOT-ADOPT:
- The stock "Battery saver" charge-limit toggle and one-time top-up: this
  laptop's battery does not report charge control (the live capture shows
  "This battery does not report charge control"). Keep PowerCore's existing
  one-line battery-protection status; do not add a toggle that cannot work.
- The stock single power-profile picker: PowerCore's per-source plans
  (on battery vs plugged in) are its reason to exist.

## Usability problems observed on the live panel (verify in code, then solve)

1. Two full profile blocks ("ON BATTERY" and "PLUGGED IN · NOW"), each with
   an Eco/Balanced/Performance segmented control and three delay dropdowns
   (Screensaver, Lock, Sleep after lock) = six dropdowns and six buttons for
   two settings. The active source is marked only by "· NOW".
2. The panel is ~551 x 677 logical px; its last section (keyboard
   backlight) is not visible in the capture. Check whether the column
   scrolls; the redesign must fit the default state without scrolling on a
   1440x900 logical screen (budget <= 760 px tall including margins).
3. "Lock" means two things: a lid-close action button and a timeout dropdown.
4. Lid section: "LID CLOSE · UNLOCKED" header is cryptic; the summary row
   restates the selected grid button; "Hibernate after" and "Test
   hibernate" are shown even when the selected lid action is "System".
5. Selected segments differ from unselected only by a slightly lighter
   fill; dropdown values and stat values are dim gray and read like
   placeholders or disabled text; the charge bar fill is nearly invisible.
6. Copy: "INJECTING ELECTRONS" (never says charging), "Power draw —" (bare
   em dash), "Battery size", "No sleep drain recorded yet", the clamshell
   toggle's helper describes the opposite of the toggle's current state.
7. Alignment: the "Hibernate after" dropdown and "Test hibernate" button do
   not share a baseline; stat values float far from their labels; the
   toggle card is inset while the sections below are flush.

## Click budget (target, panel already open)

| Task | Today | Target |
|---|---|---|
| Switch power profile for the active source | 1 (if on screen) | 1 |
| Change screensaver / lock / sleep delay for the active source | 2-3 + scroll | 2 |
| Edit the inactive source's plan | scroll + 2-3 | +1 source switch, then same as active |
| Change what closing the lid does | 1 | 1 |
| See the last 24 hours | not available | 0 |
| Change keyboard backlight for the active source | scroll + 2 | 2 |

## Known good invariants (must survive the redesign)

- Settings persist through the bar facade (`Service.saveSettings`, inline
  entry update); idle timings keep being written by `shelljson-idle.sh`.
- IPC target `gdeyoung.powercore` verbs unchanged: applyLid, close, hide,
  open, refreshLid, setChargeLimit, setClamshell, setDelay, setKbd,
  setLidDelay, setLidMode, setProfile, show, status, toggle.
- Bar widget behavior unchanged (click opens the panel, right click cycles
  the label mode).
- Keyboard-first operation survives: arrow keys move focus, Enter
  activates, Escape closes.
- Tests keep passing: `tests/model.test.js`, `tests/deadline.test.mjs`,
  `tests/packaging.test.mjs`, `tests/reload.test.mjs`. New logic goes into
  pure `Model.js` functions with test pins (name them in the spec).
- Lid modes smart/suspend/hibernate/lock/ignore/system keep their exact
  semantics and the sudo-prompt apply path (`lidApplyCommand`).

## Hard engine constraints

Quickshell 0.3.2, Qt6 Quick, V4 JS: no ES6 computed object keys, no ES
modules in .js, no single-file QML imports, no Canvas, no external
images/icons — glyphs/unicode only; plain Rectangle/Text/Row/Column/Flow/
Repeater/Behavior. Everything must render correctly in a dark theme and
survive an accent-color theme change (tokens, not hardcoded accent).

## States to spell out

Power: on battery / plugged in (charging) / plugged in (full) / charging
state unknown. Charge control: supported / not reported. Lid: docked
(external screen) / undocked; lid mode each of smart, suspend, hibernate,
lock, ignore, system; smart-delay row visible only in smart; hibernate
test idle / running / passed / failed; lid apply pending. Keyboard
backlight: supported / unsupported. History: no file / partial day / full
24 hours / hovered column. Profile: power-saver, balanced, performance.
Probe pending or failed (values unknown) for any read. Low battery.

## Rules for this run

- Read-only except the one spec file. Never run quickshell, omarchy-shell,
  `omarchy restart`, or edit anything under `~/.config/omarchy` or
  `/usr/share/omarchy`. Do not capture screenshots (the desktop must not
  flash). You may run the unit tests read-only.
