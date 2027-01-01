import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

test("dev-fx layer exists in index.html", () => {
  assert.match(html, /<div class="dev-fx" aria-hidden="true">/);
  assert.match(html, /<div class="dev-fx-grid"><\/div>/);
  assert.match(html, /<div class="dev-fx-beam"><\/div>/);
  assert.match(html, /<div class="dev-fx-scan"><\/div>/);
  const rain = html.match(/<div class="dev-fx-rain">([\s\S]*?)<\/div>/);
  assert.ok(rain, "rain container must exist");
  assert.equal((rain[1].match(/<i><\/i>/g) || []).length, 8);
});

test("dev-fx is scoped to the developer dashboard", () => {
  assert.match(css, /\.dev-fx \{[^}]*display: none;/);
  assert.match(css, /body\.dev-space \.dev-fx \{ display: block; \}/);
  assert.doesNotMatch(css, /(^|\n)\.dev-fx \{[^}]*display: block;/);
  assert.match(js, /const DEV_BG_PANELS = new Set\(\["roomlab", "metainspect", "btcli", "memberlab", "adlab"\]\);/);
  const block = js.slice(
    js.indexOf("const DEV_BG_PANELS"),
    js.indexOf("const dash = $(")
  );
  assert.ok(block.length > 0, "dev backdrop block must exist in index.js");
  const classes = new Set(["dev-space"]);
  const ctx = {
    document: {
      body: {
        classList: {
          toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
        },
      },
    },
  };
  vm.runInNewContext(block + "\n;globalThis.__dev = { DEV_BG_PANELS, setDevBackdrop };", ctx);
  const { DEV_BG_PANELS, setDevBackdrop } = ctx.__dev;
  for (const name of ["roomlab", "metainspect", "btcli", "memberlab"]) {
    setDevBackdrop(name);
    assert.ok(classes.has("dev-space"), name + " should keep the dev background on");
  }
  for (const name of ["", "note", "send", "mentionattack", "admintool", "overview", "guard", "roomlab-x"]) {
    setDevBackdrop(name);
    assert.ok(!classes.has("dev-space"), name + " must not show the dev background");
  }
  assert.equal(DEV_BG_PANELS.size, 5);
});

test("openPanel and showDashboard toggle the dev backdrop", () => {
  assert.match(js, /if \(!targetPanel\) return;\n  setDevBackdrop\(name\);/);
  assert.match(js, /function showDashboard\(\) \{\n  setDevBackdrop\(""\);/);
});

test("dev background animations and reduced motion guard", () => {
  assert.match(css, /@keyframes devFxDrift/);
  assert.match(css, /@keyframes devFxSweep/);
  assert.match(css, /@keyframes devFxFall/);
  assert.match(css, /@keyframes devFxGlow/);
  assert.match(css, /\.dev-fx-grid \{[^}]*animation: devFxDrift/s);
  assert.match(css, /\.dev-fx-beam \{[^}]*animation: devFxSweep/s);
  assert.match(css, /\.dev-fx-rain i \{[^}]*animation: devFxFall/s);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.dev-fx, \.dev-fx \* \{ animation: none !important; \}/);
});
