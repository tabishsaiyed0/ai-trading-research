/**
 * Strategy share-link encoding.
 *
 * Strategies are JSON-encoded, UTF-8 encoded, then base64url encoded so they
 * can safely live in a query parameter (?s=...).
 */

function bytesToBinary(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return binary;
}

export function encodeStrategyParam(strategy: unknown): string {
  const json = JSON.stringify(strategy);
  const bytes = new TextEncoder().encode(json);
  return btoa(bytesToBinary(bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeStrategyParam(param: string): unknown {
  try {
    const base64 = param.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}
