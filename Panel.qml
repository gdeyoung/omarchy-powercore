import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.UPower
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model
import "Probe.js" as Probe

// The gdeyoung.powercore popup. Reads state from the service, calls its
// functions, and never computes policy or touches the system itself.
// Layout and copy follow design/merge-4.6-ux-spec.md (v0.6.0): every word
// the panel shows is decided in Model.js, so the tests can pin it; the QML
// only renders.
Panel {
  id: root
  moduleName: "gdeyoung.powercore"
  ipcTarget: "gdeyoung.powercore"
  // The single IpcHandler for this target lives here so it can expose status
  // from the service next to open/close.
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null

  // Resolved lazily, never cached as null: the service singleton registers
  // after bar widgets are created, so a one-shot binding at creation time
  // froze null forever (why v0.4.0 IPC `status` answered "not loaded").
  // Mutators re-resolve on entry; a one-shot timer heals the visual chain.
  property var service: null
  function resolveService() {
    if (!service && bar && bar.shell && typeof bar.shell.serviceFor === "function")
      service = bar.shell.serviceFor("gdeyoung.powercore");
    return service;
  }
  readonly property color foreground: bar ? bar.foreground : Color.foreground
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property var device: UPower.displayDevice
  readonly property bool batteryPresent: !!(device && device.isPresent)
  readonly property string source: UPower.onBattery ? "battery" : "ac"
  readonly property int percentage: batteryPresent ? Math.round(Number(device.percentage || 0) * 100) : -1
  readonly property var upowerStates: ({
      Charging: UPowerDeviceState.Charging,
      Discharging: UPowerDeviceState.Discharging,
      FullyCharged: UPowerDeviceState.FullyCharged,
      PendingCharge: UPowerDeviceState.PendingCharge
    })
  readonly property bool onBattery: UPower.onBattery
  readonly property real batteryFraction: Model.batteryFraction(device)
  readonly property bool chargeThresholdActive: Model.chargeThresholdActive(device, onBattery, upowerStates)
  readonly property bool fullyCharged: batteryPresent && device.state === UPowerDeviceState.FullyCharged && !chargeThresholdActive
  readonly property bool batteryFull: fullyCharged || (!onBattery && batteryFraction >= 1)
  readonly property string batteryIcon: Model.batteryIcon(device, onBattery, upowerStates)

  // What this machine offers; the service decides once, the panel hides the
  // rest. Before the service is up, assume the least: no battery, no lid, no LED.
  // Hardware facts: service-backed when available, else probed locally —
  // under replacement bars the service facade is null and the local probe is
  // the ONLY lid-presence source (the lid section hangs off hardware.clamshell).
  property bool lidSwitchPresent: false
  readonly property var hardware: service ? service.hardware : Model.hardware(batteryPresent, lidSwitchPresent, false)

  // ---- Probe lifecycle (v0.5.1): the panel's own one-shot runs, under the
  // same deadlines as the service's (Probe.js). Last exit code per probe: 0 =
  // clean, 124/137 = killed at the deadline. Merged into status().probe.panel.
  property int lidSwitchExit: -1
  property int batteryExit: -1
  property int usageExit: -1
  property int lidExit: -1
  property int probeFailures: 0
  property int probeDeadlines: 0
  readonly property int lidDeadlineMs: Probe.DEADLINE_MS.lidState

  function noteProbeExit(which, code) {
    if (which === "lidSwitch")
      root.lidSwitchExit = code;
    else if (which === "battery")
      root.batteryExit = code;
    else if (which === "usage")
      root.usageExit = code;
    else
      root.lidExit = code;
    if (code !== 0)
      root.probeFailures++;
    if (code === 124 || code === 137)
      root.probeDeadlines++;
  }

  Process {
    id: lidSwitchProbe
    command: Probe.wrap(Probe.DEADLINE_MS.lidProbe, ["bash", "-c", "ls /proc/acpi/button/lid 2>/dev/null"])
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.lidSwitchPresent = Model.parseLidProbe(text)
    }
    onExited: function (code) { root.noteProbeExit("lidSwitch", code) }
    running: true
  }
  readonly property var sources: hardware.sources
  readonly property string activeProfile: service ? service.activeProfile : ""

  // Stats from omarchy-battery-status, refreshed while the panel is open.
  // `batteryInfoPending`: no run has finished yet (…); a run that finished
  // with nothing readable shows words instead.
  property var batteryInfo: ({})
  readonly property bool batteryInfoPending: Object.keys(batteryInfo).length === 0 && batteryExit === -1
  property int phraseIndex: 0
  readonly property string chargeLimitText: {
    var text = Model.chargeLimitLabel(service ? service.chargeState : null, batteryInfo.threshold || "");
    // The gauge's "-" is its "unknown" marker; the hero never shows a bare dash.
    return text === "-" ? "On" : text;
  }

  // ---- Hero state (v0.6.0): the panel leads with the word for what the power
  // is doing; the rotating phrase follows it and is the only thing that blinks.
  readonly property string powerKind: Model.powerStateKind(batteryPresent, onBattery, device ? device.state : 0, batteryFraction, upowerStates, chargeThresholdActive, batteryFull)
  readonly property string powerWord: Model.powerStateWord(powerKind, chargeLimitText, activeProfile)
  readonly property var activePhrases: powerKind === "charging" ? Model.CHARGING_PHRASES : (powerKind === "onBattery" ? Model.ON_BATTERY_PHRASES : [])
  readonly property bool rotatingPhrases: activePhrases.length > 0
  readonly property string heroPhrase: rotatingPhrases ? activePhrases[phraseIndex % activePhrases.length] : ""
  readonly property string heroStatusText: Model.heroStatusText(powerWord, heroPhrase)
  readonly property string heroTitle: Model.heroTitle(batteryPresent)
  // Low battery is the one state the hero shouts in: word, icon and bar fill.
  readonly property bool powerLow: powerKind === "low"
  readonly property color heroStatusColor: powerLow ? Color.urgent : Qt.darker(root.foreground, 1.3)

  // Live draw from the service sampler.
  readonly property real drawWatts: service && service.drawSample ? service.drawSample.watts : 0
  readonly property string drawMethod: service && service.drawSample ? service.drawSample.mode : ""
  readonly property int drawExit: service ? service.drawExit : -1
  // Without the service (a replacement bar) nothing samples: not pending, just
  // not measurable — never a permanent "…".
  readonly property bool drawPending: !!service && drawWatts <= 0 && drawMethod === "" && drawExit === -1
  readonly property string drawText: drawPending ? "…" : Model.drawStatText(drawWatts)
  readonly property string drawTooltip: drawPending ? "" : Model.drawTooltipText(drawMethod, drawExit)
  readonly property string drawSuffix: drawMethod === "gpu" ? "SoC only" : ""

  function updateBatteryInfo(raw) {
    var next = Model.parseKeyValue(raw);
    // Keep last known good data across a transient empty read (plug events).
    if (Object.keys(next).length === 0)
      return;
    batteryInfo = next;
  }

  // Stat A (what the battery is doing), B (draw), C (battery), D (health).
  readonly property var statPower: Model.powerStat(powerKind, batteryInfo.time || "", chargeLimitText)
  readonly property string statPowerText: statPower.value !== "" ? statPower.value : (batteryInfoPending ? "…" : "no reading")
  function batteryStat(text) {
    return root.batteryInfoPending ? "…" : text;
  }
  // A failed read with an older sample on screen says so.
  readonly property string staleReadingTooltip: batteryExit > 0 ? "Last good reading; probe exited " + batteryExit + " — retrying" : ""

  Process {
    id: batteryProc
    command: Probe.wrap(Probe.DEADLINE_MS.battery, ["omarchy-battery-status", "--shell"])
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.updateBatteryInfo(text)
    }
    onExited: function (code) { root.noteProbeExit("battery", code) }
  }

  function refreshBattery() {
    if (batteryPresent && !batteryProc.running)
      batteryProc.running = true;
  }

  // ---- Last 24 hours (v0.6.0): the stock 4.6 battery history, read from the
  // file Omarchy's own battery service writes hourly. Path built the way the
  // service builds its state dir, so XDG_STATE_HOME is honored.
  readonly property string usagePath: (Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state") + "/omarchy/battery/usage.json"
  property var usageRaw: ({})
  property real usageAt: 0
  readonly property var usage: Model.usageChart(usageRaw, usageAt)
  readonly property int usageMeasured: {
    var n = 0;
    var columns = root.usage.columns;
    for (var i = 0; i < columns.length; i++)
      if (columns[i].measured)
        n++;
    return n;
  }
  readonly property string usageState: Model.historyState(usage, usageExit)
  readonly property bool usageHasChart: usageState === "partial" || usageState === "full"
  readonly property string usageSummaryText: Model.usageSummaryParts(usage, function (seconds) {
    return root.usageTime(seconds);
  }).join(" · ")

  function usageTime(seconds) {
    return Qt.locale(Commons.I18n.formatLocale).toString(new Date(seconds * 1000), "HH:mm");
  }

  Process {
    id: usageProc
    command: Probe.wrap(Probe.DEADLINE_MS.usage, ["cat", root.usagePath])
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        root.usageRaw = Model.parseUsage(text);
        root.usageAt = Math.floor(Date.now() / 1000);
      }
    }
    onExited: function (code) { root.noteProbeExit("usage", code) }
  }

  function refreshUsage() {
    if (batteryPresent && !usageProc.running)
      usageProc.running = true;
  }

  Timer {
    id: usageTimer
    interval: 60000
    running: root.opened && root.batteryPresent
    repeat: true
    onTriggered: root.refreshUsage()
  }

  Timer {
    interval: 5000
    running: root.opened
    repeat: true
    onTriggered: root.refreshBattery()
  }

  Timer {
    interval: 2800
    running: root.opened && root.rotatingPhrases
    repeat: true
    onTriggered: phraseSwap.restart()
  }

  // Only the phrase fades; the state word next to it never blinks.
  SequentialAnimation {
    id: phraseSwap
    PropertyAnimation {
      target: heroPhraseLabel
      property: "opacity"
      to: 0.0
      duration: 180
      easing.type: Easing.OutQuad
    }
    ScriptAction {
      script: {
        var n = root.activePhrases.length;
        if (n > 0)
          root.phraseIndex = (root.phraseIndex + 1) % n;
      }
    }
    PropertyAnimation {
      target: heroPhraseLabel
      property: "opacity"
      to: 1.0
      duration: 260
      easing.type: Easing.InQuad
    }
  }

  onRotatingPhrasesChanged: {
    if (!rotatingPhrases) {
      phraseSwap.stop();
      heroPhraseLabel.opacity = 1.0;
    }
  }
  readonly property var profiles: service ? service.profiles : []
  readonly property var profileOptions: Model.profileOptions(profiles)
  readonly property var settingsView: Model.normalizeSettings(root.settings, profiles)

  // ---- Charge control. The slot under the stats is a switch where the
  // firmware offers one, one line where it does not, and never empty on a
  // battery. `chargeProbed` is false only until the service's first run ends.
  readonly property var chargeCapability: service ? service.chargeCapability : Model.chargeCapability(null)
  readonly property int chargeExit: service ? service.chargeProbeExit : -1
  readonly property bool chargeProbed: service ? service.chargeProbeExit !== -1 : true
  readonly property bool chargeLimitEnabled: service ? service.chargeLimitEnabled : false
  readonly property bool chargeBusy: service ? service.chargeBusy : false
  readonly property bool externalScreen: service ? service.externalScreen : false

  // A run that died with nothing to show: the line says so; the exit code is
  // in its tooltip. Without the service there is no probe and no failure.
  readonly property bool chargeUnavailable: chargeProbed && chargeExit > 0 && !chargeCapability.available

  function chargeNoteText() {
    if (!chargeProbed)
      return "Battery protection: checking…";
    if (chargeUnavailable)
      return "Battery protection: unavailable right now — retrying…";
    return "Battery protection: " + chargeCapability.description;
  }

  // ---- Power plan. One plan on screen at a time: the live source's unless
  // the user picks the other tab (planPick, in-memory). Settings persist
  // through the bar facade; the live plan applies at once, the other only
  // persists (service behavior, unchanged).
  property string planPick: ""
  readonly property string editSource: sources.indexOf(planPick) >= 0 ? planPick : source
  readonly property string planProfileKey: Model.sourceKey(editSource, "profile")
  readonly property bool planLockNever: settingsView[Model.sourceKey(editSource, "lock")] === Model.NEVER
  readonly property var planFields: Model.planFields(root.kbdAvailable)
  readonly property string planNoteText: Model.planNote(editSource, editSource === source, planLockNever)

  // ---- Lid close behavior (vendored daferia.lid-sleep mechanism): APPLIED
  // state probed DIRECTLY by this panel (lidsleep.sh json) — never via
  // bar.shell.serviceFor, which replacement bars (e.g. ultrawide-bar)
  // deliberately serve as a service-less facade. DESIRED lives in settings;
  // the two diverge until the user runs the elevated apply.
  property var lidState: null
  readonly property bool lidPending: Model.lidPending(settingsView.lidMode, settingsView.hibernateDelayMin, lidState)
  readonly property string lidScriptPath: Qt.resolvedUrl("lidsleep.sh").toString().replace("file://", "")
  readonly property bool lidHibernationReady: !lidState || lidState.hibernationReady
  readonly property bool lidHasHistory: !!lidState && !!lidState.history && lidState.history.length > 0
  readonly property var lidDrain: Model.drainSummary(lidState && lidState.history ? lidState.history : [])
  readonly property bool hibernateRowVisible: settingsView.lidMode === "smart" || settingsView.lidMode === "hibernate"
  function lastSleep(type) {
    if (!lidState || !lidState.history)
      return null;
    for (var i = lidState.history.length - 1; i >= 0; i--)
      if (lidState.history[i].type === type)
        return lidState.history[i];
    return null;
  }
  readonly property var lidLastSuspend: root.lastSleep("suspend")
  readonly property var lidLastHibernate: root.lastSleep("hibernate")

  // Sleep logging is the user's explicit choice (v0.6.0, marketplace review
  // #16196): the root hook is installed only by `lidsleep.sh logging on`, never
  // as a side effect of a lid mode. `logging` is what the script reports:
  // off | on (chosen and installed) | legacy (installed by an earlier version).
  readonly property string lidLogging: lidState ? lidState.logging : "off"
  property bool loggingWanted: false
  property bool loggingAsked: false
  readonly property bool lidLoggingPending: loggingAsked && !!lidState && lidState.recording !== loggingWanted
  property int hibernateTestExit: -1
  readonly property bool hibernateTestRunning: lidHibernateProc.running
  readonly property bool hibernateTestFailed: !hibernateTestRunning && hibernateTestExit > 0

  Component.onCompleted: refreshLidState()

  // Applied-lid probe: this panel's own lidsleep.sh json reader. Runs at
  // startup, on open, and on the pending-poll cadence. A failed probe keeps
  // the last known state rather than blanking the section.
  Process {
    id: lidProc
    command: Probe.wrap(Probe.DEADLINE_MS.lidState, [root.lidScriptPath, "json"])
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var next = Model.parseLidState(text);
        if (next)
          root.lidState = next;
      }
    }
    onExited: function (code) { root.noteProbeExit("lid", code) }
  }

  function refreshLidState() {
    if (!lidProc.running)
      lidProc.running = true;
  }

  // The elevation terminal. The launcher execs uwsm-app, so this process
  // exits when the terminal OPENS, not when the password is typed — the
  // pending poll re-probes and the strip clears itself once applied.
  // unwrapped: the launcher execs into the terminal process; a deadline that
  // fired while the sudo prompt was open would kill the user's terminal.
  Process {
    id: lidApplyProc
    command: ["omarchy-launch-floating-terminal-with-presentation"].concat(
      Model.lidApplyCommand(root.lidScriptPath, root.settingsView.lidMode, root.settingsView.hibernateDelayMin).split(" "))
  }

  // The sleep-logging choice takes the same terminal and the same sudo path
  // as the apply: installing a root hook needs the password, and it is never
  // part of a mode apply.
  // unwrapped: same launcher as lidApplyProc — it execs into the terminal.
  Process {
    id: lidLoggingProc
    command: ["omarchy-launch-floating-terminal-with-presentation"].concat(
      Model.lidLoggingCommand(root.lidScriptPath, root.loggingWanted).split(" "))
  }

  // CanHibernate is "yes" for the active session: no elevation needed.
  // unwrapped: systemctl hibernate spans the hibernate itself — a deadline
  // clocking across the suspend would misreport on resume.
  Process {
    id: lidHibernateProc
    command: ["systemctl", "hibernate"]
    onExited: function (code, status) {
      // Seen after resume. A crash reports exit code 0 with a non-normal
      // status: that is a failure, never "Resumed OK".
      root.hibernateTestExit = code !== 0 ? code : (status === 0 ? 0 : 1);
    }
  }

  // Keyboard backlight live state from the service.
  readonly property bool kbdAvailable: service ? service.kbdAvailable : false
  readonly property int kbdPercent: service && service.appliedKbdPercent !== undefined ? service.appliedKbdPercent : 0
  readonly property int kbdMax: service ? service.kbdLedMax : 0
  readonly property var kbdLedName: service ? service.kbdLedName : ""

  // ---- Keyboard cursor. Rows top → bottom, each named; the row on screen
  // decides how many cells it holds (rowLength). The cursor is tracked by
  // NAME, so a row appearing or vanishing (the apply strip, the clamshell
  // switch while docking) never lands it on a different control. "" = parked.
  readonly property var cursorRows: {
    var rows = [];
    if (chargeCapability.available)
      rows.push("charge");
    if (hardware.clamshell) {
      if (externalScreen)
        rows.push("clamshell");
      rows.push("lidGrid");
      rows.push("sleepLogging");
      if (hibernateRowVisible)
        rows.push("lidHibernate");
      if (lidPending)
        rows.push("lidApply");
    }
    if (sources.length > 1)
      rows.push("planTabs");
    rows.push("planProfile");
    rows.push("planFields");
    return rows;
  }
  property string cursorKind: ""
  property int cursorIndex: 0
  readonly property int cursorRow: cursorKind === "" ? -1 : cursorRows.indexOf(cursorKind)
  readonly property bool cursorActive: cursorRow >= 0

  // True while a dropdown popup owns the keys; the key catcher yields then.
  property bool anyPopupOpen: false
  function recountPopups() {
    var open = !!(lidDelayControl && lidDelayControl.popupOpen);
    for (var i = 0; i < fieldRepeater.count && !open; i++) {
      var field = fieldRepeater.itemAt(i);
      open = !!(field && field.dropdown && field.dropdown.popupOpen);
    }
    root.anyPopupOpen = open;
  }

  function rowLength(row) {
    var kind = cursorRows[row];
    if (kind === "lidGrid")
      return Model.LID_MODES.length;
    if (kind === "lidHibernate")
      return settingsView.lidMode === "smart" ? 2 : 1;
    if (kind === "planTabs")
      return sources.length;
    if (kind === "planProfile")
      return Math.max(1, profileOptions.length);
    if (kind === "planFields")
      return Math.max(1, planFields.length);
    return 1;
  }

  function parkCursor(kind, index) {
    if (cursorRows.indexOf(kind) < 0)
      return;
    cursorKind = kind;
    cursorIndex = index;
  }

  function setChargeLimit(enabled) {
    resolveService();
    if (service)
      service.setChargeLimit(enabled);
  }

  function setClamshell(enabled) {
    resolveService();
    if (service)
      service.setClamshell(enabled);
  }

  // Settings persist through the bar facade (updateEntryInline works under
  // both the first-party bar and replacement bars); applied state changes
  // only through the elevated lidsleep.sh apply.
  function persistSettings(patch) {
    var next = {};
    for (var k in settings)
      next[k] = settings[k];
    for (var key in patch)
      next[key] = patch[key];
    settings = next;
    if (bar && bar.shell && typeof bar.shell.updateEntryInline === "function")
      bar.shell.updateEntryInline("gdeyoung.powercore", next);
  }

  function setLidMode(mode) {
    persistSettings({ lidMode: Model.normalizeLidMode(mode, settingsView.lidMode) });
  }

  function setLidDelay(minutes) {
    persistSettings({ hibernateDelayMin: Model.normalizeLidDelay(minutes, settingsView.hibernateDelayMin) });
  }

  function applyLid() {
    if (!lidPending || lidApplyProc.running)
      return;
    lidApplyProc.running = true;
  }

  function testHibernate() {
    if (!lidHibernationReady || lidHibernateProc.running)
      return;
    hibernateTestExit = -1;
    lidHibernateProc.running = true;
  }

  function setSleepLogging(on) {
    loggingWanted = on;
    loggingAsked = true;
    if (!lidLoggingProc.running)
      lidLoggingProc.running = true;
  }

  function toggleSleepLogging() {
    if (!lidState)
      return;
    // A hook an earlier version installed without asking is on, but not the
    // user's choice: one click claims it. Removing it needs no click — the
    // next lid apply does that.
    if (lidLogging === "legacy") {
      setSleepLogging(true);
      return;
    }
    setSleepLogging(!lidState.recording);
  }

  function lidModeEnabled(value) {
    if ((value === "smart" || value === "hibernate") && !lidHibernationReady)
      return false;
    return true;
  }

  function lidModeTooltip(mode) {
    return lidModeEnabled(mode) ? Model.lidModeSummary(mode, settingsView.hibernateDelayMin) : "Needs hibernation setup";
  }

  function lidTestTooltip() {
    if (hibernateTestFailed)
      return "systemctl hibernate failed. If this repeats, run `omarchy hibernation setup`.";
    return lidHibernationReady ? "Hibernates now — no password needed" : "Needs hibernation setup";
  }

  function drainTooltip(type) {
    var d = lidDrain ? lidDrain[type] : null;
    return d ? "Average over " + d.count + " logged sleep" + (d.count === 1 ? "" : "s") : "No sleep of this type logged yet";
  }

  function lastSleepTooltip(last) {
    return last ? Model.lastSleepTooltip(last) : "No sleep of this type logged yet";
  }

  function sleepLoggingCaption() {
    if (!lidState)
      return "Checking…";
    if (lidLoggingPending)
      return "Applying…";
    if (lidLogging === "legacy")
      return "On, left by an earlier version — applying a lid mode removes it. Click to keep it as your choice.";
    if (lidLogging === "on")
      return lidHasHistory ? "On — a root hook notes the battery level around each sleep" : "On — sleep drain shows up after the first closed-lid sleep";
    return lidHasHistory ? "Off — the sleeps already logged stay listed" : "No sleep data yet — turn on sleep logging to record it";
  }

  function statusJson() {
    resolveService();
    var status = service ? JSON.parse(service.statusJson()) : {
      service: "not loaded"
    };
    // The lid block is computed locally — it must be present under
    // replacement bars where the service facade is unavailable.
    status.lid = {
      probed: !!lidState,
      applied: lidState ? lidState.mode : "",
      appliedDelayMin: lidState ? lidState.delayMin : 0,
      hibernationReady: lidHibernationReady,
      recording: !!(lidState && lidState.recording),
      logging: lidLogging,
      loggingPending: lidLoggingPending,
      desired: settingsView.lidMode,
      desiredDelayMin: settingsView.hibernateDelayMin,
      pending: lidPending,
      hibernateTestExit: hibernateTestExit
    };
    status.plan = {
      pick: planPick,
      editing: editSource,
      live: source,
      fields: planFields.length
    };
    status.history = {
      state: usageState,
      path: usagePath,
      measured: usageMeasured,
      screen: usage.screen,
      used: usage.used
    };
    status.opened = root.opened;
    status.cursor = {
      row: root.cursorRow,
      kind: root.cursorKind,
      index: root.cursorIndex
    };
    // The panel's own probe exits ride along with the service's probe block
    // (which is absent under a service-less facade, hence the fallback).
    status.probe = status.probe || {};
    status.probe.panel = {
      lidSwitchExit: root.lidSwitchExit,
      batteryExit: root.batteryExit,
      usageExit: root.usageExit,
      lidExit: root.lidExit,
      failures: root.probeFailures,
      deadlines: root.probeDeadlines,
      deadlineMs: {
        lidSwitch: Probe.DEADLINE_MS.lidProbe,
        battery: Probe.DEADLINE_MS.battery,
        usage: Probe.DEADLINE_MS.usage,
        lid: Probe.DEADLINE_MS.lidState
      }
    };
    return JSON.stringify(status);
  }

  function setProfile(src, value) {
    resolveService();
    if (service)
      service.setProfile(src, value);
  }

  function setDelay(src, field, seconds) {
    resolveService();
    if (service)
      service.setDelay(src, field, seconds);
  }

  function setKbdSource(src, percent) {
    resolveService();
    if (service)
      service.setKbdSource(src, percent);
  }

  function moveCursor(dx, dy) {
    var rows = cursorRows.length;
    if (rows === 0)
      return;
    if (!cursorActive) {
      // First arrow press: the plan on screen, at its applied profile.
      var applied = profileOptions.map(function (o) {
        return o.value;
      }).indexOf(settingsView[planProfileKey]);
      parkCursor("planProfile", Math.max(0, applied));
      return;
    }
    if (dy !== 0)
      cursorKind = cursorRows[(cursorRow + (dy > 0 ? 1 : -1) + rows) % rows];
    var len = rowLength(cursorRow);
    if (dx !== 0)
      cursorIndex = (cursorIndex + (dx > 0 ? 1 : -1) + len) % len;
    cursorIndex = Math.min(cursorIndex, len - 1);
  }

  function activateCursor() {
    if (!cursorActive)
      return;
    if (cursorKind === "charge") {
      if (!chargeBusy)
        setChargeLimit(!chargeLimitEnabled);
      return;
    }
    if (cursorKind === "clamshell") {
      setClamshell(!settingsView.clamshell);
      return;
    }
    if (cursorKind === "lidGrid") {
      var opt = Model.LID_MODES[cursorIndex];
      if (opt && lidModeEnabled(opt.value))
        setLidMode(opt.value);
      return;
    }
    if (cursorKind === "sleepLogging") {
      if (!lidLoggingPending)
        toggleSleepLogging();
      return;
    }
    if (cursorKind === "lidHibernate") {
      if (settingsView.lidMode === "smart" && cursorIndex === 0) {
        lidDelayControl.open();
      } else {
        testHibernate();
      }
      return;
    }
    if (cursorKind === "lidApply") {
      applyLid();
      return;
    }
    if (cursorKind === "planTabs") {
      if (cursorIndex < sources.length)
        planPick = sources[cursorIndex];
      return;
    }
    if (cursorKind === "planProfile") {
      if (cursorIndex < profileOptions.length)
        setProfile(editSource, profileOptions[cursorIndex].value);
      return;
    }
    var field = fieldRepeater.itemAt(cursorIndex);
    if (field && field.dropdown && typeof field.dropdown.open === "function")
      field.dropdown.open();
  }

  onLidPendingChanged: {
    // The apply row vanishes with the pending state; park the cursor if it
    // was standing there.
    if (!lidPending && root.cursorKind === "lidApply")
      root.cursorKind = "";
  }

  IpcHandler {
    target: "gdeyoung.powercore"

    function open(): void {
      root.open();
    }
    function close(): void {
      root.close();
    }
    function show(): void {
      root.open();
    }
    function hide(): void {
      root.close();
    }
    function toggle(): void {
      root.toggle();
    }
    function status(): string {
      return root.statusJson();
    }
    function setProfile(source: string, profile: string): string {
      root.setProfile(source, profile);
      return root.statusJson();
    }
    function setDelay(source: string, field: string, seconds: string): string {
      root.setDelay(source, field, seconds);
      return root.statusJson();
    }
    function setChargeLimit(enabled: string): string {
      root.setChargeLimit(enabled === "true");
      return root.statusJson();
    }
    function setClamshell(enabled: string): string {
      root.setClamshell(enabled === "true");
      return root.statusJson();
    }
    function setKbd(source: string, percent: string): string {
      root.setKbdSource(source, percent);
      return root.statusJson();
    }
    function setLidMode(mode: string): string {
      root.setLidMode(mode);
      return root.statusJson();
    }
    function setLidDelay(minutes: string): string {
      root.setLidDelay(Number(minutes));
      return root.statusJson();
    }
    function applyLid(): string {
      root.applyLid();
      return root.statusJson();
    }
    function refreshLid(): string {
      if (root.service)
        root.service.refreshLidState();
      return root.statusJson();
    }
  }

  onOpenedChanged: {
    cursorKind = "";
    if (opened) {
      // The test's outcome stays on the button until the panel reopens.
      hibernateTestExit = -1;
      loggingWanted = !!lidState && !!lidState.recording;
      loggingAsked = false;
      refreshBattery();
      refreshLidState();
      refreshUsage();
      if (service) {
        service.refreshProfiles();
        service.refreshCharge();
        service.refreshDraw();
      }
    }
  }

  // Late heal for the visual chain: give the service singleton a beat to
  // register after bar creation, then resolve once.
  Timer {
    interval: 600
    running: true
    repeat: false
    onTriggered: root.resolveService()
  }

  // While a lid change is pending (password not entered yet), re-read the
  // applied state so the pending strip clears itself the moment the
  // drop-ins land. Also while no state has ever been read: a probe run that
  // died (deadline or otherwise) leaves none, and the poll is what retries.
  // The sleep-logging choice waits for the same password, on the same poll.
  Timer {
    id: lidPollTimer
    interval: 5000
    running: root.opened && (root.lidPending || !root.lidState || root.lidLoggingPending)
    repeat: true
    onTriggered: root.refreshLidState()
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root  // widget-owner without close() lets KeyboardPanel.close()
                 // assign open=false statically, severing the open binding
                 // on first dismiss-overlay close (panel wedges until reload)
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(440))
    contentHeight: panel.fittedContentHeight(column.implicitHeight)

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      // A dropdown popup owns the keys while it is open (its list walks
      // with the same arrows); the panel cursor freezes until it closes.
      blocked: root.anyPopupOpen
      onMoveRequested: function (dx, dy) {
        root.moveCursor(dx, dy);
      }
      onActivateRequested: root.activateCursor()
      onCloseRequested: root.close()
      onTabRequested: function (direction) {
        root.switchPanel(direction);
      }

      Column {
        id: column
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        spacing: Style.spacing.panelGap

        // ---------- Hero: battery icon · title/status · percentage ----------
        // Geometry unchanged: icon, labels, percent. The status is a Row of
        // two Texts — the state word, then the phrase that rotates.
        Item {
          width: parent.width
          implicitHeight: Math.max(heroIcon.implicitHeight, heroLabels.implicitHeight, heroPercent.implicitHeight)

          Text {
            id: heroIcon
            textFormat: Text.PlainText
            text: root.batteryIcon
            color: root.powerLow ? Color.urgent : root.foreground
            font.family: root.fontFamily
            font.pixelSize: Style.font.display
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            Behavior on color {
              ColorAnimation {
                duration: 200
              }
            }
          }

          Column {
            id: heroLabels
            anchors.left: heroIcon.right
            anchors.leftMargin: Style.spacing.xxxl
            anchors.right: heroPercent.left
            anchors.rightMargin: Style.spacing.xl
            anchors.verticalCenter: parent.verticalCenter
            spacing: Style.spacing.xxs

            Text {
              textFormat: Text.PlainText
              text: root.heroTitle
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.title
              font.bold: true
              elide: Text.ElideRight
              width: parent.width
            }

            Row {
              id: heroStatus
              spacing: 0
              // One source of truth for the separator: the phrase Text is
              // the tail of the joined line.
              readonly property string line: Model.heroStatusText(root.powerWord, root.heroPhrase).toUpperCase()

              Text {
                id: heroWord
                textFormat: Text.PlainText
                text: root.powerWord.toUpperCase()
                color: root.heroStatusColor
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                font.letterSpacing: 1.2
              }

              Text {
                id: heroPhraseLabel
                textFormat: Text.PlainText
                text: heroStatus.line.slice(heroWord.text.length)
                color: root.heroStatusColor
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                font.letterSpacing: 1.2
                width: Math.max(0, Math.min(implicitWidth, heroLabels.width - heroWord.width))
                elide: Text.ElideRight
                Behavior on color {
                  ColorAnimation {
                    duration: 200
                  }
                }
              }
            }
          }

          Text {
            id: heroPercent
            visible: root.batteryPresent
            textFormat: Text.PlainText
            text: root.batteryPresent ? root.percentage + "%" : ""
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: Style.font.displayLarge
            font.bold: true
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
          }
        }

        // ---------- Battery level bar: static truth, no pulse ----------
        Item {
          visible: root.batteryPresent
          width: parent.width
          implicitHeight: Style.spacing.lg

          Rectangle {
            id: barTrack
            anchors.fill: parent
            radius: height / 2
            color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)
          }

          Rectangle {
            id: barFill
            anchors.left: barTrack.left
            anchors.verticalCenter: barTrack.verticalCenter
            height: barTrack.height
            radius: barTrack.radius
            color: root.powerLow ? Color.urgent : root.foreground
            width: Math.max(barTrack.height, barTrack.width * root.batteryFraction)
            Behavior on width {
              NumberAnimation {
                duration: 320
                easing.type: Easing.OutCubic
              }
            }
            Behavior on color {
              ColorAnimation {
                duration: 200
              }
            }
          }
        }

        // ---------- Stats: adjacent label · value pairs, two to a line ----------
        Column {
          id: stats
          visible: root.hardware.battery
          width: parent.width
          spacing: Style.spacing.labelGap

          Row {
            width: parent.width
            spacing: Style.spacing.huge

            InfoPair {
              label: root.statPower.label
              value: root.statPowerText
              tooltipText: root.staleReadingTooltip
            }

            InfoPair {
              label: "Power draw"
              value: root.drawText
              suffix: root.drawSuffix
              tooltipText: root.drawTooltip
            }
          }

          Row {
            width: parent.width
            spacing: Style.spacing.huge

            InfoPair {
              label: "Battery"
              value: root.batteryStat(Model.batteryStatText(root.batteryInfo.size, root.batteryInfo.cycles))
              tooltipText: root.staleReadingTooltip
            }

            InfoPair {
              label: "Health"
              value: root.batteryStat(Model.healthStatText(root.batteryInfo.health))
              tooltipText: root.staleReadingTooltip
            }
          }
        }

        // ---------- Charge control: one fixed slot under the stats ----------
        // A switch where the firmware offers control; otherwise one line.
        Text {
          id: protectionNote
          visible: root.hardware.chargeControl && !root.chargeCapability.available
          textFormat: Text.PlainText
          width: parent.width
          wrapMode: Text.Wrap
          text: root.chargeNoteText()
          color: Qt.darker(root.foreground, 1.3)
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption

          MouseArea {
            id: chargeNoteMouse
            anchors.fill: parent
            hoverEnabled: true
            enabled: root.chargeUnavailable
          }

          PanelToolTip {
            visible: root.chargeUnavailable && chargeNoteMouse.containsMouse
            delay: 0
            fontFamily: root.fontFamily
            text: "Charge probe exited " + root.chargeExit
            y: -height - Style.space(6)
          }
        }

        PanelSeparator {
          visible: root.hardware.battery
          foreground: root.foreground
        }

        // ---------- Last 24 hours: level, external power (stock 4.6 chart) ----------
        Column {
          id: usageSection
          visible: root.hardware.battery
          width: parent.width
          spacing: Style.space(10)

          readonly property int hoveredIndex: chartMouse.containsMouse
            ? Math.max(0, Math.min(23, Math.floor(chartMouse.mouseX / usageChart.slot))) : -1
          readonly property var hovered: hoveredIndex >= 0 && root.usage.columns.length === 24 ? root.usage.columns[hoveredIndex] : null
          readonly property string hoverText: Model.usageHourText(hovered, function (seconds) {
            return root.usageTime(seconds);
          })

          Row {
            width: parent.width
            spacing: Style.spacing.md

            PanelSectionHeader {
              id: usageHeader
              text: "LAST 24 HOURS"
              foreground: root.foreground
              fontFamily: root.fontFamily
            }

            Item {
              width: Math.max(0, parent.width - usageHeader.width - usageSummary.width - parent.spacing * 2)
              height: 1
            }

            Text {
              id: usageSummary
              visible: root.usageHasChart
              textFormat: Text.PlainText
              text: root.usageSummaryText
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.bodySmall
              width: Math.min(implicitWidth, Math.max(0, usageSection.width - usageHeader.width - parent.spacing * 2))
              elide: Text.ElideRight
              anchors.verticalCenter: parent.verticalCenter
            }
          }

          // One column per hour, oldest first: the level as a bar (dimmed
          // where it is only the line between two readings) over a strip for
          // the part of the hour on external power. Stock geometry verbatim.
          Item {
            id: usageChart
            visible: root.usageHasChart
            width: parent.width
            implicitHeight: levelHeight + Style.space(3) + stripHeight

            readonly property real slot: width / 24
            readonly property int levelHeight: Style.space(36)
            readonly property int stripHeight: Style.space(3)

            Repeater {
              model: root.usage.columns

              Item {
                id: hourColumn
                required property var modelData
                required property int index

                x: Math.round(index * usageChart.slot)
                width: Math.round((index + 1) * usageChart.slot) - x - 1
                height: usageChart.implicitHeight

                Rectangle {
                  visible: usageSection.hoveredIndex === hourColumn.index
                  x: -1
                  y: -Style.space(2)
                  width: parent.width + 2
                  height: parent.height + Style.space(4)
                  radius: Style.space(2)
                  color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.14)
                }

                Rectangle {
                  visible: hourColumn.modelData.level >= 0
                  width: parent.width
                  height: Math.max(1, Math.round(usageChart.levelHeight * hourColumn.modelData.level / 100))
                  y: usageChart.levelHeight - height
                  radius: 1
                  color: root.foreground
                  opacity: hourColumn.modelData.measured ? 0.9 : 0.3
                }

                Rectangle {
                  y: usageChart.implicitHeight - height
                  width: parent.width
                  height: usageChart.stripHeight
                  color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)

                  Rectangle {
                    width: Math.round(parent.width * hourColumn.modelData.plugged / 3600)
                    height: parent.height
                    color: Style.selectedStateColor(root.foreground, Color.accent)
                  }
                }
              }
            }

            MouseArea {
              id: chartMouse
              anchors.fill: parent
              hoverEnabled: true
            }

            // Follows the hovered hour: its time and the level's change over it.
            PanelToolTip {
              visible: usageSection.hovered !== null
              delay: 0
              fontFamily: root.fontFamily
              x: Math.max(0, Math.min(usageChart.width - width, (usageSection.hoveredIndex + 0.5) * usageChart.slot - width / 2))
              y: -height - Style.space(6)
              text: usageSection.hoverText
            }
          }

          // Replaces the chart when there is nothing to draw, and says why.
          Text {
            id: usageNotice
            visible: !root.usageHasChart
            textFormat: Text.PlainText
            width: parent.width
            wrapMode: Text.Wrap
            text: root.usageState === "unavailable" ? "Battery history is unavailable right now — retrying…" : "No history yet — Omarchy's battery service records it hourly."
            color: Qt.darker(root.foreground, 1.3)
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption

            MouseArea {
              id: usageNoticeMouse
              anchors.fill: parent
              hoverEnabled: true
              enabled: root.usageState === "unavailable"
            }

            PanelToolTip {
              visible: root.usageState === "unavailable" && usageNoticeMouse.containsMouse
              delay: 0
              fontFamily: root.fontFamily
              text: root.usage.invalid ? "usage.json is not the expected JSON" : "usage.json probe exited " + root.usageExit
              y: -height - Style.space(6)
            }
          }
        }

        PanelSeparator {
          visible: root.hardware.battery
          foreground: root.foreground
        }

        SwitchRow {
          id: chargeRow
          visible: root.chargeCapability.available
          label: "Battery protection"
          caption: root.chargeBusy ? "Applying…" : root.chargeCapability.description
          checked: root.chargeLimitEnabled
          busy: root.chargeBusy
          enabled: !root.chargeBusy
          hasCursor: root.cursorKind === "charge"
          onClicked: root.setChargeLimit(!root.chargeLimitEnabled)
          onHovered: function (h) {
            if (h)
              root.parkCursor("charge", 0);
          }
        }

        // ---------- Lid close behavior. Applied truth leads; the grid picks
        // the DESIRED mode; the pending strip bridges the two until the
        // elevated apply. The clamshell switch lives here, docked only.
        Column {
          id: lidSection
          visible: root.hardware.clamshell
          width: parent.width
          spacing: Style.spacing.rowGap

          SwitchRow {
            id: clamshellRow
            visible: root.externalScreen
            label: "Keep running when the lid closes"
            caption: Model.clamshellCaption(root.settingsView.clamshell)
            checked: root.settingsView.clamshell && root.externalScreen
            hasCursor: root.cursorKind === "clamshell"
            onClicked: root.setClamshell(!root.settingsView.clamshell)
            onHovered: function (h) {
              if (h)
                root.parkCursor("clamshell", 0);
            }
          }

          PanelSectionHeader {
            text: "WHEN THE LID CLOSES"
            foreground: root.foreground
            fontFamily: root.fontFamily
          }

          // "Checking…" is only true before a run has finished.
          // probe-died state (v0.5.1): once a run died (deadline or
          // otherwise) the line says so instead; the open-poll keeps retrying
          // while the panel is open.
          Text {
            visible: !root.lidState
            textFormat: Text.PlainText
            text: {
              var code = root.lidExit;
              if (code === -1)
                return "Checking the lid configuration…";
              return code === 124 || code === 137
                ? "Lid configuration unavailable — the probe hit its " + (root.lidDeadlineMs / 1000) + " s limit; retrying…"
                : "Lid configuration unavailable — the probe exited " + code + "; retrying…";
            }
            width: parent.width
            wrapMode: Text.Wrap
            color: root.foreground
            opacity: 0.6
            font.family: root.fontFamily
            font.pixelSize: Style.font.bodySmall
          }

          // Six exclusive modes, two rows of three (deterministic wrap),
          // System last. Buttons carry the DESIRED mode; exactly one selected.
          // One logical row of six for the keyboard cursor.
          Column {
            width: parent.width
            spacing: Style.spacing.md

            Row {
              id: lidModeRow1
              width: parent.width
              spacing: Style.spacing.md
              readonly property int indexOffset: 0
              readonly property real cellWidth: (width - spacing * 2) / 3

              Repeater {
                model: Model.LID_MODES.slice(0, 3)

                Button {
                  required property var modelData
                  required property int index
                  width: lidModeRow1.cellWidth
                  iconText: modelData.icon
                  iconSize: Style.font.title
                  text: modelData.label
                  fontSize: Style.font.bodySmall
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  horizontalPadding: Style.spacing.controlPaddingX
                  verticalPadding: Style.spacing.controlPaddingY + Style.spacing.xxs
                  bordered: true
                  // The chosen mode: bold label + selected fill + selected-state color.
                  selected: root.settingsView.lidMode === modelData.value
                  enabled: root.lidModeEnabled(modelData.value)
                  opacity: enabled ? 1 : 0.45
                  tooltipText: root.lidModeTooltip(modelData.value)
                  hasCursor: root.cursorKind === "lidGrid" && root.cursorIndex === index + lidModeRow1.indexOffset
                  onClicked: root.setLidMode(modelData.value)
                  onHovered: function (h) {
                    if (h)
                      root.parkCursor("lidGrid", index + lidModeRow1.indexOffset);
                  }
                }
              }
            }

            Row {
              id: lidModeRow2
              width: parent.width
              spacing: Style.spacing.md
              readonly property int indexOffset: 3
              readonly property real cellWidth: (width - spacing * 2) / 3

              Repeater {
                model: Model.LID_MODES.slice(3)

                Button {
                  required property var modelData
                  required property int index
                  width: lidModeRow2.cellWidth
                  iconText: modelData.icon
                  iconSize: Style.font.title
                  text: modelData.label
                  fontSize: Style.font.bodySmall
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  horizontalPadding: Style.spacing.controlPaddingX
                  verticalPadding: Style.spacing.controlPaddingY + Style.spacing.xxs
                  bordered: true
                  selected: root.settingsView.lidMode === modelData.value
                  enabled: root.lidModeEnabled(modelData.value)
                  opacity: enabled ? 1 : 0.45
                  tooltipText: root.lidModeTooltip(modelData.value)
                  hasCursor: root.cursorKind === "lidGrid" && root.cursorIndex === index + lidModeRow2.indexOffset
                  onClicked: root.setLidMode(modelData.value)
                  onHovered: function (h) {
                    if (h)
                      root.parkCursor("lidGrid", index + lidModeRow2.indexOffset);
                  }
                }
              }
            }
          }

          // Evidence: what a closed lid cost, by sleep type — the story is
          // suspend pays, hibernate doesn't. The sleep-logging switch sits
          // under it: the evidence exists only while logging is on.
          // The pending strip takes this slot while a change waits.
          Column {
            id: evidence
            visible: !root.lidPending
            width: parent.width
            spacing: Style.spacing.labelGap

            Row {
              visible: root.lidHasHistory
              width: parent.width
              spacing: Style.spacing.huge

              InfoPair {
                label: "Sleep drain"
                value: Model.drainStatText(root.lidDrain.suspend)
                tooltipText: root.drainTooltip("suspend")
              }

              InfoPair {
                label: "Hibernate drain"
                value: Model.drainStatText(root.lidDrain.hibernate)
                tooltipText: root.drainTooltip("hibernate")
              }
            }

            Row {
              visible: root.lidHasHistory
              width: parent.width
              spacing: Style.spacing.huge

              InfoPair {
                label: "Last sleep"
                value: root.lidLastSuspend ? Model.lidDurationLabel(root.lidLastSuspend.minutes) : "not yet"
                tooltipText: root.lastSleepTooltip(root.lidLastSuspend)
              }

              InfoPair {
                label: "Last hibernate"
                value: root.lidLastHibernate ? Model.lidDurationLabel(root.lidLastHibernate.minutes) : "not yet"
                tooltipText: root.lastSleepTooltip(root.lidLastHibernate)
              }
            }

            SwitchRow {
              id: sleepLoggingRow
              label: "Sleep logging"
              caption: root.sleepLoggingCaption()
              checked: !!(root.lidState && root.lidState.recording)
              busy: root.lidLoggingPending
              enabled: !!root.lidState && !root.lidLoggingPending && !lidLoggingProc.running
              hasCursor: root.cursorKind === "sleepLogging"
              onClicked: root.toggleSleepLogging()
              onHovered: function (h) {
                if (h)
                  root.parkCursor("sleepLogging", 0);
              }
            }
          }

          // Hibernation not set up: honest why + the fix (state 4).
          Row {
            id: lidSetupNote
            visible: !root.lidHibernationReady && !root.lidPending
            width: parent.width
            spacing: Style.spacing.xs

            Text {
              id: lidSetupGlyph
              textFormat: Text.PlainText
              text: "󰀦"
              color: Color.urgent
              font.family: root.fontFamily
              font.pixelSize: Style.font.bodySmall
            }

            Text {
              textFormat: Text.PlainText
              text: "Smart and Hibernate need a hibernation setup — run `omarchy hibernation setup` to enable them."
              color: Qt.darker(root.foreground, 1.3)
              font.family: root.fontFamily
              font.pixelSize: Style.font.bodySmall
              wrapMode: Text.Wrap
              width: parent.width - lidSetupGlyph.width - parent.spacing
            }
          }

          // Smart's hibernate delay + a rootless test of hibernate resume.
          // Shown only for the modes that hibernate; the delay only for Smart.
          Row {
            id: hibernateRow
            visible: root.hibernateRowVisible
            width: parent.width
            spacing: Style.spacing.md

            Text {
              id: hibernateAfterLabel
              visible: root.settingsView.lidMode === "smart"
              textFormat: Text.PlainText
              text: "Hibernate after"
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              anchors.verticalCenter: parent.verticalCenter
            }

            Dropdown {
              id: lidDelayControl
              visible: root.settingsView.lidMode === "smart"
              width: Style.space(96)
              showLabel: false
              options: Model.lidDelayOptions()
              value: String(root.settingsView.hibernateDelayMin)
              foreground: root.foreground
              accent: Color.accent
              fontFamily: root.fontFamily
              anchors.verticalCenter: parent.verticalCenter
              hasCursor: root.cursorKind === "lidHibernate" && root.cursorIndex === 0
              onChanged: function (v) {
                root.setLidDelay(Number(v));
              }
              onHovered: function (h) {
                if (h)
                  root.parkCursor("lidHibernate", 0);
              }
            }

            // Hidden cells take no room, so only the visible ones are taken out.
            Item {
              width: Math.max(0, parent.width - lidTestBtn.width - parent.spacing
                - (hibernateAfterLabel.visible ? hibernateAfterLabel.width + parent.spacing : 0)
                - (lidDelayControl.visible ? lidDelayControl.width + parent.spacing : 0))
              height: 1
            }

            Button {
              id: lidTestBtn
              text: Model.hibernateTestLabel(root.hibernateTestRunning, root.hibernateTestExit)
              bordered: true
              fontSize: Style.font.bodySmall
              foreground: root.hibernateTestFailed ? Color.urgent : root.foreground
              fontFamily: root.fontFamily
              horizontalPadding: Style.spacing.controlPaddingX
              verticalPadding: Style.spacing.controlPaddingY + Style.spacing.xxs
              // The outcome stays on the button after resume; the next
              // click runs the test again.
              enabled: root.lidHibernationReady && !root.hibernateTestRunning
              opacity: root.lidHibernationReady ? 1 : 0.45
              tooltipText: root.lidTestTooltip()
              hasCursor: root.cursorKind === "lidHibernate" && root.cursorIndex === (root.settingsView.lidMode === "smart" ? 1 : 0)
              onClicked: root.testHibernate()
              onHovered: function (h) {
                if (h)
                  root.parkCursor("lidHibernate", root.settingsView.lidMode === "smart" ? 1 : 0);
              }
            }
          }

          // Pending strip: desired ≠ applied. Accent info, never urgent.
          Rectangle {
            id: lidStripRect
            visible: root.lidPending
            width: parent.width
            height: lidStripRow.implicitHeight + 2 * Style.spacing.rowPaddingX
            radius: Style.cornerRadius
            color: Style.selectedFillFor(root.foreground, Color.accent)
            border.width: 1
            border.color: Style.normalBorderFor(root.foreground, Color.accent)
            // Fades in; the height snaps so the card only grows at its edge.
            opacity: root.lidPending ? 1 : 0
            Behavior on opacity {
              NumberAnimation {
                duration: Style.duration(160)
                easing.type: Easing.OutQuad
              }
            }

            Row {
              id: lidStripRow
              anchors.fill: parent
              anchors.margins: Style.spacing.rowPaddingX
              spacing: Style.spacing.md

              Column {
                id: lidStripTexts
                width: parent.width - lidApplyItem.width - parent.spacing
                spacing: Style.spacing.xxs

                Text {
                  textFormat: Text.PlainText
                  text: "Picked " + Model.lidModeLabel(root.settingsView.lidMode) + (root.settingsView.lidMode === "smart" ? " (" + root.settingsView.hibernateDelayMin + " min)" : "") + " — not applied yet"
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.body
                  font.bold: true
                  wrapMode: Text.Wrap
                  width: parent.width
                }

                Text {
                  textFormat: Text.PlainText
                  // What is still in force until the password is typed.
                  text: root.lidState ? "Still active: " + Model.lidModeSummary(root.lidState.mode, root.lidState.delayMin) : "Apply opens a terminal and asks for your sudo password."
                  color: Qt.darker(root.foreground, 1.3)
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  wrapMode: Text.Wrap
                  width: parent.width
                }
              }

              Item {
                id: lidApplyItem
                width: lidApplyBtn.width
                height: lidStripTexts.implicitHeight

                Button {
                  id: lidApplyBtn
                  anchors.centerIn: parent
                  text: "Apply — sudo password"
                  bordered: true
                  fontSize: Style.font.bodySmall
                  foreground: Color.accent
                  accent: Color.accent
                  fontFamily: root.fontFamily
                  horizontalPadding: Style.spacing.controlPaddingX
                  verticalPadding: Style.spacing.controlPaddingY + Style.spacing.xxs
                  hasCursor: root.cursorKind === "lidApply" && root.cursorIndex === 0
                  onClicked: root.applyLid()
                  onHovered: function (h) {
                    if (h)
                      root.parkCursor("lidApply", 0);
                  }
                }
              }
            }
          }
        }

        PanelSeparator {
          foreground: root.foreground
        }

        // ---------- Power plan: one source at a time, picked by the tabs ----------
        Column {
          id: planSection
          width: parent.width
          spacing: Style.spacing.rowGap

          Row {
            width: parent.width
            spacing: Style.spacing.md

            PanelSectionHeader {
              id: planHeader
              text: "POWER PLAN"
              foreground: root.foreground
              fontFamily: root.fontFamily
            }

            Item {
              width: Math.max(0, parent.width - planHeader.width - tabs.width - parent.spacing * 2)
              height: 1
            }

            // Natural width, controlHeight tall. The one-char slot before the
            // label keeps the labels from shifting when the live source flips.
            Row {
              id: tabs
              visible: root.sources.length > 1
              spacing: Style.spacing.md

              Repeater {
                model: root.sources

                Button {
                  id: tab
                  required property var modelData
                  required property int index
                  readonly property string src: String(modelData)
                  readonly property bool live: root.source === tab.src
                  height: Style.spacing.controlHeight
                  text: (tab.live ? "●" : " ") + " " + Model.sourceLabel(tab.src)
                  selected: root.editSource === tab.src
                  bordered: true
                  fontSize: Style.font.bodySmall
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  horizontalPadding: Style.spacing.controlPaddingX
                  verticalPadding: 0
                  tooltipText: tab.live ? "In use now" : (tab.src === "battery" ? "Switch to edit the plan for when you unplug" : "Switch to edit the plan for when you plug in")
                  hasCursor: root.cursorKind === "planTabs" && root.cursorIndex === index
                  onClicked: root.planPick = tab.src
                  onHovered: function (h) {
                    if (h)
                      root.parkCursor("planTabs", index);
                  }
                }
              }
            }
          }

          // Fixed slot: what a change here does, and when it takes over.
          Text {
            id: planNote
            textFormat: Text.PlainText
            width: parent.width
            elide: Text.ElideRight
            text: root.planNoteText
            color: Qt.darker(root.foreground, 1.3)
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
          }

          Row {
            id: profileRow
            width: parent.width
            spacing: Style.spacing.md
            readonly property real cellWidth: root.profileOptions.length > 0 ? (width - spacing * (root.profileOptions.length - 1)) / root.profileOptions.length : 0

            Repeater {
              model: root.profileOptions

              Button {
                required property var modelData
                required property int index
                width: profileRow.cellWidth
                iconText: modelData.icon
                iconSize: Style.font.title
                text: modelData.label
                fontSize: Style.font.bodySmall
                foreground: root.foreground
                fontFamily: root.fontFamily
                horizontalPadding: Style.spacing.controlPaddingX
                verticalPadding: Style.spacing.controlPaddingY + Style.spacing.xxs
                bordered: true
                // The plan on screen's applied profile: selected, never the other source's.
                selected: root.settingsView[root.planProfileKey] === modelData.value
                hasCursor: root.cursorKind === "planProfile" && root.cursorIndex === index
                onClicked: root.setProfile(root.editSource, modelData.value)
                onHovered: function (h) {
                  if (h)
                    root.parkCursor("planProfile", index);
                }
              }
            }
          }

          // The timers, one row; the keyboard light is the fourth field on a
          // machine with an LED. Values come from the plan on screen.
          Row {
            id: fieldRow
            width: parent.width
            spacing: Style.spacing.md
            readonly property real cellWidth: root.planFields.length > 0 ? (width - spacing * (root.planFields.length - 1)) / root.planFields.length : 0

            Repeater {
              id: fieldRepeater
              model: root.planFields

              Column {
                id: planField
                required property var modelData
                required property int index
                readonly property string key: Model.sourceKey(root.editSource, modelData.key)
                // Sleep is armed only after the lock fired: with lock never it
                // cannot happen, so the control is shown but disabled.
                readonly property bool lockNever: modelData.key === "sleep" && root.settingsView[Model.sourceKey(root.editSource, "lock")] === Model.NEVER
                readonly property var dropdown: planFieldDropdown
                width: fieldRow.cellWidth
                spacing: Style.spacing.labelGap

                Text {
                  textFormat: Text.PlainText
                  text: planField.modelData.label
                  color: Qt.darker(root.foreground, 1.3)
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: true
                  // Four fields narrow the cells: shrink a touch before eliding.
                  fontSizeMode: Text.HorizontalFit
                  minimumPixelSize: Math.round(Style.font.caption * 0.85)
                  elide: Text.ElideRight
                  width: parent.width
                }

                Dropdown {
                  id: planFieldDropdown
                  width: parent.width
                  showLabel: false
                  enabled: !planField.lockNever
                  opacity: planField.lockNever ? 0.45 : 1
                  options: planField.modelData.kind === "kbd" ? Model.kbdOptions(root.kbdMax, root.settingsView[planField.key]) : Model.delayOptions(root.settingsView[planField.key])
                  value: String(planField.lockNever ? Model.NEVER : root.settingsView[planField.key])
                  foreground: root.foreground
                  accent: Color.accent
                  fontFamily: root.fontFamily
                  hasCursor: root.cursorKind === "planFields" && root.cursorIndex === planField.index
                  onChanged: function (v) {
                    if (planField.modelData.kind === "kbd")
                      root.setKbdSource(root.editSource, v);
                    else
                      root.setDelay(root.editSource, planField.modelData.key, v);
                  }
                  onHovered: function (h) {
                    if (h)
                      root.parkCursor("planFields", planField.index);
                  }
                  onPopupOpenChanged: root.recountPopups()
                }
              }
            }
          }
        }
      }
    }
  }

  // Label, then its value right after it. Two pairs share a line: each takes
  // half of it less the gap between them. An Item, not a Row: the hover
  // target fills the whole pair, and an anchored child stops a positioner.
  component InfoPair: Item {
    id: pair
    property string label: ""
    property string value: ""
    property string suffix: ""
    property string tooltipText: ""

    width: (parent.width - parent.spacing) / 2
    implicitHeight: pairRow.implicitHeight

    Row {
      id: pairRow
      width: parent.width
      spacing: Style.spacing.labelGap

      Text {
        id: pairLabel
        textFormat: Text.PlainText
        text: pair.label
        color: Qt.darker(root.foreground, 1.3)
        font.family: root.fontFamily
        font.pixelSize: Style.font.bodySmall
        elide: Text.ElideRight
        width: Math.min(implicitWidth, pairRow.width * 0.55)
      }

      Text {
        id: pairValue
        textFormat: Text.PlainText
        text: pair.value
        color: root.foreground
        font.family: root.fontFamily
        font.pixelSize: Style.font.bodySmall
        elide: Text.ElideRight
        // The rest of the half, less what the suffix after it needs.
        width: Math.max(0, Math.min(implicitWidth, pairRow.width - pairLabel.width - pairRow.spacing - pairSuffix.implicitWidth - pairRow.spacing))
      }

      Text {
        id: pairSuffix
        visible: pair.suffix !== ""
        textFormat: Text.PlainText
        text: pair.suffix
        color: Qt.darker(root.foreground, 1.3)
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
      }
    }

    MouseArea {
      id: pairMouse
      anchors.fill: parent
      hoverEnabled: true
      acceptedButtons: Qt.NoButton
    }

    PanelToolTip {
      visible: pair.tooltipText !== "" && pairMouse.containsMouse
      fontFamily: root.fontFamily
      text: pair.tooltipText
      y: -height - Style.space(6)
    }
  }

  // A labeled switch that sits flush with its section (no card inset): label
  // and optional caption on the left, the switch on the right, and the whole
  // row takes the click. The ring follows the keyboard cursor.
  component SwitchRow: Item {
    id: row
    property string label: ""
    property string caption: ""
    property bool checked: false
    property bool busy: false
    // `enabled` is Item's own: off disables the row's click target with it.
    property bool hasCursor: false

    signal clicked()
    signal hovered(bool isHovered)

    width: parent.width
    implicitHeight: Math.max(switchTexts.implicitHeight, rowSwitch.implicitHeight)

    Row {
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.spacing.rowPaddingX

      Column {
        id: switchTexts
        width: parent.width - rowSwitch.width - parent.spacing
        spacing: Style.spacing.xs

        Text {
          id: rowLabel
          textFormat: Text.PlainText
          text: row.label
          color: root.foreground
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
          elide: Text.ElideRight
          width: parent.width
        }

        Text {
          textFormat: Text.PlainText
          visible: row.caption !== ""
          text: row.caption
          color: Qt.darker(root.foreground, 1.3)
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
          wrapMode: Text.Wrap
          width: parent.width
        }
      }

      ToggleSwitch {
        id: rowSwitch
        checked: row.checked
        busy: row.busy
        interactive: false
        cursorRing: true
        cursorPad: Style.space(3)
        trackHeight: Math.round(rowLabel.font.pixelSize * 1.2)
        hasCursor: row.hasCursor
        foreground: root.foreground
        accent: Color.accent
        anchors.verticalCenter: parent.verticalCenter
      }
    }

    MouseArea {
      id: rowMouse
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: {
        if (!row.busy)
          row.clicked();
      }
    }

    HoverHandler {
      onHoveredChanged: row.hovered(hovered)
    }
  }
}
