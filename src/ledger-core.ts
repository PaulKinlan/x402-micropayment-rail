import {
  DEFAULT_INITIAL_BALANCE,
  EXACT_ARTICLE_PRICE,
  UPTO_UNIT_PRICE,
  X402_ASSET,
  X402_NETWORK,
  X402_PAY_TO,
  X402_VERSION,
  canonicalPublicJwk,
  computeJwkThumbprint,
  verifyPaymentSignaturePayload,
  type ParsedPaymentSignature,
  type PublicEcJwk,
} from "../public/lib/x402-protocol.js";

export interface LedgerSqlCursor<T extends Record<string, unknown>> {
  toArray(): T[];
  one(): T;
}

export interface LedgerStorageAdapter {
  exec<T extends Record<string, unknown> = Record<string, unknown>>(
    query: string,
    ...bindings: unknown[]
  ): LedgerSqlCursor<T>;
  transactionSync<T>(fn: () => T): T;
}

export interface WalletRow extends Record<string, unknown> {
  wallet_id: string;
  public_jwk: string;
  thumbprint: string;
  balance: number;
  spent_total: number;
  nonce_counter: number;
  created_at: number;
  updated_at: number;
}

export interface SettlementRow extends Record<string, unknown> {
  nonce: string;
  tx_id: string;
  idempotency_key: string | null;
  wallet_id: string;
  scheme: string;
  resource: string;
  authorized_amount: number;
  settled_amount: number;
  delivered_units: number;
  status: string;
  receipt_json: string;
  created_at: number;
}

export interface WireEventRow extends Record<string, unknown> {
  id: number;
  kind: string;
  method: string;
  path: string;
  scheme: string;
  status_code: number;
  authorized_amount: number;
  settled_amount: number;
  verify_ms: number;
  settle_ms: number;
  total_ms: number;
  detail: string;
  created_at: number;
}

export interface PaymentReceipt {
  x402Version: number;
  success: boolean;
  scheme: "exact" | "upto";
  transaction: string;
  network: string;
  asset: string;
  payer: string;
  payTo: string;
  resource: string;
  authorizedAmount: string;
  settledAmount: string;
  unspentCeilingReleased: string;
  deliveredUnits: number;
  status: "settled" | "settled_partial";
  nonce: string;
  idempotencyKey: string | null;
  idempotentReplay: boolean;
  settledAt: string;
  remainingBalance: string;
  verifyMs: number;
  settleMs: number;
}

export interface VerifyPaymentInput {
  paymentPayload: unknown;
  expectedScheme: "exact" | "upto";
  expectedResource: string;
  requiredAmount: number;
  idempotencyKey?: string | null;
  nowMs?: number;
}

export interface VerifyPaymentResult {
  isValid: boolean;
  status: number;
  code: string;
  error?: string;
  payer?: string;
  nonce?: string;
  authorizedAmount?: number;
  walletBalance?: number;
  idempotentReplay: boolean;
  cachedReceipt?: PaymentReceipt;
  verifyMs: number;
}

export interface SettlePaymentInput {
  paymentPayload: unknown;
  expectedScheme: "exact" | "upto";
  expectedResource: string;
  requiredAmount: number;
  settleAmount: number;
  deliveredUnits: number;
  partial?: boolean;
  idempotencyKey?: string | null;
  verifyMs?: number;
  nowMs?: number;
}

export interface SettlePaymentResult {
  ok: boolean;
  status: number;
  code: string;
  error?: string;
  idempotentReplay: boolean;
  receipt?: PaymentReceipt;
  settleMs: number;
}

export interface WalletSummary {
  walletId: string;
  publicKeyJwk: PublicEcJwk;
  thumbprint: string;
  balance: number;
  spentTotal: number;
  nonceCounter: number;
  createdAt: number;
  updatedAt: number;
}

export interface LedgerSnapshot {
  sessionId: string;
  wallet: WalletSummary | null;
  settlements: Array<{
    txId: string;
    nonce: string;
    idempotencyKey: string | null;
    walletId: string;
    scheme: string;
    resource: string;
    authorizedAmount: number;
    settledAmount: number;
    deliveredUnits: number;
    status: string;
    createdAt: number;
  }>;
  wireEvents: Array<{
    id: number;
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
    createdAt: number;
  }>;
}

function roundMs(ms: number): number {
  return Math.round(ms * 100) / 100;
}

function normalizeIdempotencyKey(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
}

function toWalletSummary(row: WalletRow): WalletSummary {
  const parsedJwk = JSON.parse(row.public_jwk) as PublicEcJwk;
  return {
    walletId: row.wallet_id,
    publicKeyJwk: parsedJwk,
    thumbprint: row.thumbprint,
    balance: Number(row.balance),
    spentTotal: Number(row.spent_total),
    nonceCounter: Number(row.nonce_counter),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export class PaymentLedgerCore {
  private readonly storage: LedgerStorageAdapter;

  constructor(storage: LedgerStorageAdapter) {
    this.storage = storage;
  }

  initSchema(): void {
    this.storage.exec(`
      CREATE TABLE IF NOT EXISTS wallets (
        wallet_id TEXT PRIMARY KEY,
        public_jwk TEXT NOT NULL,
        thumbprint TEXT NOT NULL,
        balance INTEGER NOT NULL,
        spent_total INTEGER NOT NULL DEFAULT 0,
        nonce_counter INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settlements (
        nonce TEXT PRIMARY KEY,
        tx_id TEXT NOT NULL UNIQUE,
        idempotency_key TEXT,
        wallet_id TEXT NOT NULL,
        scheme TEXT NOT NULL,
        resource TEXT NOT NULL,
        authorized_amount INTEGER NOT NULL,
        settled_amount INTEGER NOT NULL,
        delivered_units INTEGER NOT NULL,
        status TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_settlements_idem
        ON settlements (idempotency_key);

      CREATE INDEX IF NOT EXISTS idx_settlements_created
        ON settlements (created_at DESC);

      CREATE TABLE IF NOT EXISTS wire_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        scheme TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        authorized_amount INTEGER NOT NULL,
        settled_amount INTEGER NOT NULL,
        verify_ms REAL NOT NULL,
        settle_ms REAL NOT NULL,
        total_ms REAL NOT NULL,
        detail TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  private getWalletRow(walletId: string): WalletRow | null {
    const rows = this.storage
      .exec<WalletRow>("SELECT * FROM wallets WHERE wallet_id = ?", walletId)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private getActiveWalletRow(): WalletRow | null {
    const rows = this.storage
      .exec<WalletRow>("SELECT * FROM wallets ORDER BY updated_at DESC LIMIT 1")
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private getSettlementByNonce(nonce: string): SettlementRow | null {
    const rows = this.storage
      .exec<SettlementRow>("SELECT * FROM settlements WHERE nonce = ?", nonce)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private getSettlementByIdempotencyKey(key: string): SettlementRow | null {
    const rows = this.storage
      .exec<SettlementRow>(
        "SELECT * FROM settlements WHERE idempotency_key = ? LIMIT 1",
        key
      )
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  async initWallet(input: {
    walletId: string;
    publicKeyJwk: unknown;
    initialBalance?: number;
    resetExisting?: boolean;
  }): Promise<WalletSummary> {
    const walletId = input.walletId.trim().slice(0, 80);
    if (!walletId) {
      throw new Error("walletId is required");
    }
    const jwk = canonicalPublicJwk(input.publicKeyJwk);
    if (!jwk) {
      throw new Error("Valid ECDSA P-256 publicKeyJwk is required");
    }
    const thumbprint = await computeJwkThumbprint(jwk);
    const jwkJson = JSON.stringify(jwk);
    const now = Date.now();
    const initialBalance =
      typeof input.initialBalance === "number" &&
      Number.isSafeInteger(input.initialBalance) &&
      input.initialBalance >= 0 &&
      input.initialBalance <= 10_000_000
        ? input.initialBalance
        : DEFAULT_INITIAL_BALANCE;

    return this.storage.transactionSync(() => {
      const existing = this.getWalletRow(walletId);
      if (existing && !input.resetExisting) {
        if (existing.public_jwk !== jwkJson) {
          this.storage.exec(
            "UPDATE wallets SET public_jwk = ?, thumbprint = ?, updated_at = ? WHERE wallet_id = ?",
            jwkJson,
            thumbprint,
            now,
            walletId
          );
          const refreshed = this.getWalletRow(walletId);
          if (refreshed) return toWalletSummary(refreshed);
        }
        return toWalletSummary(existing);
      }

      if (input.resetExisting) {
        this.storage.exec("DELETE FROM settlements");
        this.storage.exec("DELETE FROM wire_events");
        this.storage.exec("DELETE FROM wallets");
      }

      this.storage.exec(
        `INSERT OR REPLACE INTO wallets
          (wallet_id, public_jwk, thumbprint, balance, spent_total, nonce_counter, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, 1, ?, ?)`,
        walletId,
        jwkJson,
        thumbprint,
        initialBalance,
        now,
        now
      );

      const created = this.getWalletRow(walletId);
      if (!created) {
        throw new Error("Failed to persist wallet");
      }
      return toWalletSummary(created);
    });
  }

  topUpWallet(input: {
    walletId?: string;
    addAmount?: number;
    setBalance?: number;
  }): WalletSummary | null {
    const now = Date.now();
    return this.storage.transactionSync(() => {
      const target = input.walletId
        ? this.getWalletRow(input.walletId)
        : this.getActiveWalletRow();
      if (!target) return null;

      let nextBalance = Number(target.balance);
      if (
        typeof input.setBalance === "number" &&
        Number.isSafeInteger(input.setBalance) &&
        input.setBalance >= 0 &&
        input.setBalance <= 10_000_000
      ) {
        nextBalance = input.setBalance;
      } else {
        const delta =
          typeof input.addAmount === "number" &&
          Number.isSafeInteger(input.addAmount) &&
          input.addAmount > 0 &&
          input.addAmount <= 1_000_000
            ? input.addAmount
            : DEFAULT_INITIAL_BALANCE;
        nextBalance = Math.min(10_000_000, nextBalance + delta);
      }

      this.storage.exec(
        "UPDATE wallets SET balance = ?, updated_at = ? WHERE wallet_id = ?",
        nextBalance,
        now,
        target.wallet_id
      );

      const updated = this.getWalletRow(target.wallet_id);
      return updated ? toWalletSummary(updated) : null;
    });
  }

  private checkParsedAgainstPolicy(
    parsed: ParsedPaymentSignature,
    input: {
      expectedScheme: "exact" | "upto";
      expectedResource: string;
      requiredAmount: number;
      nowMs: number;
    }
  ): { ok: true } | { ok: false; status: number; code: string; error: string } {
    if (parsed.scheme !== input.expectedScheme) {
      return {
        ok: false,
        status: 402,
        code: "SCHEME_MISMATCH",
        error: `Expected scheme "${input.expectedScheme}", got "${parsed.scheme}"`,
      };
    }
    if (parsed.network !== X402_NETWORK) {
      return {
        ok: false,
        status: 402,
        code: "NETWORK_MISMATCH",
        error: `Expected network "${X402_NETWORK}", got "${parsed.network}"`,
      };
    }
    if (parsed.asset !== X402_ASSET) {
      return {
        ok: false,
        status: 402,
        code: "ASSET_MISMATCH",
        error: `Expected asset "${X402_ASSET}", got "${parsed.asset}"`,
      };
    }
    if (parsed.authorization.payTo !== X402_PAY_TO) {
      return {
        ok: false,
        status: 402,
        code: "PAYTO_MISMATCH",
        error: `Expected payTo "${X402_PAY_TO}", got "${parsed.authorization.payTo}"`,
      };
    }
    if (parsed.authorization.resource !== input.expectedResource) {
      return {
        ok: false,
        status: 402,
        code: "RESOURCE_MISMATCH",
        error: `Authorization signed for "${parsed.authorization.resource}", not "${input.expectedResource}"`,
      };
    }
    const nowSec = Math.floor(input.nowMs / 1000);
    if (parsed.authorization.validBefore < nowSec) {
      return {
        ok: false,
        status: 402,
        code: "AUTHORIZATION_EXPIRED",
        error: `Authorization expired at ${parsed.authorization.validBefore} (now ${nowSec})`,
      };
    }

    if (input.expectedScheme === "exact") {
      if (parsed.authorization.maxAmountInt < input.requiredAmount) {
        return {
          ok: false,
          status: 402,
          code: "UNDER_AUTHORIZED_AMOUNT",
          error: `Exact scheme requires ${input.requiredAmount} atomic units, authorization only allows ${parsed.authorization.maxAmountInt}`,
        };
      }
      if (parsed.authorization.maxAmountInt !== input.requiredAmount) {
        return {
          ok: false,
          status: 402,
          code: "EXACT_AMOUNT_MISMATCH",
          error: `Exact scheme requires exact amount ${input.requiredAmount}, received ${parsed.authorization.maxAmountInt}`,
        };
      }
    } else {
      const minCeiling = Math.max(UPTO_UNIT_PRICE, input.requiredAmount);
      if (parsed.authorization.maxAmountInt < minCeiling) {
        return {
          ok: false,
          status: 402,
          code: "UNDER_AUTHORIZED_CEILING",
          error: `Upto scheme requires at least ${minCeiling} atomic units ceiling (1 unit), got ${parsed.authorization.maxAmountInt}`,
        };
      }
    }

    return { ok: true };
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    const start = performance.now();
    const nowMs = input.nowMs ?? Date.now();
    const idemKey = normalizeIdempotencyKey(input.idempotencyKey);

    const cryptoCheck = await verifyPaymentSignaturePayload(input.paymentPayload);
    if (!cryptoCheck.valid || !cryptoCheck.parsed) {
      return {
        isValid: false,
        status: 402,
        code: cryptoCheck.error || "INVALID_SIGNATURE",
        error: `Signature verification failed: ${cryptoCheck.error || "INVALID_SIGNATURE"}`,
        idempotentReplay: false,
        verifyMs: roundMs(performance.now() - start),
      };
    }
    const parsed = cryptoCheck.parsed;
    const auth = parsed.authorization;

    const existingByNonce = this.getSettlementByNonce(auth.nonce);
    if (existingByNonce) {
      const isMatchingIdempotentReplay =
        idemKey !== null &&
        existingByNonce.idempotency_key === idemKey &&
        existingByNonce.wallet_id === auth.payer &&
        existingByNonce.resource === input.expectedResource &&
        existingByNonce.scheme === input.expectedScheme;

      if (isMatchingIdempotentReplay) {
        const cached = JSON.parse(existingByNonce.receipt_json) as PaymentReceipt;
        const replayReceipt: PaymentReceipt = {
          ...cached,
          idempotentReplay: true,
        };
        return {
          isValid: true,
          status: 200,
          code: "IDEMPOTENT_REPLAY",
          payer: auth.payer,
          nonce: auth.nonce,
          authorizedAmount: auth.maxAmountInt,
          idempotentReplay: true,
          cachedReceipt: replayReceipt,
          verifyMs: roundMs(performance.now() - start),
        };
      }

      return {
        isValid: false,
        status: 409,
        code: "NONCE_ALREADY_SETTLED",
        error: `Nonce "${auth.nonce}" was already settled for "${existingByNonce.resource}" (tx ${existingByNonce.tx_id}). Replay blocked.`,
        payer: auth.payer,
        nonce: auth.nonce,
        idempotentReplay: false,
        verifyMs: roundMs(performance.now() - start),
      };
    }

    if (idemKey !== null) {
      const existingByIdem = this.getSettlementByIdempotencyKey(idemKey);
      if (existingByIdem && existingByIdem.nonce !== auth.nonce) {
        return {
          isValid: false,
          status: 409,
          code: "IDEMPOTENCY_KEY_CONFLICT",
          error: `Idempotency-Key "${idemKey}" is already bound to settled nonce "${existingByIdem.nonce}".`,
          payer: auth.payer,
          nonce: auth.nonce,
          idempotentReplay: false,
          verifyMs: roundMs(performance.now() - start),
        };
      }
    }

    const policyCheck = this.checkParsedAgainstPolicy(parsed, {
      expectedScheme: input.expectedScheme,
      expectedResource: input.expectedResource,
      requiredAmount: input.requiredAmount,
      nowMs,
    });
    if (!policyCheck.ok) {
      return {
        isValid: false,
        status: policyCheck.status,
        code: policyCheck.code,
        error: policyCheck.error,
        payer: auth.payer,
        nonce: auth.nonce,
        idempotentReplay: false,
        verifyMs: roundMs(performance.now() - start),
      };
    }

    const wallet = this.getWalletRow(auth.payer);
    if (!wallet) {
      return {
        isValid: false,
        status: 402,
        code: "UNKNOWN_WALLET",
        error: `Wallet "${auth.payer}" is not initialized in this session ledger`,
        payer: auth.payer,
        nonce: auth.nonce,
        idempotentReplay: false,
        verifyMs: roundMs(performance.now() - start),
      };
    }

    const expectedJwkJson = JSON.stringify(parsed.publicKeyJwk);
    if (wallet.public_jwk !== expectedJwkJson) {
      return {
        isValid: false,
        status: 402,
        code: "WALLET_KEY_MISMATCH",
        error: "Signing public key does not match the registered P-256 key for this wallet",
        payer: auth.payer,
        nonce: auth.nonce,
        idempotentReplay: false,
        verifyMs: roundMs(performance.now() - start),
      };
    }

    const balance = Number(wallet.balance);
    if (balance < auth.maxAmountInt) {
      return {
        isValid: false,
        status: 402,
        code: "INSUFFICIENT_BALANCE",
        error: `Wallet balance (${balance}) is below authorized amount (${auth.maxAmountInt})`,
        payer: auth.payer,
        nonce: auth.nonce,
        authorizedAmount: auth.maxAmountInt,
        walletBalance: balance,
        idempotentReplay: false,
        verifyMs: roundMs(performance.now() - start),
      };
    }

    return {
      isValid: true,
      status: 200,
      code: "VERIFIED",
      payer: auth.payer,
      nonce: auth.nonce,
      authorizedAmount: auth.maxAmountInt,
      walletBalance: balance,
      idempotentReplay: false,
      verifyMs: roundMs(performance.now() - start),
    };
  }

  async settlePayment(input: SettlePaymentInput): Promise<SettlePaymentResult> {
    const start = performance.now();
    const nowMs = input.nowMs ?? Date.now();
    const idemKey = normalizeIdempotencyKey(input.idempotencyKey);

    const cryptoCheck = await verifyPaymentSignaturePayload(input.paymentPayload);
    if (!cryptoCheck.valid || !cryptoCheck.parsed) {
      return {
        ok: false,
        status: 402,
        code: cryptoCheck.error || "INVALID_SIGNATURE",
        error: `Settlement rejected: ${cryptoCheck.error || "INVALID_SIGNATURE"}`,
        idempotentReplay: false,
        settleMs: roundMs(performance.now() - start),
      };
    }
    const parsed = cryptoCheck.parsed;
    const auth = parsed.authorization;

    const settleAmount = Math.floor(input.settleAmount);
    if (!Number.isSafeInteger(settleAmount) || settleAmount < 0) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_SETTLE_AMOUNT",
        error: "settleAmount must be a non-negative integer",
        idempotentReplay: false,
        settleMs: roundMs(performance.now() - start),
      };
    }

    return this.storage.transactionSync(() => {
      const existingByNonce = this.getSettlementByNonce(auth.nonce);
      if (existingByNonce) {
        const isMatchingIdempotentReplay =
          idemKey !== null &&
          existingByNonce.idempotency_key === idemKey &&
          existingByNonce.wallet_id === auth.payer &&
          existingByNonce.resource === input.expectedResource &&
          existingByNonce.scheme === input.expectedScheme;

        if (isMatchingIdempotentReplay) {
          const cached = JSON.parse(existingByNonce.receipt_json) as PaymentReceipt;
          const replayReceipt: PaymentReceipt = {
            ...cached,
            idempotentReplay: true,
          };
          return {
            ok: true,
            status: 200,
            code: "IDEMPOTENT_REPLAY",
            idempotentReplay: true,
            receipt: replayReceipt,
            settleMs: roundMs(performance.now() - start),
          };
        }

        return {
          ok: false,
          status: 409,
          code: "NONCE_ALREADY_SETTLED",
          error: `Nonce "${auth.nonce}" was already settled for "${existingByNonce.resource}" (tx ${existingByNonce.tx_id}). Double-spend rejected.`,
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      if (idemKey !== null) {
        const existingByIdem = this.getSettlementByIdempotencyKey(idemKey);
        if (existingByIdem && existingByIdem.nonce !== auth.nonce) {
          return {
            ok: false,
            status: 409,
            code: "IDEMPOTENCY_KEY_CONFLICT",
            error: `Idempotency-Key "${idemKey}" already settled under nonce "${existingByIdem.nonce}".`,
            idempotentReplay: false,
            settleMs: roundMs(performance.now() - start),
          };
        }
      }

      const policyCheck = this.checkParsedAgainstPolicy(parsed, {
        expectedScheme: input.expectedScheme,
        expectedResource: input.expectedResource,
        requiredAmount: input.requiredAmount,
        nowMs,
      });
      if (!policyCheck.ok) {
        return {
          ok: false,
          status: policyCheck.status,
          code: policyCheck.code,
          error: policyCheck.error,
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      if (input.expectedScheme === "exact" && settleAmount !== input.requiredAmount) {
        return {
          ok: false,
          status: 402,
          code: "EXACT_SETTLE_MISMATCH",
          error: `Exact settlement must equal ${input.requiredAmount}, got ${settleAmount}`,
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      if (settleAmount > auth.maxAmountInt) {
        return {
          ok: false,
          status: 402,
          code: "SETTLE_EXCEEDS_CEILING",
          error: `Requested settlement (${settleAmount}) exceeds signed authorization ceiling (${auth.maxAmountInt})`,
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      const wallet = this.getWalletRow(auth.payer);
      if (!wallet) {
        return {
          ok: false,
          status: 402,
          code: "UNKNOWN_WALLET",
          error: `Wallet "${auth.payer}" not found`,
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      if (wallet.public_jwk !== JSON.stringify(parsed.publicKeyJwk)) {
        return {
          ok: false,
          status: 402,
          code: "WALLET_KEY_MISMATCH",
          error: "Public key mismatch with registered wallet",
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      const currentBalance = Number(wallet.balance);
      if (currentBalance < settleAmount) {
        return {
          ok: false,
          status: 402,
          code: "INSUFFICIENT_BALANCE",
          error: `Insufficient wallet balance (${currentBalance}) for settlement (${settleAmount})`,
          idempotentReplay: false,
          settleMs: roundMs(performance.now() - start),
        };
      }

      const nextBalance = currentBalance - settleAmount;
      const nextSpent = Number(wallet.spent_total) + settleAmount;
      const nextNonceCounter = Number(wallet.nonce_counter) + 1;
      const txId = `tx_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const settleMs = roundMs(performance.now() - start);
      const receiptStatus: "settled" | "settled_partial" = input.partial
        ? "settled_partial"
        : "settled";

      const receipt: PaymentReceipt = {
        x402Version: X402_VERSION,
        success: true,
        scheme: parsed.scheme,
        transaction: txId,
        network: parsed.network,
        asset: parsed.asset,
        payer: auth.payer,
        payTo: auth.payTo,
        resource: auth.resource,
        authorizedAmount: String(auth.maxAmountInt),
        settledAmount: String(settleAmount),
        unspentCeilingReleased: String(auth.maxAmountInt - settleAmount),
        deliveredUnits: Math.max(0, Math.floor(input.deliveredUnits)),
        status: receiptStatus,
        nonce: auth.nonce,
        idempotencyKey: idemKey,
        idempotentReplay: false,
        settledAt: new Date(nowMs).toISOString(),
        remainingBalance: String(nextBalance),
        verifyMs: roundMs(input.verifyMs ?? 0),
        settleMs,
      };

      this.storage.exec(
        `UPDATE wallets
         SET balance = ?, spent_total = ?, nonce_counter = ?, updated_at = ?
         WHERE wallet_id = ?`,
        nextBalance,
        nextSpent,
        nextNonceCounter,
        nowMs,
        auth.payer
      );

      this.storage.exec(
        `INSERT INTO settlements
          (nonce, tx_id, idempotency_key, wallet_id, scheme, resource, authorized_amount, settled_amount, delivered_units, status, receipt_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        auth.nonce,
        txId,
        idemKey,
        auth.payer,
        parsed.scheme,
        auth.resource,
        auth.maxAmountInt,
        settleAmount,
        receipt.deliveredUnits,
        receiptStatus,
        JSON.stringify(receipt),
        nowMs
      );

      return {
        ok: true,
        status: 200,
        code: receiptStatus === "settled_partial" ? "SETTLED_PARTIAL" : "SETTLED",
        idempotentReplay: false,
        receipt,
        settleMs,
      };
    });
  }

  getReceiptByNonce(nonce: string): PaymentReceipt | null {
    const row = this.getSettlementByNonce(nonce.trim());
    if (!row) return null;
    return JSON.parse(row.receipt_json) as PaymentReceipt;
  }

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
  }): void {
    const now = Date.now();
    this.storage.exec(
      `INSERT INTO wire_events
        (kind, method, path, scheme, status_code, authorized_amount, settled_amount, verify_ms, settle_ms, total_ms, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      event.kind,
      event.method,
      event.path,
      event.scheme,
      event.statusCode,
      event.authorizedAmount,
      event.settledAmount,
      roundMs(event.verifyMs),
      roundMs(event.settleMs),
      roundMs(event.totalMs),
      event.detail.slice(0, 280),
      now
    );

    this.storage.exec(
      `DELETE FROM wire_events
       WHERE id NOT IN (
         SELECT id FROM wire_events ORDER BY id DESC LIMIT 40
       )`
    );
  }

  getSnapshot(sessionId: string): LedgerSnapshot {
    const walletRow = this.getActiveWalletRow();
    const settlementRows = this.storage
      .exec<SettlementRow>(
        "SELECT * FROM settlements ORDER BY created_at DESC LIMIT 25"
      )
      .toArray();
    const wireRows = this.storage
      .exec<WireEventRow>("SELECT * FROM wire_events ORDER BY id DESC LIMIT 25")
      .toArray();

    return {
      sessionId,
      wallet: walletRow ? toWalletSummary(walletRow) : null,
      settlements: settlementRows.map((row) => ({
        txId: row.tx_id,
        nonce: row.nonce,
        idempotencyKey: row.idempotency_key,
        walletId: row.wallet_id,
        scheme: row.scheme,
        resource: row.resource,
        authorizedAmount: Number(row.authorized_amount),
        settledAmount: Number(row.settled_amount),
        deliveredUnits: Number(row.delivered_units),
        status: row.status,
        createdAt: Number(row.created_at),
      })),
      wireEvents: wireRows.map((row) => ({
        id: Number(row.id),
        kind: row.kind,
        method: row.method,
        path: row.path,
        scheme: row.scheme,
        statusCode: Number(row.status_code),
        authorizedAmount: Number(row.authorized_amount),
        settledAmount: Number(row.settled_amount),
        verifyMs: Number(row.verify_ms),
        settleMs: Number(row.settle_ms),
        totalMs: Number(row.total_ms),
        detail: row.detail,
        createdAt: Number(row.created_at),
      })),
    };
  }
}

export { EXACT_ARTICLE_PRICE, UPTO_UNIT_PRICE };
