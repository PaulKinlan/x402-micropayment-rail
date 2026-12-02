import {
  DEFAULT_INITIAL_BALANCE,
  EXACT_ARTICLE_PRICE,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  UPTO_UNIT_PRICE,
  decodeX402Header,
  encodeX402Header,
  formatUsd,
  generatePayerKeyPair,
  signPaymentAuthorization,
} from "/lib/x402-protocol.js";
import { highlightElement } from "/lib/syntax-highlight.js";

const isEmbedMode = new URLSearchParams(window.location.search).get("embed") === "1";
if (isEmbedMode) {
  document.documentElement.dataset.embed = "1";
}

if (window.parent !== window || isEmbedMode) {
  let lastPostedHeight = 0;
  let heightRaf = 0;
  const postHeight = () => {
    heightRaf = 0;
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (Math.abs(height - lastPostedHeight) >= 4) {
      lastPostedHeight = height;
      window.parent.postMessage({ type: "aifocus:lab-height", height }, "*");
    }
  };
  const scheduleHeightPost = () => {
    if (!heightRaf) {
      heightRaf = window.requestAnimationFrame(postHeight);
    }
  };
  if (typeof ResizeObserver === "function" && document.body) {
    const observer = new ResizeObserver(scheduleHeightPost);
    observer.observe(document.body);
  }
  window.addEventListener("load", scheduleHeightPost);
  scheduleHeightPost();
}

function getOrCreateSessionId() {
  try {
    const existing = window.sessionStorage.getItem("x402_rail_session_id");
    if (existing && /^[a-zA-Z0-9_-]{8,48}$/.test(existing)) {
      return existing;
    }
    const created = `sess_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    window.sessionStorage.setItem("x402_rail_session_id", created);
    return created;
  } catch {
    return `sess_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  }
}

const state = {
  sessionId: getOrCreateSessionId(),
  walletId: "",
  keyPair: null,
  wallet: null,
  localNonceSeq: 1,
  activeAbortController: null,
  activeWireTab: "required",
  wireCapture: {
    required: null,
    signature: null,
    response: null,
    raw: "Run an exact or upto request to capture raw HTTP wire headers.",
  },
  busy: false,
};

const dom = {
  walletBalancePill: document.getElementById("wallet-balance-pill"),
  doStatusPill: document.getElementById("do-status-pill"),
  metricBalance: document.getElementById("metric-balance"),
  metricBalanceUnits: document.getElementById("metric-balance-units"),
  metricSpent: document.getElementById("metric-spent"),
  metricSpentUnits: document.getElementById("metric-spent-units"),
  metricWalletId: document.getElementById("metric-wallet-id"),
  metricNonceNext: document.getElementById("metric-nonce-next"),
  metricThumbprint: document.getElementById("metric-thumbprint"),
  topupBtn: document.getElementById("topup-btn"),
  resetWalletBtn: document.getElementById("reset-wallet-btn"),

  exactStatusPill: document.getElementById("exact-status-pill"),
  exactStep1: document.getElementById("exact-step-1"),
  exactStep2: document.getElementById("exact-step-2"),
  exactStep3: document.getElementById("exact-step-3"),
  runExactBtn: document.getElementById("run-exact-btn"),
  probe402OnlyBtn: document.getElementById("probe-402-only-btn"),
  exactVerifyMs: document.getElementById("exact-verify-ms"),
  exactSettleMs: document.getElementById("exact-settle-ms"),
  exactTotalMs: document.getElementById("exact-total-ms"),
  exactOverheadPct: document.getElementById("exact-overhead-pct"),
  exactOutput: document.getElementById("exact-output"),

  uptoStatusPill: document.getElementById("upto-status-pill"),
  uptoChunks: document.getElementById("upto-chunks"),
  uptoCeiling: document.getElementById("upto-ceiling"),
  uptoAbortToggle: document.getElementById("upto-abort-toggle"),
  uptoAbortAfter: document.getElementById("upto-abort-after"),
  runUptoBtn: document.getElementById("run-upto-btn"),
  abortStreamBtn: document.getElementById("abort-stream-btn"),
  meterSummary: document.getElementById("meter-summary"),
  meterRelease: document.getElementById("meter-release"),
  meterProgressbar: document.getElementById("meter-progressbar"),
  meterFill: document.getElementById("meter-fill"),
  uptoOutput: document.getElementById("upto-output"),

  runAllTestsBtn: document.getElementById("run-all-tests-btn"),
  test1Btn: document.getElementById("test-1-btn"),
  test2Btn: document.getElementById("test-2-btn"),
  test3Btn: document.getElementById("test-3-btn"),
  test4Btn: document.getElementById("test-4-btn"),
  test1Badge: document.getElementById("test-1-badge"),
  test2Badge: document.getElementById("test-2-badge"),
  test3Badge: document.getElementById("test-3-badge"),
  test4Badge: document.getElementById("test-4-badge"),
  latencyCompareWrap: document.getElementById("latency-compare-wrap"),
  latencyCompareTbody: document.getElementById("latency-compare-tbody"),
  attackOutput: document.getElementById("attack-output"),

  wireInspectorCode: document.getElementById("wire-inspector-code"),
  wireTabs: Array.from(document.querySelectorAll("[data-wire-tab]")),
  settlementCountPill: document.getElementById("settlement-count-pill"),
  settlementsTbody: document.getElementById("settlements-tbody"),
  wireEventsList: document.getElementById("wire-events-list"),
};

function setPill(el, text, variant) {
  if (!el) return;
  el.textContent = text;
  el.className = `pill pill-${variant}`;
}

function setCode(el, text, lang = "auto") {
  highlightElement(el, text, lang);
}

function nextNonce(prefix = "tx") {
  const seq = state.localNonceSeq;
  state.localNonceSeq += 1;
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  return `${prefix}-${seq}-${suffix}`;
}

function sessionUrl(pathname, params = {}) {
  const url = new URL(pathname, window.location.origin);
  url.searchParams.set("session", state.sessionId);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

function formatUnits(n) {
  return `${Number(n).toLocaleString("en-US")} µUSDC`;
}

function renderWireInspector() {
  const tab = state.activeWireTab;
  for (const btn of dom.wireTabs) {
    const isSelected = btn.getAttribute("data-wire-tab") === tab;
    btn.classList.toggle("is-active", isSelected);
    btn.setAttribute("aria-selected", isSelected ? "true" : "false");
  }
  if (tab === "raw") {
    setCode(dom.wireInspectorCode, state.wireCapture.raw || "No HTTP trace captured yet.", "wire");
    return;
  }
  const obj = state.wireCapture[tab];
  if (!obj) {
    setCode(
      dom.wireInspectorCode,
      JSON.stringify({ empty: `No ${tab.toUpperCase()} payload captured in the last exchange.` }, null, 2),
      "json"
    );
    return;
  }
  setCode(dom.wireInspectorCode, JSON.stringify(obj, null, 2), "json");
}

function renderSnapshot(snapshot) {
  if (!snapshot) return;
  if (snapshot.wallet) {
    state.wallet = snapshot.wallet;
    const bal = Number(snapshot.wallet.balance);
    const spent = Number(snapshot.wallet.spentTotal);
    const nextCounter = Number(snapshot.wallet.nonceCounter);
    if (nextCounter > state.localNonceSeq) {
      state.localNonceSeq = nextCounter;
    }

    if (dom.metricBalance) dom.metricBalance.textContent = formatUsd(bal, 6);
    if (dom.metricBalanceUnits) dom.metricBalanceUnits.textContent = formatUnits(bal);
    if (dom.metricSpent) dom.metricSpent.textContent = formatUsd(spent, 6);
    if (dom.metricSpentUnits) dom.metricSpentUnits.textContent = formatUnits(spent);
    if (dom.metricWalletId) dom.metricWalletId.textContent = snapshot.wallet.walletId;
    if (dom.metricNonceNext) dom.metricNonceNext.textContent = `Next nonce: #${state.localNonceSeq}`;
    if (dom.metricThumbprint) {
      dom.metricThumbprint.textContent = `${snapshot.wallet.thumbprint.slice(0, 18)}…`;
      dom.metricThumbprint.title = snapshot.wallet.thumbprint;
    }
    setPill(
      dom.walletBalancePill,
      `Wallet: ${formatUsd(bal, 4)} (${bal.toLocaleString("en-US")} µUSDC)`,
      bal >= EXACT_ARTICLE_PRICE ? "ok" : "warn"
    );
    setPill(dom.doStatusPill, `DO Session: ${state.sessionId.slice(0, 12)}`, "ok");
  }

  const settlements = Array.isArray(snapshot.settlements) ? snapshot.settlements : [];
  setPill(dom.settlementCountPill, `${settlements.length} settled`, settlements.length > 0 ? "ok" : "neutral");

  if (dom.settlementsTbody) {
    if (settlements.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.textContent = "No settlements committed yet. Run an exact or upto request above.";
      tr.append(td);
      dom.settlementsTbody.replaceChildren(tr);
    } else {
      const rows = settlements.map((row) => {
        const tr = document.createElement("tr");

        const tdTx = document.createElement("td");
        tdTx.textContent = `${row.txId}\n${row.nonce}`;
        tdTx.style.whiteSpace = "pre-line";

        const tdScheme = document.createElement("td");
        tdScheme.textContent = row.scheme;

        const tdResource = document.createElement("td");
        tdResource.textContent = row.resource;

        const tdAuth = document.createElement("td");
        tdAuth.textContent = formatUsd(row.authorizedAmount, 4);

        const tdSettled = document.createElement("td");
        tdSettled.textContent = `${formatUsd(row.settledAmount, 4)} (${row.deliveredUnits}u)`;

        const tdStatus = document.createElement("td");
        const badge = document.createElement("span");
        badge.className = row.status === "settled_partial" ? "pill pill-warn" : "pill pill-ok";
        badge.textContent = row.status === "settled_partial" ? "partial" : "settled";
        tdStatus.append(badge);

        tr.append(tdTx, tdScheme, tdResource, tdAuth, tdSettled, tdStatus);
        return tr;
      });
      dom.settlementsTbody.replaceChildren(...rows);
    }
  }

  const events = Array.isArray(snapshot.wireEvents) ? snapshot.wireEvents : [];
  if (dom.wireEventsList) {
    if (events.length === 0) {
      const empty = document.createElement("div");
      empty.className = "wire-event-row";
      empty.textContent = "No edge wire events recorded yet.";
      dom.wireEventsList.replaceChildren(empty);
    } else {
      const items = events.slice(0, 12).map((ev) => {
        const row = document.createElement("div");
        row.className = "wire-event-row";

        const pill = document.createElement("span");
        const statusNum = Number(ev.statusCode);
        pill.className =
          statusNum === 200
            ? "pill pill-ok"
            : statusNum === 402
              ? "pill pill-warn"
              : "pill pill-danger";
        pill.textContent = `${statusNum} ${ev.scheme}`;

        const pathEl = document.createElement("strong");
        pathEl.textContent = `${ev.method} ${ev.path}`;

        const timing = document.createElement("span");
        timing.textContent = `v:${ev.verifyMs}ms s:${ev.settleMs}ms`;

        const detail = document.createElement("span");
        detail.className = "wire-event-detail";
        detail.textContent = ev.detail;

        row.append(pill, pathEl, timing, detail);
        return row;
      });
      dom.wireEventsList.replaceChildren(...items);
    }
  }
}

async function refreshLedgerState() {
  const res = await fetch(sessionUrl("/api/wallet/state"), { cache: "no-store" });
  if (!res.ok) return null;
  const data = await res.json();
  renderSnapshot(data);
  return data;
}

async function initSessionWallet(resetExisting = false) {
  if (!state.keyPair || resetExisting) {
    state.keyPair = await generatePayerKeyPair();
    state.walletId = `wallet_${state.keyPair.thumbprint.slice(0, 10)}`;
    state.localNonceSeq = 1;
  }

  const endpoint = resetExisting ? "/api/wallet/reset" : "/api/wallet/init";
  const res = await fetch(sessionUrl(endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      walletId: state.walletId,
      publicKeyJwk: state.keyPair.publicKeyJwk,
      initialBalance: DEFAULT_INITIAL_BALANCE,
      resetExisting,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    setPill(dom.walletBalancePill, "Wallet Init Failed", "danger");
    throw new Error(data.error || "Failed to initialize session wallet");
  }
  renderSnapshot(data.snapshot);
  return data.wallet;
}

async function topUpWallet(addAmount = DEFAULT_INITIAL_BALANCE) {
  const res = await fetch(sessionUrl("/api/wallet/topup"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ walletId: state.walletId, addAmount }),
  });
  const data = await res.json();
  if (res.ok && data.ok) {
    renderSnapshot(data.snapshot);
  }
  return data;
}

function setExactSteps(s1, s2, s3) {
  const apply = (el, cls) => {
    if (!el) return;
    el.className = `step-chip${cls ? ` ${cls}` : ""}`;
  };
  apply(dom.exactStep1, s1);
  apply(dom.exactStep2, s2);
  apply(dom.exactStep3, s3);
}

async function probeRaw402() {
  setExactSteps("is-active", "", "");
  setPill(dom.exactStatusPill, "Probing 402…", "warn");
  const t0 = performance.now();
  const res = await fetch(sessionUrl("/api/paid/article"), { cache: "no-store" });
  const elapsed = Math.round((performance.now() - t0) * 10) / 10;
  const rawHeader = res.headers.get(HEADER_PAYMENT_REQUIRED);
  const decoded = decodeX402Header(rawHeader);
  const body = await res.json();

  state.wireCapture.required = decoded;
  state.wireCapture.signature = null;
  state.wireCapture.response = null;
  state.wireCapture.raw = [
    `GET /api/paid/article?session=${state.sessionId}`,
    `HTTP/2 ${res.status} (${elapsed} ms)`,
    `PAYMENT-REQUIRED: ${rawHeader || "(missing)"}`,
    `X-X402-Scheme: ${res.headers.get("X-X402-Scheme") || ""}`,
    `X-X402-Price: ${res.headers.get("X-X402-Price") || ""}`,
  ].join("\n");
  state.activeWireTab = "required";
  renderWireInspector();

  setExactSteps("is-done", "", "");
  setPill(dom.exactStatusPill, `HTTP ${res.status} Challenge`, "warn");
  setCode(dom.exactOutput, JSON.stringify({ status: res.status, elapsedMs: elapsed, challenge: decoded || body }, null, 2), "json");
  await refreshLedgerState();
}

async function runExactFlow() {
  if (!state.keyPair) await initSessionWallet(false);
  setExactSteps("is-active", "", "");
  setPill(dom.exactStatusPill, "Step 1: 402 Challenge…", "warn");

  const challengeRes = await fetch(sessionUrl("/api/paid/article"), { cache: "no-store" });
  const requiredHeader = challengeRes.headers.get(HEADER_PAYMENT_REQUIRED);
  const challenge = decodeX402Header(requiredHeader);
  if (challengeRes.status !== 402 || !challenge || !Array.isArray(challenge.accepts) || challenge.accepts.length === 0) {
    setExactSteps("is-error", "", "");
    setPill(dom.exactStatusPill, `Unexpected HTTP ${challengeRes.status}`, "danger");
    return;
  }
  const accept = challenge.accepts[0];
  setExactSteps("is-done", "is-active", "");
  setPill(dom.exactStatusPill, "Step 2: Signing P-256…", "warn");

  const nonce = nextNonce("exact");
  const idemKey = `idem-${nonce}`;
  const sigStart = performance.now();
  const signaturePayload = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "exact",
    network: accept.network,
    asset: accept.asset,
    payer: state.walletId,
    payTo: accept.payTo,
    resource: "/api/paid/article",
    maxAmount: accept.amount,
    nonce,
  });
  const clientSignMs = Math.round((performance.now() - sigStart) * 100) / 100;
  const encodedSig = encodeX402Header(signaturePayload);

  setExactSteps("is-done", "is-done", "is-active");
  setPill(dom.exactStatusPill, "Step 3: Settling…", "warn");

  const paidStart = performance.now();
  const paidRes = await fetch(sessionUrl("/api/paid/article"), {
    headers: {
      [HEADER_PAYMENT_SIGNATURE]: encodedSig,
      "Idempotency-Key": idemKey,
    },
    cache: "no-store",
  });
  const clientRttMs = Math.round((performance.now() - paidStart) * 100) / 100;
  const responseHeader = paidRes.headers.get(HEADER_PAYMENT_RESPONSE);
  const decodedResponse = decodeX402Header(responseHeader);
  const paidBody = await paidRes.json();

  state.wireCapture.required = challenge;
  state.wireCapture.signature = signaturePayload;
  state.wireCapture.response = decodedResponse || paidBody;
  state.wireCapture.raw = [
    `# Step 1: Unpaid Request -> 402 Challenge`,
    `GET /api/paid/article -> HTTP ${challengeRes.status}`,
    `PAYMENT-REQUIRED: ${requiredHeader}`,
    ``,
    `# Step 2: Signed Retry (client P-256 sign: ${clientSignMs} ms)`,
    `GET /api/paid/article`,
    `Idempotency-Key: ${idemKey}`,
    `PAYMENT-SIGNATURE: ${encodedSig}`,
    ``,
    `# Step 3: Settled Response (client RTT: ${clientRttMs} ms)`,
    `HTTP ${paidRes.status}`,
    `PAYMENT-RESPONSE: ${responseHeader || "(none)"}`,
    `X-X402-Verify-Ms: ${paidRes.headers.get("X-X402-Verify-Ms") || "—"}`,
    `X-X402-Settle-Ms: ${paidRes.headers.get("X-X402-Settle-Ms") || "—"}`,
    `X-X402-Idempotent-Replay: ${paidRes.headers.get("X-X402-Idempotent-Replay") || "false"}`,
  ].join("\n");
  state.activeWireTab = "response";
  renderWireInspector();

  if (paidRes.ok && paidBody.receipt) {
    setExactSteps("is-done", "is-done", "is-done");
    setPill(dom.exactStatusPill, `200 Settled (${formatUsd(paidBody.receipt.settledAmount, 3)})`, "ok");
    if (dom.exactVerifyMs) dom.exactVerifyMs.textContent = `${paidBody.telemetry.verifyMs} ms`;
    if (dom.exactSettleMs) dom.exactSettleMs.textContent = `${paidBody.telemetry.settleMs} ms`;
    if (dom.exactTotalMs) dom.exactTotalMs.textContent = `${clientRttMs} ms`;
    if (dom.exactOverheadPct) dom.exactOverheadPct.textContent = `${paidBody.telemetry.paymentOverheadPct}%`;
  } else {
    setExactSteps("is-done", "is-done", "is-error");
    setPill(dom.exactStatusPill, `HTTP ${paidRes.status} ${paidBody.code || "Rejected"}`, "danger");
  }

  setCode(
    dom.exactOutput,
    JSON.stringify(
      {
        httpStatus: paidRes.status,
        clientSignMs,
        clientRttMs,
        receipt: decodedResponse,
        articleTitle: paidBody.article ? paidBody.article.title : undefined,
        error: paidBody.error,
      },
      null,
      2
    ),
    "json"
  );
  await refreshLedgerState();
}

function updateUptoMeter(accrued, ceiling, delivered, requested, labelOverride) {
  const pct = ceiling > 0 ? Math.min(100, Math.round((accrued / ceiling) * 100)) : 0;
  const released = Math.max(0, ceiling - accrued);
  if (dom.meterFill) dom.meterFill.style.inlineSize = `${pct}%`;
  if (dom.meterProgressbar) dom.meterProgressbar.setAttribute("aria-valuenow", String(pct));
  if (dom.meterSummary) {
    dom.meterSummary.textContent =
      labelOverride ||
      `Delivered ${delivered}/${requested} chunks · ${formatUsd(accrued, 4)} / ${formatUsd(ceiling, 4)} ceiling (${pct}%)`;
  }
  if (dom.meterRelease) {
    dom.meterRelease.textContent = `Unspent released: ${formatUsd(released, 4)}`;
  }
}

async function runUptoStream() {
  if (!state.keyPair) await initSessionWallet(false);
  const requestedChunks = Number(dom.uptoChunks ? dom.uptoChunks.value : 8) || 8;
  const ceiling = Number(dom.uptoCeiling ? dom.uptoCeiling.value : 10000) || 10000;
  const abortEnabled = Boolean(dom.uptoAbortToggle && dom.uptoAbortToggle.checked);
  const abortAfterVal = abortEnabled
    ? Math.max(1, Math.min(requestedChunks - 1, Number(dom.uptoAbortAfter ? dom.uptoAbortAfter.value : 3) || 3))
    : 0;

  setPill(dom.uptoStatusPill, "402 Challenge…", "warn");
  updateUptoMeter(0, ceiling, 0, requestedChunks, "Requesting HTTP 402 upto challenge…");

  const challengeRes = await fetch(sessionUrl("/api/paid/stream", { chunks: requestedChunks }), { cache: "no-store" });
  const requiredHeader = challengeRes.headers.get(HEADER_PAYMENT_REQUIRED);
  const challenge = decodeX402Header(requiredHeader);
  if (challengeRes.status !== 402 || !challenge || !Array.isArray(challenge.accepts) || challenge.accepts.length === 0) {
    setPill(dom.uptoStatusPill, `Unexpected HTTP ${challengeRes.status}`, "danger");
    return;
  }
  const accept = challenge.accepts[0];
  const nonce = nextNonce("upto");
  const idemKey = `idem-${nonce}`;

  const signaturePayload = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "upto",
    network: accept.network,
    asset: accept.asset,
    payer: state.walletId,
    payTo: accept.payTo,
    resource: "/api/paid/stream",
    maxAmount: ceiling,
    nonce,
  });
  const encodedSig = encodeX402Header(signaturePayload);

  state.wireCapture.required = challenge;
  state.wireCapture.signature = signaturePayload;

  const controller = new AbortController();
  state.activeAbortController = controller;
  if (dom.abortStreamBtn) dom.abortStreamBtn.disabled = false;
  setPill(dom.uptoStatusPill, "Streaming SSE…", "warn");

  const lines = [
    `Authorized ceiling: ${formatUsd(ceiling, 4)} (${ceiling} µUSDC) | Unit price: ${formatUsd(UPTO_UNIT_PRICE, 4)}/chunk`,
    abortAfterVal > 0
      ? `Abort Mid-Stream active: stopping after chunk ${abortAfterVal} of ${requestedChunks}`
      : `Streaming ${requestedChunks} chunks (click "Abort Active Stream Now" to cancel live)`,
    "---",
  ];
  setCode(dom.uptoOutput, lines.join("\n"), "wire");

  let delivered = 0;
  let finalSettlement = null;
  let abortedByUser = false;

  try {
    const streamUrl = sessionUrl("/api/paid/stream", {
      chunks: requestedChunks,
      abortAfter: abortAfterVal > 0 ? abortAfterVal : undefined,
    });
    const res = await fetch(streamUrl, {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodedSig,
        "Idempotency-Key": idemKey,
        Accept: "text/event-stream",
      },
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      const errBody = await res.json();
      setPill(dom.uptoStatusPill, `HTTP ${res.status} ${errBody.code || "Rejected"}`, "danger");
      state.wireCapture.response = errBody;
      renderWireInspector();
      setCode(dom.uptoOutput, JSON.stringify(errBody, null, 2), "json");
      await refreshLedgerState();
      return;
    }

    const reader = res.body ? res.body.getReader() : null;
    if (!reader) throw new Error("ReadableStream unavailable");
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() || "";

      for (const frame of frames) {
        const eventMatch = frame.match(/^event:\s*(.+)$/m);
        const dataMatch = frame.match(/^data:\s*(.+)$/m);
        if (!eventMatch || !dataMatch) continue;
        const eventName = eventMatch[1].trim();
        const payload = JSON.parse(dataMatch[1]);

        if (eventName === "chunk") {
          delivered = payload.index;
          updateUptoMeter(payload.accruedAmount, ceiling, delivered, requestedChunks);
          lines.push(`[${payload.chunkId}] +${payload.unitAmount} µUSDC (accrued ${formatUsd(payload.accruedAmount, 4)}) — ${payload.text}`);
          setCode(dom.uptoOutput, lines.join("\n"), "wire");
        } else if (eventName === "aborted" || eventName === "ceiling_reached") {
          lines.push(`[${eventName}] stopped at ${payload.deliveredUnits} chunks; unspent ceiling released: ${formatUsd(ceiling - payload.accruedAmount, 4)}`);
          setCode(dom.uptoOutput, lines.join("\n"), "wire");
        } else if (eventName === "settlement") {
          finalSettlement = payload;
          const settledAmt = Number(payload.receipt.settledAmount);
          const releasedAmt = Number(payload.receipt.unspentCeilingReleased);
          updateUptoMeter(
            settledAmt,
            ceiling,
            payload.deliveredUnits,
            requestedChunks,
            `Settled ${payload.deliveredUnits}/${requestedChunks} chunks: ${formatUsd(settledAmt, 4)} debited (of ${formatUsd(ceiling, 4)} ceiling)`
          );
          lines.push("---");
          lines.push(
            `SETTLEMENT (${payload.terminationReason}): tx=${payload.receipt.transaction} settled=${settledAmt} µUSDC (${formatUsd(settledAmt, 4)}) released=${releasedAmt} µUSDC (${formatUsd(releasedAmt, 4)})`
          );
          setCode(dom.uptoOutput, lines.join("\n"), "wire");
          setPill(
            dom.uptoStatusPill,
            payload.receipt.status === "settled_partial"
              ? `Partial Settle ${formatUsd(settledAmt, 4)}`
              : `Settled ${formatUsd(settledAmt, 4)}`,
            payload.receipt.status === "settled_partial" ? "warn" : "ok"
          );
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      abortedByUser = true;
      lines.push("---");
      lines.push("CLIENT ABORTED FETCH STREAM MID-FLIGHT. Querying /api/receipt/<nonce> to inspect partial DO settlement…");
      setCode(dom.uptoOutput, lines.join("\n"), "wire");
      await new Promise((r) => setTimeout(r, 120));
      const receiptRes = await fetch(sessionUrl(`/api/receipt/${encodeURIComponent(nonce)}`), { cache: "no-store" });
      if (receiptRes.ok) {
        const receiptData = await receiptRes.json();
        finalSettlement = { receipt: receiptData.receipt, terminationReason: "client_abort_controller" };
        const settledAmt = Number(receiptData.receipt.settledAmount);
        updateUptoMeter(
          settledAmt,
          ceiling,
          receiptData.receipt.deliveredUnits,
          requestedChunks,
          `Hard-aborted: DO settled ${receiptData.receipt.deliveredUnits} delivered chunks (${formatUsd(settledAmt, 4)})`
        );
        lines.push(
          `PARTIAL DO RECEIPT: tx=${receiptData.receipt.transaction} delivered=${receiptData.receipt.deliveredUnits} settled=${settledAmt} µUSDC (${formatUsd(settledAmt, 4)}) released=${receiptData.receipt.unspentCeilingReleased} µUSDC`
        );
        setCode(dom.uptoOutput, lines.join("\n"), "wire");
        setPill(dom.uptoStatusPill, `Hard-Abort Partial ${formatUsd(settledAmt, 4)}`, "warn");
      }
    } else {
      setPill(dom.uptoStatusPill, "Stream Error", "danger");
      lines.push(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
      setCode(dom.uptoOutput, lines.join("\n"), "wire");
    }
  } finally {
    state.activeAbortController = null;
    if (dom.abortStreamBtn) dom.abortStreamBtn.disabled = true;
  }

  if (finalSettlement && finalSettlement.receipt) {
    state.wireCapture.response = finalSettlement.receipt;
    state.wireCapture.raw = [
      `GET /api/paid/stream?chunks=${requestedChunks}${abortAfterVal > 0 ? `&abortAfter=${abortAfterVal}` : ""}`,
      `PAYMENT-SIGNATURE: ${encodedSig}`,
      `Result: ${finalSettlement.terminationReason || (abortedByUser ? "aborted" : "completed")}`,
      `Authorized Ceiling: ${finalSettlement.receipt.authorizedAmount} µUSDC`,
      `Actual Settled: ${finalSettlement.receipt.settledAmount} µUSDC`,
      `Unspent Released: ${finalSettlement.receipt.unspentCeilingReleased} µUSDC`,
      `PAYMENT-RESPONSE (via SSE terminal frame / /api/receipt): ${encodeX402Header(finalSettlement.receipt)}`,
    ].join("\n");
    state.activeWireTab = "response";
    renderWireInspector();
  }

  await refreshLedgerState();
}

async function ensureBalanceForTest(minRequired) {
  if (!state.keyPair) await initSessionWallet(false);
  const snap = await refreshLedgerState();
  const bal = snap && snap.wallet ? Number(snap.wallet.balance) : 0;
  if (bal < minRequired) {
    await topUpWallet(DEFAULT_INITIAL_BALANCE);
  }
}

async function runTest1IdempotentRetry() {
  setPill(dom.test1Badge, "Running…", "warn");
  await ensureBalanceForTest(EXACT_ARTICLE_PRICE * 2);
  const beforeSnap = await refreshLedgerState();
  const balanceBefore = Number(beforeSnap.wallet.balance);

  const nonce = nextNonce("idem-test");
  const idemKey = `retry-key-${nonce}`;
  const sig = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "exact",
    payer: state.walletId,
    resource: "/api/paid/article",
    maxAmount: EXACT_ARTICLE_PRICE,
    nonce,
  });
  const encodedSig = encodeX402Header(sig);

  const call1 = await fetch(sessionUrl("/api/paid/article"), {
    headers: { [HEADER_PAYMENT_SIGNATURE]: encodedSig, "Idempotency-Key": idemKey },
    cache: "no-store",
  });
  const body1 = await call1.json();
  const snapAfter1 = await refreshLedgerState();
  const balanceAfter1 = Number(snapAfter1.wallet.balance);

  const call2 = await fetch(sessionUrl("/api/paid/article"), {
    headers: { [HEADER_PAYMENT_SIGNATURE]: encodedSig, "Idempotency-Key": idemKey },
    cache: "no-store",
  });
  const body2 = await call2.json();
  const snapAfter2 = await refreshLedgerState();
  const balanceAfter2 = Number(snapAfter2.wallet.balance);

  const passed =
    call1.status === 200 &&
    call2.status === 200 &&
    body1.idempotentReplay === false &&
    body2.idempotentReplay === true &&
    body1.receipt.transaction === body2.receipt.transaction &&
    balanceBefore - balanceAfter1 === EXACT_ARTICLE_PRICE &&
    balanceAfter1 === balanceAfter2;

  setPill(dom.test1Badge, passed ? "PASS (1 Debit)" : "FAIL", passed ? "ok" : "danger");
  setCode(
    dom.attackOutput,
    JSON.stringify(
      {
        test: "1. Idempotent Network Retry",
        passed,
        nonce,
        idempotencyKey: idemKey,
        balanceBefore,
        balanceAfterCall1: balanceAfter1,
        balanceAfterRetryCall2: balanceAfter2,
        totalDebited: balanceBefore - balanceAfter2,
        call1: { status: call1.status, tx: body1.receipt?.transaction, idempotentReplay: body1.idempotentReplay },
        call2: { status: call2.status, tx: body2.receipt?.transaction, idempotentReplay: body2.idempotentReplay },
      },
      null,
      2
    ),
    "json"
  );
  return passed;
}

async function runTest2DoubleSpendReplay() {
  setPill(dom.test2Badge, "Running…", "warn");
  await ensureBalanceForTest(EXACT_ARTICLE_PRICE * 2);

  const spentNonce = nextNonce("replay-target");
  const originalSig = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "exact",
    payer: state.walletId,
    resource: "/api/paid/article",
    maxAmount: EXACT_ARTICLE_PRICE,
    nonce: spentNonce,
  });
  const initRes = await fetch(sessionUrl("/api/paid/article"), {
    headers: {
      [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(originalSig),
      "Idempotency-Key": `orig-${spentNonce}`,
    },
    cache: "no-store",
  });
  await initRes.json();

  const snapBeforeAttack = await refreshLedgerState();
  const balBeforeAttack = Number(snapBeforeAttack.wallet.balance);

  // Attack A: Replay spent nonce on same resource with DIFFERENT Idempotency-Key
  const attackARes = await fetch(sessionUrl("/api/paid/article"), {
    headers: {
      [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(originalSig),
      "Idempotency-Key": `different-key-${spentNonce}`,
    },
    cache: "no-store",
  });
  const attackABody = await attackARes.json();

  // Attack B: Re-sign the exact same spent nonce for a DIFFERENT resource (/api/paid/stream)
  const crossResourceSig = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "upto",
    payer: state.walletId,
    resource: "/api/paid/stream",
    maxAmount: 5000,
    nonce: spentNonce,
  });
  const attackBRes = await fetch(sessionUrl("/api/paid/stream", { chunks: 2, fast: 1 }), {
    headers: {
      [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(crossResourceSig),
      "Idempotency-Key": `orig-${spentNonce}`,
    },
    cache: "no-store",
  });
  const attackBBody = await attackBRes.json();

  const snapAfterAttack = await refreshLedgerState();
  const balAfterAttack = Number(snapAfterAttack.wallet.balance);

  const passed =
    initRes.status === 200 &&
    attackARes.status === 409 &&
    attackABody.code === "NONCE_ALREADY_SETTLED" &&
    attackBRes.status === 409 &&
    attackBBody.code === "NONCE_ALREADY_SETTLED" &&
    balBeforeAttack === balAfterAttack;

  setPill(dom.test2Badge, passed ? "PASS (409 Blocked)" : "FAIL", passed ? "ok" : "danger");
  setCode(
    dom.attackOutput,
    JSON.stringify(
      {
        test: "2. Cross-Resource & Cross-Key Double-Spend Replay",
        passed,
        reusedNonce: spentNonce,
        balanceBeforeAttacks: balBeforeAttack,
        balanceAfterAttacks: balAfterAttack,
        attackA_mismatchedIdempotencyKey: { status: attackARes.status, code: attackABody.code, error: attackABody.error },
        attackB_crossResourceStreamReplay: { status: attackBRes.status, code: attackBBody.code, error: attackBBody.error },
      },
      null,
      2
    ),
    "json"
  );
  return passed;
}

async function runTest3InsufficientAndUnderAuthorized() {
  setPill(dom.test3Badge, "Running…", "warn");
  if (!state.keyPair) await initSessionWallet(false);
  const snapBefore = await refreshLedgerState();
  const balBefore = Number(snapBefore.wallet.balance);

  // Probe A: Under-authorized exact amount (500 < 1000)
  const underNonce = nextNonce("under-auth");
  const underSig = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "exact",
    payer: state.walletId,
    resource: "/api/paid/article",
    maxAmount: 500,
    nonce: underNonce,
  });
  const underRes = await fetch(sessionUrl("/api/paid/article"), {
    headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(underSig) },
    cache: "no-store",
  });
  const underBody = await underRes.json();

  // Probe B: Ceiling higher than current wallet balance
  const overBalNonce = nextNonce("over-bal");
  const overBalAmount = balBefore + 25000;
  const overBalSig = await signPaymentAuthorization({
    privateKey: state.keyPair.privateKey,
    publicKeyJwk: state.keyPair.publicKeyJwk,
    scheme: "upto",
    payer: state.walletId,
    resource: "/api/paid/stream",
    maxAmount: overBalAmount,
    nonce: overBalNonce,
  });
  const overBalRes = await fetch(sessionUrl("/api/paid/stream", { chunks: 2 }), {
    headers: { [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(overBalSig) },
    cache: "no-store",
  });
  const overBalBody = await overBalRes.json();

  const snapAfter = await refreshLedgerState();
  const balAfter = Number(snapAfter.wallet.balance);

  const passed =
    underRes.status === 402 &&
    underBody.code === "UNDER_AUTHORIZED_AMOUNT" &&
    overBalRes.status === 402 &&
    overBalBody.code === "INSUFFICIENT_BALANCE" &&
    balBefore === balAfter;

  setPill(dom.test3Badge, passed ? "PASS (402 Rejected)" : "FAIL", passed ? "ok" : "danger");
  setCode(
    dom.attackOutput,
    JSON.stringify(
      {
        test: "3. Insufficient Balance & Under-Authorized Ceiling",
        passed,
        walletBalance: balBefore,
        balanceDelta: balBefore - balAfter,
        probeA_underAuthorizedExact: {
          signedAmount: 500,
          requiredAmount: EXACT_ARTICLE_PRICE,
          status: underRes.status,
          code: underBody.code,
        },
        probeB_insufficientBalanceCeiling: {
          signedCeiling: overBalAmount,
          walletBalance: balBefore,
          status: overBalRes.status,
          code: overBalBody.code,
        },
      },
      null,
      2
    ),
    "json"
  );
  return passed;
}

async function runLatencyBatch(simulateRpcMs, count) {
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    const nonce = nextNonce(simulateRpcMs > 0 ? "rpc80" : "warmdo");
    const sig = await signPaymentAuthorization({
      privateKey: state.keyPair.privateKey,
      publicKeyJwk: state.keyPair.publicKeyJwk,
      scheme: "exact",
      payer: state.walletId,
      resource: "/api/paid/article",
      maxAmount: EXACT_ARTICLE_PRICE,
      nonce,
    });
    const t0 = performance.now();
    const res = await fetch(sessionUrl("/api/paid/article", { simulateRpcMs }), {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(sig),
        "Idempotency-Key": `lat-${nonce}`,
      },
      cache: "no-store",
    });
    const clientTotalMs = Math.round((performance.now() - t0) * 100) / 100;
    const body = await res.json();
    samples.push({
      status: res.status,
      verifyMs: Number(body.telemetry?.verifyMs ?? 0),
      settleMs: Number(body.telemetry?.settleMs ?? 0),
      workerTotalMs: Number(body.telemetry?.totalMs ?? 0),
      clientTotalMs,
    });
  }
  const avg = (arr) =>
    Math.round((arr.reduce((sum, x) => sum + x, 0) / Math.max(1, arr.length)) * 100) / 100;
  const avgVerify = avg(samples.map((s) => s.verifyMs));
  const avgSettle = avg(samples.map((s) => s.settleMs));
  const avgWorkerTotal = avg(samples.map((s) => s.workerTotalMs));
  const avgClientTotal = avg(samples.map((s) => s.clientTotalMs));
  const overheadPct =
    avgWorkerTotal > 0
      ? Math.min(100, Math.round(((avgVerify + avgSettle) / avgWorkerTotal) * 1000) / 10)
      : 0;

  return { samples, avgVerify, avgSettle, avgWorkerTotal, avgClientTotal, overheadPct };
}

async function runTest4VerifyLatencyComparison() {
  setPill(dom.test4Badge, "Benchmarking…", "warn");
  await ensureBalanceForTest(EXACT_ARTICLE_PRICE * 7);

  const warm = await runLatencyBatch(0, 3);
  const externalRpc = await runLatencyBatch(80, 3);

  const passed =
    warm.samples.every((s) => s.status === 200) &&
    externalRpc.samples.every((s) => s.status === 200) &&
    externalRpc.avgVerify >= warm.avgVerify + 60;

  if (dom.latencyCompareWrap && dom.latencyCompareTbody) {
    dom.latencyCompareWrap.hidden = false;
    const rowsData = [
      {
        label: "Warm Single-DO SQLite (0 ms external RPC)",
        samples: warm.samples.length,
        verify: `${warm.avgVerify} ms`,
        settle: `${warm.avgSettle} ms`,
        total: `${warm.avgWorkerTotal} ms worker / ${warm.avgClientTotal} ms RTT`,
        overhead: `${warm.overheadPct}%`,
      },
      {
        label: "Simulated Uncached External RPC (+80 ms verify)",
        samples: externalRpc.samples.length,
        verify: `${externalRpc.avgVerify} ms`,
        settle: `${externalRpc.avgSettle} ms`,
        total: `${externalRpc.avgWorkerTotal} ms worker / ${externalRpc.avgClientTotal} ms RTT`,
        overhead: `${externalRpc.overheadPct}%`,
      },
    ];
    const trs = rowsData.map((r) => {
      const tr = document.createElement("tr");
      for (const val of [r.label, String(r.samples), r.verify, r.settle, r.total, r.overhead]) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.append(td);
      }
      return tr;
    });
    dom.latencyCompareTbody.replaceChildren(...trs);
  }

  const deltaMs = Math.round((externalRpc.avgVerify - warm.avgVerify) * 100) / 100;
  setPill(dom.test4Badge, passed ? `PASS (+${deltaMs} ms RPC)` : "FAIL", passed ? "ok" : "danger");
  setCode(
    dom.attackOutput,
    JSON.stringify(
      {
        test: "4. Verify-Latency Comparison (Warm Single-DO vs. Simulated 80ms External RPC)",
        passed,
        warmSingleDo: warm,
        simulatedExternalRpc80ms: externalRpc,
        deltaVerifyMs: deltaMs,
        conclusion:
          "Uncached external RPC verification adds ~80 ms per request, dominating sub-5 ms edge responses unless facilitator verification is colocated or cached.",
      },
      null,
      2
    ),
    "json"
  );
  await refreshLedgerState();
  return passed;
}

async function runWithGuard(fn) {
  if (state.busy) return;
  state.busy = true;
  try {
    await fn();
  } catch (err) {
    setCode(
      dom.attackOutput,
      `Runtime error: ${err instanceof Error ? err.message : String(err)}`,
      "plain"
    );
  } finally {
    state.busy = false;
  }
}

function wireEvents() {
  dom.topupBtn?.addEventListener("click", () => runWithGuard(() => topUpWallet(DEFAULT_INITIAL_BALANCE)));
  dom.resetWalletBtn?.addEventListener("click", () =>
    runWithGuard(async () => {
      await initSessionWallet(true);
      setPill(dom.exactStatusPill, "Idle", "neutral");
      setPill(dom.uptoStatusPill, "Idle", "neutral");
      setExactSteps("", "", "");
    })
  );

  dom.runExactBtn?.addEventListener("click", () => runWithGuard(runExactFlow));
  dom.probe402OnlyBtn?.addEventListener("click", () => runWithGuard(probeRaw402));

  dom.runUptoBtn?.addEventListener("click", () => runWithGuard(runUptoStream));
  dom.abortStreamBtn?.addEventListener("click", () => {
    if (state.activeAbortController) {
      state.activeAbortController.abort();
    }
  });

  dom.test1Btn?.addEventListener("click", () => runWithGuard(runTest1IdempotentRetry));
  dom.test2Btn?.addEventListener("click", () => runWithGuard(runTest2DoubleSpendReplay));
  dom.test3Btn?.addEventListener("click", () => runWithGuard(runTest3InsufficientAndUnderAuthorized));
  dom.test4Btn?.addEventListener("click", () => runWithGuard(runTest4VerifyLatencyComparison));

  dom.runAllTestsBtn?.addEventListener("click", () =>
    runWithGuard(async () => {
      await runTest1IdempotentRetry();
      await runTest2DoubleSpendReplay();
      await runTest3InsufficientAndUnderAuthorized();
      await runTest4VerifyLatencyComparison();
    })
  );

  for (const btn of dom.wireTabs) {
    btn.addEventListener("click", () => {
      state.activeWireTab = btn.getAttribute("data-wire-tab") || "required";
      renderWireInspector();
    });
  }
}

async function boot() {
  document.querySelectorAll("pre.code-view code[data-lang]").forEach((el) => {
    if (el instanceof HTMLElement) {
      highlightElement(el, el.textContent || "", el.dataset.lang || "auto");
    }
  });
  wireEvents();
  try {
    await initSessionWallet(false);
  } catch (err) {
    setPill(dom.walletBalancePill, "Wallet Offline", "danger");
    setCode(
      dom.exactOutput,
      `Failed to connect to PaymentLedger DO: ${err instanceof Error ? err.message : String(err)}`,
      "plain"
    );
  }
}

boot();
