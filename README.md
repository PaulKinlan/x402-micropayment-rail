# The Signal Daily — x402 Micropayment Rail

Standalone Cloudflare Worker + SQLite Durable Object (`PaymentLedger`) lab presenting **The Signal Daily**—a pay-per-article newspaper and live metered intelligence briefing built on the [x402 v2](https://www.x402.org/) HTTP `402 Payment Required` flow (`PAYMENT-REQUIRED` -> WebCrypto ECDSA P-256 `PAYMENT-SIGNATURE` -> `PAYMENT-RESPONSE`) across single-shot `exact` charges and streaming metered `upto` SSE settlement.

## Consumer Reader Experience

- **Ephemeral Browser Wallet Bar:** Generates an in-memory WebCrypto ECDSA P-256 keypair, tracks starting (`$0.050`), remaining, and spent balances (`tabular-nums`), and provides **Top Up +$0.050** and **Reset Wallet** controls backed by the Durable Object SQLite ledger.
- **Single-Article Paywall (`exact` `$0.001`):** Renders *"Why Cities Are Turning Rail Yards Into Data Micro-Grids"* with the lead visible and remaining sections blurred behind a `$0.001` HTTP `402` unlock button; upon `200 OK`, unblurs the Worker-delivered full text and stamps an idempotent receipt badge.
- **Live Metered Intelligence Briefing (`upto` `$0.0005` / section SSE):** Streams market dispatch cards section by section over SSE with a live running meter and a **Stop Reading Early & Settle Only What Arrived** button that settles strictly delivered sections and releases unspent ceiling.
- **Collapsible Protocol & Ledger Inspector:** Houses `409 NONCE_ALREADY_SETTLED` replay-conflict tests, warm Durable Object vs. 80 ms external RPC facilitator benchmarks, raw signed HTTP header traces, and the live SQLite `PaymentLedger` table.

## Endpoints

- `GET /api/paid/article` (`exact` scheme, `1,000` atomic micro-units = `$0.001`)
- `GET /api/paid/stream?chunks=N&abortAfter=M&paceMs=P` (`upto` metered SSE scheme, `500` atomic micro-units per section, `$0.010` default ceiling)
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
