const encoder = new TextEncoder();
// Workers' free plan caps CPU time, so keep PBKDF2 cheap enough to finish.
// Hashes store their iteration count, so older 100k hashes keep verifying.
const ITERATIONS = 20000;
const LEGACY_ITERATIONS = 100000;

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function b64urlEncode(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(text) {
  const base64 = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomHex(bytes = 16) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function hashPassword(password, salt = randomHex(16), iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(String(password)), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(salt), iterations, hash: "SHA-256" },
    key,
    256
  );
  return `${salt}:${iterations}:${toHex(bits)}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored.includes(":")) return false;
  const parts = stored.split(":");
  const legacy = parts.length === 2;
  const salt = parts[0];
  const iterations = legacy ? LEGACY_ITERATIONS : Number(parts[1]);
  const expected = legacy ? parts[1] : parts[2];
  if (!salt || !expected || !Number.isFinite(iterations) || iterations <= 0) return false;
  const actual = (await hashPassword(password, salt, iterations)).split(":")[2];
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
}

export async function signToken(userId, secret, ttlMs = 30 * 86400000) {
  const payload = b64urlEncode(
    encoder.encode(
      JSON.stringify({ sub: userId, exp: Date.now() + ttlMs, iat: Date.now() })
    )
  );
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(payload));
  return `${payload}.${b64urlEncode(signature)}`;
}

export async function verifyToken(token, secret) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  try {
    const expected = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(payload));
    const actual = b64urlDecode(signature);
    if (actual.length !== expected.byteLength) return null;
    let diff = 0;
    const view = new Uint8Array(expected);
    for (let i = 0; i < view.length; i += 1) diff |= view[i] ^ actual[i];
    if (diff !== 0) return null;
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    if (!data.sub || (data.exp && data.exp < Date.now())) return null;
    return String(data.sub);
  } catch {
    return null;
  }
}