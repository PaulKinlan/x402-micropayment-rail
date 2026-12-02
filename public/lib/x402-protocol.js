export const X402_VERSION = 2;
export const X402_NETWORK = "x402:do-sqlite-lab";
export const X402_ASSET = "USDC-TEST";
export const X402_DECIMALS = 6;
export const X402_PAY_TO = "merchant:aifocus-x402-rail";

export const DEFAULT_INITIAL_BALANCE = 50000;
export const EXACT_ARTICLE_PRICE = 1000;
export const UPTO_UNIT_PRICE = 500;
export const UPTO_DEFAULT_MAX_AMOUNT = 10000;
export const UPTO_MAX_CHUNKS = 20;

export const HEADER_PAYMENT_REQUIRED = "PAYMENT-REQUIRED";
export const HEADER_PAYMENT_SIGNATURE = "PAYMENT-SIGNATURE";
export const HEADER_PAYMENT_RESPONSE = "PAYMENT-RESPONSE";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

/**
 * @param {number | string} atomicUnits
 * @param {number} [fractionDigits]
 * @returns {string}
 */
export function formatUsd(atomicUnits, fractionDigits = 6) {
  const n = typeof atomicUnits === "string" ? Number(atomicUnits) : atomicUnits;
  if (!Number.isFinite(n)) return "$0.000000";
  const sign = n < 0 ? "-" : "";
  const dollars = Math.abs(n) / 10 ** X402_DECIMALS;
  return `${sign}$${dollars.toFixed(fractionDigits)}`;
}

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * @param {string} base64
 * @returns {Uint8Array}
 */
export function base64ToBytes(base64) {
  const normalized = base64.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * @param {string} base64url
 * @returns {Uint8Array}
 */
export function base64UrlToBytes(base64url) {
  return base64ToBytes(base64url);
}

/**
 * @param {unknown} payload
 * @returns {string}
 */
export function encodeX402Header(payload) {
  const json = JSON.stringify(payload);
  return bytesToBase64(TEXT_ENCODER.encode(json));
}

/**
 * @param {string | null | undefined} headerValue
 * @returns {Record<string, unknown> | null}
 */
export function decodeX402Header(headerValue) {
  if (!headerValue || typeof headerValue !== "string") return null;
  try {
    const bytes = base64ToBytes(headerValue.trim());
    const parsed = JSON.parse(TEXT_DECODER.decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return /** @type {Record<string, unknown>} */ (parsed);
  } catch {
    return null;
  }
}

/**
 * @param {unknown} jwk
 * @returns {{ crv: "P-256"; kty: "EC"; x: string; y: string } | null}
 */
export function canonicalPublicJwk(jwk) {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) return null;
  const obj = /** @type {Record<string, unknown>} */ (jwk);
  if (
    obj.kty !== "EC" ||
    obj.crv !== "P-256" ||
    typeof obj.x !== "string" ||
    typeof obj.y !== "string" ||
    obj.x.length < 32 ||
    obj.y.length < 32 ||
    obj.x.length > 128 ||
    obj.y.length > 128
  ) {
    return null;
  }
  return {
    crv: "P-256",
    kty: "EC",
    x: obj.x,
    y: obj.y,
  };
}

/**
 * Computes RFC 7638 SHA-256 JWK thumbprint for a P-256 public key.
 * @param {{ crv: "P-256"; kty: "EC"; x: string; y: string }} jwk
 * @returns {Promise<string>}
 */
export async function computeJwkThumbprint(jwk) {
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  const digest = await crypto.subtle.digest("SHA-256", TEXT_ENCODER.encode(canonical));
  return bytesToBase64Url(new Uint8Array(digest));
}

/**
 * @returns {Promise<{
 *   privateKey: CryptoKey;
 *   publicKey: CryptoKey;
 *   publicKeyJwk: { crv: "P-256"; kty: "EC"; x: string; y: string };
 *   thumbprint: string;
 * }>}
 */
export async function generatePayerKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const publicKeyJwk = canonicalPublicJwk(exported);
  if (!publicKeyJwk) {
    throw new Error("Failed to export canonical P-256 public JWK");
  }
  const thumbprint = await computeJwkThumbprint(publicKeyJwk);
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicKeyJwk,
    thumbprint,
  };
}

/**
 * @param {{
 *   scheme: string;
 *   network: string;
 *   asset: string;
 *   payer: string;
 *   payTo: string;
 *   resource: string;
 *   maxAmount: string;
 *   validBefore: number;
 *   nonce: string;
 * }} input
 * @returns {string}
 */
export function buildAuthorizationMessage(input) {
  return [
    "x402-v2-authorization",
    `scheme:${input.scheme}`,
    `network:${input.network}`,
    `asset:${input.asset}`,
    `payer:${input.payer}`,
    `payTo:${input.payTo}`,
    `resource:${input.resource}`,
    `maxAmount:${input.maxAmount}`,
    `validBefore:${String(input.validBefore)}`,
    `nonce:${input.nonce}`,
  ].join("\n");
}

/**
 * @param {{
 *   privateKey: CryptoKey;
 *   publicKeyJwk: { crv: "P-256"; kty: "EC"; x: string; y: string };
 *   scheme: "exact" | "upto";
 *   network?: string;
 *   asset?: string;
 *   payer: string;
 *   payTo?: string;
 *   resource: string;
 *   maxAmount: number | string;
 *   validBefore?: number;
 *   nonce: string;
 * }} params
 */
export async function signPaymentAuthorization(params) {
  const network = params.network || X402_NETWORK;
  const asset = params.asset || X402_ASSET;
  const payTo = params.payTo || X402_PAY_TO;
  const maxAmount = String(params.maxAmount);
  const validBefore =
    typeof params.validBefore === "number"
      ? Math.floor(params.validBefore)
      : Math.floor(Date.now() / 1000) + 120;

  const authorization = {
    payer: params.payer,
    payTo,
    resource: params.resource,
    maxAmount,
    validBefore,
    nonce: params.nonce,
  };

  const message = buildAuthorizationMessage({
    scheme: params.scheme,
    network,
    asset,
    ...authorization,
  });

  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    params.privateKey,
    TEXT_ENCODER.encode(message)
  );

  return {
    x402Version: X402_VERSION,
    scheme: params.scheme,
    network,
    asset,
    payload: {
      authorization,
      publicKeyJwk: params.publicKeyJwk,
      signature: bytesToBase64Url(new Uint8Array(sigBuf)),
    },
  };
}

/**
 * @param {unknown} raw
 * @returns {Promise<{
 *   valid: boolean;
 *   error?: string;
 *   parsed?: {
 *     x402Version: number;
 *     scheme: "exact" | "upto";
 *     network: string;
 *     asset: string;
 *     authorization: {
 *       payer: string;
 *       payTo: string;
 *       resource: string;
 *       maxAmount: string;
 *       maxAmountInt: number;
 *       validBefore: number;
 *       nonce: string;
 *     };
 *     publicKeyJwk: { crv: "P-256"; kty: "EC"; x: string; y: string };
 *     thumbprint: string;
 *     signature: string;
 *   };
 * }>}
 */
export async function verifyPaymentSignaturePayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "PAYMENT_SIGNATURE_MALFORMED" };
  }
  const obj = /** @type {Record<string, unknown>} */ (raw);
  if (obj.x402Version !== X402_VERSION) {
    return { valid: false, error: "UNSUPPORTED_X402_VERSION" };
  }
  const scheme = obj.scheme;
  if (scheme !== "exact" && scheme !== "upto") {
    return { valid: false, error: "UNSUPPORTED_SCHEME" };
  }
  if (typeof obj.network !== "string" || typeof obj.asset !== "string") {
    return { valid: false, error: "MISSING_NETWORK_OR_ASSET" };
  }
  const payload = obj.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, error: "MISSING_PAYLOAD" };
  }
  const payloadObj = /** @type {Record<string, unknown>} */ (payload);
  const authRaw = payloadObj.authorization;
  if (!authRaw || typeof authRaw !== "object" || Array.isArray(authRaw)) {
    return { valid: false, error: "MISSING_AUTHORIZATION" };
  }
  const auth = /** @type {Record<string, unknown>} */ (authRaw);
  const payer = typeof auth.payer === "string" ? auth.payer.trim() : "";
  const payTo = typeof auth.payTo === "string" ? auth.payTo.trim() : "";
  const resource = typeof auth.resource === "string" ? auth.resource.trim() : "";
  const maxAmountStr =
    typeof auth.maxAmount === "string" || typeof auth.maxAmount === "number"
      ? String(auth.maxAmount).trim()
      : "";
  const validBefore = typeof auth.validBefore === "number" ? auth.validBefore : NaN;
  const nonce = typeof auth.nonce === "string" ? auth.nonce.trim() : "";
  const signature = typeof payloadObj.signature === "string" ? payloadObj.signature.trim() : "";

  if (!payer || !payTo || !resource || !nonce || !signature || !Number.isFinite(validBefore)) {
    return { valid: false, error: "INCOMPLETE_AUTHORIZATION_FIELDS" };
  }
  if (!/^\d+$/.test(maxAmountStr)) {
    return { valid: false, error: "INVALID_MAX_AMOUNT" };
  }
  const maxAmountInt = Number(maxAmountStr);
  if (!Number.isSafeInteger(maxAmountInt) || maxAmountInt < 0) {
    return { valid: false, error: "INVALID_MAX_AMOUNT" };
  }

  const publicKeyJwk = canonicalPublicJwk(payloadObj.publicKeyJwk);
  if (!publicKeyJwk) {
    return { valid: false, error: "INVALID_PUBLIC_KEY_JWK" };
  }

  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "jwk",
      publicKeyJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
  } catch {
    return { valid: false, error: "INVALID_PUBLIC_KEY_IMPORT" };
  }

  let sigBytes;
  try {
    sigBytes = base64UrlToBytes(signature);
  } catch {
    return { valid: false, error: "INVALID_SIGNATURE_ENCODING" };
  }

  const message = buildAuthorizationMessage({
    scheme,
    network: obj.network,
    asset: obj.asset,
    payer,
    payTo,
    resource,
    maxAmount: maxAmountStr,
    validBefore: Math.floor(validBefore),
    nonce,
  });

  const sigBuffer = new Uint8Array(sigBytes.byteLength);
  sigBuffer.set(sigBytes);

  let verified = false;
  try {
    verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      cryptoKey,
      sigBuffer,
      TEXT_ENCODER.encode(message)
    );
  } catch {
    verified = false;
  }

  if (!verified) {
    return { valid: false, error: "INVALID_ECDSA_SIGNATURE" };
  }

  const thumbprint = await computeJwkThumbprint(publicKeyJwk);
  return {
    valid: true,
    parsed: {
      x402Version: X402_VERSION,
      scheme,
      network: obj.network,
      asset: obj.asset,
      authorization: {
        payer,
        payTo,
        resource,
        maxAmount: maxAmountStr,
        maxAmountInt,
        validBefore: Math.floor(validBefore),
        nonce,
      },
      publicKeyJwk,
      thumbprint,
      signature,
    },
  };
}

/**
 * @param {string} origin
 * @param {string} [errorCode]
 */
export function buildExactChallenge(origin, errorCode = "PAYMENT_REQUIRED") {
  return {
    x402Version: X402_VERSION,
    error: errorCode,
    resource: {
      url: `${origin}/api/paid/article`,
      pathname: "/api/paid/article",
      description: "Paid metered technical brief (exact scheme, single-shot)",
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: X402_NETWORK,
        amount: String(EXACT_ARTICLE_PRICE),
        asset: X402_ASSET,
        payTo: X402_PAY_TO,
        maxTimeoutSeconds: 120,
        extra: {
          facilitator: "/facilitator",
          pricingModel: "single-shot",
          decimals: X402_DECIMALS,
          displayPrice: formatUsd(EXACT_ARTICLE_PRICE, 3),
        },
      },
    ],
  };
}

/**
 * @param {string} origin
 * @param {string} [errorCode]
 */
export function buildUptoChallenge(origin, errorCode = "PAYMENT_REQUIRED") {
  return {
    x402Version: X402_VERSION,
    error: errorCode,
    resource: {
      url: `${origin}/api/paid/stream`,
      pathname: "/api/paid/stream",
      description: "Metered SSE token stream (upto scheme, settle delivered units only)",
      mimeType: "text/event-stream",
    },
    accepts: [
      {
        scheme: "upto",
        network: X402_NETWORK,
        maxAmountRequired: String(UPTO_DEFAULT_MAX_AMOUNT),
        unitAmount: String(UPTO_UNIT_PRICE),
        maxChunks: UPTO_MAX_CHUNKS,
        asset: X402_ASSET,
        payTo: X402_PAY_TO,
        maxTimeoutSeconds: 120,
        extra: {
          facilitator: "/facilitator",
          pricingModel: "metered-sse",
          decimals: X402_DECIMALS,
          unitLabel: "chunk",
          displayUnitPrice: formatUsd(UPTO_UNIT_PRICE, 4),
          displayMaxCeiling: formatUsd(UPTO_DEFAULT_MAX_AMOUNT, 3),
        },
      },
    ],
  };
}
