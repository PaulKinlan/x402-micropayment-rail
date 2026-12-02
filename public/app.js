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
  fundedTotal: DEFAULT_INITIAL_BALANCE,
  localNonceSeq: 1,
  activeAbortController: null,
  activeReader: null,
  lastArticleAuth: null,
  activeWireTab: "required",
  wireCapture: {
    required: null,
    signature: null,
    response: null,
    traceRows: [],
    raw: "Unlock the article or start the live briefing to capture raw HTTP 402 wire headers.",
  },
  exactBusy: false,
  uptoBusy: false,
  testsBusy: false,
};

const dom = {
  walletBalancePill: document.getElementById("wallet-balance-pill"),
  doStatusPill: document.getElementById("do-status-pill"),
  metricStarting: document.getElementById("metric-starting"),
  metricBalance: document.getElementById("metric-balance"),
  metricBalanceUnits: document.getElementById("metric-balance-units"),
  metricSpent: document.getElementById("metric-spent"),
  metricSpentUnits: document.getElementById("metric-spent-units"),
  metricWalletId: document.getElementById("metric-wallet-id"),
  metricNonceNext: document.getElementById("metric-nonce-next"),
  metricThumbprint: document.getElementById("metric-thumbprint"),
  topupBtn: document.getElementById("topup-btn"),
  resetWalletBtn: document.getElementById("reset-wallet-btn"),

  // Card A — Single-Article Paywall
  exactStatusPill: document.getElementById("exact-status-pill"),
  exactStep1: document.getElementById("exact-step-1"),
  exactStep2: document.getElementById("exact-step-2"),
  exactStep3: document.getElementById("exact-step-3"),
  runExactBtn: document.getElementById("run-exact-btn"),
  probe402OnlyBtn: document.getElementById("probe-402-only-btn"),
  articleBodyStage: document.getElementById("article-body-stage"),
  articleUnlockedContent: document.getElementById("article-unlocked-content"),
  articleReceiptBanner: document.getElementById("article-receipt-banner"),
  articleReceiptTitle: document.getElementById("article-receipt-title"),
  articleReceiptMeta: document.getElementById("article-receipt-meta"),
  articleIdempotentBadge: document.getElementById("article-idempotent-badge"),
  articleRetryBtn: document.getElementById("article-retry-btn"),
  articleRelockBtn: document.getElementById("article-relock-btn"),
  exactVerifyMs: document.getElementById("exact-verify-ms"),
  exactSettleMs: document.getElementById("exact-settle-ms"),
  exactTotalMs: document.getElementById("exact-total-ms"),
  exactOverheadPct: document.getElementById("exact-overhead-pct"),

  // Card B — Live Metered Briefing
  uptoStatusPill: document.getElementById("upto-status-pill"),
  uptoChunks: document.getElementById("upto-chunks"),
  uptoCeiling: document.getElementById("upto-ceiling"),
  uptoAbortToggle: document.getElementById("upto-abort-toggle"),
  uptoAbortAfter: document.getElementById("upto-abort-after"),
  runUptoBtn: document.getElementById("run-upto-btn"),
  abortStreamBtn: document.getElementById("abort-stream-btn"),
  meterRunningCharge: document.getElementById("meter-running-charge"),
  meterTrail: document.getElementById("meter-trail"),
  meterSectionsCount: document.getElementById("meter-sections-count"),
  meterSummary: document.getElementById("meter-summary"),
  meterRelease: document.getElementById("meter-release"),
  meterProgressbar: document.getElementById("meter-progressbar"),
  meterFill: document.getElementById("meter-fill"),
  briefingSettlementCard: document.getElementById("briefing-settlement-card"),
  briefingReceiptHeading: document.getElementById("briefing-receipt-heading"),
  briefingReceiptPill: document.getElementById("briefing-receipt-pill"),
  briefingRcptUnits: document.getElementById("briefing-rcpt-units"),
  briefingRcptCharged: document.getElementById("briefing-rcpt-charged"),
  briefingRcptReleased: document.getElementById("briefing-rcpt-released"),
  briefingRcptTx: document.getElementById("briefing-rcpt-tx"),
  briefingRcptNote: document.getElementById("briefing-rcpt-note"),
  briefingFeed: document.getElementById("briefing-feed"),

  // Protocol & Ledger Drawer
  inspectorDrawer: document.getElementById("protocol-inspector-drawer"),
  drawerSummaryPill: document.getElementById("drawer-summary-pill"),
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

  wireTraceTbody: document.getElementById("wire-trace-tbody"),
  wireInspectorCode: document.getElementById("wire-inspector-code"),
  wireTabs: Array.from(document.querySelectorAll("[data-wire-tab]")),
  settlementCountPill: document.getElementById("settlement-count-pill"),
  settlementsTbody: document.getElementById("settlements-tbody"),
  wireEventsList: document.getElementById("wire-events-list"),
};

function setPill(el, text, variant) {
  if (!el) return;
  el.textContent = text;
  el.className = `pill pill-${variant} tabular-nums`;
}

function setCode(el, text, lang = "auto") {
  if (!el) return;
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

function shortenToken(str, keep = 26) {
  if (!str || typeof str !== "string") return "(none)";
  if (str.length <= keep) return str;
  return `${str.slice(0, keep)}…`;
}

function renderWireTraceTable() {
  if (!dom.wireTraceTbody) return;
  const rows = state.wireCapture.traceRows || [];
  if (rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.textContent = "Unlock the article or run the live briefing above to populate signed HTTP 402 header traces.";
    tr.append(td);
    dom.wireTraceTbody.replaceChildren(tr);
    return;
  }

  const trs = rows.map((entry) => {
    const tr = document.createElement("tr");
    const tdPhase = document.createElement("td");
    tdPhase.textContent = entry.phase;

    const tdHeader = document.createElement("td");
    tdHeader.textContent = entry.header;

    const tdStatus = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = `pill pill-${entry.variant || "neutral"}`;
    pill.textContent = entry.status;
    tdStatus.append(pill);

    const tdValue = document.createElement("td");
    tdValue.textContent = entry.summary;

    tr.append(tdPhase, tdHeader, tdStatus, tdValue);
    return tr;
  });
  dom.wireTraceTbody.replaceChildren(...trs);
}

function renderWireInspector() {
  const tab = state.activeWireTab;
  for (const btn of dom.wireTabs) {
    const isSelected = btn.getAttribute("data-wire-tab") === tab;
    btn.classList.toggle("is-active", isSelected);
    btn.setAttribute("aria-selected", isSelected ? "true" : "false");
  }
  renderWireTraceTable();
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
  let spentVal = 0;
  if (snapshot.wallet) {
    state.wallet = snapshot.wallet;
    const bal = Number(snapshot.wallet.balance);
    const spent = Number(snapshot.wallet.spentTotal);
    spentVal = spent;
    const funded = bal + spent;
    if (funded >= DEFAULT_INITIAL_BALANCE) {
      state.fundedTotal = funded;
    }
    const nextCounter = Number(snapshot.wallet.nonceCounter);
    if (nextCounter > state.localNonceSeq) {
      state.localNonceSeq = nextCounter;
    }

    if (dom.metricStarting) dom.metricStarting.textContent = formatUsd(state.fundedTotal, 3);
    if (dom.metricBalance) dom.metricBalance.textContent = formatUsd(bal, 4);
    if (dom.metricBalanceUnits) dom.metricBalanceUnits.textContent = formatUnits(bal);
    if (dom.metricSpent) dom.metricSpent.textContent = formatUsd(spent, 4);
    if (dom.metricSpentUnits) dom.metricSpentUnits.textContent = formatUnits(spent);
    if (dom.metricWalletId) dom.metricWalletId.textContent = snapshot.wallet.walletId;
    if (dom.metricNonceNext) dom.metricNonceNext.textContent = `Next nonce: #${state.localNonceSeq}`;
    if (dom.metricThumbprint) {
      dom.metricThumbprint.textContent = `jwk:${snapshot.wallet.thumbprint.slice(0, 12)}…`;
      dom.metricThumbprint.title = `RFC 7638 SHA-256 Thumbprint: ${snapshot.wallet.thumbprint}`;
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
  setPill(
    dom.drawerSummaryPill,
    settlements.length > 0
      ? `${settlements.length} settled · ${formatUsd(spentVal, 4)} spent`
      : "0 settled · Wire & 409 Tests",
    settlements.length > 0 ? "ok" : "neutral"
  );

  if (dom.settlementsTbody) {
    if (settlements.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.textContent = "No settlements committed yet. Unlock the article or start the live briefing above.";
      tr.append(td);
      dom.settlementsTbody.replaceChildren(tr);
    } else {
      const rows = settlements.map((row) => {
        const tr = document.createElement("tr");

        const tdTx = document.createElement("td");
        tdTx.textContent = `${row.txId}\n${row.nonce}`;
        tdTx.className = "cell-multiline";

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
    state.fundedTotal = DEFAULT_INITIAL_BALANCE;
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

/* =========================================================
   CARD A — SINGLE-ARTICLE PAYWALL (exact $0.001)
   ========================================================= */
function setExactSteps(s1, s2, s3) {
  const apply = (el, cls) => {
    if (!el) return;
    el.className = `step-chip${cls ? ` ${cls}` : ""}`;
  };
  apply(dom.exactStep1, s1);
  apply(dom.exactStep2, s2);
  apply(dom.exactStep3, s3);
}

function lockArticleView() {
  state.lastArticleAuth = null;
  if (dom.articleBodyStage) {
    dom.articleBodyStage.classList.remove("is-unlocked");
    dom.articleBodyStage.classList.add("is-locked");
  }
  if (dom.articleUnlockedContent) {
    dom.articleUnlockedContent.hidden = true;
    dom.articleUnlockedContent.replaceChildren();
  }
  if (dom.articleReceiptBanner) {
    dom.articleReceiptBanner.hidden = true;
  }
  setExactSteps("", "", "");
  setPill(dom.exactStatusPill, "Paywalled · $0.001 exact", "warn");
  if (dom.exactVerifyMs) dom.exactVerifyMs.textContent = "—";
  if (dom.exactSettleMs) dom.exactSettleMs.textContent = "—";
  if (dom.exactTotalMs) dom.exactTotalMs.textContent = "—";
  if (dom.exactOverheadPct) dom.exactOverheadPct.textContent = "—";
}

function renderUnlockedArticle(article, receipt, isReplay = false) {
  if (dom.articleUnlockedContent && article && Array.isArray(article.sections)) {
    const nodes = article.sections.map((sec) => {
      const wrap = document.createElement("section");
      wrap.className = "article-section-block";

      const h4 = document.createElement("h4");
      h4.textContent = sec.heading;

      const p = document.createElement("p");
      p.textContent = sec.text;

      wrap.append(h4, p);
      return wrap;
    });
    dom.articleUnlockedContent.replaceChildren(...nodes);
    dom.articleUnlockedContent.hidden = false;
  }

  if (dom.articleBodyStage) {
    dom.articleBodyStage.classList.remove("is-locked");
    dom.articleBodyStage.classList.add("is-unlocked");
  }

  if (dom.articleReceiptBanner && receipt) {
    dom.articleReceiptBanner.hidden = false;
    if (dom.articleReceiptTitle) {
      dom.articleReceiptTitle.textContent = isReplay
        ? `Reload Verified · $0.0000 Additional Debit (Cached ${formatUsd(receipt.settledAmount, 3)} Receipt)`
        : `Unlocked for ${formatUsd(receipt.settledAmount, 3)} · Verified x402 Receipt`;
    }
    if (dom.articleReceiptMeta) {
      dom.articleReceiptMeta.textContent = `Tx ${receipt.transaction} · Nonce ${receipt.nonce} · Remaining ${formatUsd(receipt.remainingBalance, 4)}`;
    }
    setPill(
      dom.articleIdempotentBadge,
      isReplay ? "Verified: $0 Extra Debit" : "Idempotent Retry Safe",
      "ok"
    );
  }
}

async function probeRaw402() {
  if (state.exactBusy) return;
  state.exactBusy = true;
  try {
    setExactSteps("is-active", "", "");
    setPill(dom.exactStatusPill, "Probing HTTP 402…", "warn");
    const t0 = performance.now();
    const res = await fetch(sessionUrl("/api/paid/article"), { cache: "no-store" });
    const elapsed = Math.round((performance.now() - t0) * 10) / 10;
    const rawHeader = res.headers.get(HEADER_PAYMENT_REQUIRED);
    const decoded = decodeX402Header(rawHeader);
    await res.json();

    state.wireCapture.required = decoded;
    state.wireCapture.signature = null;
    state.wireCapture.response = null;
    state.wireCapture.traceRows = [
      {
        phase: "1. Unpaid GET",
        header: "PAYMENT-REQUIRED",
        status: `HTTP ${res.status} · exact`,
        variant: "warn",
        summary: `Price $0.001 (1,000 µUSDC) · base64=${shortenToken(rawHeader || "", 28)}`,
      },
    ];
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
    setPill(dom.exactStatusPill, `HTTP 402 Challenge (${elapsed} ms)`, "warn");
    if (dom.inspectorDrawer) {
      dom.inspectorDrawer.open = true;
    }
    await refreshLedgerState();
  } finally {
    state.exactBusy = false;
  }
}

async function runExactArticleUnlock() {
  if (state.exactBusy) return;
  state.exactBusy = true;
  if (dom.runExactBtn) dom.runExactBtn.disabled = true;

  try {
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

    const nonce = nextNonce("article");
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
    setPill(dom.exactStatusPill, "Step 3: Settling $0.001…", "warn");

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
    state.wireCapture.traceRows = [
      {
        phase: "1. Challenge",
        header: "PAYMENT-REQUIRED",
        status: `HTTP ${challengeRes.status} · exact`,
        variant: "warn",
        summary: `${formatUsd(accept.amount, 3)} (${accept.amount} µUSDC) · base64=${shortenToken(requiredHeader || "", 24)}`,
      },
      {
        phase: "2. P-256 Sign",
        header: "PAYMENT-SIGNATURE",
        status: `ECDSA P-256 (${clientSignMs} ms)`,
        variant: "neutral",
        summary: `nonce=${nonce} · Idempotency-Key=${idemKey} · sig=${shortenToken(encodedSig, 22)}`,
      },
      {
        phase: "3. Settlement",
        header: "PAYMENT-RESPONSE",
        status: paidRes.ok ? `HTTP 200 · settled` : `HTTP ${paidRes.status} · ${paidBody.code || "rejected"}`,
        variant: paidRes.ok ? "ok" : "danger",
        summary: paidRes.ok && paidBody.receipt
          ? `tx=${paidBody.receipt.transaction} · settled=${formatUsd(paidBody.receipt.settledAmount, 3)} · hdr=${shortenToken(responseHeader || "", 20)}`
          : `${paidBody.code || "ERROR"}: ${paidBody.error || "Payment rejected"}`,
      },
    ];
    state.wireCapture.raw = [
      `# Step 1: Unpaid Request -> 402 Challenge`,
      `GET /api/paid/article -> HTTP ${challengeRes.status}`,
      `PAYMENT-REQUIRED: ${requiredHeader}`,
      ``,
      `# Step 2: Signed Retry (browser P-256 sign: ${clientSignMs} ms)`,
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
      state.lastArticleAuth = { encodedSig, idemKey, nonce };
      setExactSteps("is-done", "is-done", "is-done");
      setPill(dom.exactStatusPill, `Unlocked · Paid ${formatUsd(paidBody.receipt.settledAmount, 3)}`, "ok");
      if (dom.exactVerifyMs) dom.exactVerifyMs.textContent = `${paidBody.telemetry.verifyMs} ms`;
      if (dom.exactSettleMs) dom.exactSettleMs.textContent = `${paidBody.telemetry.settleMs} ms`;
      if (dom.exactTotalMs) dom.exactTotalMs.textContent = `${clientRttMs} ms`;
      if (dom.exactOverheadPct) dom.exactOverheadPct.textContent = `${paidBody.telemetry.paymentOverheadPct}%`;
      renderUnlockedArticle(paidBody.article, paidBody.receipt, false);
    } else {
      setExactSteps("is-done", "is-done", "is-error");
      setPill(dom.exactStatusPill, `HTTP ${paidRes.status} ${paidBody.code || "Rejected"}`, "danger");
    }

    await refreshLedgerState();
  } finally {
    state.exactBusy = false;
    if (dom.runExactBtn) dom.runExactBtn.disabled = false;
  }
}

async function runArticleIdempotentReload() {
  if (state.exactBusy || !state.lastArticleAuth) return;
  state.exactBusy = true;
  if (dom.articleRetryBtn) dom.articleRetryBtn.disabled = true;
  try {
    const { encodedSig, idemKey, nonce } = state.lastArticleAuth;
    const t0 = performance.now();
    const retryRes = await fetch(sessionUrl("/api/paid/article"), {
      headers: {
        [HEADER_PAYMENT_SIGNATURE]: encodedSig,
        "Idempotency-Key": idemKey,
      },
      cache: "no-store",
    });
    const rttMs = Math.round((performance.now() - t0) * 100) / 100;
    const responseHeader = retryRes.headers.get(HEADER_PAYMENT_RESPONSE);
    const decodedResponse = decodeX402Header(responseHeader);
    const body = await retryRes.json();

    if (retryRes.ok && body.receipt) {
      renderUnlockedArticle(body.article, body.receipt, Boolean(body.idempotentReplay));
      setPill(dom.exactStatusPill, "200 Cached · $0 Extra Debit", "ok");
      if (dom.exactVerifyMs) dom.exactVerifyMs.textContent = `${body.telemetry.verifyMs} ms`;
      if (dom.exactSettleMs) dom.exactSettleMs.textContent = "0 ms (cache)";
      if (dom.exactTotalMs) dom.exactTotalMs.textContent = `${rttMs} ms`;

      state.wireCapture.response = decodedResponse || body.receipt;
      state.wireCapture.traceRows = [
        {
          phase: "Idempotent Reload",
          header: "PAYMENT-SIGNATURE + Idempotency-Key",
          status: `HTTP 200 · replay=${String(body.idempotentReplay)}`,
          variant: "ok",
          summary: `nonce=${nonce} · key=${idemKey} · tx=${body.receipt.transaction} · 0 additional debit`,
        },
      ];
      state.wireCapture.raw = [
        `# Idempotent Reload (same PAYMENT-SIGNATURE + Idempotency-Key)`,
        `GET /api/paid/article`,
        `Idempotency-Key: ${idemKey}`,
        `HTTP ${retryRes.status} (${rttMs} ms)`,
        `X-X402-Idempotent-Replay: ${retryRes.headers.get("X-X402-Idempotent-Replay") || "true"}`,
        `PAYMENT-RESPONSE: ${responseHeader || "(none)"}`,
      ].join("\n");
      state.activeWireTab = "response";
      renderWireInspector();
    }
    await refreshLedgerState();
  } finally {
    state.exactBusy = false;
    if (dom.articleRetryBtn) dom.articleRetryBtn.disabled = false;
  }
}

/* =========================================================
   CARD B — LIVE METERED BRIEFING (upto $0.0005 / section SSE)
   ========================================================= */
function resetBriefingView() {
  const requestedChunks = Number(dom.uptoChunks ? dom.uptoChunks.value : 8) || 8;
  const ceiling = Number(dom.uptoCeiling ? dom.uptoCeiling.value : 10000) || 10000;
  if (dom.meterRunningCharge) dom.meterRunningCharge.textContent = "$0.0000";
  if (dom.meterTrail) dom.meterTrail.textContent = "$0.0005 / section";
  setPill(dom.meterSectionsCount, `0 / ${requestedChunks} sections`, "neutral");
  if (dom.meterRelease) dom.meterRelease.textContent = `Ceiling unused: ${formatUsd(ceiling, 4)}`;
  if (dom.meterFill) dom.meterFill.style.inlineSize = "0%";
  if (dom.meterProgressbar) dom.meterProgressbar.setAttribute("aria-valuenow", "0");
  if (dom.meterSummary) {
    dom.meterSummary.textContent = `Authorize up to ${formatUsd(ceiling, 4)} ceiling — nothing is debited until the stream ends or you stop early.`;
  }
  if (dom.briefingSettlementCard) {
    dom.briefingSettlementCard.hidden = true;
    dom.briefingSettlementCard.classList.remove("is-partial");
  }
  if (dom.briefingFeed) {
    const placeholder = document.createElement("div");
    placeholder.className = "briefing-placeholder";
    placeholder.textContent =
      "Click Start Live Briefing to authorize a signed ceiling over HTTP 402 and watch live market sections stream in at $0.0005 each. Click Stop Reading Early & Settle Only What Arrived at any moment to verify partial settlement.";
    dom.briefingFeed.replaceChildren(placeholder);
  }
  setPill(dom.uptoStatusPill, "Ready · $0.0005 / section", "neutral");
}

function updateBriefingMeter(accrued, ceiling, delivered, requested, trailList, summaryOverride) {
  const pct = ceiling > 0 ? Math.min(100, Math.round((accrued / ceiling) * 100)) : 0;
  const released = Math.max(0, ceiling - accrued);
  if (dom.meterRunningCharge) dom.meterRunningCharge.textContent = formatUsd(accrued, 4);
  if (dom.meterTrail) {
    if (trailList && trailList.length > 0) {
      dom.meterTrail.textContent = trailList.slice(-4).join(" → ");
    } else {
      dom.meterTrail.textContent = "$0.0005 / section";
    }
  }
  setPill(
    dom.meterSectionsCount,
    `${delivered} / ${requested} sections`,
    delivered > 0 ? "ok" : "neutral"
  );
  if (dom.meterFill) dom.meterFill.style.inlineSize = `${pct}%`;
  if (dom.meterProgressbar) dom.meterProgressbar.setAttribute("aria-valuenow", String(pct));
  if (dom.meterRelease) {
    dom.meterRelease.textContent = `Unspent ceiling: ${formatUsd(released, 4)}`;
  }
  if (dom.meterSummary) {
    dom.meterSummary.textContent =
      summaryOverride ||
      `Accrued ${formatUsd(accrued, 4)} of ${formatUsd(ceiling, 4)} ceiling (${pct}%) — debit commits only when stream closes.`;
  }
}

function appendBriefingSectionCard(payload) {
  if (!dom.briefingFeed) return;
  const card = document.createElement("article");
  card.className = "briefing-item";

  const head = document.createElement("div");
  head.className = "briefing-item-head";

  const desk = document.createElement("span");
  desk.className = "briefing-item-desk";
  desk.textContent = `#${payload.index} · ${payload.desk || "Market Desk"}`;

  const badges = document.createElement("div");
  badges.className = "briefing-item-badges";

  if (payload.metric) {
    const metricChip = document.createElement("span");
    metricChip.className = "briefing-metric-chip tabular-nums";
    metricChip.textContent = payload.metric;
    badges.append(metricChip);
  }

  const costChip = document.createElement("span");
  costChip.className = "briefing-cost-chip tabular-nums";
  costChip.textContent = `+${formatUsd(payload.unitAmount, 4)} (${formatUsd(payload.accruedAmount, 4)})`;
  badges.append(costChip);

  head.append(desk, badges);

  const title = document.createElement("h4");
  title.className = "briefing-item-title";
  title.textContent = payload.sectionTitle || `Briefing Section ${payload.index}`;

  const text = document.createElement("p");
  text.className = "briefing-item-text";
  text.textContent = payload.text;

  card.append(head, title, text);
  dom.briefingFeed.append(card);
  dom.briefingFeed.scrollTop = dom.briefingFeed.scrollHeight;
}

function showBriefingSettlementReceipt(receipt, requestedChunks, reasonLabel) {
  if (!dom.briefingSettlementCard || !receipt) return;
  const settledAmt = Number(receipt.settledAmount);
  const releasedAmt = Number(receipt.unspentCeilingReleased);
  const isPartial = receipt.status === "settled_partial";

  dom.briefingSettlementCard.hidden = false;
  dom.briefingSettlementCard.classList.toggle("is-partial", isPartial);

  if (dom.briefingReceiptHeading) {
    dom.briefingReceiptHeading.textContent = isPartial
      ? "Partial Settlement Receipt (Stopped Early)"
      : "Terminal SSE Settlement Receipt";
  }
  setPill(
    dom.briefingReceiptPill,
    isPartial ? `Partial · ${formatUsd(settledAmt, 4)}` : `Settled · ${formatUsd(settledAmt, 4)}`,
    isPartial ? "warn" : "ok"
  );
  if (dom.briefingRcptUnits) {
    dom.briefingRcptUnits.textContent = `${receipt.deliveredUnits} / ${requestedChunks} sections`;
  }
  if (dom.briefingRcptCharged) {
    dom.briefingRcptCharged.textContent = `${formatUsd(settledAmt, 4)} (${settledAmt.toLocaleString("en-US")} µUSDC)`;
  }
  if (dom.briefingRcptReleased) {
    dom.briefingRcptReleased.textContent = `${formatUsd(releasedAmt, 4)} released`;
  }
  if (dom.briefingRcptTx) {
    dom.briefingRcptTx.textContent = `${receipt.transaction}`;
  }
  if (dom.briefingRcptNote) {
    dom.briefingRcptNote.textContent = `${reasonLabel} · Nonce ${receipt.nonce} committed in SQLite PaymentLedger · Remaining wallet balance ${formatUsd(receipt.remainingBalance, 4)}.`;
  }
}

async function fetchReceiptWithRetry(nonce, attempts = 10) {
  for (let i = 0; i < attempts; i += 1) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 90 + i * 45));
    }
    const res = await fetch(sessionUrl(`/api/receipt/${encodeURIComponent(nonce)}`), {
      cache: "no-store",
    });
    if (res.ok) {
      return await res.json();
    }
  }
  return null;
}

async function runUptoBriefing() {
  if (state.uptoBusy) return;
  state.uptoBusy = true;
  if (dom.runUptoBtn) dom.runUptoBtn.disabled = true;

  const requestedChunks = Number(dom.uptoChunks ? dom.uptoChunks.value : 8) || 8;
  const ceiling = Number(dom.uptoCeiling ? dom.uptoCeiling.value : 10000) || 10000;
  const abortEnabled = Boolean(dom.uptoAbortToggle && dom.uptoAbortToggle.checked);
  const abortAfterVal = abortEnabled
    ? Math.max(1, Math.min(requestedChunks - 1, Number(dom.uptoAbortAfter ? dom.uptoAbortAfter.value : 3) || 3))
    : 0;

  let nonce = "";
  let encodedSig = "";
  let challenge = null;
  let requiredHeader = "";
  let signaturePayload = null;
  let finalSettlement = null;
  let abortedByUser = false;
  const priceTrail = [];

  try {
    if (!state.keyPair) await initSessionWallet(false);
    if (dom.briefingSettlementCard) {
      dom.briefingSettlementCard.hidden = true;
      dom.briefingSettlementCard.classList.remove("is-partial");
    }
    if (dom.briefingFeed) dom.briefingFeed.replaceChildren();

    setPill(dom.uptoStatusPill, "402 Ceiling Challenge…", "warn");
    updateBriefingMeter(0, ceiling, 0, requestedChunks, [], "Requesting HTTP 402 upto pricing challenge…");

    const challengeRes = await fetch(sessionUrl("/api/paid/stream", { chunks: requestedChunks }), {
      cache: "no-store",
    });
    requiredHeader = challengeRes.headers.get(HEADER_PAYMENT_REQUIRED) || "";
    challenge = decodeX402Header(requiredHeader);
    if (challengeRes.status !== 402 || !challenge || !Array.isArray(challenge.accepts) || challenge.accepts.length === 0) {
      setPill(dom.uptoStatusPill, `Unexpected HTTP ${challengeRes.status}`, "danger");
      return;
    }
    const accept = challenge.accepts[0];
    nonce = nextNonce("briefing");
    const idemKey = `idem-${nonce}`;

    signaturePayload = await signPaymentAuthorization({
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
    encodedSig = encodeX402Header(signaturePayload);

    state.wireCapture.required = challenge;
    state.wireCapture.signature = signaturePayload;

    const controller = new AbortController();
    state.activeAbortController = controller;
    if (dom.abortStreamBtn) dom.abortStreamBtn.disabled = false;
    setPill(dom.uptoStatusPill, "Streaming Live SSE…", "warn");

    const streamUrl = sessionUrl("/api/paid/stream", {
      chunks: requestedChunks,
      paceMs: 650,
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
      if (dom.briefingFeed) {
        const errBox = document.createElement("div");
        errBox.className = "briefing-placeholder";
        errBox.textContent = `HTTP ${res.status} ${errBody.code || "REJECTED"}: ${errBody.error || "Top up wallet or lower spend ceiling."}`;
        dom.briefingFeed.replaceChildren(errBox);
      }
      state.wireCapture.response = errBody;
      state.wireCapture.traceRows = [
        {
          phase: "1. Challenge",
          header: "PAYMENT-REQUIRED",
          status: "HTTP 402 · upto",
          variant: "warn",
          summary: `unit=$0.0005/section · ceiling=${formatUsd(ceiling, 4)}`,
        },
        {
          phase: "2. Rejected",
          header: "X-X402-Error",
          status: `HTTP ${res.status} · ${errBody.code || "ERROR"}`,
          variant: "danger",
          summary: errBody.error || "Stream authorization rejected",
        },
      ];
      renderWireInspector();
      await refreshLedgerState();
      return;
    }

    const reader = res.body ? res.body.getReader() : null;
    if (!reader) throw new Error("ReadableStream unavailable");
    state.activeReader = reader;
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
          priceTrail.push(formatUsd(payload.accruedAmount, 4));
          updateBriefingMeter(
            payload.accruedAmount,
            ceiling,
            payload.index,
            requestedChunks,
            priceTrail
          );
          appendBriefingSectionCard(payload);
        } else if (eventName === "settlement") {
          finalSettlement = payload;
          const settledAmt = Number(payload.receipt.settledAmount);
          const reasonMap = {
            completed: "Completed all requested briefing sections via terminal SSE settlement frame",
            aborted_mid_stream: "Stopped early via auto-stop; terminal SSE settlement charged strictly delivered sections",
            ceiling_reached: "Reached signed spend ceiling; stream halted before exceeding authorized limit",
          };
          const reasonLabel = reasonMap[payload.terminationReason] || `Settled (${payload.terminationReason})`;
          updateBriefingMeter(
            settledAmt,
            ceiling,
            payload.deliveredUnits,
            requestedChunks,
            priceTrail,
            `Settled ${payload.deliveredUnits}/${requestedChunks} sections for ${formatUsd(settledAmt, 4)} — ${formatUsd(payload.receipt.unspentCeilingReleased, 4)} unspent ceiling released.`
          );
          showBriefingSettlementReceipt(payload.receipt, requestedChunks, reasonLabel);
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
      setPill(dom.uptoStatusPill, "Settling Delivered Sections…", "warn");
      const receiptData = await fetchReceiptWithRetry(nonce, 12);
      if (receiptData && receiptData.receipt) {
        finalSettlement = { receipt: receiptData.receipt, terminationReason: "reader_stopped_early" };
        const settledAmt = Number(receiptData.receipt.settledAmount);
        updateBriefingMeter(
          settledAmt,
          ceiling,
          receiptData.receipt.deliveredUnits,
          requestedChunks,
          priceTrail,
          `Stopped early: settled strictly ${receiptData.receipt.deliveredUnits}/${requestedChunks} delivered sections (${formatUsd(settledAmt, 4)}) and released ${formatUsd(receiptData.receipt.unspentCeilingReleased, 4)}.`
        );
        showBriefingSettlementReceipt(
          receiptData.receipt,
          requestedChunks,
          "Reader stopped early; Worker closed stream and settled only delivered sections (fetched from /api/receipt/:nonce)"
        );
        setPill(dom.uptoStatusPill, `Stopped Early · Paid ${formatUsd(settledAmt, 4)}`, "warn");
      } else {
        setPill(dom.uptoStatusPill, "Stream Stopped (Receipt Pending)", "warn");
      }
    } else {
      setPill(dom.uptoStatusPill, "Stream Error", "danger");
    }
  } finally {
    state.activeAbortController = null;
    state.activeReader = null;
    state.uptoBusy = false;
    if (dom.abortStreamBtn) dom.abortStreamBtn.disabled = true;
    if (dom.runUptoBtn) dom.runUptoBtn.disabled = false;
  }

  if (finalSettlement && finalSettlement.receipt) {
    const r = finalSettlement.receipt;
    const encodedReceipt = encodeX402Header(r);
    state.wireCapture.response = r;
    state.wireCapture.traceRows = [
      {
        phase: "1. Challenge",
        header: "PAYMENT-REQUIRED",
        status: "HTTP 402 · upto",
        variant: "warn",
        summary: `$0.0005/section · base64=${shortenToken(requiredHeader, 24)}`,
      },
      {
        phase: "2. Ceiling Sign",
        header: "PAYMENT-SIGNATURE",
        status: `Ceiling ${formatUsd(ceiling, 4)}`,
        variant: "neutral",
        summary: `nonce=${nonce} · sig=${shortenToken(encodedSig, 22)}`,
      },
      {
        phase: "3. Terminal Receipt",
        header: abortedByUser ? "GET /api/receipt/:nonce" : "SSE event: settlement",
        status: `${r.status} · ${formatUsd(r.settledAmount, 4)}`,
        variant: r.status === "settled_partial" ? "warn" : "ok",
        summary: `delivered=${r.deliveredUnits}/${requestedChunks} · released=${formatUsd(r.unspentCeilingReleased, 4)} · tx=${r.transaction}`,
      },
    ];
    state.wireCapture.raw = [
      `GET /api/paid/stream?chunks=${requestedChunks}&paceMs=650${abortAfterVal > 0 ? `&abortAfter=${abortAfterVal}` : ""}`,
      `PAYMENT-SIGNATURE: ${encodedSig}`,
      `Result: ${finalSettlement.terminationReason || (abortedByUser ? "reader_stopped_early" : "completed")}`,
      `Authorized Ceiling: ${r.authorizedAmount} µUSDC (${formatUsd(r.authorizedAmount, 4)})`,
      `Actual Settled: ${r.settledAmount} µUSDC (${formatUsd(r.settledAmount, 4)})`,
      `Unspent Released: ${r.unspentCeilingReleased} µUSDC (${formatUsd(r.unspentCeilingReleased, 4)})`,
      `PAYMENT-RESPONSE (terminal SSE / /api/receipt): ${encodedReceipt}`,
    ].join("\n");
    state.activeWireTab = "response";
    renderWireInspector();
  }

  await refreshLedgerState();
}

/* =========================================================
   DRAWER: 4 REPLAY, GUARD & LATENCY BENCHMARK TESTS
   ========================================================= */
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

  const attackARes = await fetch(sessionUrl("/api/paid/article"), {
    headers: {
      [HEADER_PAYMENT_SIGNATURE]: encodeX402Header(originalSig),
      "Idempotency-Key": `different-key-${spentNonce}`,
    },
    cache: "no-store",
  });
  const attackABody = await attackARes.json();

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

async function runTestsWithGuard(fn) {
  if (state.testsBusy) return;
  state.testsBusy = true;
  try {
    await fn();
  } catch (err) {
    setCode(
      dom.attackOutput,
      `Runtime error: ${err instanceof Error ? err.message : String(err)}`,
      "plain"
    );
  } finally {
    state.testsBusy = false;
  }
}

function wireEvents() {
  dom.topupBtn?.addEventListener("click", () => runTestsWithGuard(() => topUpWallet(DEFAULT_INITIAL_BALANCE)));
  dom.resetWalletBtn?.addEventListener("click", () =>
    runTestsWithGuard(async () => {
      if (state.activeAbortController) {
        state.activeAbortController.abort();
      }
      await initSessionWallet(true);
      lockArticleView();
      resetBriefingView();
      state.wireCapture.required = null;
      state.wireCapture.signature = null;
      state.wireCapture.response = null;
      state.wireCapture.traceRows = [];
      state.wireCapture.raw = "Wallet reset. Unlock the article or start the live briefing to capture new HTTP 402 headers.";
      renderWireInspector();
    })
  );

  dom.runExactBtn?.addEventListener("click", () => void runExactArticleUnlock());
  dom.probe402OnlyBtn?.addEventListener("click", () => void probeRaw402());
  dom.articleRetryBtn?.addEventListener("click", () => void runArticleIdempotentReload());
  dom.articleRelockBtn?.addEventListener("click", () => lockArticleView());

  dom.runUptoBtn?.addEventListener("click", () => void runUptoBriefing());
  dom.abortStreamBtn?.addEventListener("click", () => {
    if (state.activeAbortController) {
      state.activeAbortController.abort();
    }
  });
  dom.uptoChunks?.addEventListener("change", () => {
    if (!state.uptoBusy) resetBriefingView();
  });
  dom.uptoCeiling?.addEventListener("change", () => {
    if (!state.uptoBusy) resetBriefingView();
  });

  dom.test1Btn?.addEventListener("click", () => runTestsWithGuard(runTest1IdempotentRetry));
  dom.test2Btn?.addEventListener("click", () => runTestsWithGuard(runTest2DoubleSpendReplay));
  dom.test3Btn?.addEventListener("click", () => runTestsWithGuard(runTest3InsufficientAndUnderAuthorized));
  dom.test4Btn?.addEventListener("click", () => runTestsWithGuard(runTest4VerifyLatencyComparison));

  dom.runAllTestsBtn?.addEventListener("click", () =>
    runTestsWithGuard(async () => {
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
      dom.attackOutput,
      `Failed to connect to PaymentLedger DO: ${err instanceof Error ? err.message : String(err)}`,
      "plain"
    );
  }
}

boot();
