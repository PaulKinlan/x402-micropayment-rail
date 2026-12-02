import {
  DEFAULT_INITIAL_BALANCE,
  EXACT_ARTICLE_PRICE,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  UPTO_DEFAULT_MAX_AMOUNT,
  UPTO_MAX_CHUNKS,
  UPTO_UNIT_PRICE,
  X402_ASSET,
  X402_DECIMALS,
  X402_NETWORK,
  X402_PAY_TO,
  X402_VERSION,
  buildExactChallenge,
  buildUptoChallenge,
  decodeX402Header,
  encodeX402Header,
  formatUsd,
} from "../public/lib/x402-protocol.js";
import type {
  LedgerSnapshot,
  PaymentReceipt,
  SettlePaymentInput,
  SettlePaymentResult,
  VerifyPaymentInput,
  VerifyPaymentResult,
  WalletSummary,
} from "./ledger-core.ts";

export interface PaymentLedgerStub {
  initWallet(input: {
    walletId: string;
    publicKeyJwk: unknown;
    initialBalance?: number;
    resetExisting?: boolean;
  }): Promise<WalletSummary>;
  topUpWallet(input: {
    walletId?: string;
    addAmount?: number;
    setBalance?: number;
  }): Promise<WalletSummary | null>;
  verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult>;
  settlePayment(input: SettlePaymentInput): Promise<SettlePaymentResult>;
  getReceiptByNonce(nonce: string): Promise<PaymentReceipt | null>;
  recordWireEvent(event: {
    kind: string;
    method: string;
    path: string;
    scheme: string;
    statusCode: number;
    authorizedAmount: number;
    settledAmount: number;
    verifyMs: number;
    settleMs: number;
    totalMs: number;
    detail: string;
  }): Promise<void>;
  getSnapshot(sessionId: string): Promise<LedgerSnapshot>;
}

export interface RouterDeps {
  getLedger(sessionId: string): PaymentLedgerStub;
  fetchAsset(request: Request): Promise<Response>;
  waitUntil?(promise: Promise<unknown>): void;
}

export const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://aifoc.us https://*.aifoc.us http://localhost:* http://127.0.0.1:*",
].join("; ");

const TEXT_ENCODER = new TextEncoder();
const MAX_JSON_BODY_BYTES = 32768;

interface BriefingSection {
  desk: string;
  metric: string;
  title: string;
  text: string;
}

const BRIEFING_SECTIONS: readonly BriefingSection[] = [
  {
    desk: "Grid & Power",
    metric: "ERCOT +410 MW",
    title: "Texas Evening Ramp Tightens Ahead of Winter Cold Front",
    text: "Battery storage dispatch covered 9.4% of ERCOT's 6 p.m. ramp yesterday as wind output dipped across West Texas corridors, lifting real-time settlement spreads by $18/MWh.",
  },
  {
    desk: "Rail Micro-Grids",
    metric: "11 mo build",
    title: "Rotterdam Waalhaven Corridor Adds 4 MW Modular Edge Racks",
    text: "Port Rail Authority energized Phase 2 of its traction-substation micro-grid, tying dark-fiber ducts directly into Amsterdam Internet Exchange metro rings at 1.8 ms RTT.",
  },
  {
    desk: "Semiconductors",
    metric: "19 wk lead",
    title: "Packaging Capacity Expands at Osaka Substrate Plants",
    text: "Two tier-one glass-core substrate lines completed qualification runs this week, easing advanced interposer lead times from 28 weeks to 19 weeks for Q2 system integrators.",
  },
  {
    desk: "Subsea Fiber",
    metric: "420 Tbps",
    title: "Trans-Atlantic Express Pair Clears Final Repeater Tests",
    text: "Marine survey vessels finished splice verification off Bude and Halifax, adding a 16-fiber-pair low-latency path scheduled for commercial cutover in early Q1.",
  },
  {
    desk: "Edge Settlement",
    metric: "<2 ms DO",
    title: "Single-Writer Edge Ledgers Cut Verification Round-Trips",
    text: "Colocating nonce-uniqueness checks inside single-writer SQLite Durable Objects holds payment verification under 2 ms, avoiding 80 ms external RPC hops on hot API routes.",
  },
  {
    desk: "Energy Storage",
    metric: "$112 / kWh",
    title: "LFP Grid-Scale Pack Quotes Hit Five-Year Low in Europe",
    text: "Four-hour utility battery tenders in Germany and Spain cleared 14% below Q3 benchmarks, shortening payback windows for colocated transit-yard substations.",
  },
  {
    desk: "Protocol Desk",
    metric: "HTTP 402 v2",
    title: "Publishers Pilot Per-Article Settlement Without Logins",
    text: "Three trade publications tested x402 v2 PAYMENT-REQUIRED headers alongside WebCrypto P-256 browser wallets, recording $0.001 single-article clears with zero account signup.",
  },
  {
    desk: "Streaming Billing",
    metric: "$0.0005 / sec",
    title: "Metered SSE Endpoints Settle Strictly Delivered Sections",
    text: "Under the upto scheme, clients sign a spend ceiling before headers flush and pay solely for delivered chunks; early disconnects release every unspent fraction back to the wallet.",
  },
  {
    desk: "Freight Logistics",
    metric: "14% faster",
    title: "Automated Port Drayage Shifts to Per-Query Telemetry",
    text: "Container dispatch platforms replaced flat monthly EDI feeds with metered per-manifest HTTP 402 lookups, paying only when vessel schedules change.",
  },
  {
    desk: "Replay Guard",
    metric: "409 Conflict",
    title: "Idempotency-Key Binding Prevents Retry Double-Debits",
    text: "Binding each Idempotency-Key to (nonce, wallet, resource, scheme) returns cached 200 receipts on dropped mobile connections while rejecting cross-route nonce reuse with HTTP 409.",
  },
  {
    desk: "Municipal Policy",
    metric: "3 cities",
    title: "Chicago, Osaka, and Rotterdam Draft Shared Easement Standards",
    text: "Joint engineering committees published open thermal-discharge and backup-power templates so municipal transit agencies can lease substation pads without bespoke permits.",
  },
  {
    desk: "Closing Tape",
    metric: "Final Receipt",
    title: "End-of-Briefing Settlement Summary & Receipt Archive",
    text: "All delivered briefing units are totaled atomically in the PaymentLedger Durable Object; the terminal SSE settlement frame carries the signed receipt and final remaining balance.",
  },
];

const PAID_ARTICLE_BODY = {
  id: "signal-daily-2026-rail-microgrids",
  desk: "Infrastructure Desk",
  title: "Why Cities Are Turning Rail Yards Into Data Micro-Grids",
  byline: "By M. Sato & E. Alvarez",
  publishedAt: "2026-12-02",
  readTime: "4 min read",
  lead: "Across Chicago, Rotterdam, and Osaka, municipal planners are quietly repurposing dormant freight rail corridors into high-density substations and modular edge compute clusters. The draw is neither cheap real estate nor tax breaks: rail rights-of-way already carry high-voltage traction lines, dark fiber conduits, and contiguous cooling easements right into downtown cores.",
  pricing: {
    scheme: "exact",
    atomicUnits: EXACT_ARTICLE_PRICE,
    asset: X402_ASSET,
    display: formatUsd(EXACT_ARTICLE_PRICE, 3),
  },
  sections: [
    {
      heading: "Traction Power Meets Low-Latency Edge Compute",
      text: "Intermodal yards built for electric freight locomotives typically sit on 25 kV to 138 kV feeder taps that remain underutilized outside peak commuter hours. By installing containerized battery banks alongside 2-megawatt modular compute racks, transit authorities absorb regenerative braking surges and lease sub-3 millisecond metro interconnect capacity to logistics, grid, and financial workloads.",
    },
    {
      heading: "Permitting Speed Beats Suburban Land Prices",
      text: "Conventional hyperscale campuses face four-to-seven-year transmission interconnection queues. Rail corridors already hold industrial zoning, fiber ducts laid along the ballast, and pre-negotiated municipal easements. Rotterdam's Waalhaven pilot moved from lease signature to live rack telemetry in eleven months—less than a quarter of the regional substation median.",
    },
    {
      heading: "Why Micropayments Fit Metered Municipal Feeds",
      text: "Grid operators publishing live feeder headroom, substation load curves, and thermal-discharge telemetry increasingly reject annual enterprise seat licenses in favor of per-request HTTP 402 endpoints. Automated routing software fetches a single corridor snapshot for $0.001, settles atomically via a signed P-256 authorization, and never manages a standing subscription or static bearer key.",
    },
  ],
};

function roundMs(ms: number): number {
  return Math.round(ms * 100) / 100;
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export function applySecurityHeaders(headers: Headers, isHtml = false): void {
  headers.delete("X-Frame-Options");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (isHtml) {
    headers.set("Content-Security-Policy", CSP_HEADER);
  }
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {},
  method = "GET"
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache",
    ...extraHeaders,
  });
  applySecurityHeaders(headers, false);
  const serialized = method === "HEAD" ? null : JSON.stringify(body, null, 2);
  return new Response(serialized, { status, headers });
}

function extractSessionId(request: Request, url: URL): string {
  const raw =
    url.searchParams.get("session") ||
    request.headers.get("X-X402-Session") ||
    "default";
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return cleaned || "default";
}

async function readJsonObject(
  request: Request
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string }
> {
  const rawBytes = new Uint8Array(await request.arrayBuffer());
  if (rawBytes.byteLength > MAX_JSON_BODY_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Payload exceeds ${MAX_JSON_BODY_BYTES} bytes`,
    };
  }
  if (rawBytes.byteLength === 0) {
    return { ok: true, data: {} };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: "Request body must be a JSON object" };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: "Request body must be valid JSON" };
  }
}

function parseClampedInt(
  raw: string | null | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function formatSseFrame(eventName: string, data: unknown): Uint8Array {
  return TEXT_ENCODER.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function handlePaidArticle(
  request: Request,
  url: URL,
  ledger: PaymentLedgerStub
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(
      { ok: false, error: "Method not allowed; use GET or HEAD" },
      405,
      { Allow: "GET, HEAD" }
    );
  }

  const reqStart = performance.now();
  const sigHeader = request.headers.get(HEADER_PAYMENT_SIGNATURE);
  const idemKey = request.headers.get("Idempotency-Key");
  const simulateRpcMs = parseClampedInt(url.searchParams.get("simulateRpcMs"), 0, 0, 250);

  if (!sigHeader) {
    const challenge = buildExactChallenge(url.origin, "PAYMENT_REQUIRED");
    const encoded = encodeX402Header(challenge);
    if (request.method === "GET") {
      await ledger.recordWireEvent({
        kind: "challenge",
        method: request.method,
        path: "/api/paid/article",
        scheme: "exact",
        statusCode: 402,
        authorizedAmount: 0,
        settledAmount: 0,
        verifyMs: 0,
        settleMs: 0,
        totalMs: roundMs(performance.now() - reqStart),
        detail: `Issued HTTP 402 exact challenge (${EXACT_ARTICLE_PRICE} micro-units = ${formatUsd(EXACT_ARTICLE_PRICE, 3)})`,
      });
    }
    return jsonResponse(
      {
        ok: false,
        error: "PAYMENT_REQUIRED",
        message: "Sign PAYMENT-REQUIRED challenge with ECDSA P-256 and retry with PAYMENT-SIGNATURE header.",
        challenge,
      },
      402,
      {
        [HEADER_PAYMENT_REQUIRED]: encoded,
        "X-X402-Scheme": "exact",
        "X-X402-Price": String(EXACT_ARTICLE_PRICE),
      },
      request.method
    );
  }

  const decodedPayload = decodeX402Header(sigHeader);
  if (!decodedPayload) {
    const challenge = buildExactChallenge(url.origin, "PAYMENT_SIGNATURE_MALFORMED");
    return jsonResponse(
      {
        ok: false,
        code: "PAYMENT_SIGNATURE_MALFORMED",
        error: "PAYMENT-SIGNATURE header must be valid base64-encoded JSON",
        challenge,
      },
      402,
      { [HEADER_PAYMENT_REQUIRED]: encodeX402Header(challenge) },
      request.method
    );
  }

  const verifyStart = performance.now();
  if (simulateRpcMs > 0) {
    await sleep(simulateRpcMs);
  }
  const verifyResult = await ledger.verifyPayment({
    paymentPayload: decodedPayload,
    expectedScheme: "exact",
    expectedResource: "/api/paid/article",
    requiredAmount: EXACT_ARTICLE_PRICE,
    idempotencyKey: idemKey,
  });
  const totalVerifyMs = roundMs(performance.now() - verifyStart);

  if (!verifyResult.isValid) {
    const totalMs = roundMs(performance.now() - reqStart);
    await ledger.recordWireEvent({
      kind: "reject",
      method: request.method,
      path: "/api/paid/article",
      scheme: "exact",
      statusCode: verifyResult.status,
      authorizedAmount: verifyResult.authorizedAmount ?? 0,
      settledAmount: 0,
      verifyMs: totalVerifyMs,
      settleMs: 0,
      totalMs,
      detail: `${verifyResult.code}: ${verifyResult.error || "Verification rejected"}`,
    });
    const extraHeaders: Record<string, string> = {
      "X-X402-Error": verifyResult.code,
      "X-X402-Verify-Ms": String(totalVerifyMs),
    };
    if (verifyResult.status === 402) {
      extraHeaders[HEADER_PAYMENT_REQUIRED] = encodeX402Header(
        buildExactChallenge(url.origin, verifyResult.code)
      );
    }
    return jsonResponse(
      {
        ok: false,
        code: verifyResult.code,
        error: verifyResult.error,
        verifyMs: totalVerifyMs,
      },
      verifyResult.status,
      extraHeaders,
      request.method
    );
  }

  if (verifyResult.idempotentReplay && verifyResult.cachedReceipt) {
    const totalMs = roundMs(performance.now() - reqStart);
    const replayReceipt: PaymentReceipt = {
      ...verifyResult.cachedReceipt,
      idempotentReplay: true,
    };
    await ledger.recordWireEvent({
      kind: "replay",
      method: request.method,
      path: "/api/paid/article",
      scheme: "exact",
      statusCode: 200,
      authorizedAmount: Number(replayReceipt.authorizedAmount),
      settledAmount: 0,
      verifyMs: totalVerifyMs,
      settleMs: 0,
      totalMs,
      detail: `Idempotent replay for nonce ${replayReceipt.nonce} (key ${replayReceipt.idempotencyKey ?? "none"}); 0 additional debit`,
    });
    return jsonResponse(
      {
        ok: true,
        idempotentReplay: true,
        article: PAID_ARTICLE_BODY,
        receipt: replayReceipt,
        telemetry: {
          verifyMs: totalVerifyMs,
          settleMs: 0,
          totalMs,
          simulatedRpcMs: simulateRpcMs,
        },
      },
      200,
      {
        [HEADER_PAYMENT_RESPONSE]: encodeX402Header(replayReceipt),
        "X-X402-Scheme": "exact",
        "X-X402-Idempotent-Replay": "true",
        "X-X402-Verify-Ms": String(totalVerifyMs),
        "X-X402-Settle-Ms": "0",
        "X-X402-Total-Ms": String(totalMs),
      },
      request.method
    );
  }

  const settleStart = performance.now();
  const settleResult = await ledger.settlePayment({
    paymentPayload: decodedPayload,
    expectedScheme: "exact",
    expectedResource: "/api/paid/article",
    requiredAmount: EXACT_ARTICLE_PRICE,
    settleAmount: EXACT_ARTICLE_PRICE,
    deliveredUnits: 1,
    partial: false,
    idempotencyKey: idemKey,
    verifyMs: totalVerifyMs,
  });
  const totalSettleMs = roundMs(performance.now() - settleStart);
  const totalMs = roundMs(performance.now() - reqStart);

  if (!settleResult.ok || !settleResult.receipt) {
    await ledger.recordWireEvent({
      kind: "reject",
      method: request.method,
      path: "/api/paid/article",
      scheme: "exact",
      statusCode: settleResult.status,
      authorizedAmount: verifyResult.authorizedAmount ?? 0,
      settledAmount: 0,
      verifyMs: totalVerifyMs,
      settleMs: totalSettleMs,
      totalMs,
      detail: `Settle rejected (${settleResult.code}): ${settleResult.error || ""}`,
    });
    const extraHeaders: Record<string, string> = {
      "X-X402-Error": settleResult.code,
      "X-X402-Verify-Ms": String(totalVerifyMs),
      "X-X402-Settle-Ms": String(totalSettleMs),
    };
    if (settleResult.status === 402) {
      extraHeaders[HEADER_PAYMENT_REQUIRED] = encodeX402Header(
        buildExactChallenge(url.origin, settleResult.code)
      );
    }
    return jsonResponse(
      {
        ok: false,
        code: settleResult.code,
        error: settleResult.error,
      },
      settleResult.status,
      extraHeaders,
      request.method
    );
  }

  const receipt = settleResult.receipt;
  await ledger.recordWireEvent({
    kind: settleResult.idempotentReplay ? "replay" : "settle",
    method: request.method,
    path: "/api/paid/article",
    scheme: "exact",
    statusCode: 200,
    authorizedAmount: Number(receipt.authorizedAmount),
    settledAmount: settleResult.idempotentReplay ? 0 : Number(receipt.settledAmount),
    verifyMs: totalVerifyMs,
    settleMs: totalSettleMs,
    totalMs,
    detail: settleResult.idempotentReplay
      ? `Idempotent replay for ${receipt.transaction} (0 additional debit)`
      : `Settled ${receipt.settledAmount} micro-units (${formatUsd(receipt.settledAmount, 3)}) tx ${receipt.transaction}${simulateRpcMs > 0 ? ` [simRPC=${simulateRpcMs}ms]` : ""}`,
  });

  return jsonResponse(
    {
      ok: true,
      idempotentReplay: settleResult.idempotentReplay,
      article: PAID_ARTICLE_BODY,
      receipt,
      telemetry: {
        verifyMs: totalVerifyMs,
        settleMs: totalSettleMs,
        totalMs,
        simulatedRpcMs: simulateRpcMs,
        paymentOverheadPct:
          totalMs > 0
            ? Math.min(100, Math.round(((totalVerifyMs + totalSettleMs) / totalMs) * 1000) / 10)
            : 0,
      },
    },
    200,
    {
      [HEADER_PAYMENT_RESPONSE]: encodeX402Header(receipt),
      "X-X402-Scheme": "exact",
      "X-X402-Idempotent-Replay": settleResult.idempotentReplay ? "true" : "false",
      "X-X402-Verify-Ms": String(totalVerifyMs),
      "X-X402-Settle-Ms": String(totalSettleMs),
      "X-X402-Total-Ms": String(totalMs),
    },
    request.method
  );
}

async function handlePaidStream(
  request: Request,
  url: URL,
  ledger: PaymentLedgerStub,
  deps: RouterDeps
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(
      { ok: false, error: "Method not allowed; use GET or HEAD" },
      405,
      { Allow: "GET, HEAD" }
    );
  }

  const reqStart = performance.now();
  const sigHeader = request.headers.get(HEADER_PAYMENT_SIGNATURE);
  const idemKey = request.headers.get("Idempotency-Key");
  const requestedChunks = parseClampedInt(url.searchParams.get("chunks"), 8, 1, 12);
  const abortAfter = parseClampedInt(url.searchParams.get("abortAfter"), 0, 0, 12);
  const fastMode = url.searchParams.get("fast") === "1";
  const paceMs = fastMode ? 0 : parseClampedInt(url.searchParams.get("paceMs"), 45, 0, 1500);

  if (!sigHeader) {
    const challenge = buildUptoChallenge(url.origin, "PAYMENT_REQUIRED");
    const encoded = encodeX402Header(challenge);
    if (request.method === "GET") {
      await ledger.recordWireEvent({
        kind: "challenge",
        method: request.method,
        path: "/api/paid/stream",
        scheme: "upto",
        statusCode: 402,
        authorizedAmount: 0,
        settledAmount: 0,
        verifyMs: 0,
        settleMs: 0,
        totalMs: roundMs(performance.now() - reqStart),
        detail: `Issued HTTP 402 upto challenge (ceiling ${UPTO_DEFAULT_MAX_AMOUNT}, ${UPTO_UNIT_PRICE}/chunk)`,
      });
    }
    return jsonResponse(
      {
        ok: false,
        error: "PAYMENT_REQUIRED",
        message: "Sign upto ceiling authorization and retry GET /api/paid/stream with PAYMENT-SIGNATURE.",
        challenge,
      },
      402,
      {
        [HEADER_PAYMENT_REQUIRED]: encoded,
        "X-X402-Scheme": "upto",
        "X-X402-Unit-Price": String(UPTO_UNIT_PRICE),
        "X-X402-Max-Amount": String(UPTO_DEFAULT_MAX_AMOUNT),
      },
      request.method
    );
  }

  const decodedPayload = decodeX402Header(sigHeader);
  if (!decodedPayload) {
    const challenge = buildUptoChallenge(url.origin, "PAYMENT_SIGNATURE_MALFORMED");
    return jsonResponse(
      {
        ok: false,
        code: "PAYMENT_SIGNATURE_MALFORMED",
        error: "PAYMENT-SIGNATURE header must be valid base64-encoded JSON",
        challenge,
      },
      402,
      { [HEADER_PAYMENT_REQUIRED]: encodeX402Header(challenge) },
      request.method
    );
  }

  const verifyStart = performance.now();
  const verifyResult = await ledger.verifyPayment({
    paymentPayload: decodedPayload,
    expectedScheme: "upto",
    expectedResource: "/api/paid/stream",
    requiredAmount: UPTO_UNIT_PRICE,
    idempotencyKey: idemKey,
  });
  const totalVerifyMs = roundMs(performance.now() - verifyStart);

  if (!verifyResult.isValid) {
    const totalMs = roundMs(performance.now() - reqStart);
    await ledger.recordWireEvent({
      kind: "reject",
      method: request.method,
      path: "/api/paid/stream",
      scheme: "upto",
      statusCode: verifyResult.status,
      authorizedAmount: verifyResult.authorizedAmount ?? 0,
      settledAmount: 0,
      verifyMs: totalVerifyMs,
      settleMs: 0,
      totalMs,
      detail: `${verifyResult.code}: ${verifyResult.error || "Stream authorization rejected"}`,
    });
    const extraHeaders: Record<string, string> = {
      "X-X402-Error": verifyResult.code,
      "X-X402-Verify-Ms": String(totalVerifyMs),
    };
    if (verifyResult.status === 402) {
      extraHeaders[HEADER_PAYMENT_REQUIRED] = encodeX402Header(
        buildUptoChallenge(url.origin, verifyResult.code)
      );
    }
    return jsonResponse(
      {
        ok: false,
        code: verifyResult.code,
        error: verifyResult.error,
        verifyMs: totalVerifyMs,
      },
      verifyResult.status,
      extraHeaders,
      request.method
    );
  }

  if (verifyResult.idempotentReplay && verifyResult.cachedReceipt) {
    const replayReceipt: PaymentReceipt = {
      ...verifyResult.cachedReceipt,
      idempotentReplay: true,
    };
    const sseHeaders = new Headers({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      [HEADER_PAYMENT_RESPONSE]: encodeX402Header(replayReceipt),
      "X-X402-Scheme": "upto",
      "X-X402-Idempotent-Replay": "true",
      "X-X402-Verify-Ms": String(totalVerifyMs),
    });
    applySecurityHeaders(sseHeaders, false);

    const payloadText = `event: settlement\ndata: ${JSON.stringify({
      idempotentReplay: true,
      terminationReason: "idempotent_replay",
      receipt: replayReceipt,
      paymentResponseHeader: encodeX402Header(replayReceipt),
    })}\n\n`;
    return new Response(request.method === "HEAD" ? null : payloadText, {
      status: 200,
      headers: sseHeaders,
    });
  }

  const authorizedCeiling = verifyResult.authorizedAmount ?? UPTO_DEFAULT_MAX_AMOUNT;
  const maxAffordableChunks = Math.floor(authorizedCeiling / UPTO_UNIT_PRICE);
  const nonce = verifyResult.nonce ?? "";

  const sseHeaders = new Headers({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-X402-Scheme": "upto",
    "X-X402-Max-Authorized": String(authorizedCeiling),
    "X-X402-Unit-Price": String(UPTO_UNIT_PRICE),
    "X-X402-Verify-Ms": String(totalVerifyMs),
    "X-X402-Header-Flush-Note":
      "HTTP response headers flush before chunk-1; final PAYMENT-RESPONSE receipt is emitted in terminal SSE settlement event and stored at /api/receipt/<nonce>.",
  });
  applySecurityHeaders(sseHeaders, false);

  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers: sseHeaders });
  }

  let deliveredUnits = 0;
  let cancelled = false;
  let settlementPromise: Promise<SettlePaymentResult> | null = null;

  const finalizeSettlement = (reason: string): Promise<SettlePaymentResult> => {
    if (settlementPromise) return settlementPromise;
    const settleStart = performance.now();
    const settleAmount = deliveredUnits * UPTO_UNIT_PRICE;
    const isPartial = deliveredUnits < requestedChunks || reason !== "completed";

    settlementPromise = (async () => {
      const res = await ledger.settlePayment({
        paymentPayload: decodedPayload,
        expectedScheme: "upto",
        expectedResource: "/api/paid/stream",
        requiredAmount: UPTO_UNIT_PRICE,
        settleAmount,
        deliveredUnits,
        partial: isPartial,
        idempotencyKey: idemKey,
        verifyMs: totalVerifyMs,
      });
      const settleMs = roundMs(performance.now() - settleStart);
      const totalMs = roundMs(performance.now() - reqStart);

      await ledger.recordWireEvent({
        kind: "stream",
        method: "GET",
        path: "/api/paid/stream",
        scheme: "upto",
        statusCode: res.ok ? 200 : res.status,
        authorizedAmount: authorizedCeiling,
        settledAmount: res.ok ? settleAmount : 0,
        verifyMs: totalVerifyMs,
        settleMs,
        totalMs,
        detail: res.ok
          ? `Stream ${reason}: delivered ${deliveredUnits}/${requestedChunks} chunks -> settled ${settleAmount}/${authorizedCeiling} micro-units (${formatUsd(settleAmount, 4)} of ${formatUsd(authorizedCeiling, 4)} ceiling)`
          : `Stream settlement failed (${res.code}): ${res.error || ""}`,
      });
      return res;
    })();
    deps.waitUntil?.(settlementPromise);
    return settlementPromise;
  };

  const onRequestAbort = () => {
    cancelled = true;
    void finalizeSettlement("client_disconnected");
  };
  request.signal?.addEventListener("abort", onRequestAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let terminationReason = "completed";
      try {
        controller.enqueue(
          formatSseFrame("open", {
            scheme: "upto",
            nonce,
            requestedChunks,
            abortAfter: abortAfter > 0 ? abortAfter : null,
            authorizedAmount: authorizedCeiling,
            unitAmount: UPTO_UNIT_PRICE,
            maxAffordableChunks,
            verifyMs: totalVerifyMs,
          })
        );

        for (let i = 1; i <= requestedChunks; i += 1) {
          if (cancelled || request.signal?.aborted) {
            terminationReason = "client_disconnected";
            break;
          }
          if (deliveredUnits >= maxAffordableChunks) {
            terminationReason = "ceiling_reached";
            controller.enqueue(
              formatSseFrame("ceiling_reached", {
                deliveredUnits,
                accruedAmount: deliveredUnits * UPTO_UNIT_PRICE,
                authorizedAmount: authorizedCeiling,
              })
            );
            break;
          }

          deliveredUnits += 1;
          const accruedAmount = deliveredUnits * UPTO_UNIT_PRICE;
          const ceilingRemaining = Math.max(0, authorizedCeiling - accruedAmount);
          const section = BRIEFING_SECTIONS[(deliveredUnits - 1) % BRIEFING_SECTIONS.length];

          controller.enqueue(
            formatSseFrame("chunk", {
              chunkId: `section-${deliveredUnits}`,
              index: deliveredUnits,
              requestedChunks,
              unitAmount: UPTO_UNIT_PRICE,
              accruedAmount,
              ceilingRemaining,
              desk: section.desk,
              metric: section.metric,
              sectionTitle: section.title,
              text: section.text,
            })
          );

          if (abortAfter > 0 && deliveredUnits >= abortAfter && deliveredUnits < requestedChunks) {
            terminationReason = "aborted_mid_stream";
            controller.enqueue(
              formatSseFrame("aborted", {
                reason: terminationReason,
                deliveredUnits,
                requestedChunks,
                accruedAmount,
                unspentCeilingReleased: authorizedCeiling - accruedAmount,
              })
            );
            break;
          }

          if (paceMs > 0 && i < requestedChunks) {
            await sleep(paceMs, request.signal);
          }
        }

        const settleResult = await finalizeSettlement(terminationReason);
        if (!cancelled) {
          if (settleResult.ok && settleResult.receipt) {
            controller.enqueue(
              formatSseFrame("settlement", {
                ok: true,
                terminationReason,
                requestedChunks,
                deliveredUnits,
                authorizedAmount: authorizedCeiling,
                settledAmount: Number(settleResult.receipt.settledAmount),
                unspentCeilingReleased: Number(settleResult.receipt.unspentCeilingReleased),
                receipt: settleResult.receipt,
                paymentResponseHeader: encodeX402Header(settleResult.receipt),
              })
            );
          } else {
            controller.enqueue(
              formatSseFrame("settlement_error", {
                ok: false,
                code: settleResult.code,
                error: settleResult.error,
              })
            );
          }
          controller.close();
        }
      } catch (err) {
        await finalizeSettlement("stream_error");
        if (!cancelled) {
          try {
            controller.error(err);
          } catch {
            // Stream already closed by peer
          }
        }
      } finally {
        request.signal?.removeEventListener("abort", onRequestAbort);
      }
    },
    async cancel() {
      cancelled = true;
      request.signal?.removeEventListener("abort", onRequestAbort);
      await finalizeSettlement("client_cancelled");
    },
  });

  return new Response(stream, {
    status: 200,
    headers: sseHeaders,
  });
}

async function handleFacilitatorVerify(
  request: Request,
  url: URL,
  ledger: PaymentLedgerStub
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "Method not allowed; use POST /facilitator/verify" },
      405,
      { Allow: "POST" }
    );
  }
  const parsed = await readJsonObject(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }
  const body = parsed.data;
  const paymentPayload =
    typeof body.paymentHeader === "string"
      ? decodeX402Header(body.paymentHeader)
      : body.paymentPayload;
  const scheme = body.scheme === "upto" ? "upto" : "exact";
  const resource =
    typeof body.resource === "string" && body.resource.startsWith("/")
      ? body.resource
      : scheme === "upto"
        ? "/api/paid/stream"
        : "/api/paid/article";
  const requiredAmount =
    typeof body.requiredAmount === "number" && Number.isFinite(body.requiredAmount)
      ? Math.max(0, Math.floor(body.requiredAmount))
      : scheme === "upto"
        ? UPTO_UNIT_PRICE
        : EXACT_ARTICLE_PRICE;
  const idempotencyKey =
    typeof body.idempotencyKey === "string"
      ? body.idempotencyKey
      : request.headers.get("Idempotency-Key");
  const simulateRpcMs = parseClampedInt(
    typeof body.simulateRpcMs === "number"
      ? String(body.simulateRpcMs)
      : url.searchParams.get("simulateRpcMs"),
    0,
    0,
    250
  );

  const start = performance.now();
  if (simulateRpcMs > 0) {
    await sleep(simulateRpcMs);
  }
  const result = await ledger.verifyPayment({
    paymentPayload,
    expectedScheme: scheme,
    expectedResource: resource,
    requiredAmount,
    idempotencyKey,
  });
  const elapsed = roundMs(performance.now() - start);
  return jsonResponse(
    {
      ...result,
      verifyMs: elapsed,
      simulatedRpcMs: simulateRpcMs,
    },
    result.isValid ? 200 : result.status
  );
}

async function handleFacilitatorSettle(
  request: Request,
  ledger: PaymentLedgerStub
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "Method not allowed; use POST /facilitator/settle" },
      405,
      { Allow: "POST" }
    );
  }
  const parsed = await readJsonObject(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }
  const body = parsed.data;
  const paymentPayload =
    typeof body.paymentHeader === "string"
      ? decodeX402Header(body.paymentHeader)
      : body.paymentPayload;
  const scheme = body.scheme === "upto" ? "upto" : "exact";
  const resource =
    typeof body.resource === "string" && body.resource.startsWith("/")
      ? body.resource
      : scheme === "upto"
        ? "/api/paid/stream"
        : "/api/paid/article";
  const requiredAmount =
    typeof body.requiredAmount === "number" && Number.isFinite(body.requiredAmount)
      ? Math.max(0, Math.floor(body.requiredAmount))
      : scheme === "upto"
        ? UPTO_UNIT_PRICE
        : EXACT_ARTICLE_PRICE;
  const settleAmount =
    typeof body.settleAmount === "number" && Number.isFinite(body.settleAmount)
      ? Math.max(0, Math.floor(body.settleAmount))
      : requiredAmount;
  const deliveredUnits =
    typeof body.deliveredUnits === "number" && Number.isFinite(body.deliveredUnits)
      ? Math.max(0, Math.floor(body.deliveredUnits))
      : 1;
  const partial = body.partial === true;
  const idempotencyKey =
    typeof body.idempotencyKey === "string"
      ? body.idempotencyKey
      : request.headers.get("Idempotency-Key");

  const result = await ledger.settlePayment({
    paymentPayload,
    expectedScheme: scheme,
    expectedResource: resource,
    requiredAmount,
    settleAmount,
    deliveredUnits,
    partial,
    idempotencyKey,
  });

  const extraHeaders: Record<string, string> = {};
  if (result.ok && result.receipt) {
    extraHeaders[HEADER_PAYMENT_RESPONSE] = encodeX402Header(result.receipt);
  }

  return jsonResponse(
    {
      ...result,
      paymentResponseHeader: result.receipt ? encodeX402Header(result.receipt) : null,
    },
    result.ok ? 200 : result.status,
    extraHeaders
  );
}

export async function handleRouterRequest(
  request: Request,
  deps: RouterDeps
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/" || pathname === "/index.html") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse(
          { ok: false, error: "Method not allowed" },
          405,
          { Allow: "GET, HEAD" }
        );
      }
      const assetReq = new Request(new URL("/index.html", url.origin).toString(), {
        method: request.method,
        headers: request.headers,
      });
      const assetRes = await deps.fetchAsset(assetReq);
      const headers = new Headers(assetRes.headers);
      headers.set("Cache-Control", "no-cache");
      applySecurityHeaders(headers, true);
      return new Response(request.method === "HEAD" ? null : assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      });
    }

    const sessionId = extractSessionId(request, url);
    const ledger = deps.getLedger(sessionId);

    if (pathname === "/api/paid/article") {
      return await handlePaidArticle(request, url, ledger);
    }

    if (pathname === "/api/paid/stream") {
      return await handlePaidStream(request, url, ledger, deps);
    }

    if (pathname === "/facilitator/supported") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse(
          { ok: false, error: "Method not allowed" },
          405,
          { Allow: "GET, HEAD" }
        );
      }
      return jsonResponse(
        {
          x402Version: X402_VERSION,
          network: X402_NETWORK,
          asset: X402_ASSET,
          decimals: X402_DECIMALS,
          payTo: X402_PAY_TO,
          kinds: [
            {
              scheme: "exact",
              network: X402_NETWORK,
              resource: "/api/paid/article",
              amount: String(EXACT_ARTICLE_PRICE),
            },
            {
              scheme: "upto",
              network: X402_NETWORK,
              resource: "/api/paid/stream",
              unitAmount: String(UPTO_UNIT_PRICE),
              maxAmountRequired: String(UPTO_DEFAULT_MAX_AMOUNT),
              maxChunks: UPTO_MAX_CHUNKS,
            },
          ],
          endpoints: {
            verify: "/facilitator/verify",
            settle: "/facilitator/settle",
          },
        },
        200,
        {},
        request.method
      );
    }

    if (pathname === "/facilitator/verify") {
      return await handleFacilitatorVerify(request, url, ledger);
    }

    if (pathname === "/facilitator/settle") {
      return await handleFacilitatorSettle(request, ledger);
    }

    if (pathname === "/api/wallet/init" || pathname === "/api/wallet/reset") {
      if (request.method !== "POST") {
        return jsonResponse(
          { ok: false, error: `Method not allowed; use POST ${pathname}` },
          405,
          { Allow: "POST" }
        );
      }
      const parsed = await readJsonObject(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
      }
      const walletId =
        typeof parsed.data.walletId === "string" && parsed.data.walletId.trim()
          ? parsed.data.walletId.trim()
          : `wallet_${sessionId.slice(0, 16)}`;
      const initialBalance =
        typeof parsed.data.initialBalance === "number"
          ? parsed.data.initialBalance
          : DEFAULT_INITIAL_BALANCE;
      try {
        const wallet = await ledger.initWallet({
          walletId,
          publicKeyJwk: parsed.data.publicKeyJwk,
          initialBalance,
          resetExisting: pathname === "/api/wallet/reset" || parsed.data.resetExisting === true,
        });
        const snapshot = await ledger.getSnapshot(sessionId);
        return jsonResponse({ ok: true, wallet, snapshot }, 200);
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            error: err instanceof Error ? err.message : "Failed to initialize wallet",
          },
          400
        );
      }
    }

    if (pathname === "/api/wallet/topup") {
      if (request.method !== "POST") {
        return jsonResponse(
          { ok: false, error: "Method not allowed; use POST /api/wallet/topup" },
          405,
          { Allow: "POST" }
        );
      }
      const parsed = await readJsonObject(request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
      }
      const wallet = await ledger.topUpWallet({
        walletId:
          typeof parsed.data.walletId === "string" ? parsed.data.walletId : undefined,
        addAmount:
          typeof parsed.data.addAmount === "number" ? parsed.data.addAmount : undefined,
        setBalance:
          typeof parsed.data.setBalance === "number" ? parsed.data.setBalance : undefined,
      });
      if (!wallet) {
        return jsonResponse(
          { ok: false, error: "No initialized wallet in this session" },
          404
        );
      }
      const snapshot = await ledger.getSnapshot(sessionId);
      return jsonResponse({ ok: true, wallet, snapshot }, 200);
    }

    if (pathname === "/api/wallet/state") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse(
          { ok: false, error: "Method not allowed; use GET" },
          405,
          { Allow: "GET, HEAD" }
        );
      }
      const snapshot = await ledger.getSnapshot(sessionId);
      return jsonResponse({ ok: true, ...snapshot }, 200, {}, request.method);
    }

    if (pathname.startsWith("/api/receipt/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse(
          { ok: false, error: "Method not allowed; use GET" },
          405,
          { Allow: "GET, HEAD" }
        );
      }
      const nonce = decodeURIComponent(pathname.slice("/api/receipt/".length));
      if (!nonce) {
        return jsonResponse({ ok: false, error: "Missing nonce" }, 400);
      }
      const receipt = await ledger.getReceiptByNonce(nonce);
      if (!receipt) {
        return jsonResponse(
          { ok: false, error: `No settled receipt found for nonce "${nonce}"` },
          404
        );
      }
      return jsonResponse(
        {
          ok: true,
          receipt,
          paymentResponseHeader: encodeX402Header(receipt),
        },
        200,
        { [HEADER_PAYMENT_RESPONSE]: encodeX402Header(receipt) },
        request.method
      );
    }

    if (pathname.startsWith("/api/") || pathname.startsWith("/facilitator/")) {
      return jsonResponse(
        { ok: false, error: "Unknown endpoint", path: pathname },
        404,
        {},
        request.method
      );
    }

    const assetRes = await deps.fetchAsset(request);
    const headers = new Headers(assetRes.headers);
    applySecurityHeaders(headers, false);
    headers.set("Cache-Control", "no-cache");
    return new Response(request.method === "HEAD" ? null : assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "unhandled x402 worker error",
        error: error instanceof Error ? error.message : String(error),
      })
    );
    return jsonResponse({ ok: false, error: "Internal server error" }, 500);
  }
}
