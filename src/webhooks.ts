import type { WebhookBatch } from "./types.js";

/**
 * Webhook signatures: `X-Encardata-Signature: t=<unix seconds>,v1=<hex>` with
 * `v1 = HMAC-SHA256(secret, "<t>.<raw body>")`. Uses Web Crypto, so it runs on
 * Node 18+, Deno, Bun, Cloudflare Workers and Vercel Edge.
 */

const HEADER = /^t=(\d+),v1=([0-9a-f]{64})$/;
const enc = new TextEncoder();

async function hmacHex(secret: string, message: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto (globalThis.crypto.subtle) is not available");
  const key = await subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await subtle.sign("HMAC", key, message as BufferSource));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytes(body: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof body === "string") return enc.encode(body);
  return body instanceof Uint8Array ? body : new Uint8Array(body);
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Build a signature header the way encardata.com does (handy in tests). */
export async function signWebhook(secret: string, body: string | Uint8Array | ArrayBuffer, timestamp?: number): Promise<string> {
  const t = String(timestamp ?? Math.floor(Date.now() / 1000));
  return `t=${t},v1=${await hmacHex(secret, concat(enc.encode(t + "."), bytes(body)))}`;
}

export interface VerifyOptions {
  /** Accepted clock difference in seconds (replay guard). Default 300. */
  tolerance?: number;
  /** Override "now" in unix seconds (tests). */
  now?: number;
}

/**
 * True when `header` is a valid, fresh signature of `body`. Pass the raw body
 * exactly as received (e.g. `await request.text()`), before JSON parsing.
 */
export async function verifySignature(
  secret: string,
  body: string | Uint8Array | ArrayBuffer,
  header: string | null | undefined,
  opts: VerifyOptions = {},
): Promise<boolean> {
  if (!header) return false;
  const m = HEADER.exec(header.trim());
  if (!m) return false;
  const now = opts.now ?? Date.now() / 1000;
  if (Math.abs(now - Number(m[1])) > (opts.tolerance ?? 300)) return false;
  const expected = await hmacHex(secret, concat(enc.encode(m[1] + "."), bytes(body)));
  return safeEqual(expected, m[2]);
}

export class SignatureError extends Error {
  constructor() {
    super("invalid X-Encardata-Signature");
    this.name = "SignatureError";
  }
}

/** Verify and decode a delivery. Throws {@link SignatureError} when invalid. */
export async function parseWebhook(
  secret: string,
  body: string | Uint8Array | ArrayBuffer,
  header: string | null | undefined,
  opts: VerifyOptions = {},
): Promise<WebhookBatch> {
  if (!(await verifySignature(secret, body, header, opts))) throw new SignatureError();
  const text = typeof body === "string" ? body : new TextDecoder().decode(bytes(body));
  return JSON.parse(text) as WebhookBatch;
}
