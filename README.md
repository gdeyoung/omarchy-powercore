# PowerCore (gdeyoung.powercore)

A battery and power bar widget for [Omarchy](https://omarchy.org/) that
replaces the stock `omarchy.power` widget: per-source power strategy, battery
protection, clamshell lid control, per-source keyboard backlight, live
power draw in watts, and a 24-hour battery history — one icon, one panel.

![preview](preview.png)

**The panel** — hero (state word + percentage), level bar, battery stats and
live draw, the last 24 hours, protection, lid close behavior, and one power
plan with `On battery` / `Plugged in` tabs:

![panel](docs/panel.png)

**The bar widget** — icon + `100%` + live watts, far right; right-click
![bar widget — icon, percentage, live watts](docs/bar.png)

```
Per power source (plugged in / on battery), independently:
  power profile    power-saver · balanced · performance (powerprofilesctl)
  screensaver      seconds, or never
  lock             seconds, or never
  sleep            seconds after the lock fired, or never
  keyboard backlight  off/low/… per source, re-applied on plug events

Plus, always:
  battery protection   UPower EnableChargeThreshold toggle (polkit, no root)
  clamshell            keep running with the lid closed on an external screen
  lid close behavior   Smart (sleep, then hibernate after a delay on battery),
                       sleep, hibernate, lock, nothing, or system default —
                       plus an optional log (sleep logging, off until you
                       turn it on) of what each closed lid cost in battery
  24-hour history      level, charger and screen-on per hour, from the file
                       Omarchy's own battery service writes (usage.json)
  live power draw      watts on the bar, from the battery gauge (true
                       whole-system draw on battery) or the GPU sensor on AC
  suspend scheduling   through the user systemd manager — a Quickshell
                       restart between click and sleep cannot cancel it;
                       profile switches, battery protection and suspend
                       confirm with the Omarchy OSD
  bar-wide gauge       optional battery fill painted across the whole bar
```

## Why

Four community plugins each do one slice of this well. PowerCore is the
union, built for a laptop whose hardware has no ambient light sensor and a
4-step keyboard LED — so the keyboard backlight is per-power-source instead
of ALS-driven, and power draw leads with the battery gauge because that is
the only true whole-system measurement a laptop has.

Credits and sources, all MIT:

- **leakz.betterpower** — the base. Policy-engine architecture (headless
  service owns every side effect, pure Model.js for logic, panel only reads
  state), per-source strategy, UPower charge-threshold handling, clamshell
  inhibitor, bar-wide gauge. <https://github.com/leakim34/omarchy-betterpower>
- **valleytheknight.powerplan** — lid-close action handling reference.
  <https://github.com/ValleytheKnight/omarchy-powerplan-widget>
- **daferia.lid-sleep** — the lid close mechanism, vendored into
  `lidsleep.sh` from commit `64eadcd` (2026-10-22): logind/sleep drop-ins
  for `suspend-then-hibernate` with a battery-only hibernate delay, plus a
  system-sleep hook that logs battery % around every sleep. Adapted:
  PowerCore's session inhibit lock keeps owning docked behavior (no
  `HandleLidSwitchDocked` writes), a `system` mode restores platform
  defaults, zram-only swap reads as hibernation-not-ready, and the
  sleep-logging hook is opt-in. Upstream copyright and MIT notice:
  `THIRD_PARTY_NOTICES.md`.
  <https://github.com/Daferia/omarchy-lid-sleep>
- **Omarchy's stock power panel** — the 24-hour history chart
  (`usageChart`, merged from Omarchy 4.6); notice in
  `THIRD_PARTY_NOTICES.md`. <https://github.com/omacom/omarchy>
- **floscom.kbd-backlight** — keyboard backlight service pattern
  (brightnessctl via logind, ramping, single-writer LED discipline).
  <https://github.com/floscom/omarchy-kbd-backlight>
- **io.github.kevzakaria.energy-meter** — power sampling honesty (label what
  is measured vs estimated). <https://github.com/kevzakaria/omarchy-energy-meter>

## Install

```
omarchy plugin add https://github.com/gdeyoung/omarchy-powercore.git --enable --yes
omarchy plugin disable omarchy.power   # retire the stock widget — see below
```

That is the standard Omarchy path and the only one: `omarchy plugin add`
clones the repo, runs `omarchy plugin validate` on the checkout before
anything moves, puts it under `~/.config/omarchy/plugins/gdeyoung.powercore/`,
then enables it and places the widget in the bar's right section (the
manifest's `defaultSection`; `--yes` skips the placement prompt —
`omarchy bar put gdeyoung.powercore --section left` moves it afterwards).
Earlier versions shipped an `install.sh` that copied files straight into
the live plugin directory with no pre-flight; it is gone.

**Retiring the stock widget is a separate step.** PowerCore replaces
`omarchy.power`, but `omarchy plugin add` does not touch it:
`omarchy-plugin-add` and `omarchy-plugin-enable` only add, enable and place
*this* plugin (`PluginRegistry.setEnabled` never disables another widget),
and `omarchy bar` has no `remove` subcommand. Without the second line both
widgets sit in the bar. It is reversible: `omarchy plugin enable
omarchy.power` puts the stock widget back.

Root-free by default: everything above runs inside the shell process with
user privileges — profiles via `omarchy-powerprofiles-set`, charge limit
via UPower D-Bus (polkit allows the active session), keyboard backlight via
`brightnessctl` (logind fallback), the 24-hour history from the file
Omarchy's own battery service writes, lid via a logind inhibitor held by a
child process that dies with the shell.

### What the plugin runs

| What | Command | Privilege | Writes |
|---|---|---|---|
| Power profile | `omarchy-powerprofiles-list`, `omarchy-powerprofiles-set` | user | `~/.local/state/omarchy/powerprofiles/<source>` |
| Battery stats | `omarchy-battery-status --shell` | user | nothing (reads) |
| 24-hour history | `cat ~/.local/state/omarchy/battery/usage.json` | user | nothing (reads) |
| Live power draw | `powerdraw.sh` (battery gauge, else GPU sensor) | user | nothing (reads) |
| Charge limit | `upower` / `busctl` (UPower D-Bus) | user (polkit, active session) | the firmware threshold window |
| Keyboard backlight | `brightnessctl` (logind fallback) | user | the LED brightness |
| Idle timings | `omarchy-toggle-idle` | user | Omarchy's own idle settings |
| Clamshell keep-running | `systemd-inhibit --what=handle-lid-switch` | user | nothing (holds a logind inhibitor while the shell lives) |
| Lid state | `lidsleep.sh json` | user | nothing (reads) |
| Test hibernate | `systemctl hibernate` | user (logind allows the active session) | nothing — it hibernates |
| Apply a lid mode | `lidsleep.sh set <mode> [MINUTES]`, `lidsleep.sh delay MINUTES` | **root, in the floating terminal** | `/etc/systemd/logind.conf.d/30-powercore-lid.conf`; Smart also `/etc/systemd/sleep.conf.d/30-powercore-lid.conf`; then `systemctl kill -s HUP systemd-logind` |
| Sleep logging (opt-in) | `lidsleep.sh logging on` / `logging off` | **root, in the floating terminal** | `on`: `/usr/lib/systemd/system-sleep/powercore-lid-log` and the choice marker `/var/lib/powercore-lid/logging`; the hook appends to `/var/lib/powercore-lid/history`. `off`: the hook and the marker go, the history stays |
| Uninstall cleanup | `lidsleep.sh remove` | **root, in the floating terminal** | deletes both drop-ins, the hook and `/var/lib/powercore-lid/` (marker + history) |

The lid-close modes are the one exception, and only when you apply one:
applying writes the systemd drop-ins above. That needs root, so PowerCore
opens a floating terminal and asks for the sudo password there — nothing
runs as root silently. `lidsleep.sh` (shipped in the plugin dir) is the whole
mechanism: `json`/`status` read state without root; `set`/`delay`/`remove`
write the drop-ins via the elevated terminal; `system` mode deletes the
drop-ins and restores platform defaults. `Test hibernate` runs
`systemctl hibernate` — logind allows it for the active session, no
password. The plugin runs nothing else as root and installs no daemon,
unit, or udev rule.

**Sleep logging is a choice, not a side effect.** The root hook that logs
battery % around each sleep is installed only when you turn it on
(`Sleep logging` in the panel, or `lidsleep.sh logging on`). Applying a lid
mode never installs it: a hook left behind by v0.5.x is removed the next
time a mode is applied, and the panel says whether logging is on, off, or
was installed by an earlier version.

Removal: run the cleanup **first**, while `lidsleep.sh` is still installed —
it is the only thing that removes what the plugin wrote as root:

```
~/.config/omarchy/plugins/gdeyoung.powercore/lidsleep.sh remove   # sudo: both drop-ins, the hook, /var/lib/powercore-lid
omarchy plugin disable gdeyoung.powercore && omarchy plugin remove gdeyoung.powercore
omarchy plugin enable omarchy.power   # put the stock widget back
```

`lidsleep.sh remove` deletes exactly what this plugin wrote as root: the
logind drop-in, the sleep drop-in, the sleep-logging hook, the
logging-choice marker and the sleep history. It uses the same `sudo` path as
the rest of the CLI — no new privilege surface. Before removing, set every
"never" idle timing back to a real interval — the idle settings live in
Omarchy's shell config and stay where the plugin left them.

## Bar interactions

- **Left click** — open the panel
- **Right click** — cycle the extra label: nothing → percentage → watts → both
- **Middle click** — cycle the keyboard backlight through its steps
- Tooltip names the current power source

## Panel

Hero (state word first, then the rotating phrase, then the percentage) →
level bar (no pulse) → stats as adjacent label · value pairs: time left /
time to full / charge limit, power draw (`12.4 W` or `not measurable`),
battery (`72 Wh · 34 cycles`), health → **LAST 24 HOURS** (24 columns, the
charger strip, a hover tooltip) → battery protection → **WHEN THE LID
CLOSES** (applied-mode sentence, six modes, Smart's hibernate delay,
`Test hibernate` with its outcome, the sleep-logging switch) → **POWER PLAN**
with `On battery` / `Plugged in` tabs: profile buttons, screensaver / lock /
sleep dropdowns, keyboard backlight dropdown. Selected segments use the
kit's `selected` button state; secondary labels are dimmed with
`Qt.darker(fg, 1.3)` instead of opacity. Full keyboard navigation like the
stock panel.

## Lid close behavior

This laptop is s2idle-only — a closed lid light-sleeps and drains ~1% per
hour. Smart mode does what Windows does: sleep for instant wake, then
hibernate to disk after the delay (battery only; on AC it stays in light
sleep). Changing the mode writes systemd drop-ins, which needs root —
PowerCore opens a floating terminal for the password, applies, and
re-reads the real state (`lidsleep.sh json`); the panel always shows the
applied truth, and a pending badge while desired ≠ applied. Hibernation
must be set up first (`omarchy hibernation setup`); the panel gates Smart
and Hibernate until it is. Sleep logging is opt-in: turn it on in the panel
and the panel can show what a closed lid actually cost — average %/hour for
light sleep vs hibernate. The logger is a root hook, so it asks for the
password in the floating terminal like the lid modes do; turning it off (or
applying a lid mode while it is off) removes it again.

The panel probes `lidsleep.sh` directly rather than going through a
service facade: replacement bars (like ultrawide-bar) deliberately serve
third-party widgets a service-less shell facade, so the lid section — and
the settings write, via the bar entry API — is fully panel-autonomous and
works under any bar.

## Power draw, honestly

On battery the draw is the battery gauge's V×I — everything the machine
draws flows through it, so it is the whole system, charger excluded. On AC
the battery gauge reads ~0, so the widget falls back to the amdgpu package
power sensor, which covers only the SoC: the bar shows the number and the
panel says "GPU sensor (SoC only, on AC)". RAPL is root-gated on this
machine (CVE-2020-8694) and deliberately not pried open for a widget.

## Battery protection on ASUS

The firmware fixes the threshold window (75–80% here); UPower exposes only
`EnableChargeThreshold` — there is no writable numeric threshold API — so
the control is a toggle and the panel shows the window the firmware will
apply. ThinkPad/Framework machines with sysfs `charge_control_end_threshold`
get the same toggle through UPower's threshold mode.

## Roadmap (research-grounded)

v0.1.0 was scoped against what the community actually asks for, not guesswork.
Ranked ask inventory from Omarchy GitHub issues/discussions, r/omarchy, and
the reference plugins' lineages (Sep 2026):

Covered by v0.1.0 — the top four asks, which no single plugin served together:

1. **Charge limit / protection toggle** — the single most-recurring ask since
   Aug 2025 ([#627](https://github.com/omacom/omarchy/discussions/627),
   [#4474](https://github.com/omacom/omarchy/discussions/4474),
   [#10431](https://github.com/omacom/omarchy/discussions/10431));
   patcastle.power forked the stock widget *just* to add it.
2. **Per-source strategy** — profile + idle timings split by AC/battery
   ([#933](https://github.com/omacom/omarchy/discussions/933), 17 votes;
   auto profile switching shipped in Omarchy v3.4.0; idle split still open).
3. **Lid/clamshell control** — the second-biggest complaint cluster
   ([#1556](https://github.com/basecamp/omarchy/issues/1556),
   [#3871](https://github.com/basecamp/omarchy/discussions/3871), 45 votes).
4. **Live watts on the bar** — the efficiency-literate ask; Waybar's `{power}`
   precedent ([#2963](https://github.com/Alexays/Waybar/issues/2963)).

v2 candidates, in demand order (community evidence in parentheses):

- **Charge-guidance notifications** — plug at 10/30%, unplug at 80% (r/omarchy
  hand-rolled dotfiles; Waybar `states/events` is the feature floor).
- **Battery health readout** — capacity/wear %, cycle count (batctl got a
  97-upvote r/omarchy thread; omarchy-power-manager headlines it).
- **Low-battery warning hardening** — stock bug #8813 (critical toast never
  expires / replays after reboot) has 4 conflicting PRs; the first-party
  battery service coexists, so a hardened re-implementation is safe.
- **Time-remaining smoothing** — EMA over the gauge instead of UPower's raw
  jump (chronic distro-wide complaint, no Omarchy tool serves it).
- **Usage history / cost trends** — the 24-hour view shipped in v0.6.0;
  day/week/month (Omabat, 36 upvotes; energy-meter already proves the
  RAPL+amdgpu path) is still open.
- **Per-source lid actions** — powerplan's full matrix (suspend/ignore/lock/
  shutdown per source) instead of the single clamshell toggle.
- **Dual battery** — BAT0+BAT1 display ([#7067](https://github.com/basecamp/omarchy/discussions/7067),
  a waybar→Quickshell regression).
- **Not planned**: dGPU gating, TLP/tuned shims, RTC suspend-drain floor —
  real asks but wrong scope for a shell plugin (need root helpers; see
  powerplan's signed-package approach for the cost of that road).

Known ecosystem gaps we share: thresholds live in EC firmware and can revert
without boot/resume hooks (batctl ships udev+systemd persistence for this —
UPower's own service survives reboots, which is why PowerCore routes through
it rather than sysfs); and no rootless numeric-threshold path exists anywhere
in the ecosystem yet ([#10431](https://github.com/omacom/omarchy/discussions/10431)
is the open design).

## Changelog

### v0.6.0

Panel (design/merge-4.6-ux-spec.md) — the stock Omarchy 4.6 power-panel
capabilities and the usability redesign, merged:

- **LAST 24 HOURS** — the battery history Omarchy's own service writes
  (`~/.local/state/omarchy/battery/usage.json`), read through a
  deadline-wrapped `cat`: 24 hourly columns, the charger strip, a hover
  tooltip, and honest empty states (no file yet, unreadable, partial day).
- **One POWER PLAN section** with `On battery` / `Plugged in` tabs, instead
  of two stacked per-source blocks; the tab and the selected profile use
  the kit's `selected` button state.
- The hero leads with a state word (`CHARGING`, `ON BATTERY`, …) before the
  rotating phrase, and the charge bar no longer pulses.
- Stats are adjacent label · value pairs with real values — power draw
  `12.4 W` or `not measurable`, battery `72 Wh · 34 cycles`, health.
- The lid section is **WHEN THE LID CLOSES** with conditional rows, and
  `Test hibernate` shows its outcome instead of nothing.
- Secondary labels are dimmed with `Qt.darker(fg, 1.3)` instead of opacity
  grays; the keyboard-backlight row stays.

Marketplace reviews answered:

- **#12627** — `lidsleep.sh`'s `write_root_file` read stdin instead of its
  content argument, so the drop-ins were truncated (or the script hung on
  the terminal) and `set lock` never installed `HandleLidSwitch=lock`. It
  now writes the content it is given.
- **#16196** (Omarchy plugin marketplace review, 2026-12-03) — sleep
  logging is now an explicit choice: applying a lid mode never installs the
  root hook, a hook left by v0.5.x is removed when a mode is applied, and
  the panel reports whether logging is on, off, or was installed by an
  earlier version. `lidsleep.sh remove` deletes every root file the plugin
  writes (both drop-ins, the hook, the choice marker and the history), and
  the README removal steps run it first. The Daferia helper's copyright and
  MIT notice now ship in `THIRD_PARTY_NOTICES.md`.

### v0.5.1

- Bar icon was a speck — `OpticalGlyph` now scales the whole
  `BarIconButton.text` to one icon slot.
- Reload fix: on every plugin reload `Service.qml` threw
  "Value is undefined and could not be converted to an object" in
  `refreshCharge()`, because `onBatteryPresentChanged` fires during
  construction before the `hardware` property exists. `refreshCharge()`
  now returns until it does (`settle()` calls it again); every other
  `on*Changed` handler was audited for the same shape.
- Every one-shot process now runs under a hard deadline
  (`Probe.js`, `timeout -k 1`; marketplace review #16029): a stalled helper
  is TERM'd then KILL'd with its descendants, exits 124/137, the previous
  sample stays, and the probe retries on its next tick. Exit codes and
  deadline hits are in `omarchy-shell gdeyoung.powercore status` under
  `probe`. Deadlines: 2 s for every probe, 3 s for `powerprofiles-list`
  and keyboard-backlight writes, 5–8 s for fire-and-forget actions. The
  logind lid inhibitor, the elevation terminal and `systemctl hibernate`
  stay unwrapped on purpose.
- The panel's lid section no longer shows "Checking the lid
  configuration…" forever after a probe run died; it says the probe hit its
  limit (or its exit code) and retries on the open-poll.
- `install.sh` removed. Install is
  `omarchy plugin add https://github.com/gdeyoung/omarchy-powercore.git --enable --yes`
  plus `omarchy plugin disable omarchy.power` (the add command does not
  retire the stock widget by itself).

## Development

```
node --test tests/        # pure-logic tests (Model.js has no Qt imports)
```

Deploy a local checkout: copy the repo to
`~/.config/omarchy/plugins/gdeyoung.powercore/` and
`omarchy restart shell`. Check the log:
`grep -a powercore $(ls -td /run/user/$UID/quickshell/by-id/* | head -1)/log.qslog`.

## License

MIT. `lidsleep.sh` incorporates code from
[Daferia/omarchy-lid-sleep](https://github.com/Daferia/omarchy-lid-sleep)
(MIT) and the history chart from [Omarchy](https://github.com/omacom/omarchy)
(MIT); their notices are in `THIRD_PARTY_NOTICES.md`.
