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
