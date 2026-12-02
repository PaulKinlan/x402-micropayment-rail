import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { PaymentLedgerCore } from "../src/ledger-core.ts";
import { handleRouterRequest } from "../src/router.ts";
import {
  DEFAULT_INITIAL_BALANCE,
  EXACT_ARTICLE_PRICE,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  UPTO_UNIT_PRICE,
  decodeX402Header,
  encodeX402Header,
  generatePayerKeyPair,
  signPaymentAuthorization,
} from "../public/lib/x402-protocol.js";

const BASE = "https://x402-micropayment-rail.kinlan-test.workers.dev";

function createTestHarness() {
  const db = new DatabaseSync(":memory:");
  const core = new PaymentLedgerCore({
    exec(query, ...bindings) {
      if (bindings.length === 0 && query.includes(";")) {
        const parts = query
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length > 1) {
          db.exec(query);
          return {
            toArray: () => [],
            one: () => {
              throw new Error("no rows");
            },
          };
        }
      }
      const stmt = db.prepare(query);
      const upper = query.trimStart().toUpperCase();
      if (upper.startsWith("SELECT") || upper.startsWith("PRAGMA")) {
        const rows = stmt.all(...bindings);
        return { toArray: () => rows, one: () => rows[0] };
      }
      stmt.run(...bindings);
      return {
        toArray: () => [],
        one: () => {
          throw new Error("no rows");
        },
      };
    },
    transactionSync: (fn) => {
      db.exec("BEGIN");
      try {
        const res = fn();
        db.exec("COMMIT");
        return res;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  });
  core.initSchema();

  const stub = {
    initWallet: async (input) => core.initWallet(input),
    topUpWallet: async (input) => core.topUpWallet(input),
    verifyPayment: async (input) => core.verifyPayment(input),
    settlePayment: async (input) => core.settlePayment(input),
    getReceiptByNonce: async (nonce) => core.getReceiptByNonce(nonce),
    recordWireEvent: async (ev) => core.recordWireEvent(ev),
    getSnapshot: async (sid) => core.getSnapshot(sid),
  };

  const deps = {
    getLedger: () => stub,
    async fetchAsset(request) {
      const url = new URL(request.url);
      if (url.pathname === "/index.html") {
        return new Response("<!DOCTYPE html><html><title>x402</title></html>", {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Frame-Options": "SAMEORIGIN",
          },
        });
      }
      return new Response("asset-ok", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    },
  };

  return {
    db,
    core,
    deps,
    req: (path, init) => handleRouterRequest(new Request(`${BASE}${path}`, init), deps),
  };
}

async function setupWallet(harness, initialBalance = DEFAULT_INITIAL_BALANCE) {
  const keys = await generatePayerKeyPair();
  const walletId = `wallet_${keys.thumbprint.slice(0, 10)}`;
  const res = await harness.req("/api/wallet/init?session=test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      walletId,
      publicKeyJwk: keys.publicKeyJwk,
      initialBalance,
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.wallet.balance, initialBalance);
  return { keys, walletId };
}

function parseSseFrames(text) {
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const ev = block.match(/^event:\s*(.+)$/m)?.[1]?.trim() || "message";
      const dataStr = block.match(/^data:\s*(.+)$/m)?.[1]?.trim() || "{}";
      return { event: ev, data: JSON.parse(dataStr) };
    });
}

describe("x402 exact scheme (402 -> sign -> settle)", () => {
  it("completes 402 challenge -> P-256 signature -> 200 PAYMENT-RESPONSE and debits exact price", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    // HEAD probe returns 402 with PAYMENT-REQUIRED and null body
    const headRes = await h.req("/api/paid/article?session=test", { method: "HEAD" });
    assert.equal(headRes.status, 402);
    assert.ok(headRes.headers.get(HEADER_PAYMENT_REQUIRED));
    assert.equal(await headRes.text(), "");

    // GET unpaid returns 402 challenge
    const probe = await h.req("/api/paid/article?session=test");
    assert.equal(probe.status, 402);
    const challenge = decodeX402Header(probe.headers.get(HEADER_PAYMENT_REQUIRED));
    assert.ok(challenge);
    assert.equal(challenge.x402Version, 2);
    assert.equal(challenge.accepts[0].scheme, "exact");
    assert.equal(challenge.accepts[0].amount, String(EXACT_ARTICLE_PRICE));

    // Sign with ECDSA P-256
    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: challenge.accepts[0].amount,
      nonce: "exact-nonce-1",
    });

    const paid = await h.req("/api/paid/article?session=test", {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sig),
        "Idempotency-Key": "idem-exact-1",
      },
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.headers.get("X-X402-Idempotent-Replay"), "false");

    const receipt = decodeX402Header(paid.headers.get(HEADER_PAYMENT_RESPONSE));
    assert.ok(receipt);
    assert.equal(receipt.success, true);
    assert.equal(receipt.settledAmount, String(EXACT_ARTICLE_PRICE));
    assert.equal(receipt.remainingBalance, "49000");

    const paidJson = await paid.json();
    assert.equal(paidJson.article.title, "Why Cities Are Turning Rail Yards Into Data Micro-Grids");
    assert.equal(paidJson.article.sections.length, 3);

    const stateRes = await h.req("/api/wallet/state?session=test");
    const state = await stateRes.json();
    assert.equal(state.wallet.balance, 49000);
    assert.equal(state.wallet.spentTotal, 1000);
    assert.equal(state.settlements.length, 1);
  });

  it("handles idempotent network retry with cached 200 PAYMENT-RESPONSE and only 1 debit", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce: "idem-nonce-1",
    });
    const encoded = encodeX402Header(sig);

    const first = await h.req("/api/paid/article?session=test", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encoded, "Idempotency-Key": "net-retry-42" },
    });
    assert.equal(first.status, 200);
    const body1 = await first.json();
    assert.equal(body1.idempotentReplay, false);

    // Exact network retry with same signature + same Idempotency-Key
    const retry = await h.req("/api/paid/article?session=test", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encoded, "Idempotency-Key": "net-retry-42" },
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.headers.get("X-X402-Idempotent-Replay"), "true");
    const body2 = await retry.json();
    assert.equal(body2.idempotentReplay, true);
    assert.equal(body2.receipt.transaction, body1.receipt.transaction);

    const receiptHeader = decodeX402Header(retry.headers.get(HEADER_PAYMENT_RESPONSE));
    assert.equal(receiptHeader.idempotentReplay, true);
    assert.equal(receiptHeader.transaction, body1.receipt.transaction);

    const snap = await (await h.req("/api/wallet/state?session=test")).json();
    assert.equal(snap.wallet.balance, 49000);
    assert.equal(snap.wallet.spentTotal, 1000);
    assert.equal(snap.settlements.length, 1);
  });

  it("rejects cross-resource double-spend replay and mismatched idempotency keys with 409", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    const sharedNonce = "double-spend-nonce-9";
    const sigArticle = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce: sharedNonce,
    });

    const okRes = await h.req("/api/paid/article?session=test", {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sigArticle),
        "Idempotency-Key": "orig-key-9",
      },
    });
    assert.equal(okRes.status, 200);

    // 1. Same nonce, different Idempotency-Key
    const replaySameRoute = await h.req("/api/paid/article?session=test", {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sigArticle),
        "Idempotency-Key": "different-key-9",
      },
    });
    assert.equal(replaySameRoute.status, 409);
    const bodySame = await replaySameRoute.json();
    assert.equal(bodySame.code, "NONCE_ALREADY_SETTLED");

    // 2. Same nonce, re-signed for /api/paid/stream (cross-resource replay)
    const sigStream = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "upto",
      payer: walletId,
      resource: "/api/paid/stream",
      maxAmount: 5000,
      nonce: sharedNonce,
    });
    const replayStream = await h.req("/api/paid/stream?session=test&chunks=2&fast=1", {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sigStream),
        "Idempotency-Key": "orig-key-9",
      },
    });
    assert.equal(replayStream.status, 409);
    const bodyStream = await replayStream.json();
    assert.equal(bodyStream.code, "NONCE_ALREADY_SETTLED");

    // 3. New nonce, reused Idempotency-Key -> 409 IDEMPOTENCY_KEY_CONFLICT
    const sigNewNonce = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce: "brand-new-nonce-10",
    });
    const idemConflict = await h.req("/api/paid/article?session=test", {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sigNewNonce),
        "Idempotency-Key": "orig-key-9",
      },
    });
    assert.equal(idemConflict.status, 409);
    assert.equal((await idemConflict.json()).code, "IDEMPOTENCY_KEY_CONFLICT");

    const snap = await (await h.req("/api/wallet/state?session=test")).json();
    assert.equal(snap.wallet.balance, 49000);
  });
});

describe("x402 upto streaming metered scheme", () => {
  it("streams full requested chunks and settles exact delivered amount while releasing unspent ceiling", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    // Unpaid probe -> 402 upto challenge
    const probe = await h.req("/api/paid/stream?session=test&chunks=6");
    assert.equal(probe.status, 402);
    const challenge = decodeX402Header(probe.headers.get(HEADER_PAYMENT_REQUIRED));
    assert.equal(challenge.accepts[0].scheme, "upto");
    assert.equal(challenge.accepts[0].unitAmount, String(UPTO_UNIT_PRICE));

    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "upto",
      payer: walletId,
      resource: "/api/paid/stream",
      maxAmount: 10000,
      nonce: "upto-full-1",
    });

    const streamRes = await h.req("/api/paid/stream?session=test&chunks=6&fast=1", {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sig),
        "Idempotency-Key": "idem-upto-1",
      },
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get("Content-Type") || "", /text\/event-stream/);

    const frames = parseSseFrames(await streamRes.text());
    const chunkFrames = frames.filter((f) => f.event === "chunk");
    const settleFrame = frames.find((f) => f.event === "settlement");
    assert.equal(chunkFrames.length, 6);
    assert.ok(chunkFrames[0].data.sectionTitle);
    assert.ok(chunkFrames[0].data.desk);
    assert.ok(chunkFrames[0].data.metric);
    assert.ok(settleFrame);
    assert.equal(settleFrame.data.deliveredUnits, 6);
    assert.equal(settleFrame.data.settledAmount, 3000);
    assert.equal(settleFrame.data.unspentCeilingReleased, 7000);
    assert.equal(settleFrame.data.receipt.status, "settled");

    const snap = await (await h.req("/api/wallet/state?session=test")).json();
    assert.equal(snap.wallet.balance, 47000);
    assert.equal(snap.wallet.spentTotal, 3000);
  });

  it("handles mid-stream abortAfter by settling strictly delivered chunks", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "upto",
      payer: walletId,
      resource: "/api/paid/stream",
      maxAmount: 10000,
      nonce: "upto-abort-1",
    });

    const streamRes = await h.req("/api/paid/stream?session=test&chunks=8&abortAfter=3&fast=1", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sig) },
    });
    assert.equal(streamRes.status, 200);
    const frames = parseSseFrames(await streamRes.text());
    const chunkFrames = frames.filter((f) => f.event === "chunk");
    const abortedFrame = frames.find((f) => f.event === "aborted");
    const settleFrame = frames.find((f) => f.event === "settlement");

    assert.equal(chunkFrames.length, 3);
    assert.ok(abortedFrame);
    assert.ok(settleFrame);
    assert.equal(settleFrame.data.deliveredUnits, 3);
    assert.equal(settleFrame.data.settledAmount, 1500);
    assert.equal(settleFrame.data.unspentCeilingReleased, 8500);
    assert.equal(settleFrame.data.receipt.status, "settled_partial");

    const snap = await (await h.req("/api/wallet/state?session=test")).json();
    assert.equal(snap.wallet.balance, 48500);
  });

  it("settles strictly delivered chunks when client cancels ReadableStream mid-flight", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    const nonce = "upto-hard-cancel-1";
    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "upto",
      payer: walletId,
      resource: "/api/paid/stream",
      maxAmount: 10000,
      nonce,
    });

    // Use normal pacing (no fast=1) so we can read 2 chunks and cancel mid-stream
    const streamRes = await h.req("/api/paid/stream?session=test&chunks=8", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sig) },
    });
    assert.equal(streamRes.status, 200);
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let seenChunks = 0;
    let buf = "";

    while (seenChunks < 2) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      seenChunks = (buf.match(/event: chunk/g) || []).length;
    }
    await reader.cancel();

    const receiptRes = await h.req(`/api/receipt/${nonce}?session=test`);
    assert.equal(receiptRes.status, 200);
    const receiptData = await receiptRes.json();
    assert.equal(receiptData.receipt.status, "settled_partial");
    assert.ok(
      receiptData.receipt.deliveredUnits >= 2 && receiptData.receipt.deliveredUnits < 8,
      `Expected partial delivery between 2 and 7, got ${receiptData.receipt.deliveredUnits}`
    );
    assert.equal(
      Number(receiptData.receipt.settledAmount),
      receiptData.receipt.deliveredUnits * UPTO_UNIT_PRICE
    );
  });

  it("stops streaming at signed upto ceiling when ceiling covers fewer chunks than requested", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "upto",
      payer: walletId,
      resource: "/api/paid/stream",
      maxAmount: 1500, // 3 chunks max
      nonce: "upto-cap-1",
    });

    const streamRes = await h.req("/api/paid/stream?session=test&chunks=8&fast=1", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sig) },
    });
    assert.equal(streamRes.status, 200);
    const frames = parseSseFrames(await streamRes.text());
    assert.equal(frames.filter((f) => f.event === "chunk").length, 3);
    assert.ok(frames.find((f) => f.event === "ceiling_reached"));
    const settleFrame = frames.find((f) => f.event === "settlement");
    assert.equal(settleFrame.data.settledAmount, 1500);
    assert.equal(settleFrame.data.unspentCeilingReleased, 0);
  });
});

describe("cryptographic, policy, balance, and facilitator endpoint checks", () => {
  it("rejects tampered signatures, key substitution, expired auth, amount mismatch, and insufficient balance", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 2000);

    // 1. Tampered signature
    const validSig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce: "tamper-1",
    });
    const tampered = structuredClone(validSig);
    tampered.payload.authorization.maxAmount = "100";
    const tamperRes = await h.req("/api/paid/article?session=test", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(tampered) },
    });
    assert.equal(tamperRes.status, 402);
    assert.equal((await tamperRes.json()).code, "INVALID_ECDSA_SIGNATURE");

    // 2. Different P-256 keypair pretending to be walletId
    const attackerKeys = await generatePayerKeyPair();
    const subSig = await signPaymentAuthorization({
      privateKey: attackerKeys.privateKey,
      publicKeyJwk: attackerKeys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce: "sub-key-1",
    });
    const subRes = await h.req("/api/paid/article?session=test", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(subSig) },
    });
    assert.equal(subRes.status, 402);
    assert.equal((await subRes.json()).code, "WALLET_KEY_MISMATCH");

    // 3. Under-authorized exact amount
    const underSig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: 500,
      nonce: "under-1",
    });
    const underRes = await h.req("/api/paid/article?session=test", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(underSig) },
    });
    assert.equal(underRes.status, 402);
    assert.equal((await underRes.json()).code, "UNDER_AUTHORIZED_AMOUNT");

    // 4. Expired validBefore
    const expiredSig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      validBefore: Math.floor(Date.now() / 1000) - 60,
      nonce: "expired-1",
    });
    const expRes = await h.req("/api/paid/article?session=test", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(expiredSig) },
    });
    assert.equal(expRes.status, 402);
    assert.equal((await expRes.json()).code, "AUTHORIZATION_EXPIRED");

    // 5. Insufficient balance for upto ceiling (wallet has 2000, ceiling is 10000)
    const overBalSig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "upto",
      payer: walletId,
      resource: "/api/paid/stream",
      maxAmount: 10000,
      nonce: "over-bal-1",
    });
    const overBalRes = await h.req("/api/paid/stream?session=test&chunks=2&fast=1", {
      headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(overBalSig) },
    });
    assert.equal(overBalRes.status, 402);
    assert.equal((await overBalRes.json()).code, "INSUFFICIENT_BALANCE");

    // Confirm zero debits occurred across all 5 rejected attempts
    const snap = await (await h.req("/api/wallet/state?session=test")).json();
    assert.equal(snap.wallet.balance, 2000);
  });

  it("supports direct /facilitator/supported, /facilitator/verify (with simulateRpcMs), and /facilitator/settle", async () => {
    const h = createTestHarness();
    const { keys, walletId } = await setupWallet(h, 50000);

    const supRes = await h.req("/facilitator/supported");
    assert.equal(supRes.status, 200);
    const sup = await supRes.json();
    assert.equal(sup.x402Version, 2);
    assert.equal(sup.kinds.length, 2);

    const sig = await signPaymentAuthorization({
      privateKey: keys.privateKey,
      publicKeyJwk: keys.publicKeyJwk,
      scheme: "exact",
      payer: walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce: "fac-direct-1",
    });

    const verRes = await h.req("/facilitator/verify?session=test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        paymentHeader: encodeX402Header(sig),
        scheme: "exact",
        resource: "/api/paid/article",
        requiredAmount: EXACT_ARTICLE_PRICE,
        simulateRpcMs: 35,
      }),
    });
    assert.equal(verRes.status, 200);
    const verData = await verRes.json();
    assert.equal(verData.isValid, true);
    assert.equal(verData.simulatedRpcMs, 35);
    assert.ok(verData.verifyMs >= 30, `Expected verifyMs >= 30, got ${verData.verifyMs}`);

    const setRes = await h.req("/facilitator/settle?session=test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        paymentHeader: encodeX402Header(sig),
        scheme: "exact",
        resource: "/api/paid/article",
        requiredAmount: EXACT_ARTICLE_PRICE,
        settleAmount: EXACT_ARTICLE_PRICE,
        deliveredUnits: 1,
        idempotencyKey: "fac-idem-1",
      }),
    });
    assert.equal(setRes.status, 200);
    assert.ok(setRes.headers.get(HEADER_PAYMENT_RESPONSE));
    const setData = await setRes.json();
    assert.equal(setData.ok, true);
    assert.equal(setData.receipt.remainingBalance, "49000");
  });
});
