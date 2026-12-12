.pragma library
// Probe.js — how the service and the panel start a one-shot process. Pure JS
// so the command shape and the deadlines are unit-tested without QML
// (tests/deadline.test.mjs).
//
// v0.5.1, marketplace review #16029 (same finding as on a sibling plugin):
// probe runs had no hard deadline, so a stalled helper kept its probe
// "running" forever and every `if (proc.running) return` guard then prevented
// recovery. Every one-shot run now goes through timeout(1):
//
//   timeout -k 1 <deadline> <command> [args]
//
// timeout puts itself and the command in one process group; at the deadline
// the whole group gets SIGTERM, a second later SIGKILL — a stalled helper
// takes its children with it. The run then exits non-zero (124, or 137 after
// a KILL), its partial output is rejected by the parsers, the previous sample
// stays, and `running` clears on process death, which re-arms the guard for
// the next tick. Exit codes and deadline hits are exposed in status().probe.
//
// Deadlines are per probe and sit at least 5x above the runtime measured on
// the reference machine (every probe 1–40 ms warm, battery status ~35 ms,
// powerprofiles-list ~95 ms), never under 2 s. Two deliberately unwrapped
// processes: the logind lid inhibitor (meant to stay running) and the
// elevation terminal / `systemctl hibernate` (see Service.qml).

var TIMEOUT = "/usr/bin/timeout"
var KILL_AFTER_S = 1

// Milliseconds a run may take before it is terminated.
var DEADLINE_MS = {
  profiles: 3000,  // omarchy-powerprofiles-list — the first call after boot may cold-start the daemon over D-Bus
  action: 8000,    // queued writes: omarchy-powerprofiles-set (waits for the profile to apply), toggle-idle, shelljson-idle.sh, profile-persist
  osd: 5000,       // omarchy-osd — fire-and-forget
  sleep: 5000,     // systemd-run user timer — fire-and-forget
  lockPoll: 2000,  // omarchy-shell lock isLocked
  lidProbe: 2000,  // ls /proc/acpi/button/lid — once at startup
  lidState: 2000,  // lidsleep.sh json
  kbdProbe: 2000,  // sysfs LED discovery — once at startup
  kbdWrite: 3000,  // brightnessctl set through logind
  kbdRead: 2000,   // brightnessctl -m info — 5 s drift poll
  draw: 2000,      // powerdraw.sh — the watts tick
  charge: 2000,    // busctl charge-threshold properties
  chargeSet: 5000, // busctl EnableChargeThreshold — fire-and-forget
  battery: 2000,   // omarchy-battery-status --shell — panel poll
  usage: 2000,     // cat ~/.local/state/omarchy/battery/usage.json — panel history, 60 s
  stayAwake: 2000  // indicators/stay-awake presence
}

// [timeout, -k, 1, <seconds>, argv…]. The deadline rounds UP to whole seconds.
function wrap(deadlineMs, argv) {
  var out = [TIMEOUT, "-k", String(KILL_AFTER_S), String(Math.ceil(deadlineMs / 1000))]
  for (var i = 0; i < argv.length; i++) out.push(argv[i])
  return out
}

// A probe script under /bin/bash, its own arguments after the path.
function script(deadlineMs, scriptPath, args) {
  var argv = ["/bin/bash", scriptPath]
  if (args) {
    for (var i = 0; i < args.length; i++) argv.push(args[i])
  }
  return wrap(deadlineMs, argv)
}
