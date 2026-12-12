#!/usr/bin/env node
// deadline.test.mjs — every one-shot process has a hard deadline (v0.5.1).
//
// Marketplace review (#16029) on a sibling plugin: "recurring probe processes
// have no hard deadline, output cap, or timeout cleanup. A stalled local
// helper leaves that probe permanently running; the refresh guards then
// prevent recovery." The same shape was here: every probe was guarded by
// `if (proc.running) return`, so one hung helper froze that probe for good.
// These tests pin the contract that fixes it:
//   1. the service and the panel start no one-shot process without timeout(1)
//      in front of it (the lid inhibitor, the elevation terminal and
//      `systemctl hibernate` are the documented exceptions),
//   2. a stalled helper is TERM'd at its deadline and KILL'd a second later,
//      together with every descendant it spawned,
//   3. a run that hit its deadline never looks like a success (non-zero exit),
//   4. the real probes finish far inside their deadlines,
//   5. the exit codes reach status().probe and the panel stops saying
//      "Checking…" once a lid probe run has died.
// Run: node --test tests/deadline.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TIMEOUT = "/usr/bin/timeout";

// Probe.js is a QML JS library (`.pragma library`), not an ES module: evaluate
// it the way the QML engine does — one shared, stateless scope.
const Probe = vm.createContext({});
vm.runInContext(
  readFileSync(path.join(root, "Probe.js"), "utf8").replace(/^\.pragma library\s*$/m, ""),
  Probe, { filename: "Probe.js" });

// Probe.js is evaluated in its own realm, so its arrays carry another
// Array.prototype; copy them into this one before a strict deepEqual.
const argv = (a) => [...a];
const run = (argv_, timeout = 20_000) =>
  spawnSync(argv_[0], argv_.slice(1), { encoding: "utf8", timeout });

const withScript = (source, fn) => {
  const dir = mkdtempSync(path.join(tmpdir(), "powercore-deadline-"));
  const file = path.join(dir, "probe.sh");
  writeFileSync(file, source);
  try {
    return fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const serviceQml = readFileSync(path.join(root, "Service.qml"), "utf8");
const panelQml = readFileSync(path.join(root, "Panel.qml"), "utf8");

// The argv a `command:` literal (with or without the Probe.js wrapper) builds,
// evaluated as the JS it is, with the root properties it reads.
const qmlContext = {
  root: {
    pluginDir: root,
    lidScriptPath: path.join(root, "lidsleep.sh"),
    indicatorsDir: path.join(process.env.HOME, ".local/state/omarchy/indicators"),
    // Panel.qml's usagePath (XDG_STATE_HOME || HOME/.local/state) + battery/usage.json
    usagePath: (process.env.XDG_STATE_HOME || path.join(process.env.HOME, ".local/state")) + "/omarchy/battery/usage.json",
    kbdLedName: "asus::kbd_backlight",
  },
};
qmlContext.root.chargeProbeScript = vm.runInNewContext(
  "(" + serviceQml.match(/chargeProbeScript: (\[[\s\S]*?\]\.join\("\\n"\))/)[1] + ")", {});

// The first `[...]` after `at`, with its brackets balanced through nested
// arrays and double-quoted strings (the kbd probe script has `]` inside).
const balancedArray = (text, at) => {
  let depth = 0;
  let inString = false;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error("unbalanced array literal at " + at);
};
const qmlCommand = (qml, after) => {
  const at = qml.indexOf(after);
  assert.ok(at >= 0, `${after} not found`);
  const m = qml.slice(at).match(/command(?::| =) /);
  assert.ok(m, `command not found after ${after}`);
  // The argv is the array literal: past `Probe.wrap(<deadline>, ` when wrapped.
  const rest = qml.slice(at + m.index + m[0].length);
  return argv(vm.runInNewContext(balancedArray(qml, at + m.index + m[0].length + (rest.startsWith("Probe.wrap(") ? rest.indexOf("[") : 0)), qmlContext));
};

// --- the command the service starts -------------------------------------------
test("Probe.wrap: timeout(1) with --kill-after goes in front of the argv", () => {
  assert.deepEqual(argv(Probe.wrap(2000, ["omarchy-battery-status", "--shell"])),
    [TIMEOUT, "-k", "1", "2", "omarchy-battery-status", "--shell"]);
  // whole seconds, rounded up: a 2.5 s deadline must not shorten to 2
  assert.deepEqual(argv(Probe.wrap(2500, ["bash", "-c", "true"])),
    [TIMEOUT, "-k", "1", "3", "bash", "-c", "true"]);
});

test("Probe.script: /bin/bash, the script path, then the probe's own arguments", () => {
  assert.deepEqual(argv(Probe.script(2000, "/p/lidsleep.sh", ["json"])),
    [TIMEOUT, "-k", "1", "2", "/bin/bash", "/p/lidsleep.sh", "json"]);
});

// --- the deadline itself --------------------------------------------------------
test("a stalled probe is terminated at its deadline, with every descendant, and reports failure", () => {
  const marker = `powercore-deadline-test-${process.pid}`;
  withScript(
    `#!/bin/bash
# a helper that hangs, with a child of its own hanging alongside
exec -a ${marker} /usr/bin/sleep 30 &
wait
`, (file) => {
    const t0 = Date.now();
    const r = run(Probe.script(1000, file));
    const ms = Date.now() - t0;
    assert.equal(r.status, 124, `exit ${r.status} signal ${r.signal}: a stalled run must not look like a success`);
    assert.ok(ms >= 900 && ms < 5000, `deadline 1 s + 1 s grace, the run took ${ms} ms`);
    // The TERM lands on the whole process group. Allow a moment for the reap.
    let left = "";
    for (let i = 0; i < 20; i++) {
      left = spawnSync("/usr/bin/pgrep", ["-f", marker], { encoding: "utf8" }).stdout.trim();
      if (left === "") break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    assert.equal(left, "", `a descendant of the stalled probe survived: pid(s) ${left}`);
  });
});

test("a healthy probe passes through untouched: same output, exit 0", () => {
  withScript(`#!/bin/bash\necho 'battery 12.3'\n`, (file) => {
    const r = run(Probe.script(2000, file));
    assert.equal(r.status, 0, `exit ${r.status} signal ${r.signal}`);
    assert.equal(r.stdout, "battery 12.3\n");
    assert.equal(r.stderr, "");
  });
});

// --- the real probes, started the way the QML starts them -----------------------
test("the real probes finish well inside their deadlines", () => {
  const led = existsSync("/sys/class/leds/asus::kbd_backlight");
  const plan = [
    ["powerdraw.sh", qmlCommand(serviceQml, "id: drawProc"), Probe.DEADLINE_MS.draw],
    ["lidsleep.sh json", qmlCommand(serviceQml, "id: lidStateProc"), Probe.DEADLINE_MS.lidState],
    ["charge probe", qmlCommand(serviceQml, "id: chargeProc"), Probe.DEADLINE_MS.charge],
    ["kbd probe", qmlCommand(serviceQml, "id: kbdProbeProc"), Probe.DEADLINE_MS.kbdProbe],
    ["lock poll", qmlCommand(serviceQml, "id: lockPollProc"), Probe.DEADLINE_MS.lockPoll],
    ["lid probe", qmlCommand(serviceQml, "id: lidProbeProc"), Probe.DEADLINE_MS.lidProbe],
    ["stay-awake probe", qmlCommand(serviceQml, "id: stayAwakeProbe"), Probe.DEADLINE_MS.stayAwake],
    ["battery status", qmlCommand(panelQml, "id: batteryProc"), Probe.DEADLINE_MS.battery],
    ["battery history", qmlCommand(panelQml, "id: usageProc"), Probe.DEADLINE_MS.usage],
    ["profiles", qmlCommand(serviceQml, "id: profilesProc"), Probe.DEADLINE_MS.profiles],
    ...(led ? [["kbd read", qmlCommand(serviceQml, "id: kbdReadProc"), Probe.DEADLINE_MS.kbdRead]] : []),
  ];
  for (const [name, bare, deadlineMs] of plan) {
    assert.ok(Number.isInteger(deadlineMs) && deadlineMs > 0, `${name}: no deadline`);
    assert.ok(deadlineMs >= 2000, `${name}: deadline ${deadlineMs} ms is under the 2 s floor`);
    const t0 = Date.now();
    const r = run(Probe.wrap(deadlineMs, bare));
    const ms = Date.now() - t0;
    assert.equal(r.status, 0, `${name}: exit ${r.status} signal ${r.signal}: ${r.stderr}`);
    assert.ok(ms * 5 < deadlineMs, `${name}: ${ms} ms against a ${deadlineMs} ms deadline (want >= 5x headroom)`);
  }
  // Writes and visible side effects are not run here; their deadlines are pinned.
  for (const key of ["action", "osd", "sleep", "chargeSet"]) {
    assert.ok(Probe.DEADLINE_MS[key] >= 5000, `${key}: a fire-and-forget action wants a generous deadline, got ${Probe.DEADLINE_MS[key]}`);
  }
  assert.ok(Probe.DEADLINE_MS.action > Probe.DEADLINE_MS.profiles,
    "powerprofiles-set, the slowest queued write, must outlast the list probe");
});

// --- the widget side -----------------------------------------------------------
test("Service.qml and Panel.qml start no one-shot process without the deadline wrapper", () => {
  for (const [name, qml] of [["Service.qml", serviceQml], ["Panel.qml", panelQml]]) {
    // plain `import`, the form every stock plugin uses; Qt 6.12 rejects `.import`
    assert.match(qml, /^import "Probe\.js" as Probe$/m, `${name}: no Probe.js import`);
    const lines = qml.split("\n");
    const bare = [];
    lines.forEach((line, i) => {
      if (!/command(?::| =) \[/.test(line)) return;
      if (/command(?::| =) \[\s*Probe\./.test(line)) return;
      // The justification sits on the comment lines above the Process block.
      let j = i;
      while (j >= 0 && !/^\s*Process \{/.test(lines[j])) j--;
      const context = lines.slice(Math.max(0, j - 4), i + 1).join("\n");
      if (/\/\/ (long-lived|unwrapped):/.test(context)) return;
      bare.push(`${name}:${i + 1} ${line.trim()}`);
    });
    assert.deepEqual(bare, [], "build every one-shot Process command through Probe.js; bare: " + bare.join(" | "));
  }
});

test("every wrapped Process notes its exit code through noteProbeExit", () => {
  for (const [name, qml] of [["Service.qml", serviceQml], ["Panel.qml", panelQml]]) {
    const blocks = [...qml.matchAll(/\n {2}Process \{\n(?:    id: (\w+)\n)?([\s\S]*?)\n {2}\}/g)].map((m) => ({ id: m[1], body: m[2], wrapped: /Probe\./.test(m[2]) }));
    for (const m of qml.matchAll(/(\w+)\.command = Probe\.wrap\(/g)) {
      const b = blocks.find((x) => x.id === m[1]);
      assert.ok(b, `${name}: ${m[1]}.command is wrapped but its Process block was not found`);
      b.wrapped = true;
    }
    for (const b of blocks) {
      assert.ok(b.id, `${name}: a Process block has no id:\n${b.body}`);
      assert.ok(!b.wrapped || /noteProbeExit\(/.test(b.body), `${name}: ${b.id} runs under a deadline but has no onExited noting it:\n${b.body}`);
    }
  }
});

test("status() carries the probe block: exit codes, failures, deadlines, deadlineMs", () => {
  assert.match(serviceQml, /function noteProbeExit\(which, code\) \{/);
  assert.match(serviceQml, /if \(code === 124 \|\| code === 137\)/);
  const block = serviceQml.match(/probe: \{\n([\s\S]*?)\n      \}/);
  assert.ok(block, "Service.statusJson(): no probe block");
  for (const key of ["profilesExit", "actionExit", "drawExit", "chargeExit", "failures", "deadlines", "deadlineMs: Probe.DEADLINE_MS"])
    assert.ok(block[1].includes(key), `probe block: ${key} missing`);
  // The panel owns the IPC target and merges its own three probes into it.
  assert.match(panelQml, /status\.probe = status\.probe \|\| \{\}/);
  assert.match(panelQml, /status\.probe\.panel = \{/);
  assert.match(panelQml, /lidExit: root\.lidExit/);
});

// --- what the panel shows once a lid probe run has died -------------------------
// A run killed at its deadline leaves no state. Drawing "Checking…" for that
// state is the "permanently busy" look the review complained about, so it
// belongs to "no run has finished yet" only; afterwards the section says the
// last run died, and keeps saying it while the open-poll retries.
test("the lid section stops saying \"Checking…\" once a probe run has died, and says why", () => {
  assert.match(panelQml, /readonly property int lidDeadlineMs: Probe\.DEADLINE_MS\.lidState/);
  const at = panelQml.indexOf("// probe-died state");
  assert.ok(at > 0, "Panel.qml: no probe-died notice");
  const notice = panelQml.slice(at, at + 900);
  // "Checking…" is only the answer while no run has finished (lidExit -1).
  assert.match(notice, /visible: !root\.lidState\n/);
  assert.match(notice, /var code = root\.lidExit;\n\s*if \(code === -1\)\n\s*return "Checking the lid configuration…";/);
  assert.match(notice, /code === 124 \|\| code === 137/);
  assert.match(notice, /lidDeadlineMs \/ 1000/);
  assert.match(notice, /exited ["']/);
  // The sentence is longer than the section is wide: without a wrap its end
  // ("retrying…") is clipped at the panel's right edge (seen live).
  assert.match(notice, /width: parent\.width/);
  assert.match(notice, /wrapMode: Text\.Wrap/);
  // The notice says "retrying". That has to be true: the open-poll runs
  // while there is no applied state yet, not only while a change is pending.
  const poll = panelQml.match(/id: lidPollTimer\n\s*interval: 5000\n\s*running: ([^\n]+)/);
  assert.ok(poll, "Panel.qml: lidPollTimer not found");
  assert.match(poll[1], /!root\.lidState/);
});
