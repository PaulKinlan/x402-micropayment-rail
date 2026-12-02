import { DurableObject } from "cloudflare:workers";
import {
  PaymentLedgerCore,
  type LedgerSnapshot,
  type LedgerStorageAdapter,
  type PaymentReceipt,
  type SettlePaymentInput,
  type SettlePaymentResult,
  type VerifyPaymentInput,
  type VerifyPaymentResult,
  type WalletSummary,
} from "./ledger-core.ts";
import { handleRouterRequest } from "./router.ts";

export type {
  LedgerSnapshot,
  PaymentReceipt,
  SettlePaymentInput,
  SettlePaymentResult,
  VerifyPaymentInput,
  VerifyPaymentResult,
  WalletSummary,
};

export class PaymentLedger extends DurableObject<Env> {
  private readonly core: PaymentLedgerCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storageAdapter: LedgerStorageAdapter = {
      exec: <T extends Record<string, unknown> = Record<string, unknown>>(
        query: string,
        ...bindings: unknown[]
      ) =>
        this.ctx.storage.sql.exec<T & Record<string, SqlStorageValue>>(
          query,
          ...bindings
        ),
      transactionSync: <T>(fn: () => T) => this.ctx.storage.transactionSync(fn),
    };
    this.core = new PaymentLedgerCore(storageAdapter);
    ctx.blockConcurrencyWhile(async () => {
      this.core.initSchema();
    });
  }

  async initWallet(input: {
    walletId: string;
    publicKeyJwk: unknown;
    initialBalance?: number;
    resetExisting?: boolean;
  }): Promise<WalletSummary> {
    return this.core.initWallet(input);
  }

  async topUpWallet(input: {
    walletId?: string;
    addAmount?: number;
    setBalance?: number;
  }): Promise<WalletSummary | null> {
    return this.core.topUpWallet(input);
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    return this.core.verifyPayment(input);
  }

  async settlePayment(input: SettlePaymentInput): Promise<SettlePaymentResult> {
    return this.core.settlePayment(input);
  }

  async getReceiptByNonce(nonce: string): Promise<PaymentReceipt | null> {
    return this.core.getReceiptByNonce(nonce);
  }

  async recordWireEvent(event: {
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
  }): Promise<void> {
    this.core.recordWireEvent(event);
  }

  async getSnapshot(sessionId: string): Promise<LedgerSnapshot> {
    return this.core.getSnapshot(sessionId);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleRouterRequest(request, {
      getLedger(sessionId: string) {
        const id = env.PAYMENT_LEDGER.idFromName(sessionId);
        return env.PAYMENT_LEDGER.get(id);
      },
      fetchAsset(req: Request) {
        return env.ASSETS.fetch(req);
      },
      waitUntil(promise: Promise<unknown>) {
        ctx.waitUntil(promise);
      },
    });
  },
} satisfies ExportedHandler<Env>;
