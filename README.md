# x402 Micropayment Rail

Standalone Cloudflare Worker + SQLite Durable Object (`PaymentLedger`) lab testing the [x402 v2](https://www.x402.org/) HTTP `402 Payment Required` flow (`PAYMENT-REQUIRED` -> WebCrypto ECDSA P-256 `PAYMENT-SIGNATURE` -> `PAYMENT-RESPONSE`) across single-shot `exact` charges and streaming metered `upto` SSE settlement.

## Hypothesis

- **Claim:** HTTP `402` challenge headers paired with WebCrypto ECDSA P-256 client authorizations and a single-writer Durable Object SQLite ledger support both `exact` single-shot charges (`GET /api/paid/article`) and streaming metered `upto` partial settlement (`GET /api/paid/stream`) idempotently on network retries.
- **Boundary Limits:**
  - Reusing a settled nonce without matching `(Idempotency-Key, wallet, resource, scheme)` fails closed with `409 NONCE_ALREADY_SETTLED`.
  - Under streaming `upto` SSE, HTTP response headers flush before chunk 1 while final usage is still unknown, so the final receipt is emitted in a terminal SSE `settlement` frame and stored at `GET /api/receipt/:nonce`.
  - Uncached external RPC verification (simulated at 80 ms) dominates fast edge origin calls compared to a warm single-DO SQLite lookup.

## Endpoints

- `GET /api/paid/article` (`exact` scheme, `1,000` atomic micro-units = `$0.001`)
- `GET /api/paid/stream?chunks=N&abortAfter=M` (`upto` metered SSE scheme, `500` atomic micro-units per chunk, `$0.010` default ceiling)
- `GET /facilitator/supported`
- `POST /facilitator/verify`
- `POST /facilitator/settle`
- `POST /api/wallet/init`, `POST /api/wallet/topup`, `POST /api/wallet/reset`, `GET /api/wallet/state`, `GET /api/receipt/:nonce`

## Development & Verification

```bash
npx wrangler types
npm run check
npx wrangler deploy
```
