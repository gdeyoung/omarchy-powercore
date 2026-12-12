// Node tests for Model.js — pure logic only, mirrors the QML import.
// Run: node --test tests/
const test = require("node:test")
const assert = require("node:assert")
const Model = require("../Model.js")

// ---- strategy per source

test("strategy applies per-source profile, idle, and kbd backlight", () => {
  const s = Model.normalizeSettings(Model.DEFAULTS)
  const batt = Model.strategyFor("battery", s)
  const ac = Model.strategyFor("ac", s)
  assert.equal(batt.profile, "power-saver")
  assert.equal(ac.profile, "performance")
  assert.equal(batt.kbdBacklight, 0)
  assert.equal(ac.kbdBacklight, 40)
  assert.equal(batt.lock, 300)
  // AC still locks by default: never-lock-on-AC is not a default we ship.
  assert.equal(ac.lock, 600)
  assert.equal(ac.screensaver, 300)
})

test("never-lock implies never-sleep", () => {
  const s = Model.normalizeSettings({ acLock: 0, acSleep: 600 })
  const ac = Model.strategyFor("ac", s)
  assert.equal(ac.sleep, Model.NEVER)
})

test("stayAwake only when nothing fires", () => {
  const s = Model.normalizeSettings({ acLock: 0, acScreensaver: 0, acSleep: 0 })
  assert.equal(Model.strategyFor("ac", s).stayAwake, true)
  const s2 = Model.normalizeSettings({ acLock: 0, acScreensaver: 120 })
  assert.equal(Model.strategyFor("ac", s2).stayAwake, false)
})

test("idleConfigFor maps never to the week sentinel", () => {
  const s = Model.normalizeSettings({ acLock: 0, acScreensaver: 0 })
  const cfg = Model.idleConfigFor(Model.strategyFor("ac", s))
  assert.equal(cfg.lock, Model.NEVER_IDLE_SECONDS)
  assert.equal(cfg.stayAwake, true)
})

// ---- settings normalization

test("legacy betterpower showPercentage migrates to barExtra percentage", () => {
  const s = Model.normalizeSettings({ showPercentage: true })
  assert.equal(s.barExtra, "percentage")
  const s2 = Model.normalizeSettings({})
  assert.equal(s2.barExtra, "percentage") // our own default
})

test("legacy betterpower barMode gauge keeps the gauge flag", () => {
  const s = Model.normalizeSettings({ barMode: "gauge" })
  assert.equal(s.barGauge, true)
  const s2 = Model.normalizeSettings({ barMode: "both" })
  assert.equal(s2.barExtra, "percentage")
  assert.equal(s2.barGauge, true)
})

test("barExtra only accepts known modes", () => {
  const s = Model.normalizeSettings({ barExtra: "watts" })
  assert.equal(s.barExtra, "watts")
  const s2 = Model.normalizeSettings({ barExtra: "bogus" })
  assert.equal(s2.barExtra, "percentage")
})

test("kbdBacklight clamps to 0-100 integers", () => {
  const s = Model.normalizeSettings({ acKbdBacklight: 140, batteryKbdBacklight: -3 })
  assert.equal(s.acKbdBacklight, 100)
  assert.equal(s.batteryKbdBacklight, 0)
  const s2 = Model.normalizeSettings({ acKbdBacklight: "66" })
  assert.equal(s2.acKbdBacklight, 66)
})

test("wattsRefresh clamps to 2-60", () => {
  assert.equal(Model.normalizeSettings({ wattsRefreshSec: 1 }).wattsRefreshSec, 4)
  assert.equal(Model.normalizeSettings({ wattsRefreshSec: 0 }).wattsRefreshSec, 4)
  assert.equal(Model.normalizeSettings({ wattsRefreshSec: 90 }).wattsRefreshSec, 60)
  assert.equal(Model.normalizeSettings({ wattsRefreshSec: "7" }).wattsRefreshSec, 7)
})

test("normalizeBool accepts On/Off strings and booleans", () => {
  assert.equal(Model.normalizeBool("On", false), true)
  assert.equal(Model.normalizeBool("off", true), false)
  assert.equal(Model.normalizeBool(1, false), true)
  assert.equal(Model.normalizeBool(undefined, true), true)
})

// ---- bar modes and gauge

test("nextBarMode cycles through all four modes", () => {
  assert.equal(Model.nextBarMode("off", true), "percentage")
  assert.equal(Model.nextBarMode("percentage", true), "watts")
  assert.equal(Model.nextBarMode("watts", true), "both")
  assert.equal(Model.nextBarMode("both", true), "off")
})

test("barModeShows splits percentage and watts", () => {
  const shows = Model.barModeShows("both")
  assert.equal(shows.percentage, true)
  assert.equal(shows.watts, true)
  const shows2 = Model.barModeShows("watts")
  assert.equal(shows2.percentage, false)
  assert.equal(shows2.watts, true)
})

test("gaugeSpec flags low only when discharging under 20%", () => {
  assert.equal(Model.gaugeSpec(0.15, false).low, true)
  assert.equal(Model.gaugeSpec(0.15, true).low, false)
  assert.equal(Model.gaugeSpec(0.5, false).low, false)
  assert.equal(Model.gaugeSpec(0, false).low, false)
  assert.ok(Model.gaugeSpec(1.5, false).fraction <= 1)
})

// ---- power draw

test("parseDrawSample accepts battery and gpu lines only", () => {
  assert.deepEqual(Model.parseDrawSample("battery 12.34"), { mode: "battery", watts: 12.3 })
  assert.deepEqual(Model.parseDrawSample("gpu 9"), { mode: "gpu", watts: 9 })
  assert.equal(Model.parseDrawSample("none"), null)
  assert.equal(Model.parseDrawSample(""), null)
  assert.equal(Model.parseDrawSample("battery -5"), null)
  assert.equal(Model.parseDrawSample("battery abc"), null)
})

test("formatWatts keeps a decimal below 100, whole above", () => {
  assert.equal(Model.formatWatts(12.34), "12.3 W")
  assert.equal(Model.formatWatts(99.96), "100 W")
  assert.equal(Model.formatWatts(123.4), "123 W")
  assert.equal(Model.formatWatts(0), "0 W")
  assert.equal(Model.formatWatts(-1), "0 W")
})

test("drawMethodLabel names the source honestly", () => {
  assert.equal(Model.drawMethodLabel("battery"), "Battery gauge (whole system)")
  assert.equal(Model.drawMethodLabel("gpu"), "GPU sensor (SoC only, on AC)")
})

// ---- keyboard backlight scale

test("percentToRaw and rawToPercent round-trip on a 4-step LED", () => {
  // max=3: 0%->0, 33%->1, 66%->2, 100%->3
  assert.equal(Model.percentToRaw(0, 3), 0)
  assert.equal(Model.percentToRaw(100, 3), 3)
  assert.equal(Model.percentToRaw(50, 3), 2)
  assert.equal(Model.rawToPercent(2, 3), 67)
  assert.equal(Model.rawToPercent(0, 3), 0)
  assert.equal(Model.rawToPercent(3, 3), 100)
})

test("percentToRaw clamps out-of-range percent", () => {
  assert.equal(Model.percentToRaw(150, 3), 3)
  assert.equal(Model.percentToRaw(-10, 255), 0)
})

test("parseLedProbe strips the sysfs prefix", () => {
  assert.equal(Model.parseLedProbe("/sys/class/leds/asus::kbd_backlight\n"), "asus::kbd_backlight")
  assert.equal(Model.parseLedProbe(""), "")
})

test("ledName takes the last path segment", () => {
  assert.equal(Model.ledName("/sys/class/leds/asus::kbd_backlight"), "asus::kbd_backlight")
  assert.equal(Model.ledName("thinkpad_acpi::kbd_backlight"), "thinkpad_acpi::kbd_backlight")
})

// ---- hardware capability

test("hardware reports what each machine offers", () => {
  const laptop = Model.hardware(true, true, true)
  assert.deepEqual(laptop.sources, ["battery", "ac"])
  assert.equal(laptop.kbd, true)
  const desktop = Model.hardware(false, false, false)
  assert.deepEqual(desktop.sources, ["ac"])
  assert.equal(desktop.chargeControl, false)
  assert.equal(desktop.gauge, false)
})

// ---- charge capability

test("chargeCapability distinguishes threshold and firmware modes", () => {
  const threshold = Model.chargeCapability({ supported: true, settings: 2, enabled: true, start: 75, end: 80 })
  assert.equal(threshold.available, true)
  assert.equal(threshold.mode, "threshold")
  // settings bitmask 2 = END only, so the range text names the stop point.
  assert.ok(threshold.description.indexOf("80") >= 0)
  const ranged = Model.chargeCapability({ supported: true, settings: 3, enabled: true, start: 75, end: 80 })
  assert.ok(ranged.description.indexOf("75") >= 0 && ranged.description.indexOf("80") >= 0)
  const firmware = Model.chargeCapability({ supported: true, settings: 4, enabled: false })
  assert.equal(firmware.mode, "firmware")
  const none = Model.chargeCapability({ supported: false, settings: 0 })
  assert.equal(none.available, false)
})

test("parseChargeState reads busctl tab lines", () => {
  const state = Model.parseChargeState("supported\ttrue\nsettings\t2\nenabled\tfalse\nstart\t75\nend\t80\n")
  assert.deepEqual(state, { supported: true, settings: 2, enabled: false, start: 75, end: 80 })
})

// ---- lid behavior

test("lidBehavior holds the inhibitor only for clamshell with external screen", () => {
  assert.equal(Model.lidBehavior(true, true, true).inhibit, true)
  assert.equal(Model.lidBehavior(false, true, true).inhibit, false)
  assert.equal(Model.lidBehavior(true, false, true).inhibit, false)
  assert.equal(Model.lidBehavior(true, true, false).inhibit, false)
})

// ---- profiles

test("parseProfiles reads the list and the active flag", () => {
  const parsed = Model.parseProfiles("power-saver\t0\nbalanced\t0\nperformance\t1\n")
  assert.deepEqual(parsed.profiles, ["power-saver", "balanced", "performance"])
  assert.equal(parsed.active, "performance")
})

test("normalizeProfile prefers a valid fallback, else balanced", () => {
  // Fallback valid: it wins over an unknown value.
  assert.equal(Model.normalizeProfile("turbo", "power-saver", ["power-saver", "balanced", "performance"]), "power-saver")
  // Fallback not in the list either: balanced wins.
  assert.equal(Model.normalizeProfile("turbo", "nope", ["power-saver", "balanced", "performance"]), "balanced")
  assert.equal(Model.normalizeProfile(undefined, "power-saver", []), "power-saver")
})

// ---- delays

test("delayOptions includes the current value and sorts never last", () => {
  const opts = Model.delayOptions(240)
  const values = opts.map((o) => Number(o.value))
  assert.ok(values.indexOf(240) >= 0)
  assert.equal(values[values.length - 1], Model.NEVER)
})

test("delayLabel formats human timings", () => {
  assert.equal(Model.delayLabel(0), "Never")
  assert.equal(Model.delayLabel(45), "45 s")
  assert.equal(Model.delayLabel(120), "2 min")
  assert.equal(Model.delayLabel(3600), "1 h")
})

// ---- findEntry

test("findEntry locates the plugin entry in bar layout or plugins list", () => {
  const config = {
    bar: { layout: { right: [{ id: "other" }, { id: "gdeyoung.powercore", barExtra: "watts" }] } },
    plugins: [{ id: "x" }]
  }
  const entry = Model.findEntry(config, "gdeyoung.powercore")
  assert.equal(entry.barExtra, "watts")
  assert.equal(Model.findEntry(config, "missing"), null)
})

// ---- lid close behavior (vendored daferia.lid-sleep mechanism)

test("lidMode normalizes to known modes with system fallback", () => {
  assert.equal(Model.normalizeLidMode("SMART", "system"), "smart")
  assert.equal(Model.normalizeLidMode("ignore", "system"), "ignore")
  assert.equal(Model.normalizeLidMode("bogus", "system"), "system")
  assert.equal(Model.normalizeLidMode(undefined, "suspend"), "suspend")
})

test("hibernateDelayMin accepts only the offered steps", () => {
  assert.equal(Model.normalizeLidDelay(45, 60), 60) // 45 is not a step
  assert.equal(Model.normalizeLidDelay("30", 60), 30)
  assert.equal(Model.normalizeLidDelay(180, 60), 180)
  assert.equal(Model.normalizeLidDelay(999, 60), 60)
  // The seed list survives its own sanitizer.
  for (const d of Model.LID_DELAYS)
    assert.equal(Model.normalizeLidDelay(d, 60), d)
})

test("defaults ship the zero-change system mode", () => {
  const s = Model.normalizeSettings({})
  assert.equal(s.lidMode, "system")
  assert.equal(s.hibernateDelayMin, 60)
})

test("parseLidState accepts the upstream hibernateReady key spelling", () => {
  const st = Model.parseLidState('{"mode":"smart","delayMin":60,"hibernateReady":true,"recording":false,"history":[]}')
  assert.equal(st.hibernationReady, true)
})

test("parseLidState reads lidsleep.sh json and rejects garbage", () => {
  const st = Model.parseLidState('{"mode":"smart","delayMin":120,"hibernationReady":true,"recording":false,"history":[]}')
  assert.equal(st.mode, "smart")
  assert.equal(st.delayMin, 120)
  assert.equal(st.hibernationReady, true)
  assert.equal(Model.parseLidState("not json"), null)
  assert.equal(Model.parseLidState('{"mode":"zzz"}').mode, "system")
  assert.equal(Model.parseLidState('{"delayMin":"45"}').delayMin, 45)
})

test("parseLidState normalizes history types and drops malformed entries", () => {
  const st = Model.parseLidState('{"mode":"system","history":[{"start":1,"minutes":60,"type":"weird","from":90,"to":84},{"minutes":"x"},{"start":2,"minutes":1,"type":"hibernate","from":80,"to":80}]}')
  assert.equal(st.history.length, 2)
  assert.equal(st.history[0].type, "suspend") // unknown types read as light sleep
  assert.equal(st.history[1].type, "hibernate")
})

test("lidPending flags mode and smart-delay divergence only", () => {
  const st = Model.parseLidState('{"mode":"smart","delayMin":60}')
  assert.equal(Model.lidPending("smart", 60, st), false)
  assert.equal(Model.lidPending("smart", 30, st), true)
  assert.equal(Model.lidPending("suspend", 999, st), true) // delay ignored for non-smart
  assert.equal(Model.lidPending("smart", 60, null), false)
})

test("drainSummary averages %/hour per sleep type and keeps the last sleep", () => {
  const hist = [
    { start: 1, minutes: 60, type: "suspend", from: 90, to: 84 },   // 6%/h
    { start: 2, minutes: 60, type: "suspend", from: 84, to: 80 },   // 4%/h
    { start: 3, minutes: 1, type: "hibernate", from: 80, to: 80 }   // 0%/h
  ]
  const d = Model.drainSummary(hist)
  assert.equal(d.suspend.count, 2)
  assert.ok(Math.abs(d.suspend.perHour - 5.0) < 1e-9)
  assert.equal(d.hibernate.count, 1)
  assert.equal(d.hibernate.perHour, 0)
  assert.equal(d.last.start, 3)
  const empty = Model.drainSummary([])
  assert.equal(empty.suspend, null)
  assert.equal(empty.last, null)
})

test("drainLabel formats one decimal and an em dash for unknown", () => {
  assert.equal(Model.drainLabel(0.94), "0.9%/h")
  assert.equal(Model.drainLabel(6), "6.0%/h")
  assert.equal(Model.drainLabel(NaN), "—")
  assert.equal(Model.drainLabel(-1), "—")
})

test("lidApplyCommand builds the exact elevation command", () => {
  assert.equal(Model.lidApplyCommand("./lidsleep.sh", "smart", 30), "sudo ./lidsleep.sh set smart 30")
  assert.equal(Model.lidApplyCommand("./lidsleep.sh", "smart", 45), "sudo ./lidsleep.sh set smart 60") // off-step normalizes
  assert.equal(Model.lidApplyCommand("./lidsleep.sh", "lock"), "sudo ./lidsleep.sh set lock")
  assert.equal(Model.lidApplyCommand("./lidsleep.sh", "bogus"), "sudo ./lidsleep.sh set system")
})

const manifest = require("../manifest.json")

test("manifest carries lid keys in BOTH defaults and schema without drift", () => {
  for (const k of ["lidMode", "hibernateDelayMin"]) {
    assert.ok(Object.prototype.hasOwnProperty.call(manifest.barWidget.defaults, k), k + " missing from defaults")
    const sch = manifest.barWidget.schema.find((s) => s.key === k)
    assert.ok(sch, k + " missing from schema")
    assert.strictEqual(sch.defaultValue, manifest.barWidget.defaults[k], k + " default drift between schema and defaults")
  }
})

test("every LID_MODES value survives normalizeLidMode", () => {
  for (const m of Model.LID_MODES)
    assert.equal(Model.normalizeLidMode(m.value, "system"), m.value)
})

test("lidDelayOptions returns value/label objects for every step", () => {
  const opts = Model.lidDelayOptions()
  assert.equal(opts.length, Model.LID_DELAYS.length)
  assert.deepEqual(opts[0], { value: "15", label: "15 min" })
  assert.deepEqual(opts[2], { value: "60", label: "1 h" })
  assert.deepEqual(opts[4], { value: "180", label: "3 h" })
})

test("lidDurationLabel formats minutes", () => {
  assert.equal(Model.lidDurationLabel(45), "45 min")
  assert.equal(Model.lidDurationLabel(213), "3 h 33 min")
  assert.equal(Model.lidDurationLabel(120), "2 h")
  assert.equal(Model.lidDurationLabel(0), "0 min")
  assert.equal(Model.lidDurationLabel("x"), "0 min")
})

// ---- structure pins: the lid section is wired, not just present

const fs = require("node:fs")
const path = require("node:path")
const panelSrc = fs.readFileSync(path.join(__dirname, "..", "Panel.qml"), "utf8")
const serviceSrc = fs.readFileSync(path.join(__dirname, "..", "Service.qml"), "utf8")

test("Panel carries the lid section wired to the service", () => {
  // v0.6.0: the header says WHEN, not which toggle it used to sit under.
  assert.ok(panelSrc.includes("WHEN THE LID CLOSES"))
  assert.ok(!panelSrc.includes("LID CLOSE · UNDOCKED"))
  // Panel-autonomous lid path: probes and applies directly (replacement bars
  // serve a service-less facade), persists via the bar entry API.
  assert.ok(panelSrc.includes("id: lidProc"))
  assert.ok(panelSrc.includes("id: lidApplyProc"))
  assert.ok(panelSrc.includes("function refreshLidState()"))
  assert.ok(panelSrc.includes("updateEntryInline"))
  assert.ok(!panelSrc.includes("service.setLidMode"))
  // Exclusivity: the active binding compares desired mode, never a blend with applied.
  assert.ok(panelSrc.includes("settingsView.lidMode ==="))
})

test("Service exposes the lid contract end to end", () => {
  assert.ok(serviceSrc.includes("function applyLid()"))
  assert.ok(serviceSrc.includes("function refreshLidState()"))
  assert.ok(serviceSrc.includes("Model.lidApplyCommand"))
  assert.ok(serviceSrc.includes("lidsleep.sh"))
})

// ---- v0.6.0: the 4.6 merge UX spec (design/merge-4.6-ux-spec.md §10) ----
// Every new pure Model function, pinned on the exact strings the spec names.

const HOUR = 3600
// A 10:00 UTC hour boundary, so a UTC formatter below reads "10:00".
const T0 = Date.UTC(2026, 11, 12, 10, 0, 0) / 1000
const hhmm = (seconds) => new Date(seconds * 1000).toISOString().slice(11, 16)
const bucket = (level, extra) => Object.assign({ screen: 0, plugged: 0, used: 0, level: level }, extra || {})

test("parseUsage reads the hour map; an empty file is no history, garbage is not a chart", () => {
  const raw = JSON.stringify({ [T0]: bucket(96, { screen: 115, used: 1 }) })
  const parsed = Model.parseUsage(raw)
  assert.equal(parsed[T0].level, 96)
  assert.deepEqual(Model.parseUsage("{}"), {})
  assert.deepEqual(Model.parseUsage(""), {})
  assert.deepEqual(Model.parseUsage("  \n"), {})
  assert.equal(Model.parseUsage("not json"), null)
  assert.equal(Model.parseUsage("[1,2]"), null)
  assert.equal(Model.parseUsage("42"), null)
})

test("usageChart lays 24 hour columns oldest first, as the stock chart does", () => {
  const now = T0 + 3 * HOUR + 1800 // inside the 13:00 hour
  const hours = {}
  hours[T0] = bucket(90, { screen: 600, used: 4 })
  hours[T0 + 2 * HOUR] = bucket(80, { screen: 1200, plugged: 3600, used: 2 })
  const chart = Model.usageChart(hours, now)
  assert.equal(chart.invalid, false)
  assert.equal(chart.columns.length, 24)
  // Oldest first: the first column is 23 hours before the current hour.
  assert.equal(chart.columns[0].start, T0 + 3 * HOUR - 23 * HOUR)
  const c = chart.columns
  assert.deepEqual([c[20].start, c[20].level, c[20].measured], [T0, 90, true])
  // The hour between the two readings is interpolated, still unmeasured.
  assert.deepEqual([c[21].start, c[21].level, c[21].measured], [T0 + HOUR, 85, false])
  assert.deepEqual([c[22].start, c[22].level, c[22].plugged], [T0 + 2 * HOUR, 80, 3600])
  assert.equal(c[23].measured, false, "the current hour has no bucket yet")
  assert.equal(c[23].level, -1, "nothing after the last reading to interpolate from")
  assert.equal(c[19].measured, false)
  assert.equal(chart.screen, 1800)
  assert.equal(chart.used, 6)
})

test("usageChart interpolates a gap between two readings and keeps it unmeasured", () => {
  const now = T0 + 23 * HOUR
  const hours = {}
  hours[T0] = bucket(90) // column 0
  hours[T0 + 3 * HOUR] = bucket(60) // column 3
  const c = Model.usageChart(hours, now).columns
  assert.equal(c[0].level, 90)
  assert.equal(c[1].measured, false)
  assert.ok(Math.abs(c[1].level - 80) < 1e-9)
  assert.ok(Math.abs(c[2].level - 70) < 1e-9)
  assert.equal(c[3].level, 60)
  assert.equal(c[1].change, -10)
  assert.equal(c[3].change, -10)
})

test("historyState names the four chart states", () => {
  const empty = Model.usageChart({}, T0)
  assert.equal(Model.historyState(empty, 0), "none")
  assert.equal(Model.historyState(empty, 1), "none", "cat: the file does not exist yet")
  assert.equal(Model.historyState(empty, -1), "none", "before the first probe")
  assert.equal(Model.historyState(empty, 124), "unavailable", "probe died at its deadline")
  assert.equal(Model.historyState(empty, 2), "unavailable")
  assert.equal(Model.historyState(Model.usageChart(null, T0), 0), "unavailable", "invalid JSON")
  const hours = {}
  for (let i = 0; i < 4; i++) hours[T0 + 20 * HOUR + i * HOUR] = bucket(50)
  assert.equal(Model.historyState(Model.usageChart(hours, T0 + 23 * HOUR), 0), "partial")
  const full = {}
  for (let i = 0; i < 24; i++) full[T0 + i * HOUR] = bucket(50)
  assert.equal(Model.historyState(Model.usageChart(full, T0 + 23 * HOUR), 0), "full")
})

test("usageDuration reads like the stock panel's footer", () => {
  assert.equal(Model.usageDuration(0), "0 min")
  assert.equal(Model.usageDuration(45 * 60), "45 min")
  assert.equal(Model.usageDuration(2 * HOUR + 36 * 60), "2 h 36 min")
  assert.equal(Model.usageDuration(3 * HOUR), "3 h")
})

test("usageHourText is the hovered hour's sentence", () => {
  const col = { start: T0, level: 90, change: -10, measured: true }
  assert.equal(Model.usageHourText(col, hhmm), "10:00 – 11:00 used 10%")
  assert.equal(Model.usageHourText({ ...col, change: 25 }, hhmm), "10:00 – 11:00 gained 25%")
  assert.equal(Model.usageHourText({ ...col, change: -4.5 }, hhmm), "10:00 – 11:00 used 4.5%")
  assert.equal(Model.usageHourText({ ...col, change: -4 }, hhmm), "10:00 – 11:00 used 4%")
  assert.equal(Model.usageHourText({ ...col, change: 4 }, hhmm), "10:00 – 11:00 gained 4%")
  assert.equal(Model.usageHourText({ ...col, change: 0 }, hhmm), "10:00 – 11:00")
  assert.equal(Model.usageHourText({ ...col, level: -1, change: 0 }, hhmm), "10:00 – 11:00")
  assert.equal(Model.usageHourText(null, hhmm), "")
})

test("usageSummaryParts adds a since only to a partial day", () => {
  const hours = {}
  hours[T0] = bucket(96, { screen: HOUR, used: 40 })
  hours[T0 + HOUR] = bucket(80, { screen: HOUR, used: 4 })
  hours[T0 + 2 * HOUR] = bucket(70, { screen: 36 * 60 })
  const partial = Model.usageChart(hours, T0 + 5 * HOUR)
  assert.deepEqual(Model.usageSummaryParts(partial, hhmm), ["since 10:00", "screen on 2 h 36 min", "used 44%"])
  const fullHours = {}
  for (let i = 0; i < 24; i++) fullHours[T0 + i * HOUR] = bucket(50, { screen: HOUR, used: 1 })
  const full = Model.usageChart(fullHours, T0 + 23 * HOUR)
  assert.deepEqual(Model.usageSummaryParts(full, hhmm), ["screen on 24 h", "used 24%"])
  assert.deepEqual(Model.usageSummaryParts(Model.usageChart({}, T0), hhmm), [])
})

test("heroStatusText leads with the state word", () => {
  assert.equal(Model.heroStatusText("Charging", "Injecting electrons"), "Charging · Injecting electrons")
  assert.equal(Model.heroStatusText("Fully charged", ""), "Fully charged")
  assert.equal(Model.heroStatusText("Low battery"), "Low battery")
  assert.equal(Model.heroStatusText("", "Slurping power"), "Slurping power")
})

test("powerStateKind names every hero state", () => {
  const states = { Charging: 1, Discharging: 2, FullyCharged: 3, PendingCharge: 4 }
  assert.equal(Model.powerStateKind(false, false, 0, 0, states, false, false), "noBattery")
  assert.equal(Model.powerStateKind(true, true, 2, 0.9, states, false, false), "onBattery")
  assert.equal(Model.powerStateKind(true, true, 2, 0.2, states, false, false), "low")
  assert.equal(Model.powerStateKind(true, false, 1, 0.5, states, false, false), "charging")
  assert.equal(Model.powerStateKind(true, false, 3, 1, states, false, true), "full")
  assert.equal(Model.powerStateKind(true, false, 4, 0.8, states, true, false), "held")
  assert.equal(Model.powerStateKind(true, false, 7, 0.5, states, false, false), "unknown")
})

test("powerStateWord and chargeLimitWord are the hero's leading words", () => {
  assert.equal(Model.powerStateWord("onBattery", "", ""), "On battery")
  assert.equal(Model.powerStateWord("low", "", ""), "Low battery")
  assert.equal(Model.powerStateWord("charging", "", ""), "Charging")
  assert.equal(Model.powerStateWord("full", "", ""), "Fully charged")
  assert.equal(Model.powerStateWord("unknown", "", ""), "State unknown")
  assert.equal(Model.powerStateWord("held", "80%", ""), "Held at 80%")
  assert.equal(Model.powerStateWord("held", "On", ""), "Holding charge")
  assert.equal(Model.powerStateWord("held", "", ""), "Holding charge")
  assert.equal(Model.powerStateWord("noBattery", "", "performance"), "Performance")
  assert.equal(Model.powerStateWord("noBattery", "", ""), "Plugged in")
})

test("powerStat is stat A for each hero state", () => {
  assert.deepEqual(Model.powerStat("onBattery", "8 h 52 m", ""), { label: "Time left", value: "8 h 52 m" })
  assert.deepEqual(Model.powerStat("low", "8 h 52 m", ""), { label: "Time left", value: "8 h 52 m" })
  assert.deepEqual(Model.powerStat("charging", "16 min", ""), { label: "Time to full", value: "16 min" })
  assert.deepEqual(Model.powerStat("full", "", ""), { label: "Charge", value: "Full" })
  assert.deepEqual(Model.powerStat("held", "", "80%"), { label: "Charge limit", value: "80%" })
  assert.deepEqual(Model.powerStat("unknown", "", ""), { label: "Charge", value: "unknown" })
  // Pending: no reading yet leaves the value empty (the panel shows …).
  assert.deepEqual(Model.powerStat("charging", undefined, ""), { label: "Time to full", value: "" })
})

test("Power draw says why there is no number", () => {
  assert.equal(Model.drawStatText(12.4), "12.4 W")
  assert.equal(Model.drawStatText(0), "not measurable")
  assert.equal(Model.drawStatText(undefined), "not measurable")
  assert.equal(Model.drawTooltipText("battery", -1), "Battery gauge (whole system)")
  assert.equal(Model.drawTooltipText("gpu", 0), "GPU sensor (SoC only, on AC)")
  assert.equal(Model.drawTooltipText("", 124), "Power draw probe exited 124 — retrying")
  assert.equal(Model.drawTooltipText("", -1), Model.drawUnavailableNote())
  assert.equal(Model.drawUnavailableNote(), "No sensor reports system power draw on this machine.")
})

test("Battery and Health stats drop what was not read", () => {
  assert.equal(Model.batteryStatText("72Wh", "34"), "72 Wh · 34 cycles")
  assert.equal(Model.batteryStatText("72 Wh", undefined), "72 Wh")
  assert.equal(Model.batteryStatText("", "34"), "34 cycles")
  assert.equal(Model.batteryStatText(undefined, null), "no reading")
  assert.equal(Model.healthStatText("99%"), "99%")
  assert.equal(Model.healthStatText(""), "no reading")
})

test("planFields lists the timers and adds keyboard light only with an LED", () => {
  const three = Model.planFields(false)
  assert.deepEqual(three.map((f) => f.label), ["Screensaver", "Auto-lock", "Sleep after lock"])
  const four = Model.planFields(true)
  assert.equal(four.length, 4)
  assert.deepEqual([four[3].key, four[3].label, four[3].kind], ["kbdBacklight", "Keyboard light", "kbd"])
})

test("planNote says what a change does and when the other plan starts", () => {
  assert.equal(Model.planNote("ac", true, false), "in use now — changes apply at once")
  assert.equal(Model.planNote("ac", true, true), "auto-lock is Never — sleep after lock is not used")
  assert.equal(Model.planNote("battery", false, false), "starts when you unplug")
  assert.equal(Model.planNote("ac", false, false), "starts when you plug in")
})

test("hibernateTestLabel puts the outcome on the button", () => {
  assert.equal(Model.hibernateTestLabel(false, -1), "Test hibernate")
  assert.equal(Model.hibernateTestLabel(true, -1), "Hibernating…")
  assert.equal(Model.hibernateTestLabel(false, 0), "Resumed OK")
  assert.equal(Model.hibernateTestLabel(false, 1), "Failed — exit 1")
})

test("clamshellCaption depends only on the switch", () => {
  assert.equal(Model.clamshellCaption(true), "The session stays on when the lid closes")
  assert.equal(Model.clamshellCaption(false), "The mode below also applies while docked")
})

test("lid evidence reads not yet for a type with no sleeps", () => {
  const summary = Model.drainSummary([{ start: 1, minutes: 120, type: "suspend", from: 96, to: 94 }])
  assert.equal(Model.drainStatText(summary.suspend), "1.0%/h")
  assert.equal(Model.drainStatText(summary.hibernate), "not yet")
  assert.equal(Model.drainStatText(null), "not yet")
  assert.equal(Model.lastSleepTooltip(summary.last), "2 h · 96% → 94%")
  assert.equal(Model.lastSleepTooltip(null), "")
})

test("lidLoggingCommand is its own elevated run, never part of a mode apply", () => {
  assert.equal(Model.lidLoggingCommand("./lidsleep.sh", true), "sudo ./lidsleep.sh logging on")
  assert.equal(Model.lidLoggingCommand("./lidsleep.sh", false), "sudo ./lidsleep.sh logging off")
  assert.ok(!Model.lidApplyCommand("./lidsleep.sh", "smart", 60).includes("logging"))
})

test("parseLidState reports the logging choice next to recording", () => {
  const st = Model.parseLidState('{"mode":"system","recording":true,"logging":"legacy","history":[]}')
  assert.equal(st.recording, true)
  assert.equal(st.logging, "legacy")
  assert.equal(Model.parseLidState('{"mode":"system","recording":true}').logging, "off")
  assert.equal(Model.parseLidState('{"mode":"system","recording":true,"logging":"on"}').logging, "on")
})

test("Panel carries the 4.6 merge: history chart, one POWER PLAN with tabs, selected segments", () => {
  // History: the stock 24-column chart, read through a Probe-wrapped cat.
  assert.ok(panelSrc.includes('"LAST 24 HOURS"'))
  assert.ok(panelSrc.includes("id: usageChart"))
  assert.ok(panelSrc.includes("id: usageProc"))
  assert.ok(panelSrc.includes('Probe.wrap(Probe.DEADLINE_MS.usage, ["cat", root.usagePath])'))
  assert.ok(panelSrc.includes("Model.historyState("))
  assert.ok(panelSrc.includes("Model.usageHourText("))
  assert.ok(panelSrc.includes("No history yet — Omarchy's battery service records it hourly."))
  assert.ok(panelSrc.includes("Battery history is unavailable right now — retrying…"))
  assert.ok(panelSrc.includes("usageExit: root.usageExit"))
  // One plan at a time: the tabs pick the source being edited.
  assert.ok(panelSrc.includes('"POWER PLAN"'))
  assert.ok(panelSrc.includes("id: tabs"))
  assert.ok(panelSrc.includes("Model.planNote("))
  assert.ok(panelSrc.includes("Model.planFields(root.kbdAvailable)"))
  assert.ok(!panelSrc.includes("Model.sourceHeader("), "the stacked per-source blocks are gone")
  // The hero leads with a state word; the phrase is its own Text.
  assert.ok(panelSrc.includes("Model.heroStatusText("))
  assert.ok(panelSrc.includes("Model.powerStateKind("))
  assert.ok(panelSrc.includes("Model.powerStateWord("))
  // The charge bar no longer pulses its fill.
  assert.ok(!panelSrc.includes("SequentialAnimation on opacity"))
  // Every chosen segment is a Button `selected` (bold label + selected fill).
  assert.ok(panelSrc.includes("selected: root.settingsView.lidMode === modelData.value"))
  assert.ok(panelSrc.includes("selected: root.settingsView[root.planProfileKey] === modelData.value"))
  assert.ok(panelSrc.includes("selected: root.editSource === tab.src"))
  assert.ok(!/\bactive: root\./.test(panelSrc), "no segment still uses Button `active`")
  // Stats are adjacent pairs with real values; labels are a darker foreground.
  assert.ok(panelSrc.includes("Model.powerStat("))
  assert.ok(panelSrc.includes("Model.drawStatText("))
  assert.ok(panelSrc.includes("Model.batteryStatText("))
  assert.ok(panelSrc.includes("Model.healthStatText("))
  assert.ok(panelSrc.includes("Qt.darker(root.foreground, 1.3)"))
  // One opacity gray survives: the lid probe notice, pinned byte-identical.
  assert.equal(panelSrc.split("opacity: 0.6").length - 1, 1)
  assert.equal(panelSrc.split("opacity: 0.7").length - 1, 0)
  // The hibernate test reports its outcome on the button.
  assert.ok(panelSrc.includes("Model.hibernateTestLabel("))
  assert.ok(panelSrc.includes("id: lidHibernateProc"))
  // The protection slot: a switch when supported, one line when not.
  assert.ok(panelSrc.includes("component SwitchRow"))
  assert.ok(panelSrc.includes("id: protectionNote"))
  assert.ok(panelSrc.includes("Battery protection: checking…"))
  // The keyboard catcher yields to an open dropdown popup.
  assert.ok(panelSrc.includes("blocked: root.anyPopupOpen"))
})

test("Panel: sleep logging is an explicit switch, never a mode side effect", () => {
  assert.ok(panelSrc.includes("id: lidLoggingProc"))
  assert.ok(panelSrc.includes("Model.lidLoggingCommand("))
  assert.ok(panelSrc.includes("id: sleepLoggingRow"))
})
