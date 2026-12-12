#!/usr/bin/env node
// packaging.test.mjs — one install path.
//
// v0.5.1 shipped an install.sh that copied files straight into the live
// plugin directory with no pre-flight (no manifest validation, a hand-kept
// file list that would drift from the tree like omarchy-sysmon's did in
// #16029) and then disabled the stock widget as a side effect. The standard
// Omarchy path — `omarchy plugin add <git-url> --enable --yes`: clone,
// validate, move into place, enable — is the only one now.
// Run: node --test tests/packaging.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const readme = readFileSync(path.join(root, "README.md"), "utf8");

test("the standard install path is the only install path", () => {
  assert.equal(existsSync(path.join(root, "install.sh")), false,
    "install.sh is back: it wrote into the live plugin dir with no pre-flight");
  assert.match(readme, /omarchy plugin add https:\/\/github\.com\/gdeyoung\/omarchy-powercore\.git --enable --yes/);
  // The README may say the installer is gone; it must not tell anyone to run it.
  assert.doesNotMatch(readme, /\.\/install\.sh/);
});

test("the README retires the stock widget with a command that exists", () => {
  // `omarchy plugin add` only adds, enables and places this plugin; nothing
  // in omarchy-plugin-add / omarchy-plugin-enable / PluginRegistry.setEnabled
  // disables another widget, and `omarchy bar` has no `remove` subcommand.
  assert.doesNotMatch(readme, /omarchy bar remove/);
  assert.match(readme, /omarchy plugin disable omarchy\.power/);
});

test("a third-party notices file ships and names the upstream project", () => {
  // Marketplace review #16196: lidsleep.sh incorporates the Daferia helper
  // and the tree shipped without its copyright and MIT notice.
  const notices = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.match(notices, /Daferia\/omarchy-lid-sleep/);
  assert.match(notices, /bin\/lid-sleep/);
  assert.match(notices, /64eadcd07a534534efb041f33a49f6388f9af44c/);
  // The upstream LICENSE at that commit, verbatim.
  assert.match(notices, /MIT License/);
  assert.match(notices, /Copyright \(c\) 2026 Fabio Faria/);
  assert.match(notices, /Permission is hereby granted, free of charge, to any person obtaining a copy/);
  // The vendored file points at the same source and at this notice.
  const lidsleep = readFileSync(path.join(root, "lidsleep.sh"), "utf8");
  const head = lidsleep.split("\n").slice(0, 16).join("\n");
  assert.match(head, /Daferia\/omarchy-lid-sleep/);
  assert.match(head, /bin\/lid-sleep/);
  assert.match(head, /64eadcd/);
  assert.match(head, /THIRD_PARTY_NOTICES\.md/);
});
