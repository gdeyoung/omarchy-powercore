// Pure decisions for gdeyoung.powercore. No Qt imports: this file loads both
// from QML (import "Model.js" as Model) and from node (require) for the tests.
//
// Structure and several helpers adapted from leakz.betterpower (MIT,
// https://github.com/leakim34/omarchy-betterpower) and floscom.kbd-backlight
// (MIT, https://github.com/floscom/omarchy-kbd-backlight). The power-draw
// sampling model follows io.github.kevzakaria.energy-meter (MIT,
// https://github.com/kevzakaria/omarchy-energy-meter) with laptop battery
// gauge as the primary source instead of RAPL.

var SOURCES = ["battery", "ac"]
var PROFILES = ["power-saver", "balanced", "performance"]
var NEVER = 0
var MAX_DELAY = 86400

// Delay presets in seconds. 0 means never.
var DELAY_PRESETS = [60, 120, 300, 600, 900, 1800, 3600, NEVER]

// The idle service arms its monitor with the smaller of the two timings and a
// zero would fire at once, so a disabled step is written as a week and the
// whole cycle is switched off through stay-awake only when nothing fires.
var NEVER_IDLE_SECONDS = 604800

var DEFAULTS = {
  batteryProfile: "power-saver",
  batteryScreensaver: 120,
  batteryLock: 300,
  batterySleep: 600,
  batteryKbdBacklight: 0,
  acProfile: "performance",
  // Plugged in still locks, just lazier than on battery: never-lock on AC is
  // a posture change we refuse to ship as a default.
  acScreensaver: 300,
  acLock: 600,
  acSleep: NEVER,
  acKbdBacklight: 40,
  clamshell: true,
  // Lid close behavior: desired mode + smart-mode hibernate delay.
  // "system" ships the zero-change default (no drop-ins written).
  lidMode: "system",
  hibernateDelayMin: 60,
  barExtra: "percentage",
  barGauge: false,
  wattsRefreshSec: 4
}

// What the bar entry shows besides the icon. Right click cycles through them.
// "both" is the percentage and the live watts together.
var BAR_MODES = ["off", "percentage", "watts", "both"]
var GAUGE_LOW = 0.2

function normalizeBarMode(value, fallback) {
  var s = String(value === undefined || value === null ? "" : value).trim().toLowerCase()
  return BAR_MODES.indexOf(s) >= 0 ? s : fallback
}

function barModeShows(mode) {
  var m = normalizeBarMode(mode, "off")
  return { percentage: m === "percentage" || m === "both", watts: m === "watts" || m === "both" }
}

function nextBarMode(mode, batteryPresent) {
  if (batteryPresent === false) return "off"
  var i = BAR_MODES.indexOf(normalizeBarMode(mode, "off"))
  return BAR_MODES[(i + 1) % BAR_MODES.length]
}

function normalizeBool(value, fallback) {
  if (typeof value === "boolean") return value
  if (typeof value === "number") return value !== 0
  var s = String(value === undefined || value === null ? "" : value).trim().toLowerCase()
  if (s === "on" || s === "true" || s === "1" || s === "yes") return true
  if (s === "off" || s === "false" || s === "0" || s === "no") return false
  return fallback
}

// Geometry and tone of the bar-wide gauge for a battery fraction in [0,1].
// The fill runs from the bar's start edge over `fraction` of its length.
// `low` flags the urgent tone; `alpha` is the fill opacity against the bar
// background, slightly stronger when low so it stays visible.
function gaugeSpec(fraction, charging) {
  var f = Math.max(0, Math.min(1, Number(fraction) || 0))
  var low = !charging && f > 0 && f <= GAUGE_LOW
  return { fraction: f, low: low, alpha: low ? 0.34 : 0.22 }
}

// The plugin's own entry in shell.json: a bar layout item or a plugins[] item
// whose id matches. Settings are the other fields on that entry.
// The plugin's own entry: a bar layout item whose id matches (the settings
// live inline on that entry). Works against both the full shell config
// (first-party injection) and the live-pushed barConfig a third-party
// service actually receives.
function entryFromBarConfig(bar, id) {
  if (!bar || typeof bar !== "object") return null
  var sections = ["left", "center", "right"]
  var layout = bar.layout && typeof bar.layout === "object" ? bar.layout : {}
  for (var s = 0; s < sections.length; s++) {
    var arr = Array.isArray(layout[sections[s]]) ? layout[sections[s]] : []
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === id) return arr[i]
    }
  }
  return null
}

function findEntry(config, id) {
  if (!config || typeof config !== "object") return null
  var direct = entryFromBarConfig(config.bar, id)
  if (direct) return direct
  var plugins = Array.isArray(config.plugins) ? config.plugins : []
  for (var j = 0; j < plugins.length; j++) {
    if (plugins[j] && plugins[j].id === id) return plugins[j]
  }
  return null
}

// Resolve our settings entry from whatever the injected shell API exposes.
// Third-party services receive a scoped API with barConfig only (no
// shellConfig); first-party injection has the whole config.
function entryForShell(shellApi, id) {
  if (!shellApi) return null
  if (shellApi.shellConfig && typeof shellApi.shellConfig === "object") {
    var entry = findEntry(shellApi.shellConfig, id)
    if (entry) return entry
  }
  return entryFromBarConfig(shellApi.barConfig, id)
}

// The idle block of shell.json, read from the file text (the scoped plugin
// API does not expose it). Returns null when the text is not parseable.
function idleFromShellJsonText(text) {
  try {
    var parsed = JSON.parse(String(text || ""))
    if (!parsed || typeof parsed !== "object") return null
    var idle = parsed.idle && typeof parsed.idle === "object" ? parsed.idle : {}
    return { screensaver: idle.screensaver, lock: idle.lock }
  } catch (error) {
    return null
  }
}

function sourceKey(source, field) {
  return source + field.charAt(0).toUpperCase() + field.slice(1)
}

function sourceLabel(source) {
  return source === "battery" ? "On battery" : "Plugged in"
}

// What this machine offers, decided once from UPower's display device, the lid
// probe and the LED probe, so the service, the panel and the bar hide the same
// things. A desktop has one source, no battery hero, no charge control, no
// gauge and no keyboard backlight.
function hardware(batteryPresent, lidPresent, kbdPresent) {
  var battery = !!batteryPresent
  return {
    battery: battery,
    lid: !!lidPresent,
    kbd: !!kbdPresent,
    sources: battery ? SOURCES.slice() : ["ac"],
    chargeControl: battery,
    clamshell: !!lidPresent,
    gauge: battery,
    draw: true
  }
}

// Output of `ls /proc/acpi/button/lid`: one entry per lid switch, empty when
// the machine has none.
function parseLidProbe(raw) {
  return String(raw || "").trim().length > 0
}

function normalizeDelay(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback
  var n = Number(value)
  if (!isFinite(n) || n < 0) return fallback
  return Math.min(MAX_DELAY, Math.floor(n))
}

function normalizeProfile(value, fallback, available) {
  var list = Array.isArray(available) && available.length > 0 ? available : PROFILES
  var v = String(value === undefined || value === null ? "" : value)
  if (list.indexOf(v) !== -1) return v
  if (list.indexOf(fallback) !== -1) return fallback
  return list.indexOf("balanced") !== -1 ? "balanced" : list[0]
}

// Keyboard backlight percent for a source: whole percent, 0-100.
function normalizeKbdPercent(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback
  var n = Number(value)
  if (!isFinite(n) || n < 0) return fallback
  return Math.min(100, Math.floor(n))
}

// Watts refresh: seconds between draw samples.
function normalizeWattsRefresh(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback
  var n = Number(value)
  if (!isFinite(n) || n < 2) return fallback
  return Math.min(60, Math.floor(n))
}

// Every setting the plugin reads, coerced to a valid value. `available` is the
// profile list reported by omarchy-powerprofiles-list, or empty when unknown.
function normalizeSettings(raw, available) {
  var s = raw && typeof raw === "object" ? raw : {}
  var out = {}
  for (var i = 0; i < SOURCES.length; i++) {
    var src = SOURCES[i]
    var p = sourceKey(src, "profile")
    out[p] = normalizeProfile(s[p], DEFAULTS[p], available)
    var fields = ["screensaver", "lock", "sleep", "kbdBacklight"]
    for (var j = 0; j < fields.length; j++) {
      var k = sourceKey(src, fields[j])
      if (fields[j] === "kbdBacklight")
        out[k] = normalizeKbdPercent(s[k], DEFAULTS[k])
      else
        out[k] = normalizeDelay(s[k], DEFAULTS[k])
    }
  }
  out.clamshell = normalizeBool(s.clamshell, DEFAULTS.clamshell)
  out.lidMode = normalizeLidMode(s.lidMode, DEFAULTS.lidMode)
  out.hibernateDelayMin = normalizeLidDelay(s.hibernateDelayMin, DEFAULTS.hibernateDelayMin)
  // Legacy betterpower `showPercentage: true` reads as the percentage mode;
  // its `barMode` values (off/percentage/gauge/both) map onto our split
  // barExtra + barGauge pair.
  var legacyMode = String(s.barMode === undefined || s.barMode === null ? "" : s.barMode).trim().toLowerCase()
  var legacy = normalizeBool(s.showPercentage, false) ? "percentage" : DEFAULTS.barExtra
  if (legacyMode === "percentage" || legacyMode === "both") legacy = "percentage"
  out.barExtra = normalizeBarMode(s.barExtra, legacy)
  var legacyGauge = legacyMode === "gauge" || legacyMode === "both"
  out.barGauge = normalizeBool(s.barGauge, legacyGauge ? true : DEFAULTS.barGauge)
  out.wattsRefreshSec = normalizeWattsRefresh(s.wattsRefreshSec, DEFAULTS.wattsRefreshSec)
  return out
}

// The strategy the service must apply for one source.
function strategyFor(source, settings) {
  var s = normalizeSettings(settings)
  var lock = s[sourceKey(source, "lock")]
  return {
    source: source,
    profile: s[sourceKey(source, "profile")],
    screensaver: s[sourceKey(source, "screensaver")],
    lock: lock,
    // Sleep is armed only after the lock fired, so never-lock implies never-sleep.
    sleep: lock === NEVER ? NEVER : s[sourceKey(source, "sleep")],
    kbdBacklight: s[sourceKey(source, "kbdBacklight")],
    stayAwake: lock === NEVER && s[sourceKey(source, "screensaver")] === NEVER
  }
}

// What the service writes for one strategy: the idle keys of shell.json and
// whether the idle cycle must be disabled altogether.
function idleConfigFor(strategy) {
  var screensaver = strategy.screensaver === NEVER ? NEVER_IDLE_SECONDS : strategy.screensaver
  var lock = strategy.lock === NEVER ? NEVER_IDLE_SECONDS : strategy.lock
  return { screensaver: screensaver, lock: lock, stayAwake: !!strategy.stayAwake }
}

function sameIdleConfig(a, b) {
  if (!a || !b) return false
  return a.screensaver === b.screensaver && a.lock === b.lock && a.stayAwake === b.stayAwake
}

// UPower's ChargeThresholdSettingsSupported bitmask.
var CHARGE_START = 1
var CHARGE_END = 2
var CHARGE_FIRMWARE = 4

// Output of the charge probe script: "key\tvalue" lines from busctl.
function parseChargeState(raw) {
  var out = { supported: false, settings: 0, enabled: false, start: 0, end: 0 }
  var lines = String(raw || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var parts = lines[i].split("\t")
    var key = String(parts[0] || "").trim()
    var value = String(parts[1] || "").trim()
    if (key === "supported") out.supported = value === "true"
    else if (key === "settings") out.settings = Number(value) || 0
    else if (key === "enabled") out.enabled = value === "true"
    else if (key === "start") out.start = Number(value) || 0
    else if (key === "end") out.end = Number(value) || 0
  }
  return out
}

// What the panel shows for a charge state: whether the control exists and how
// to describe what enabling it does on this hardware.
function chargeCapability(state) {
  var s = state || {}
  var mask = Number(s.settings) || 0
  var firmware = (mask & CHARGE_FIRMWARE) !== 0
  var end = (mask & CHARGE_END) !== 0
  var start = (mask & CHARGE_START) !== 0
  if (!s.supported || (!firmware && !end)) {
    return { available: false, mode: "none", description: "This battery does not report charge control." }
  }
  if (end) {
    var range = s.enabled && Number(s.end) > 0
      ? (start && Number(s.start) > 0 ? "Charges between " + s.start + "% and " + s.end + "%." : "Charging stops at " + s.end + "%.")
      : "Stops charging before full to preserve battery life."
    return { available: true, mode: "threshold", description: range }
  }
  return {
    available: true,
    mode: "firmware",
    description: "The firmware limits the charge to preserve battery life (conservation mode)."
  }
}

// Internal panels are eDP, LVDS or DSI connectors; anything else is external.
function isExternalScreen(name) {
  return !/^(eDP|LVDS|DSI)-/i.test(String(name || ""))
}

function hasExternalScreen(names) {
  var list = Array.isArray(names) ? names : []
  for (var i = 0; i < list.length; i++) {
    if (isExternalScreen(list[i])) return true
  }
  return false
}

// Whether the lid inhibitor must be held, and the sentence the panel shows.
function lidBehavior(clamshell, external, lid) {
  if (lid === false) {
    return { inhibit: false, description: "This machine has no lid." }
  }
  if (!external) {
    return { inhibit: false, description: "No external screen: closing the lid locks and follows the system's lid setting." }
  }
  if (clamshell) {
    return { inhibit: true, description: "Closing the lid keeps the session running on the external screen." }
  }
  return { inhibit: false, description: "Closing the lid follows the system's lid setting." }
}

// ---- Lid close behavior -----------------------------------------------------
// Mechanism vendored from Daferia/omarchy-lid-sleep (MIT, commit 64eadcd,
// 2026-10-22): logind/sleep drop-ins written by lidsleep.sh (needs root,
// spawned in a floating terminal), plus a system-sleep hook that logs
// battery % around every sleep.
//
// Two truths: the DESIRED mode lives in settings (shell.json, no root);
// the APPLIED mode is what the systemd drop-ins actually say (lidsleep.sh
// json). They diverge until the user elevates — the panel shows both.

var LID_MODES = [
  { value: "smart", label: "Smart", icon: "󰔛" },
  { value: "suspend", label: "Sleep", icon: "󰒲" },
  { value: "hibernate", label: "Hibernate", icon: "󰶘" },
  { value: "lock", label: "Lock", icon: "󰌋" },
  { value: "ignore", label: "Nothing", icon: "󰜺" },
  { value: "system", label: "System", icon: "󰒏" }
]

var LID_DELAYS = [15, 30, 60, 120, 180]

function normalizeLidMode(value, fallback) {
  var s = String(value === undefined || value === null ? "" : value).trim().toLowerCase()
  for (var i = 0; i < LID_MODES.length; i++)
    if (LID_MODES[i].value === s)
      return s
  return fallback
}

function normalizeLidDelay(value, fallback) {
  var n = Math.round(Number(value))
  if (!isFinite(n))
    return fallback
  return LID_DELAYS.indexOf(n) >= 0 ? n : fallback
}

function lidModeLabel(mode) {
  var m = normalizeLidMode(mode, "system")
  for (var i = 0; i < LID_MODES.length; i++)
    if (LID_MODES[i].value === m)
      return LID_MODES[i].label
  return "System"
}

// One-sentence readout of an applied (or desired) lid mode.
function lidModeSummary(mode, delayMin) {
  var d = normalizeLidDelay(delayMin, 60)
  if (mode === "smart") return "Sleeps, then hibernates after " + d + " min on battery"
  if (mode === "suspend") return "Light sleep only — drains ~1% per hour"
  if (mode === "hibernate") return "Hibernates immediately on lid close"
  if (mode === "lock") return "Locks the screen, stays awake"
  if (mode === "ignore") return "Does nothing when the lid closes"
  return "System default — sleeps when the lid closes"
}

// Parse `lidsleep.sh json` defensively; null on malformed input so the
// panel can show an honest "unknown" instead of garbage.
function parseLidState(jsonText) {
  var o = null
  try {
    o = JSON.parse(String(jsonText))
  } catch (e) {
    return null
  }
  if (!o || typeof o !== "object")
    return null
  var hist = []
  if (Array.isArray(o.history)) {
    for (var i = 0; i < o.history.length; i++) {
      var h = o.history[i]
      if (!h || typeof h !== "object")
        continue
      var mins = Number(h.minutes)
      var from = Number(h.from)
      var to = Number(h.to)
      if (!isFinite(mins) || !isFinite(from) || !isFinite(to))
        continue
      hist.push({
        start: Number(h.start) || 0,
        minutes: mins,
        type: h.type === "hibernate" ? "hibernate" : "suspend",
        from: from,
        to: to
      })
    }
  }
  var delay = Number(o.delayMin)
  return {
    mode: normalizeLidMode(o.mode, "system"),
    delayMin: isFinite(delay) ? Math.round(delay) : 0,
    hibernationReady: !!(o.hibernationReady || o.hibernateReady),
    recording: !!o.recording,
    // "on" = chosen and installed, "legacy" = installed by an earlier
    // version without a choice, "off" = no hook.
    logging: o.logging === "on" || o.logging === "legacy" ? o.logging : "off",
    history: hist
  }
}

// Desired (settings) vs applied (drop-in state): does an elevated apply remain?
function lidPending(desiredMode, desiredDelay, state) {
  if (!state)
    return false
  var want = normalizeLidMode(desiredMode, "system")
  if (want !== state.mode)
    return true
  if (want === "smart" && normalizeLidDelay(desiredDelay, 60) !== state.delayMin)
    return true
  return false
}

// Average drain (%/hour) per sleep type plus the most recent sleep.
function drainSummary(history) {
  var out = { suspend: null, hibernate: null, last: null }
  var list = Array.isArray(history) ? history : []
  var counts = { suspend: 0, hibernate: 0 }
  var sums = { suspend: 0, hibernate: 0 }
  for (var i = 0; i < list.length; i++) {
    var h = list[i]
    var type = h.type === "hibernate" ? "hibernate" : "suspend"
    if (h.minutes > 0) {
      counts[type]++
      sums[type] += (h.from - h.to) / (h.minutes / 60)
    }
  }
  if (counts.suspend > 0)
    out.suspend = { count: counts.suspend, perHour: sums.suspend / counts.suspend }
  if (counts.hibernate > 0)
    out.hibernate = { count: counts.hibernate, perHour: sums.hibernate / counts.hibernate }
  if (list.length > 0)
    out.last = list[list.length - 1]
  return out
}

// "0.9%/h" — one decimal, clamped at zero; em dash when unknown.
function drainLabel(perHour) {
  var v = Number(perHour)
  if (!isFinite(v) || v < 0)
    return "—"
  return v.toFixed(1) + "%/h"
}

// Delay options for the Smart-mode dropdown: {value,label} objects so the
// Dropdown never re-parses strings.
function lidDelayOptions() {
  var out = []
  for (var i = 0; i < LID_DELAYS.length; i++) {
    var m = LID_DELAYS[i]
    out.push({ value: String(m), label: m < 60 ? m + " min" : (m / 60) + " h" })
  }
  return out
}

// "3 h 33 min" / "45 min" for the last-sleep readout.
function lidDurationLabel(minutes) {
  var m = Math.max(0, Math.round(Number(minutes) || 0))
  if (m < 60)
    return m + " min"
  var h = Math.floor(m / 60)
  var r = m % 60
  return r === 0 ? h + " h" : h + " h " + r + " min"
}

// The exact command the elevation terminal runs. Pinned by tests: the
// helper path flows in from the plugin dir, never a hardcoded absolute.
function lidApplyCommand(helperPath, mode, delayMin) {
  var m = normalizeLidMode(mode, "system")
  if (m === "smart")
    return "sudo " + helperPath + " set smart " + normalizeLidDelay(delayMin, 60)
  return "sudo " + helperPath + " set " + m
}

// The sleep-logging choice is its own elevated run, same terminal and same
// sudo path as the apply: installing the root hook is never a side effect of
// a lid mode.
function lidLoggingCommand(helperPath, on) {
  return "sudo " + helperPath + " logging " + (on ? "on" : "off")
}

// ---- Panel read-outs (v0.6.0 UX spec) -------------------------------------
// The words the panel shows are decided here, so the tests can pin them;
// the QML only renders.

// `~/.local/state/omarchy/battery/usage.json`, written hourly by Omarchy's
// first-party battery service: hour buckets keyed by the hour's start in
// epoch seconds. {} for an empty file (nothing recorded yet), null for
// anything that is not a JSON object — the panel then says "unavailable"
// instead of "no history".
function parseUsage(raw) {
  var text = String(raw === undefined || raw === null ? "" : raw)
  if (text.replace(/^\s+|\s+$/g, "") === "")
    return {}
  var parsed = null
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    return null
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return null
  return parsed
}

// The last 24 hours, oldest first. Ported from the stock power panel
// (panels/power/Model.js usageChart): one column per hour with `level`
// (-1 = no reading), `measured`, and the screen/plugged seconds clipped to
// the hour. Hours between two readings are interpolated so the bar has no
// holes but stay unmeasured. `hours` null (a file that is not the expected
// JSON) yields an empty, invalid chart.
function usageChart(hours, nowSeconds) {
  var invalid = hours === null
  var tallies = invalid || hours === undefined ? {} : hours
  var now = Number(nowSeconds)
  if (!isFinite(now) || now <= 0)
    now = Math.floor(Date.now() / 1000)
  var current = now - now % 3600
  var columns = []
  for (var i = 23; i >= 0; i--) {
    var start = current - i * 3600
    var hour = tallies[start] || {}
    columns.push({
      start: start,
      level: typeof hour.level === "number" ? hour.level : -1,
      measured: typeof hour.level === "number",
      screen: Math.min(3600, hour.screen || 0),
      plugged: Math.min(3600, hour.plugged || 0),
      change: 0
    })
  }

  var before = -1
  for (var c = 0; c < columns.length; c++) {
    if (!columns[c].measured) continue
    if (before >= 0) {
      for (var gap = before + 1; gap < c; gap++)
        columns[gap].level = columns[before].level + (columns[c].level - columns[before].level) * (gap - before) / (c - before)
    }
    before = c
  }

  var screen = 0
  var used = 0
  for (var n = 0; n < columns.length; n++) {
    screen += columns[n].screen
    used += (tallies[columns[n].start] || {}).used || 0
    if (n > 0 && columns[n - 1].level >= 0 && columns[n].level >= 0)
      columns[n].change = columns[n].level - columns[n - 1].level
  }
  return { columns: columns, screen: screen, used: used, invalid: invalid }
}

// Which of the four chart states the panel shows.
function historyState(chart, exitCode) {
  var columns = chart && chart.columns ? chart.columns : []
  var measured = 0
  for (var i = 0; i < columns.length; i++)
    if (columns[i].measured) measured++
  if (measured >= 24) return "full"
  if (measured > 0) return "partial"
  if (chart && chart.invalid) return "unavailable"
  var code = Number(exitCode)
  // exit 1: the file is not there yet — the battery service writes it hourly
  // and may never have run. That is "no history", not a failure.
  if (code === 0 || code === 1 || code === -1) return "none"
  return "unavailable"
}

// "45 min", "3 h", "2 h 36 min" for a span of seconds.
function usageDuration(seconds) {
  var minutes = Math.round(Math.max(0, Number(seconds) || 0) / 60)
  if (minutes < 60) return minutes + " min"
  var h = Math.floor(minutes / 60)
  var m = minutes % 60
  return m === 0 ? h + " h" : h + " h " + m + " min"
}

// The hovered column: "10:00 – 11:00 used 10%", "10:00 – 11:00 gained 25%",
// or just the hour when nothing moved. `formatTime` renders an epoch hour.
function usageHourText(column, formatTime) {
  if (!column) return ""
  var from = formatTime(column.start)
  var to = formatTime(column.start + 3600)
  var hour = from + " – " + to
  var level = Number(column.level)
  var change = Math.abs(Number(column.change) || 0)
  // A single-digit change keeps a decimal, unless that decimal is zero.
  var rounded = change < 9.95 ? Math.round(change * 10) / 10 : Math.round(change)
  if (!isFinite(level) || level < 0 || rounded === 0) return hour
  var text = rounded % 1 === 0 ? String(Math.round(rounded)) : String(rounded)
  return hour + " " + (Number(column.change) > 0 ? "gained " : "used ") + text + "%"
}

// The chart's summary: "since 08:00", "screen on 2 h 36 min", "used 44%".
// The "since" part only when the day is partial.
function usageSummaryParts(chart, formatTime) {
  var parts = []
  var columns = chart && chart.columns ? chart.columns : []
  var first = -1
  var measured = 0
  for (var i = 0; i < columns.length; i++) {
    if (!columns[i].measured) continue
    if (first < 0) first = columns[i].start
    measured++
  }
  if (measured === 0) return parts
  if (measured < 24) parts.push("since " + formatTime(first))
  parts.push("screen on " + usageDuration(chart.screen))
  parts.push("used " + Math.round(chart.used) + "%")
  return parts
}

// The hero leads with a state word; the rotating phrase follows it.
function heroStatusText(stateWord, phrase) {
  var word = String(stateWord === undefined || stateWord === null ? "" : stateWord)
  var tail = String(phrase === undefined || phrase === null ? "" : phrase)
  if (!word) return tail
  if (!tail) return word
  return word + " · " + tail
}

// Which hero state the machine is in.
function powerStateKind(batteryPresent, onBattery, state, fraction, states, thresholdActive, fullyCharged) {
  if (!batteryPresent) return "noBattery"
  if (onBattery) return Number(fraction) <= GAUGE_LOW ? "low" : "onBattery"
  if (thresholdActive) return "held"
  if (fullyCharged) return "full"
  if (states && state === states.Charging) return "charging"
  return "unknown"
}

// The word the hero leads with.
function powerStateWord(kind, chargeLimitText, activeProfile) {
  if (kind === "noBattery") return heroFallbackStatus(null, false, null, activeProfile)
  if (kind === "onBattery") return "On battery"
  if (kind === "low") return "Low battery"
  if (kind === "charging") return "Charging"
  if (kind === "full") return "Fully charged"
  if (kind === "held") return chargeLimitWord(chargeLimitText)
  return "State unknown"
}

// "Held at 80%" when the limit reads as a number, else "Holding charge".
function chargeLimitWord(chargeLimitText) {
  var text = String(chargeLimitText === undefined || chargeLimitText === null ? "" : chargeLimitText)
  var m = text.match(/[0-9]+/)
  return m ? "Held at " + m[0] + "%" : "Holding charge"
}

// Stat A: what the battery is doing right now.
function powerStat(kind, timeText, chargeLimitText) {
  var time = String(timeText === undefined || timeText === null ? "" : timeText).trim()
  if (kind === "held")
    return { label: "Charge limit", value: String(chargeLimitText === undefined || chargeLimitText === null ? "" : chargeLimitText) }
  if (kind === "full") return { label: "Charge", value: "Full" }
  if (kind === "unknown") return { label: "Charge", value: "unknown" }
  return { label: kind === "charging" ? "Time to full" : "Time left", value: time }
}

// Stat B: watts, or the words that say why there are none.
function drawStatText(watts) {
  var n = Number(watts)
  if (!isFinite(n) || n <= 0) return "not measurable"
  return formatWatts(n)
}

// Why there is a power-draw number, or why there is not.
function drawTooltipText(method, exitCode) {
  if (method === "battery") return "Battery gauge (whole system)"
  if (method === "gpu") return "GPU sensor (SoC only, on AC)"
  var code = Number(exitCode)
  if (isFinite(code) && code !== 0 && code !== -1)
    return "Power draw probe exited " + code + " — retrying"
  return drawUnavailableNote()
}

function drawUnavailableNote() {
  return "No sensor reports system power draw on this machine."
}

// Stat C: "72 Wh · 34 cycles" — each part that was read, dropped when it was
// not; nothing read at all says so.
function batteryStatText(size, cycles) {
  var parts = []
  var sizeText = String(size === undefined || size === null ? "" : size).trim()
  if (sizeText !== "")
    parts.push(sizeText.replace(/^(\d+(?:\.\d+)?)(Wh|mWh|kWh)$/i, "$1 $2"))
  var cycleText = String(cycles === undefined || cycles === null ? "" : cycles).trim()
  if (cycleText !== "")
    parts.push(cycleText + " cycles")
  return parts.length > 0 ? parts.join(" · ") : "no reading"
}

// Stat D: health, same rule.
function healthStatText(health) {
  var text = String(health === undefined || health === null ? "" : health).trim()
  return text === "" ? "no reading" : text
}

// The plan's fields, in order. The keyboard light only exists on a machine
// with an LED.
function planFields(kbdAvailable) {
  var fields = [
    { key: "screensaver", label: "Screensaver", kind: "delay" },
    { key: "lock", label: "Auto-lock", kind: "delay" },
    { key: "sleep", label: "Sleep after lock", kind: "delay" }
  ]
  if (kbdAvailable)
    fields.push({ key: "kbdBacklight", label: "Keyboard light", kind: "kbd" })
  return fields
}

// One line under the plan's tabs: what editing this source does, and when
// the other source's plan takes over.
function planNote(source, live, lockNever) {
  if (live)
    return lockNever ? "auto-lock is Never — sleep after lock is not used" : "in use now — changes apply at once"
  return source === "battery" ? "starts when you unplug" : "starts when you plug in"
}

// The hibernate test's own outcome, on the button.
function hibernateTestLabel(running, exitCode) {
  if (running) return "Hibernating…"
  var code = Number(exitCode)
  if (code === 0) return "Resumed OK"
  if (code > 0) return "Failed — exit " + code
  return "Test hibernate"
}

// The clamshell switch's caption, docked only.
function clamshellCaption(checked) {
  return checked ? "The session stays on when the lid closes" : "The mode below also applies while docked"
}

// Evidence: "0.9%/h" for a sleep type that was logged, "not yet" otherwise.
function drainStatText(summary) {
  if (!summary) return "not yet"
  return drainLabel(summary.perHour)
}

// The last sleep's length and what it cost: "3 h 33 min · 96% → 94%".
function lastSleepTooltip(last) {
  if (!last) return ""
  return lidDurationLabel(last.minutes) + " · " + last.from + "% → " + last.to + "%"
}

// ---- Battery hero, ported from the first-party power panel so both panels
// read the same way.

// Output of `omarchy-battery-status --shell`: "key\tvalue" lines.
function parseKeyValue(raw) {
  var next = {}
  var lines = String(raw || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var idx = lines[i].indexOf("\t")
    if (idx <= 0) continue
    next[lines[i].substring(0, idx)] = lines[i].substring(idx + 1).trim()
  }
  return next
}

function batteryFraction(device) {
  return device && device.isPresent ? Math.max(0, Math.min(1, Number(device.percentage) || 0)) : 0
}

// `states` carries the UPowerDeviceState enum values the QML side knows.
function chargeThresholdActive(device, onBattery, states) {
  var d = device || {}
  var s = states || {}
  if (!(d.isPresent && !onBattery)) return false
  var fraction = batteryFraction(d)
  if (d.state === s.Discharging) return false
  if (d.state === s.PendingCharge) return true
  if (d.state === s.FullyCharged && fraction < 0.99) return true
  if (d.state !== s.Charging || fraction >= 0.99) return false
  return Number(d.changeRate || 0) <= 0.2 || Number(d.timeToFull || 0) >= 8 * 60 * 60
}

var CHARGING_ICONS = ["󰢜", "󰂆", "󰂇", "󰂈", "󰢝", "󰂉", "󰢞", "󰂊", "󰂋", "󰂅"]
var LEVEL_ICONS = ["󰁺", "󰁻", "󰁼", "󰁽", "󰁾", "󰁿", "󰂀", "󰂁", "󰂂", "󰁹"]

function batteryIcon(device, onBattery, states) {
  var d = device || {}
  if (!d.isPresent) return "󰚥"
  var index = Math.max(0, Math.min(9, Math.floor(batteryFraction(d) * 10)))
  if (chargeThresholdActive(d, onBattery, states)) return LEVEL_ICONS[index]
  if (states && d.state === states.FullyCharged) return "󰂅"
  if (!onBattery) return CHARGING_ICONS[index]
  return LEVEL_ICONS[index]
}

function heroTitle(batteryPresent) {
  return batteryPresent ? "Battery" : "Power"
}

function heroFallbackStatus(device, onBattery, states, activeProfile) {
  if (device && device.isPresent) return modeLabel(device, onBattery, states)
  return activeProfile ? profileLabel(activeProfile) : "Plugged in"
}

function modeLabel(device, onBattery, states) {
  var d = device || {}
  if (!d.isPresent) return "No battery"
  if (chargeThresholdActive(d, onBattery, states)) return "Threshold"
  if (onBattery) return "On battery"
  if (batteryFraction(d) >= 1) return "Fully charged"
  return "Charging"
}

var CHARGING_PHRASES = ["Pumping power", "Injecting electrons", "Pouring juice", "Amassing watts", "Hoarding joules", "Topping reserves", "Soaking amps"]
var ON_BATTERY_PHRASES = ["Slurping power", "Spending joules", "Draining watts", "Burning electrons", "Sipping juice", "Munching reserves"]

function chargeLimitLabel(chargeState, thresholdText) {
  var s = chargeState || {}
  if (!s.supported) return "-"
  if (!s.enabled) return "Off"
  if (thresholdText) return String(thresholdText)
  if (Number(s.end) > 0) return s.end + "%"
  return "On"
}

// ---- Power draw. The sampler script prints one line:
//   "battery <watts>"   - whole-system draw from the battery gauge
//   "gpu <watts>"       - amdgpu power1_average while on AC
//   "none"              - nothing measurable right now
// Watts are whole units with one decimal of precision from the script.
function parseDrawSample(raw) {
  var parts = String(raw || "").trim().split(/\s+/)
  var mode = String(parts[0] || "")
  var watts = Number(parts[1])
  if (mode !== "battery" && mode !== "gpu") return null
  if (!isFinite(watts) || watts < 0) return null
  return { mode: mode, watts: Math.round(watts * 10) / 10 }
}

function drawMethodLabel(mode) {
  if (mode === "battery") return "Battery gauge (whole system)"
  if (mode === "gpu") return "GPU sensor (SoC only, on AC)"
  return ""
}

// Watts text for the bar: compact, one decimal below 100, whole above.
// The threshold is checked on the rounded value so 99.96 reads "100 W", not
// "100.0 W".
function formatWatts(watts) {
  var n = Number(watts)
  if (!isFinite(n) || n <= 0) return "0 W"
  var whole = Math.round(n)
  if (whole < 100) return (Math.round(n * 10) / 10).toFixed(1) + " W"
  return whole + " W"
}

// ---- Keyboard backlight. Percent <-> raw device units; `max` is the LED's
// own max_brightness (255 on applesmc, 3 on this ASUS), so the plugin never
// assumes a scale. Round-trip percent->raw->percent may lose resolution on a
// 4-step LED; the panel shows the percent that was set, the hardware gets the
// nearest step.
function percentToRaw(percent, max) {
  var m = Math.max(1, Math.round(Number(max) || 1))
  return Math.round(clampPercent(percent) / 100 * m)
}

function rawToPercent(raw, max) {
  var m = Math.max(1, Math.round(Number(max) || 1))
  return clampPercent(Math.round(Number(raw) || 0) / m * 100)
}

function clamp(value, low, high) {
  var n = Number(value)
  if (isNaN(n)) return low
  return n < low ? low : (n > high ? high : n)
}

function clampPercent(value) {
  return Math.round(clamp(value, 0, 100))
}

// Detection prints the LED directory, one per line, possibly blank.
function parseLedProbe(raw) {
  return String(raw || "").replace(/^\/sys\/class\/leds\//, "").replace(/\/+$/, "").replace(/^\s+|\s+$/g, "")
}

function ledName(ledPath) {
  var path = String(ledPath || "").replace(/\/+$/, "")
  var cut = path.lastIndexOf("/")
  return cut === -1 ? path : path.slice(cut + 1)
}

// Dropdown options for a source's keyboard backlight percent. On a coarse LED
// (max <= 8 steps) the options are the device's own steps; otherwise round
// percents. The current value is always present.
function kbdOptions(maxRaw, current) {
  var max = Math.max(1, Math.round(Number(maxRaw) || 1))
  var cur = clampPercent(current)
  var out = []
  if (max <= 8) {
    var names = ["Off", "Low", "Medium", "High", "Higher", "Higher still", "Almost full", "Near max"]
    for (var i = 0; i <= max; i++) {
      var label = i === 0 ? "Off" : (i === max ? "Full" : (names[i] || String(i)))
      out.push({ value: String(rawToPercent(i, max)), label: label })
    }
  } else {
    var steps = [0, 20, 40, 60, 80, 100]
    for (var j = 0; j < steps.length; j++)
      out.push({ value: String(steps[j]), label: steps[j] === 0 ? "Off" : steps[j] + "%" })
  }
  var vals = []
  for (var k = 0; k < out.length; k++) vals.push(Number(out[k].value))
  if (vals.indexOf(cur) === -1) out.push({ value: String(cur), label: cur === 0 ? "Off" : cur + "%" })
  out.sort(function (a, b) {
    return Number(a.value) - Number(b.value)
  })
  return out
}

// Next coarse step (in percent) for the bar's middle-click cycle, from the
// device's current raw level.
function nextKbdStep(raw, max) {
  var m = Math.max(1, Math.round(Number(max) || 1))
  var r = Math.max(0, Math.min(m, Math.round(Number(raw) || 0)))
  return rawToPercent(r >= m ? 0 : r + 1, m)
}

function delayLabel(seconds) {
  var n = normalizeDelay(seconds, NEVER)
  if (n === NEVER) return "Never"
  if (n < 60) return n + " s"
  if (n % 3600 === 0) return (n / 3600) + " h"
  if (n % 60 === 0) return (n / 60) + " min"
  return Math.floor(n / 60) + " min " + (n % 60) + " s"
}

function delayOptions(current) {
  var list = DELAY_PRESETS.slice()
  var n = normalizeDelay(current, NEVER)
  if (list.indexOf(n) === -1) list.push(n)
  list.sort(function (a, b) {
    if (a === NEVER) return 1
    if (b === NEVER) return -1
    return a - b
  })
  var out = []
  for (var i = 0; i < list.length; i++) out.push({ value: String(list[i]), label: delayLabel(list[i]) })
  return out
}

// Output of `omarchy-powerprofiles-list --active-state`: one "name\t1|0" per line.
function parseProfiles(raw) {
  var profiles = []
  var active = ""
  var lines = String(raw || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var parts = lines[i].split("\t")
    var name = String(parts[0] || "").trim()
    if (!name) continue
    profiles.push(name)
    if (String(parts[1] || "").trim() === "1") active = name
  }
  return { profiles: profiles, active: active }
}

function profileOptions(profiles) {
  var list = Array.isArray(profiles) && profiles.length > 0 ? profiles : PROFILES
  var out = []
  for (var i = 0; i < list.length; i++) {
    out.push({ value: list[i], label: profileLabel(list[i]), icon: profileIcon(list[i]) })
  }
  return out
}

function profileIcon(name) {
  if (name === "performance") return "󰓅"
  if (name === "power-saver") return "󰌪"
  return "󰾅"
}

function profileLabel(name) {
  if (name === "power-saver") return "Eco"
  return String(name).charAt(0).toUpperCase() + String(name).slice(1)
}

if (typeof module !== "undefined") {
  module.exports = {
    SOURCES: SOURCES,
    PROFILES: PROFILES,
    NEVER: NEVER,
    DELAY_PRESETS: DELAY_PRESETS,
    NEVER_IDLE_SECONDS: NEVER_IDLE_SECONDS,
    idleConfigFor: idleConfigFor,
    CHARGE_START: CHARGE_START,
    CHARGE_END: CHARGE_END,
    CHARGE_FIRMWARE: CHARGE_FIRMWARE,
    isExternalScreen: isExternalScreen,
    hasExternalScreen: hasExternalScreen,
    lidBehavior: lidBehavior,
    LID_MODES: LID_MODES,
    LID_DELAYS: LID_DELAYS,
    normalizeLidMode: normalizeLidMode,
    normalizeLidDelay: normalizeLidDelay,
    lidModeLabel: lidModeLabel,
    lidModeSummary: lidModeSummary,
    parseLidState: parseLidState,
    lidPending: lidPending,
    drainSummary: drainSummary,
    drainLabel: drainLabel,
    lidDelayOptions: lidDelayOptions,
    lidDurationLabel: lidDurationLabel,
    lidApplyCommand: lidApplyCommand,
    lidLoggingCommand: lidLoggingCommand,
    parseUsage: parseUsage,
    usageChart: usageChart,
    historyState: historyState,
    usageDuration: usageDuration,
    usageHourText: usageHourText,
    usageSummaryParts: usageSummaryParts,
    heroStatusText: heroStatusText,
    powerStateKind: powerStateKind,
    powerStateWord: powerStateWord,
    chargeLimitWord: chargeLimitWord,
    powerStat: powerStat,
    drawStatText: drawStatText,
    drawTooltipText: drawTooltipText,
    drawUnavailableNote: drawUnavailableNote,
    batteryStatText: batteryStatText,
    healthStatText: healthStatText,
    planFields: planFields,
    planNote: planNote,
    hibernateTestLabel: hibernateTestLabel,
    clamshellCaption: clamshellCaption,
    drainStatText: drainStatText,
    lastSleepTooltip: lastSleepTooltip,
    parseKeyValue: parseKeyValue,
    batteryFraction: batteryFraction,
    chargeThresholdActive: chargeThresholdActive,
    batteryIcon: batteryIcon,
    modeLabel: modeLabel,
    CHARGING_PHRASES: CHARGING_PHRASES,
    ON_BATTERY_PHRASES: ON_BATTERY_PHRASES,
    chargeLimitLabel: chargeLimitLabel,
    parseChargeState: parseChargeState,
    chargeCapability: chargeCapability,
    sameIdleConfig: sameIdleConfig,
    DEFAULTS: DEFAULTS,
    findEntry: findEntry,
    entryFromBarConfig: entryFromBarConfig,
    entryForShell: entryForShell,
    idleFromShellJsonText: idleFromShellJsonText,
    sourceKey: sourceKey,
    sourceLabel: sourceLabel,
    hardware: hardware,
    parseLidProbe: parseLidProbe,
    heroTitle: heroTitle,
    heroFallbackStatus: heroFallbackStatus,
    normalizeDelay: normalizeDelay,
    normalizeProfile: normalizeProfile,
    normalizeBool: normalizeBool,
    normalizeKbdPercent: normalizeKbdPercent,
    normalizeWattsRefresh: normalizeWattsRefresh,
    BAR_MODES: BAR_MODES,
    GAUGE_LOW: GAUGE_LOW,
    normalizeBarMode: normalizeBarMode,
    nextBarMode: nextBarMode,
    gaugeSpec: gaugeSpec,
    barModeShows: barModeShows,
    normalizeSettings: normalizeSettings,
    strategyFor: strategyFor,
    parseDrawSample: parseDrawSample,
    drawMethodLabel: drawMethodLabel,
    formatWatts: formatWatts,
    percentToRaw: percentToRaw,
    rawToPercent: rawToPercent,
    clampPercent: clampPercent,
    parseLedProbe: parseLedProbe,
    ledName: ledName,
    kbdOptions: kbdOptions,
    nextKbdStep: nextKbdStep,
    delayLabel: delayLabel,
    delayOptions: delayOptions,
    parseProfiles: parseProfiles,
    profileOptions: profileOptions,
    profileIcon: profileIcon,
    profileLabel: profileLabel
  }
}
