export const X402_VERSION: 2;
export const X402_NETWORK: string;
export const X402_ASSET: string;
export const X402_DECIMALS: number;
export const X402_PAY_TO: string;

export const DEFAULT_INITIAL_BALANCE: number;
export const EXACT_ARTICLE_PRICE: number;
export const UPTO_UNIT_PRICE: number;
export const UPTO_DEFAULT_MAX_AMOUNT: number;
export const UPTO_MAX_CHUNKS: number;

export const HEADER_PAYMENT_REQUIRED: "PAYMENT-REQUIRED";
export const HEADER_PAYMENT_SIGNATURE: "PAYMENT-SIGNATURE";
export const HEADER_PAYMENT_RESPONSE: "PAYMENT-RESPONSE";

export interface PublicEcJwk {
  crv: "P-256";
  kty: "EC";
  x: string;
  y: string;
}

export interface PaymentAuthorization {
  payer: string;
  payTo: string;
  resource: string;
  maxAmount: string;
  validBefore: number;
  nonce: string;
}

export interface PaymentSignaturePayload {
  x402Version: number;
  scheme: "exact" | "upto";
  network: string;
  asset: string;
  payload: {
    authorization: PaymentAuthorization;
    publicKeyJwk: PublicEcJwk;
    signature: string;
  };
}

export interface ParsedPaymentSignature {
  x402Version: number;
  scheme: "exact" | "upto";
  network: string;
  asset: string;
  authorization: PaymentAuthorization & { maxAmountInt: number };
  publicKeyJwk: PublicEcJwk;
  thumbprint: string;
  signature: string;
}

export interface VerifySignatureResult {
  valid: boolean;
  error?: string;
  parsed?: ParsedPaymentSignature;
}

export interface ExactChallenge {
  x402Version: number;
  error: string;
  resource: {
    url: string;
    pathname: string;
    description: string;
    mimeType: string;
  };
  accepts: Array<{
    scheme: "exact";
    network: string;
    amount: string;
    asset: string;
    payTo: string;
    maxTimeoutSeconds: number;
    extra: {
      facilitator: string;
      pricingModel: string;
      decimals: number;
      displayPrice: string;
    };
  }>;
}

export interface UptoChallenge {
  x402Version: number;
  error: string;
  resource: {
    url: string;
    pathname: string;
    description: string;
    mimeType: string;
  };
  accepts: Array<{
    scheme: "upto";
    network: string;
    maxAmountRequired: string;
    unitAmount: string;
    maxChunks: number;
    asset: string;
    payTo: string;
    maxTimeoutSeconds: number;
    extra: {
      facilitator: string;
      pricingModel: string;
      decimals: number;
      unitLabel: string;
      displayUnitPrice: string;
      displayMaxCeiling: string;
    };
  }>;
}

export function formatUsd(atomicUnits: number | string, fractionDigits?: number): string;
export function bytesToBase64(bytes: Uint8Array): string;
export function base64ToBytes(base64: string): Uint8Array;
export function bytesToBase64Url(bytes: Uint8Array): string;
export function base64UrlToBytes(base64url: string): Uint8Array;
export function encodeX402Header(payload: unknown): string;
export function decodeX402Header(
  headerValue: string | null | undefined
): Record<string, unknown> | null;
export function canonicalPublicJwk(jwk: unknown): PublicEcJwk | null;
export function computeJwkThumbprint(jwk: PublicEcJwk): Promise<string>;
export function generatePayerKeyPair(): Promise<{
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeyJwk: PublicEcJwk;
  thumbprint: string;
}>;
export function buildAuthorizationMessage(input: {
  scheme: string;
  network: string;
  asset: string;
  payer: string;
  payTo: string;
  resource: string;
  maxAmount: string;
  validBefore: number;
  nonce: string;
}): string;
export function signPaymentAuthorization(params: {
  privateKey: CryptoKey;
  publicKeyJwk: PublicEcJwk;
  scheme: "exact" | "upto";
  network?: string;
  asset?: string;
  payer: string;
  payTo?: string;
  resource: string;
  maxAmount: number | string;
  validBefore?: number;
  nonce: string;
}): Promise<PaymentSignaturePayload>;
export function verifyPaymentSignaturePayload(raw: unknown): Promise<VerifySignatureResult>;
export function buildExactChallenge(origin: string, errorCode?: string): ExactChallenge;
export function buildUptoChallenge(origin: string, errorCode?: string): UptoChallenge;
