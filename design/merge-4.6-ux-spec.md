# PowerCore panel — 4.6 merge + usability spec (gdeyoung.powercore)

Scope: the whole popup — hero, stats, the new 24-hour history, charge control, lid, power plan.
The bar widget is unchanged (no panel change needs a new label). Read-out first, controls beneath.
Quickshell 0.3.2 / Qt6 / V4: plain Rectangle/Text/Row/Column/Item/Repeater + the qs.Ui kit. **Zero literal hex.**
Content width stays `Style.space(440)` (Panel.qml:643), unchanged; the stock power panel is narrower (`Style.space(380)`, power/Panel.qml:476). Heights are estimates at
base-size 12; this machine runs `base-size = 11`, so multiply by 0.917. Not merged, per the brief: the stock
Battery-saver toggle + top-up, the stock single profile picker, the stock sleep-stats row (PowerCore's measured
drain evidence already answers that question).

## 0. Measured today — and three corrections to the brief

- The popup is not ~551 px wide. In the live capture the card spans x 304–1109 px at 2× = **403 logical px**, i.e. `Style.space(440)` at spacing scale 11/12 (Style.qml:217–229, 298). The crop is 559 px wide; the card is not. It is ≈ 730 logical px tall (content starts 13 px below the crop's top edge ≈ `popupPadding`; the bottom border closes at y 1457). The sketch is drawn at the real width.
- Nothing scrolls: no Flickable/ScrollView in Panel.qml, KeyboardPanel.qml or PopupCard.qml; `fittedContentHeight` only clamps to `availableCardHeight` (KeyboardPanel.qml:225, PopupCard.qml:39–41). Content past the bottom edge is unreachable.
- The capture has no keyboard rows (`visible: root.kbdAvailable`, Panel.qml:1347) although this machine has `samsung-galaxybook::kbd_backlight` (max 3). With them: ≈ 830 px here (just under the cap) and ≈ 905 px at base 12 (estimate), over the ≈ 860 px card cap (900 − bar ≈ 30, not measured − 2 × `Style.gapsOut` 5).
- ASSUMPTION: the capture was taken before the one-shot probes answered (`kbdAvailable` needs `kbdProbed`, Service.qml:44–45; the charge note shows the un-probed default text, Model.js:306–307). Not verifiable from the image.
- The lid header reads `LID CLOSE · UNDOCKED` (Panel.qml:896), not "UNLOCKED".
- Labels sit far from values: `Battery size` ends at x 476, `72Wh` starts at x 643 (83 logical px). The toggle card is inset 12 px (Toggle.qml `rowPaddingX`); every section is flush.
- The charge bar pulses its fill 1.0↔0.55 opacity (Panel.qml:760–776). The capture caught ≈ 0.6: fill rgb(113,119,146) on track rgb(43,45,59) — it reads as nearly empty at 91 %.
- While charging or on battery the hero status is the rotating phrase alone (Panel.qml:104): the capture shows `INJECTING ELECTRONS` and never the word charging.
- Segments use Button `active` = fill only (Button.qml:127); only `selected` bolds the label (Button.qml:211).
- `Test hibernate` shows no outcome (Panel.qml:377–381; `lidHibernateProc` 269–272 has no `onExited`). Tooltips on disabled kit Buttons never appear (Button.qml:152 needs `mouseArea.containsMouse`).
- Values are already full foreground by code (Dropdown.qml:127, InfoPair); the 0.6-opacity labels and the disabled `1 h` row are what read as placeholders.
- `~/.local/state/omarchy/battery/usage.json` is live: 4 buckets today (08:00–11:00), keys level/plugged/screen/used → a partial day is the real state here.
- `node --test tests/` (read-only run): 59 pass, 0 fail.

## 1. ASCII sketch — 440 px card, ≈ 408 px content at base 12 (373 px here); 66 chars ≈ 408 px

```
+--------------------------------------------------------------------+
| Battery                                                       91%|
| CHARGING · INJECTING ELECTRONS                                   |
| [#####################################################··········]|
| Time to full 16 min          Power draw not measurable           |
| Battery 72 Wh · 34 cycles    Health 99%                          |
| Battery protection: This battery does not report charge control. |
| ---------------------------------------------------------------- |
| LAST 24 HOURS       since 08:00 · screen on 2 h 36 min · used 44%|
|       _         _   _                                            |
|   _  | |  _    | | | |   _     bar = level at hour end           |
| _| |_| | | |__ _| |_| |__|_ __  underline = time on charger      |
| ---------------------------------------------------------------- |
| WHEN THE LID CLOSES                                              |
| [  Smart   ] [  Sleep   ] [ Hibernate ]                          |
| [   Lock   ] [ Nothing  ] [ System *  ]                          |
| No sleep data yet — logged once a lid mode is applied            |
| ---------------------------------------------------------------- |
| POWER PLAN                         [● Plugged in*] [ On battery ]|
| in use now — changes apply at once                               |
| [    Eco    ] [  Balanced  ] [ Performance* ]                    |
| Screensaver   Auto-lock   Sleep after lock   Keyboard light      |
| [  5 min  v] [  10 min  v] [   Never    v] [    Low    v]        |
+--------------------------------------------------------------------+
```
`*` = selected (bold label + selected fill + selected-state text), `●` = live source, `v` = chevron.
Only the live source's plan is shown; the other plan is one tab click away.

## 2. Element tree (QML terms)

```qml
KeyboardPanel { id: panel; contentWidth: panel.fittedContentWidth(Style.space(440)) }   // unchanged
  PanelKeyCatcher { … }                                                     // unchanged
  Column { id: column; spacing: Style.spacing.panelGap                      // top → bottom
    Item { hero }                  // geometry UNCHANGED: heroIcon, heroPercent, heroLabels{title,
                                    //   heroStatus: Row { Text stateWord; Text phrase (animated) }}
    Item { barTrack; barFill }     // barFill.color: low ? Color.urgent : root.foreground — no opacity loop
    Column { id: stats; spacing: Style.spacing.labelGap                     // visible: hardware.battery || hardware.draw
      Row { InfoPair { "Time to full"; "16 min" }  Item { spacer }  InfoPair { "Power draw"; "…" } }
      Row { InfoPair { "Battery"; "72 Wh · 34 cycles" }  Item { spacer }  InfoPair { "Health"; "99%" } } }
    Text { id: protectionNote }    // caption, secondary; visible: hardware.chargeControl && !chargeCapability.available
    PanelSeparator { }
    Column { id: usageSection; spacing: Style.space(10); visible: hardware.battery      // stock geometry
      Row { PanelSectionHeader { "LAST 24 HOURS" }  Item { spacer }  Row { Text; Text; Text; Text } }  // summary
      Item { id: usageChart; implicitHeight: levelHeight + Style.space(3) + stripHeight
        property real slot: width / 24; property int levelHeight: Style.space(36); property int stripHeight: Style.space(3)
        Repeater { model: root.usage.columns                  // delegate: required index + modelData (stock 746–787)
          Item { Rectangle { hover }        // fg alpha 0.14, radius Style.space(2), x −1, y −2, +2/+4
            Rectangle { level }             // fg, radius 1, opacity 0.9 measured | 0.3, height = 36 × level / 100
            Rectangle { charger } } }       // strip: fg alpha 0.12 + selectedStateColor fill, width = plugged / 3600
        MouseArea { id: chartMouse; anchors.fill: parent; hoverEnabled: true }
        PanelToolTip { visible: usageSection.hovered !== null; delay: 0; y: -height - Style.space(6) } }
      Text { id: usageNotice } }      // replaces the chart: none | unavailable
    PanelSeparator { }
    SwitchRow { id: chargeRow; label: "Battery protection" }   // visible: chargeCapability.available
    Column { id: lidSection; spacing: Style.spacing.rowGap; visible: hardware.clamshell
      SwitchRow { id: clamshellRow; label: "Keep running when the lid closes" }   // visible: root.externalScreen
      PanelSectionHeader { text: "WHEN THE LID CLOSES" }
      Text { id: lidProbeNote }     // EXISTING block, byte-identical (pinned by tests)
      Column { spacing: Style.spacing.md                            // exactly one Button `selected`
        Row { Repeater { model: Model.LID_MODES.slice(0, 3); Button {…} } }
        Row { Repeater { model: Model.LID_MODES.slice(3);    Button {…} } } }
      Row { id: evidence; spacing: Style.spacing.huge }           // one line, or 1–2 rows × 2 InfoPairs
      Row { id: hibernateRow; spacing: Style.spacing.md }         // visible: desired is "smart" or "hibernate"
        Text { "Hibernate after" }  Dropdown { showLabel: false; width: Style.space(96) }  Item { spacer }
        Button { "Test hibernate" } }
      Row { id: lidSetupNote }     // EXISTING; visible: !root.lidHibernationReady && !root.lidPending
      Rectangle { id: lidStrip } } // EXISTING pending strip; takes the slot of `evidence` while pending
    PanelSeparator { }
    Column { id: planSection; spacing: Style.spacing.rowGap
      Row { PanelSectionHeader { "POWER PLAN" }  Item { spacer }
        Row { id: tabs; spacing: Style.spacing.md; visible: sources.length > 1   // natural width, 28 px tall
          Repeater { model: root.sources; Button {…} } } }
      Text { id: planNote }        // caption, secondary — fixed slot, one line
      Row { Repeater { model: root.profileOptions; Button {…} } }                // EXISTING recipe; active → selected
      Row { spacing: Style.spacing.md; Repeater { model: Model.planFields(root.kbdAvailable)
        Column { Text { field.label }   Dropdown { showLabel: false; options; value; enabled; opacity } } } } }
```
`InfoPair` (existing inline component) loses its spacer Item: label, then value, `spacing: labelGap`.
`SwitchRow` = new inline `component` in Panel.qml (same mechanism): `Row { spacing: rowPaddingX }` of
`Column { Text label (body, fg); Text caption (caption, secondary) }` + `ToggleSwitch { trackHeight:
Math.round(labelText.font.pixelSize * 1.2); cursorPad: Style.space(3); interactive: false }` + full-row
`MouseArea` (click anywhere, as Toggle.qml does). Stock idiom: power/Panel.qml:857–888.

## 3. States (exact strings; fg = `root.foreground`; secondary = `Qt.darker(fg, 1.3)`)

**Power → hero.** Title `Battery` (`Power` without a battery). Status text: caption bold, secondary.
Every control stays enabled in every power state.
- On battery, above 20 %: `ON BATTERY · <phrase>` — Slurping power / Spending joules / Draining watts / Burning electrons / Sipping juice / Munching reserves (Model.js:582), rotating every 2.8 s as today; LEVEL icons, fg; stat A `Time left` `8 h 52 m`.
- Plugged in, charging: `CHARGING · <phrase>` (Model.js:581; the capture's `INJECTING ELECTRONS` becomes `CHARGING · INJECTING ELECTRONS`); CHARGING icons, fg; stat A `Time to full` `16 min`.
- Plugged in, full: `FULLY CHARGED`, no phrase; icon `󰂅`; stat A `Charge` `Full`.
- Plugged in, held at the charge limit (`Model.chargeThresholdActive`): `HELD AT 80%` when `chargeLimitText` is a number, else `HOLDING CHARGE`; stat A `Charge limit` + chargeLimitText.
- Charging state unknown (UPower state outside Charging / Discharging / FullyCharged / PendingCharge): `STATE UNKNOWN`, no phrase; stat A `Charge` `unknown`.
- Low battery (on battery, fraction ≤ `Model.GAUGE_LOW` = 0.2): `LOW BATTERY`, no phrase; status text, icon and bar fill `Color.urgent`; stat A as on-battery.
- No battery: title `Power`; status = active profile label uppercased (`PERFORMANCE`), else `PLUGGED IN` (existing `heroFallbackStatus`); percent, bar, stats, history and the protection slot hidden.

**Stats.** Label secondary, value fg. Pending (no sample yet) = `…`. Never a bare em dash.
- B `Power draw`: `12.4 W` (`Model.formatWatts`); suffix caption `SoC only` iff drawMethod === "gpu". Tooltip `GPU sensor (SoC only, on AC)` or `Battery gauge (whole system)` (existing labels). Sampler `none` → `not measurable`, tooltip `No sensor reports system power draw on this machine.`. Probe failed with no value → `not measurable`, tooltip `Power draw probe exited N — retrying`.
- C `Battery`: `72 Wh · 34 cycles` (a missing part is dropped; nothing read → `no reading`). D `Health`: `99%` (same rule).

**Charge control** (`hardware.chargeControl`, i.e. a battery is present).
- Probe not back: caption `Battery protection: checking…`.
- Not reported (this machine): one caption line, secondary: `Battery protection: This battery does not report charge control.` (existing string). No toggle — as the brief demands.
- Supported: the existing Toggle (Panel.qml:831–849, behavior unchanged) restyled as `SwitchRow` `Battery protection`; caption = `chargeCapability.description`: `Charges between 75% and 80%.`, `Charging stops at 80%.`, `Stops charging before full to preserve battery life.` or `The firmware limits the charge to preserve battery life (conservation mode).`; checked = `chargeLimitEnabled`; while `chargeBusy`: row `enabled: false`, switch `busy: true`, caption `Applying…`.

**History (`hardware.battery`)** — PowerCore ports the pure `Model.usageChart` and reads the file (§10).
- No file / empty object: the chart is replaced by one secondary line `No history yet — Omarchy's battery service records it hourly.`
- Unreadable (probe exit ≠ 0 with no data, or invalid JSON): `Battery history is unavailable right now — retrying…`; tooltip `usage.json probe exited N`.
- Partial day (1–23 of 24 columns hold a bucket; live now: 4): header `LAST 24 HOURS`; right `since 08:00 · screen on 2 h 36 min · used 44%`; empty columns draw nothing.
- Full 24 hours: right `screen on 3 h 12 min · used 23%`.
- Hovered column: fg @ 0.14 highlight behind it; tooltip above, delay 0: `10:00 – 11:00 used 10%` | `10:00 – 11:00 gained 25%` | `10:00 – 11:00` (no change or no data).
- Colors: level bar fg, opacity 0.9 measured / 0.3 interpolated; charger strip fg @ 0.12 + `Style.selectedStateColor(fg, Color.accent)` fill. Stock draws no screen-on strip (power/Panel.qml:765–786); its two footer pairs (`Screen on`, `Used`) become the one summary line.

**Lid (`hardware.clamshell`), header `WHEN THE LID CLOSES`.**
- Docked (`externalScreen`): first row `SwitchRow` `Keep running when the lid closes`; caption on `The session stays on when the lid closes`, off `The mode below also applies while docked`. Undocked: row hidden (today it is shown disabled with `No external screen: closing the lid locks and follows the system's lid setting.`).
- Probe pending / failed: the existing Text block, unchanged — `Checking the lid configuration…` / `Lid configuration unavailable — the probe hit its 2 s limit; retrying…` / `Lid configuration unavailable — the probe exited N; retrying…`.
- Grid = DESIRED mode; exactly one `selected`; the rest default (fg label, normal border). Row below follows the pick:

| Desired mode | Selected button (tooltip) | Row below the grid | Enabled |
|---|---|---|---|
| smart | `Smart` (`Sleeps, then hibernates after 60 min on battery`) | `Hibernate after [ 1 h ▾]` + `Test hibernate` | all, when `lidHibernationReady` |
| suspend | `Sleep` (`Light sleep only — drains ~1% per hour`) | none | — |
| hibernate | `Hibernate` (`Hibernates immediately on lid close`) | `Test hibernate` only | test, when ready |
| lock | `Lock` (`Locks the screen, stays awake`) | none | — |
| ignore | `Nothing` (`Does nothing when the lid closes`) | none | — |
| system | `System` (`System default — sleeps when the lid closes`) | none | — |

- Not ready (`!lidHibernationReady`): Smart + Hibernate `enabled: false`, `opacity: 0.45`; Test disabled 0.45; note `󰀦` (`Color.urgent`) + ``Smart and Hibernate need a hibernation setup — run `omarchy hibernation setup` to enable them.`` (existing).
- Hibernation test: idle `Test hibernate` (tooltip `Hibernates now — no password needed`); running `Hibernating…` (disabled); passed (exit 0 after resume) `Resumed OK`; failed (exit ≠ 0) `Failed — exit N` in `Color.urgent`, tooltip ``systemctl hibernate failed. If this repeats, run `omarchy hibernation setup`.``; back to idle on next open.
- Pending (desired ≠ applied): strip as approved — L1 bold `Picked Hibernate — not applied yet` / `Picked Smart (30 min) — not applied yet`; L2 caption `Still active: ` + lidModeSummary(applied); button `Apply — sudo password`. It replaces the evidence row and hides the setup note; the 5 s poll clears it.
- Evidence (two halves): `Sleep drain 0.9%/h` | `Hibernate drain 0.1%/h`; once any sleep is logged a second row `Last sleep 3 h 33 min` | `Last hibernate 7 h 12 min` (tooltip `3 h 33 min · 96% → 94%`); a type with no entries reads `not yet`. No history at all → one line: recording on `Sleep drain shows up after the first closed-lid sleep`, off `No sleep data yet — logged once a lid mode is applied`.

**Keyboard backlight.** `kbdAvailable`: 4th plan field `Keyboard light`, options `Model.kbdOptions` (max 3 → `Off` / `Low` / `Medium` / `Full`), always enabled. Otherwise 3 fields; cells widen.

**Power plan.** Tabs only when `sources.length > 1`.
- Tab text `(live ? "●" : " ") + " " + label` — labels `On battery` / `Plugged in`; the one-char slot keeps labels from shifting. Edited tab `selected`; the other default. Tooltips: live `In use now`; other `Switch to edit the plan for when you unplug` / `Switch to edit the plan for when you plug in`.
- `planNote` (fixed slot): live plan `in use now — changes apply at once`; other plan `starts when you unplug` / `starts when you plug in`; live plan with lock = Never `auto-lock is Never — sleep after lock is not used`.
- Profiles power-saver / balanced / performance: buttons `Eco` / `Balanced` / `Performance` with their existing icons, all enabled; the applied one `selected` (bold + selected fill + selected-state color). Click = `setProfile(src, value)`: applies at once for the live plan, only persists for the other (existing behavior).
- Fields `Screensaver`, `Auto-lock` (today `Lock`), `Sleep after lock`, `Keyboard light`; values from `Model.delayLabel` (`2 min`, `1 h`, `Never`). `Auto-lock = Never` → `Sleep after lock` `enabled: false`, `opacity: 0.45`, value `Never`.

**Any read, probe pending or failed:** pending → `…`; failed with an older sample → keep it, tooltip `Last good reading; probe exited N — retrying`; failed with nothing → words (`no reading`, `not measurable`, the history and lid notices). Exit codes keep riding `status().probe.panel`.

**Copy, today → after** (today = live capture strings):

| Today | After |
|---|---|
| `INJECTING ELECTRONS` | `CHARGING · INJECTING ELECTRONS` |
| `Power draw` `—` | `not measurable`, or a number like `12.4 W` |
| `Battery size` `72Wh`, `Charge cycles` `34` | `Battery` `72 Wh · 34 cycles`, `Health` `99%` |
| `No sleep drain recorded yet` | `No sleep data yet — logged once a lid mode is applied` |
| `LID CLOSE · UNDOCKED` | `WHEN THE LID CLOSES` |
| `Lock` (timer); `Keyboard backlight` (docs/panel.png) | `Auto-lock`; `Keyboard light` |

## 4. Typography · spacing · radius

| Element | Role |
|---|---|
| Hero icon / percent / title / status | `Style.font.display` / `.displayLarge` bold / `.title` bold / `.caption` bold, uppercase (unchanged) |
| Section headers, plan-field labels, pending L1 | `Style.font.caption` bold (`PanelSectionHeader`) / `.caption` bold / `.body` bold |
| Stat pairs, evidence, chart summary, buttons, tabs, test button | `Style.font.bodySmall` (Button/Dropdown default via `fontSize`) |
| Header-right notes, protection line, switch captions, pending L2, `SoC only` | `Style.font.caption`, secondary |

Spacing (all `Style.spacing.*` through `Style.space()`): main Column `panelGap`; section rows `rowGap`; history rows `Style.space(10)`; grid, tabs and field gaps `md`; halves `(width − huge)/2`; label→value `labelGap`; tabs `controlHeight` tall; grid cells `(width − 2·md)/3`; field cells `(width − (n−1)·md)/n`; switch↔text `rowPaddingX`. Radius: `Style.cornerRadius` (reads 0 on this machine — the capture's switch knob is square and the card's bottom border runs the full width); bar pill `height/2`; chart bars 1. Height: default ≈ 620 px (≈ 570 here); worst realistic ≈ 810 px (charge row + docked + Smart + full evidence + pending strip); cap ≈ 860 px. No Flickable.

## 5. Color

- fg = `bar.foreground`; secondary text = `Qt.darker(fg, 1.3)` for every label, note and caption — replaces today's `opacity: 0.6/0.7`. Measured on the current theme: 4.9:1 vs 3.8:1 (0.6) and 8.1:1 (fg); the same secondary gray gives 6.8:1 on the default palette (WCAG 1.4.3 AA, small text).
- Selected segment: `selected: true` → `Style.selectedFillFor(fg, Color.accent)` + `Style.selectedStateColor(fg, accent)` label + bold (Button.qml:126, 187, 211).
- Urgent (semantic, never accent-derived — a theme may set accent = urgent): low-battery status/icon/bar fill, `󰀦` setup glyph, failed test label. Bar fill otherwise fg.
- Pending strip: `Style.selectedFillFor(fg, Color.accent)` + `Style.normalBorderFor(fg, Color.accent)`, Apply label `Color.accent` (unchanged).
- Chart: fg bars; charger fill `Style.selectedStateColor(fg, Color.accent)`; tracks/highlight `Qt.rgba(fg.r, fg.g, fg.b, 0.12 | 0.14)` (stock).
- Disabled: `opacity: 0.45` + `enabled: false` + a visible reason. No hex anywhere.

## 6. Motion (Behavior / PropertyAnimation only; durations through `Style.duration()`)

- Charge bar: keep `Behavior on width` (320 ms OutCubic); DELETE the opacity pulse (Panel.qml:760–776).
- Phrase swap: existing `phraseSwap` (180 ms out, 260 ms in) animates only the phrase Text; the state word is a sibling Text and never blinks.
- `Behavior on color` 200 ms on heroStatus, heroIcon, barFill. Pending strip opacity 160 ms OutQuad; height snaps.
- Tab switch swaps the plan instantly. Kit Button/Dropdown/ToggleSwitch animations (100–120 ms) unchanged.

## 7. Keyboard cursor (extends moveCursor / activateCursor)

Rows top → bottom: charge switch · clamshell switch (docked only) · lid grid (6 cells, one logical row) · hibernate row (2 cells in Smart, 1 in Hibernate) · apply (only while pending) · plan tabs (2, if two sources) · profile (n) · fields (3–4). First arrow press lands on the live plan's profile row (unchanged). Enter on a tab switches `planPick`; on a field opens its popup; the key catcher stays `blocked` while any popup is open. Escape closes.

## 8. Click budget (panel already open)

| Task | Today | After |
|---|---|---|
| Switch power profile, active source | 1 (if on screen) | 1 |
| Change a timer (screensaver / lock / sleep-after-lock), active source | 2 when the row is on screen; nothing scrolls — at base 12 the last rows are cut | 2 |
| Edit the other source's plan | 2 (both stacked, when on screen) | 3 (one tab first) |
| Change what closing the lid does | 1, then `Apply — sudo password` | 1, then Apply (unchanged) |
| See the last 24 hours | not available | 0 |
| Change keyboard backlight, active source | 2 (row absent in the capture) | 2 |
| Test hibernate | 1, no result shown | 1, result on the button |
| Know which plan is live and what a change does | read `PLUGGED IN  ·  NOW` | 0 — `●` tab + `in use now — changes apply at once` |
| Compare both plans at a glance | 0 | 1 tab per look — the one regression |

Net: every target row of the brief is met; nothing in the active plan costs more than 2 clicks; only cross-source editing pays +1.

## 9. Rationale

- **One plan at a time, source tabs** — Hick's law (half the controls on screen) + NN/g progressive disclosure; `●` keeps the live source explicit (WCAG 1.4.1, not color alone).
- **State word before the phrase (`CHARGING · …`)** — NN/g match between the system and the real world: the verb survives the joke.
- **Charge bar no longer pulses** — WCAG 2.2.2 + legibility: the capture shows the fill at ≈ 0.6 opacity reading as empty. Static truth, not telemetry.
- **Adjacent label-value pairs, one secondary gray** — Gestalt proximity; WCAG 1.4.3 (contrast measured above).
- **`selected` on every segment** — WCAG 1.4.1 non-color cue for the chosen option.
- **Lid: header says when; mode sentences move to tooltips and the pending strip; Smart/hibernate row is conditional; clamshell switch only while docked** — NN/g aesthetic/minimal design; a control that cannot act here is not shown.
- **Chart under the stats, stock geometry verbatim** — Gestalt proximity (read-outs together), 0 clicks, parity with the stock panel.
- **Keyboard light as a fourth timer field; timers in one row** — Fitts's law (one row, same targets) and −100 px.
- **Test outcome on the button** — NN/g visibility of system status, no layout shift.
- **Fixed slots** (planNote, protection slot, evidence row; strip takes the evidence slot) — layout stability; the card only grows at its bottom edge. Evidence grows only when the first sleep of a type is logged.

## 10. Implementation guards

- Keep every id/function the tests pin: `id: lidProc`, `id: lidApplyProc`, `function refreshLidState()`, `updateEntryInline`, `settingsView.lidMode ===`, the `// probe-died state` Text block, `lidPollTimer` (5000 ms, `!root.lidState`), `status.probe.panel = {` … `lidExit: root.lidExit`. IPC verbs unchanged. New UI state (`planPick`, `usage`, `hibernateTestExit`, `chargeProbed`) is in-memory; declare new var properties before any handler that reads them (reload.test.mjs).
- Test pin to move: tests/model.test.js:378 `"LID CLOSE · UNDOCKED"` → `"WHEN THE LID CLOSES"`.
- History read: `usagePath` built like `powerProfilesStateDir` (Service.qml:33) + `/battery/usage.json`; `Process { id: usageProc; command: Probe.wrap(Probe.DEADLINE_MS.usage, ["cat", root.usagePath]); onExited: function (code) { root.noteProbeExit("usage", code) } }` with `Probe.DEADLINE_MS.usage = 2000`, a `usageExit` branch in `noteProbeExit` ahead of its final `else`, and `status().probe.panel.usageExit`; runs on open and every 60 s while open. Add it to the "real probes" plan in tests/deadline.test.mjs and `usagePath` to its `qmlContext.root`.
- New pure `Model.js` functions, each pinned in tests/model.test.js: `parseUsage(raw)`, `usageChart(hours, nowSeconds)` (ported from power/Model.js:187–246), `historyState(chart, exitCode)` → full / partial / none / unavailable, `usageDuration(seconds)`, `usageHourText(column, formatTime)`, `heroStatusText(stateWord, phrase)`, `powerStateKind(...)`, `planFields(kbdAvailable)`, `planNote(...)`, `hibernateTestLabel(running, exitCode)`, `clamshellCaption(checked)`, `drawUnavailableNote()`.
- V4 only: `var`, string concat, fixed-key object literals; `required property` in Repeater delegates; unique ids (`grep -n "id: " Panel.qml`).
- Supersedes lid-ux-spec.md on four points: header text; the always-on hero sentence (now tooltips + pending strip); the 2×2 InfoPair grid (now adjacent pairs, the % drop lives in the tooltip); the clamshell toggle above the section (now inside it, docked only).
