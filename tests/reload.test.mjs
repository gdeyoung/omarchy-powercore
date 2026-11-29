#!/usr/bin/env node
// reload.test.mjs — the service survives a plugin reload (v0.5.1).
//
// On every reload (never on a cold start) Service.qml threw
// "TypeError: Value is undefined and could not be converted to an object"
// inside refreshCharge(): onBatteryPresentChanged fires while the component
// is still being built, before the `hardware` property (declared further down
// the file) has been evaluated. On a cold start UPower has no display device
// yet, so batteryPresent only flips long after construction.
//
// These tests pin the fix and audit every on*Changed handler in the plugin
// for the same shape: a handler that dereferences a var property declared
// later in the file must go through a typeof guard.
// Run: node --test tests/reload.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serviceQml = readFileSync(path.join(root, "Service.qml"), "utf8");

// `function name() {` ... up to the closing brace at the same indent.
const functionBody = (qml, name) => {
  const m = qml.match(new RegExp(`\\n  function ${name}\\(\\) \\{\\n([\\s\\S]*?)\\n  \\}`));
  assert.ok(m, `Service.qml: function ${name}() not found`);
  return m[1];
};
const handlerBody = (qml, name) => {
  const block = qml.match(new RegExp(`\\n {2,4}${name}: \\{\\n([\\s\\S]*?)\\n {2,4}\\}`));
  if (block) return block[1];
  const line = qml.match(new RegExp(`\\n {2,4}${name}: (.+)$`, "m"));
  assert.ok(line, `Service.qml: handler ${name} not found`);
  return line[1];
};

// --- the mechanism, with the real handler and the real refreshCharge() ------------
// A harness with Service.qml's construction order, the real Model.js, and the
// two blocks lifted verbatim out of Service.qml, run under qmlscene. Only the
// names refreshCharge() and the handler touch are stubbed.
const QMLSCENE = ["/usr/lib/qt6/bin/qmlscene", "qmlscene"].find((p) => {
  const r = spawnSync("sh", ["-c", `command -v ${JSON.stringify(p)}`], { encoding: "utf8" });
  return r.status === 0;
});

test("a reload fires onBatteryPresentChanged before hardware exists, and that no longer throws", { skip: QMLSCENE ? false : "qmlscene not available" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "powercore-reload-"));
  try {
    // Service.qml's declaration order around the handler, then the real
    // refreshCharge(), onSourceChanged and onBatteryPresentChanged, verbatim.
    // log() doubles as the probe: it reports what `hardware` is at the moment
    // the handler runs.
    const harness = `import QtQuick
import ${JSON.stringify(path.join(root, "Model.js"))} as Model
Item {
  id: root
  readonly property string pluginId: "gdeyoung.powercore"
  readonly property bool onBattery: false
  readonly property string source: onBattery ? "battery" : "ac"
  readonly property var device: ({ isPresent: true })
  readonly property bool batteryPresent: !!(device && device.isPresent)
  property bool lidPresent: false
  property bool kbdProbed: false
  readonly property bool kbdAvailable: kbdProbed && false
  readonly property var hardware: Model.hardware(batteryPresent, lidPresent, kbdAvailable)
  property var chargeState: ({ supported: false })
  property var chargeProc: ({ running: false })
  property var drawProc: ({ running: false })
  function log(event, details) { console.log(event + "-handler-ran; hardware typeof " + typeof hardware); }
  function scheduleSync() {}
  function refreshDraw() {}
  function refreshCharge() {
${functionBody(serviceQml, "refreshCharge")}
  }
  onSourceChanged: {
${handlerBody(serviceQml, "onSourceChanged")}
  }
  onBatteryPresentChanged: {
${handlerBody(serviceQml, "onBatteryPresentChanged")}
  }
  Component.onCompleted: { console.log("completed hardware typeof " + typeof hardware); Qt.callLater(Qt.quit) }
}
`;
    writeFileSync(path.join(dir, "Main.qml"), harness);
    const r = spawnSync(QMLSCENE, ["Main.qml"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_FORCE_STDERR_LOGGING: "1" },
    });
    const out = r.stdout + r.stderr;
    // The reload shape: on a reload UPower's display device is already there,
    // so batteryPresent flips DURING the construction pass, before `hardware`
    // (declared further down) has been evaluated.
    assert.match(out, /battery-handler-ran; hardware typeof undefined/,
      `the reload shape was not reproduced (hardware was already an object when the handler ran):\n${out}`);
    assert.doesNotMatch(out, /TypeError/, `refreshCharge() threw during construction:\n${out}`);
    assert.match(out, /completed hardware typeof object/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- the audit --------------------------------------------------------------------
// Every on*Changed handler in the plugin's QML: the property it listens to
// (declared in the same file, or the handler's own line for a child object's
// property), and every `property var` declared BELOW that. A handler that
// dereferences one of those (directly or through a root function it calls)
// reads undefined during the construction pass, unless the function it goes
// through starts with a typeof guard.
const qmlFiles = ["Service.qml", "Panel.qml", "BarWidget.qml"].filter((f) => existsSync(path.join(root, f)));

function audit(qml, file) {
  const lines = qml.split("\n");
  const declLine = (prop) => lines.findIndex((l) => new RegExp(`^  (readonly )?property [\\w.]+ ${prop}\\b`).test(l));
  const varDecls = []; // {name, line}
  lines.forEach((l, i) => {
    const m = l.match(/^  (?:readonly )?property var (\w+)/);
    if (m) varDecls.push({ name: m[1], line: i });
  });
  const findings = [];
  lines.forEach((l, i) => {
    const m = l.match(/^ {2,4}(on(\w+)Changed)\s*:/);
    if (!m) return;
    const source = declLine(m[2].charAt(0).toLowerCase() + m[2].slice(1));
    const sourceLine = source === -1 ? i : source; // child object's property: the handler's own line
    const body = handlerBody(qml, m[1]).replace(/\/\/.*$/gm, "");
    const called = [...body.matchAll(/root\.(\w+)\(\)|(?<![\w.])((?!root\b)\w+)\(\)/g)].map((c) => c[1] || c[2]);
    const fnSource = (fn) => functionBody(qml, fn).replace(/\/\/.*$/gm, "");
    const guardedThrough = (fn) => /^\s*if \(typeof root\.\w+ !== "object"\)\s*\n?\s*return;/.test(fnSource(fn));
    for (const v of varDecls) {
      if (v.line <= sourceLine) continue;
      const re = new RegExp(`(?<![\\w.])${v.name}\\s*[.\\[]`);
      if (re.test(body)) findings.push(`${file}:${i + 1} ${m[1]} dereferences ${v.name} (line ${v.line + 1}) directly`);
      for (const fn of new Set(called)) {
        if (fn === v.name) continue;
        if (!qml.includes(`\n  function ${fn}(`)) continue;
        if (re.test(fnSource(fn)) && !guardedThrough(fn))
          findings.push(`${file}:${i + 1} ${m[1]} -> ${fn}() dereferences ${v.name} (line ${v.line + 1}) without a typeof guard`);
      }
    }
  });
  return findings;
}

test("no on*Changed handler dereferences a var property declared later in the file without a typeof guard", () => {
  const findings = qmlFiles.flatMap((f) => audit(readFileSync(path.join(root, f), "utf8"), f));
  assert.deepEqual(findings, [], "a handler that runs during the construction pass reads undefined here:\n  " + findings.join("\n  "));
});

test("refreshCharge() returns before touching hardware while it is not yet an object", () => {
  const body = functionBody(serviceQml, "refreshCharge");
  const guard = body.match(/if \(typeof root\.hardware !== "object"\)\s*\n?\s*return;/);
  assert.ok(guard, "refreshCharge(): no `typeof root.hardware !== \"object\"` early return");
  assert.ok(body.indexOf("hardware.chargeControl") > guard.index, "refreshCharge(): hardware.chargeControl is read before the guard");
  // settle() re-runs it once everything exists, so the early return loses nothing.
  assert.match(serviceQml, /settled = true;\n\s*refreshCharge\(\);/);
});
