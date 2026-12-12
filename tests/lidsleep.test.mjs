#!/usr/bin/env node
// lidsleep.test.mjs — what lidsleep.sh writes as root is what the caller
// meant, and only what the user chose.
//
// Marketplace review, closed as three findings and answered here:
//   #12627 (Medium): write_root_file's comment said the content arrives on
//     stdin, but apply_mode's two callers passed it as a SECOND argument —
//     so `tee` read the SCRIPT's stdin, the drop-in was truncated to nothing
//     (or the call sat on the terminal) and `set lock` printed "Lid close:
//     lock only." without installing HandleLidSwitch=lock.
//   #16196 (Medium): every mode — System default included — installed a
//     persistent root sleep-logging hook, and the README's removal steps
//     never mentioned the CLI cleanup that removes it. Logging is now an
//     explicit `logging on`, and `remove` deletes every root file.
//   #16196 (Medium): the vendored Daferia helper shipped without its MIT
//     notice (pinned in packaging.test.mjs with the rest of the tree).
//
// The script runs for real — paths redirected into a temp dir, sudo and
// systemctl stubbed on PATH, hibernation readiness forced — with the
// script's stdin CLOSED, the exact shape that truncated the file. No root,
// nothing under /etc is touched.
// Run: node --test tests/lidsleep.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const script = readFileSync(path.join(root, "lidsleep.sh"), "utf8");

// What the two apply_mode callers pass: multi-line strings, so the file
// ends every line with a newline.
const LOGIND_FOR = (action) =>
  "# Managed by gdeyoung.powercore\n" +
  "[Login]\n" +
  `HandleLidSwitch=${action}\n` +
  `HandleLidSwitchExternalPower=${action}\n` +
  "# Docked lid behavior is owned by PowerCore's session inhibit lock\n" +
  "# (clamshell toggle); no HandleLidSwitchDocked line is written here.\n";
const SLEEP_FOR = (delay) =>
  "# Managed by gdeyoung.powercore\n" +
  "[Sleep]\n" +
  "AllowSuspendThenHibernate=yes\n" +
  `HibernateDelaySec=${delay}min\n` +
  "# On AC power, stay in light sleep instead of hibernating\n" +
  "HibernateOnACPower=no\n";
// The hook is passed on stdin, so what lands on disk must be the heredoc.
const HOOK_BODY = script.match(/<<'HOOK_EOF'\n([\s\S]*?)\nHOOK_EOF/)[1] + "\n";

// A sandbox per test: the write targets and the state dir point into a temp
// dir, `sudo` execs its arguments and `systemctl` is a no-op.
const sandbox = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "powercore-lidsleep-"));
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "sudo"), "#!/bin/sh\nexec \"$@\"\n", { mode: 0o755 });
  writeFileSync(path.join(bin, "systemctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const files = { LOGIND_CONF: "logind.conf", SLEEP_CONF: "sleep.conf", HOOK: "hook" };
  let text = script;
  for (const [name, file] of Object.entries(files)) {
    const re = new RegExp(`^${name}=.*$`, "m");
    assert.match(script, re, `lidsleep.sh: ${name}= not found`);
    text = text.replace(re, () => `${name}=${path.join(dir, file)}`);
  }
  const stateDir = path.join(dir, "state");
  text = text.replace(/^STATE_DIR=.*$/m, () => `STATE_DIR=${stateDir}`);
  // This machine is s2idle-only: force the readiness gate so `set smart`
  // reaches apply_mode, the caller that writes BOTH drop-ins.
  text = text.replace(/^case \$\{1:-status\} in$/m, () => "hibernation_ready() { return 0; }\ncase ${1:-status} in");
  assert.notEqual(text, script, "lidsleep.sh: the sandbox patch did not apply");
  const file = path.join(dir, "lidsleep.sh");
  writeFileSync(file, text);
  const path_ = (name) => path.join(dir, name);
  return {
    stateDir,
    // `seed` lays down files a previous run (or an earlier version) left.
    seed: (name, content, mode) => {
      const target = name === "history" ? path.join(stateDir, "history") : path_(name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content, { mode: mode ?? 0o644 });
    },
    run: (args) => {
      const r = spawnSync("/bin/bash", [file, ...args], {
        cwd: dir,
        encoding: "utf8",
        // The #12627 regression shape: nothing on stdin for `tee` to read.
        input: "",
        timeout: 20_000,
        env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH },
      });
      const read = (name) => (existsSync(path_(name)) ? readFileSync(path_(name), "utf8") : null);
      return { r, logind: read("logind.conf"), sleep: read("sleep.conf"), hook: read("hook"), logging: read("state/logging") };
    },
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
};
const withSandbox = (fn) => {
  const box = sandbox();
  try {
    fn(box);
  } finally {
    box.dispose();
  }
};

// ---- #12627: the content reaches the file ---------------------------------

test("write_root_file writes the content passed as $2 (and still accepts stdin)", () => {
  const fn = script.match(/^write_root_file\(\) \{[\s\S]*?^\}/m);
  assert.ok(fn, "lidsleep.sh: write_root_file() not found");
  assert.match(fn[0], /\$# -ge 2/, "write_root_file no longer looks at the content argument");
  assert.match(fn[0], /printf '%s\\n' "\$2" \| \$SUDO tee "\$1"/);
  // The hook keeps arriving on stdin.
  assert.match(fn[0], /\$SUDO tee "\$1" >/);
});

test("both apply_mode callers pass the drop-in content as an argument", () => {
  // The content is a multi-line string in the call itself.
  assert.match(script, /write_root_file "\$LOGIND_CONF" "# Managed by gdeyoung\.powercore\n\[Login\]\nHandleLidSwitch=\$action/);
  assert.match(script, /write_root_file "\$SLEEP_CONF" "# Managed by gdeyoung\.powercore\n\[Sleep\]\nAllowSuspendThenHibernate=yes/);
  assert.match(script, /write_root_file "\$HOOK" <<'HOOK_EOF'/);
});

test("`set lock` installs HandleLidSwitch=lock instead of an empty drop-in", () => {
  withSandbox((box) => {
    const out = box.run(["set", "lock"]);
    assert.equal(out.r.status, 0, out.r.stderr);
    assert.equal(out.r.stdout.trim(), "Lid close: lock only.");
    assert.equal(out.logind, LOGIND_FOR("lock"));
    assert.equal(out.sleep, null, "lock mode must not leave a sleep drop-in behind");
  });
});

test("`set suspend` and `set system` write / remove the logind drop-in only", () => {
  withSandbox((box) => {
    const on = box.run(["set", "suspend"]);
    assert.equal(on.r.status, 0, on.r.stderr);
    assert.equal(on.logind, LOGIND_FOR("suspend"));
    assert.equal(on.sleep, null);
    const off = box.run(["set", "system"]);
    assert.equal(off.r.status, 0, off.r.stderr);
    assert.equal(off.logind, null, "system mode removes PowerCore's drop-in");
    assert.equal(off.sleep, null);
  });
});

test("`set smart 30` writes both drop-ins with the delay", () => {
  withSandbox((box) => {
    const out = box.run(["set", "smart", "30"]);
    assert.equal(out.r.status, 0, out.r.stderr);
    assert.equal(out.logind, LOGIND_FOR("suspend-then-hibernate"));
    assert.equal(out.sleep, SLEEP_FOR(30));
    assert.match(out.r.stdout, /sleep, then hibernate after 30min on battery\./);
  });
});

// ---- #16196: logging is a choice, never a side effect ---------------------

test("no lid mode installs the sleep-logging hook — System default included", () => {
  for (const args of [["set", "system"], ["set", "lock"], ["set", "ignore"], ["set", "suspend"], ["set", "smart", "30"]]) {
    withSandbox((box) => {
      const out = box.run(args);
      assert.equal(out.r.status, 0, `${args.join(" ")}: ${out.r.stderr}`);
      assert.equal(out.hook, null, `\`lidsleep.sh ${args.join(" ")}\` must not install the hook as a side effect`);
      assert.equal(out.logging, null, `${args.join(" ")}: no logging choice is recorded either`);
    });
  }
});

test("`logging on` installs the hook from its heredoc and records the choice", () => {
  withSandbox((box) => {
    const out = box.run(["logging", "on"]);
    assert.equal(out.r.status, 0, out.r.stderr);
    assert.equal(out.hook, HOOK_BODY, "the hook is written from the heredoc on stdin");
    assert.equal(out.logging, "", "the choice marker exists");
    assert.match(out.r.stdout, /Sleep logging on/);
  });
});

test("turning logging off removes the hook; the history it wrote stays", () => {
  withSandbox((box) => {
    assert.equal(box.run(["logging", "on"]).hook, HOOK_BODY);
    box.seed("history", "1797000000 pre suspend suspend 90\n");
    const out = box.run(["logging", "off"]);
    assert.equal(out.r.status, 0, out.r.stderr);
    assert.equal(out.hook, null);
    assert.equal(out.logging, null);
    assert.equal(readFileSync(path.join(box.stateDir, "history"), "utf8"), "1797000000 pre suspend suspend 90\n");
  });
});

test("applying a mode keeps a chosen hook and retires one an earlier version installed", () => {
  withSandbox((box) => {
    // Chosen: applying a mode refreshes the hook rather than removing it.
    assert.equal(box.run(["logging", "on"]).hook, HOOK_BODY);
    assert.equal(box.run(["set", "suspend"]).hook, HOOK_BODY);
    assert.equal(box.run(["set", "system"]).hook, HOOK_BODY, "a chosen hook is not a mode side effect either way");

    // Legacy: a hook with no choice marker (what v0.5.x installed with every
    // mode) goes away the next time a mode is applied.
    rmSync(path.join(box.stateDir, "logging"));
    box.seed("hook", HOOK_BODY, 0o755);
    const migrated = box.run(["set", "lock"]);
    assert.equal(migrated.r.status, 0, migrated.r.stderr);
    assert.equal(migrated.hook, null, "a hook nobody asked for is removed on the next apply");
  });
});

test("`json` reports the hook truthfully: recording and the logging choice", () => {
  withSandbox((box) => {
    const parse = (args) => JSON.parse(box.run(args).r.stdout);
    let s = parse(["json"]);
    assert.equal(s.recording, false);
    assert.equal(s.logging, "off");
    box.run(["logging", "on"]);
    s = parse(["json"]);
    assert.equal(s.recording, true);
    assert.equal(s.logging, "on");
    // Installed by an earlier version: present, but not chosen.
    rmSync(path.join(box.stateDir, "logging"));
    s = parse(["json"]);
    assert.equal(s.recording, true);
    assert.equal(s.logging, "legacy");
  });
});

// ---- #16196: removal is complete -----------------------------------------

test("`remove` deletes every root file the plugin writes", () => {
  withSandbox((box) => {
    assert.equal(box.run(["set", "smart", "45"]).r.status, 0);
    assert.equal(box.run(["logging", "on"]).r.status, 0);
    box.seed("history", "1797000000 pre suspend suspend 90\n1797003600 post suspend suspend 89\n");
    const out = box.run(["remove"]);
    assert.equal(out.r.status, 0, out.r.stderr);
    assert.equal(out.logind, null, "logind drop-in");
    assert.equal(out.sleep, null, "sleep drop-in");
    assert.equal(out.hook, null, "sleep hook");
    assert.equal(existsSync(box.stateDir), false, "the logging marker and the history dir");
    assert.match(out.r.stdout, /Removed\./);
  });
});

test("`remove` leaves nothing behind when nothing was ever applied", () => {
  withSandbox((box) => {
    const out = box.run(["remove"]);
    assert.equal(out.r.status, 0, out.r.stderr);
    assert.equal(out.logind, null);
    assert.equal(out.hook, null);
    assert.equal(existsSync(box.stateDir), false);
  });
});

test("every root path the script defines is one `remove` names", () => {
  // The list is read off the script itself: a root path added later without
  // a line in cmd_remove fails here, before it is left behind on a machine.
  const removeFn = script.match(/^cmd_remove\(\) \{[\s\S]*?^\}/m);
  assert.ok(removeFn, "lidsleep.sh: cmd_remove() not found");
  const names = [...new Set([...script.matchAll(/^([A-Z_]+)=(\/(?:etc|usr|var)\/.*)$/gm)].map((m) => m[1]))];
  assert.deepEqual(names.sort(), ["HOOK", "LOGIND_CONF", "SLEEP_CONF", "STATE_DIR"]);
  for (const name of names)
    assert.ok(removeFn[0].includes(`"$${name}"`), `cmd_remove does not remove $${name}`);
});
