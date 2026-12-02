import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { PaymentLedgerCore } from "../src/ledger-core.ts";
import { handleRouterRequest } from "../src/router.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function createMinimalDeps() {
  const db = new DatabaseSync(":memory:");
  const core = new PaymentLedgerCore({
    exec(query, ...bindings) {
      if (bindings.length === 0 && query.includes(";")) {
        const parts = query.split(";").map((s) => s.trim()).filter(Boolean);
        if (parts.length > 1) {
          db.exec(query);
          return { toArray: () => [], one: () => { throw new Error("no rows"); } };
        }
      }
      const stmt = db.prepare(query);
      const upper = query.trimStart().toUpperCase();
      if (upper.startsWith("SELECT") || upper.startsWith("PRAGMA")) {
        const rows = stmt.all(...bindings);
        return { toArray: () => rows, one: () => rows[0] };
      }
      stmt.run(...bindings);
      return { toArray: () => [], one: () => { throw new Error("no rows"); } };
    },
    transactionSync: (fn) => fn(),
  });
  core.initSchema();
  const stub = {
    initWallet: async (i) => core.initWallet(i),
    topUpWallet: async (i) => core.topUpWallet(i),
    verifyPayment: async (i) => core.verifyPayment(i),
    settlePayment: async (i) => core.settlePayment(i),
    getReceiptByNonce: async (n) => core.getReceiptByNonce(n),
    recordWireEvent: async (e) => core.recordWireEvent(e),
    getSnapshot: async (s) => core.getSnapshot(s),
  };
  return {
    getLedger: () => stub,
    async fetchAsset(request) {
      const url = new URL(request.url);
      if (url.pathname === "/index.html") {
        return new Response("<!DOCTYPE html><html><title>x402</title></html>", {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Frame-Options": "DENY",
          },
        });
      }
      return new Response("ok", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "X-Frame-Options": "SAMEORIGIN" },
      });
    },
  };
}

describe("Worker HTTP security headers, Wrangler config, DOM safety, and prose hygiene", () => {
  it("serves strict CSP with frame-ancestors, no X-Frame-Options, no-cache, and nosniff", async () => {
    const deps = createMinimalDeps();
    const base = "https://x402-micropayment-rail.kinlan-test.workers.dev";

    const home = await handleRouterRequest(new Request(`${base}/`), deps);
    assert.equal(home.status, 200);
    const csp = home.headers.get("Content-Security-Policy") || "";
    assert.match(
      csp,
      /frame-ancestors 'self' https:\/\/aifoc\.us https:\/\/\*\.aifoc\.us http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/
    );
    assert.match(csp, /script-src 'self'/);
    assert.equal(csp.includes("unsafe-inline"), false, "CSP must not contain 'unsafe-inline'");
    assert.equal(home.headers.get("X-Frame-Options"), null);
    assert.equal(home.headers.get("Cache-Control"), "no-cache");
    assert.equal(home.headers.get("X-Content-Type-Options"), "nosniff");

    for (const p of [
      "/styles.css",
      "/app.js",
      "/lib/x402-protocol.js",
      "/lib/syntax-highlight.js",
      "/facilitator/supported",
    ]) {
      const res = await handleRouterRequest(new Request(`${base}${p}`), deps);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
      assert.equal(res.headers.get("Cache-Control"), "no-cache", `Expected no-cache for ${p}`);
      assert.equal(res.headers.get("X-Frame-Options"), null, `Expected no XFO for ${p}`);
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff", `Expected nosniff for ${p}`);
    }

    const paid402 = await handleRouterRequest(new Request(`${base}/api/paid/article`), deps);
    assert.equal(paid402.status, 402);
    assert.ok(paid402.headers.get("PAYMENT-REQUIRED"));
    assert.equal(paid402.headers.get("Cache-Control"), "no-cache");
    assert.equal(paid402.headers.get("X-Frame-Options"), null);
  });

  it("configures wrangler.jsonc with SQLite PaymentLedger DO and full run_worker_first", () => {
    const wrangler = JSON.parse(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8"));
    assert.equal(wrangler.name, "x402-micropayment-rail");
    assert.deepEqual(wrangler.migrations[0].new_sqlite_classes, ["PaymentLedger"]);
    const rwf = wrangler.assets.run_worker_first;
    for (const expected of ["/", "/index.html", "/styles.css", "/app.js", "/lib/*", "/api/*", "/facilitator/*"]) {
      assert.ok(rwf.includes(expected), `run_worker_first missing ${expected}`);
    }
    const lock = fs.readFileSync(path.join(root, "package-lock.json"), "utf8");
    assert.equal(lock.includes("airlock-proxy"), false, "package-lock.json must not contain airlock-proxy");
  });

  it("enforces DOM safety, responsive arch-diagram without SVG text, dark mode, embed collapse, and zero anthropomorphism", () => {
    const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
    const css = fs.readFileSync(path.join(root, "public/styles.css"), "utf8");
    const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
    const protoJs = fs.readFileSync(path.join(root, "public/lib/x402-protocol.js"), "utf8");
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

    // Zero <text> inside <svg>
    assert.equal(/<svg[\s\S]*?<text[\s>]/i.test(html), false, "HTML must not have <text> inside <svg>");
    // Zero inline <script> (only external module script)
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)];
    assert.ok(scripts.length >= 1);
    for (const m of scripts) {
      assert.match(m[1], /\bsrc=/i, "Inline <script> without src is forbidden");
    }
    // Zero on*= inline event handlers and zero inline style= attributes
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, "Inline on*= attributes are forbidden");
    assert.equal(/\sstyle\s*=/i.test(html), false, "Inline style= attributes are forbidden");
    // Every target="_blank" link has rel="noopener noreferrer"
    for (const m of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/gi)) {
      assert.match(m[0], /rel="noopener noreferrer"/i, `Missing rel="noopener noreferrer" on ${m[0]}`);
    }

    // Signal Daily UI & collapsible glossary inside #live-demo
    assert.match(html, /The Signal Daily/);
    assert.match(html, /Why Cities Are Turning Rail Yards Into Data Micro-Grids/);
    assert.match(html, /Stop Reading Early &amp; Settle Only What Arrived/);
    assert.match(html, /id="live-demo"[\s\S]*?<details class="glossary-panel">[\s\S]*?<\/section>/);
    assert.match(html, /Inspect HTTP 402 Wire Headers, Replay Attack \(409\) &amp; SQLite PaymentLedger/);

    // CSS checks
    assert.match(css, /@container\s+arch-diagram\s*\(min-width:\s*960px\)/);
    assert.match(css, /#1c1a17/);
    assert.match(css, /\[data-embed="1"\]/);
    assert.match(css, /th\s*\{[^}]*white-space:\s*nowrap/i);
    assert.match(css, /\.table-wrap\b/);
    assert.equal(/overflow-wrap:\s*anywhere/i.test(css), false, "overflow-wrap: anywhere is forbidden");
    assert.equal(/word-break:\s*break-all/i.test(css), false, "word-break: break-all is forbidden");

    // Embed height observer in app.js
    assert.match(appJs, /aifocus:lab-height/);
    assert.match(appJs, /ResizeObserver/);

    // Forbidden DOM / eval sinks across JS
    for (const [label, src] of [
      ["public/app.js", appJs],
      ["public/lib/x402-protocol.js", protoJs],
    ]) {
      for (const pattern of [
        /\binnerHTML\b/,
        /\bouterHTML\b/,
        /\binsertAdjacentHTML\b/,
        /\bsetHTMLUnsafe\b/,
        /\bdocument\.write\b/,
        /\beval\s*\(/,
        /\bnew\s+Function\b/,
      ]) {
        assert.equal(pattern.test(src), false, `Forbidden sink ${pattern} in ${label}`);
      }
    }

    // Zero anthropomorphism across visible copy & source files
    const routerTs = fs.readFileSync(path.join(root, "src/router.ts"), "utf8");
    const bannedWords = /\b(thinks|believes|knows|understands|wants|learns|remembers|brain)\b/i;
    for (const [label, text] of [
      ["public/index.html", html],
      ["public/app.js", appJs],
      ["src/router.ts", routerTs],
      ["README.md", readme],
    ]) {
      assert.equal(bannedWords.test(text), false, `Anthropomorphic word found in ${label}: ${text.match(bannedWords)?.[0]}`);
    }
  });
});
