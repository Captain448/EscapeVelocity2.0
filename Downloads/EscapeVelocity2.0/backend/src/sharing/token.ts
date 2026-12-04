import { randomBytes } from "node:crypto";

const SHARE_TOKEN_BYTES = 32; // 256 bits of entropy
const SHARE_TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * Generates a cryptographically random, URL-safe bearer share token.
 * Never uses Math.random().
 */
export function generateShareToken(): string {
  return randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
}

export function isValidShareTokenFormat(token: unknown): token is string {
  return typeof token === "string" && SHARE_TOKEN_REGEX.test(token);
}

export function buildShareUrl(token: string): string {
  const baseUrl = process.env.PUBLIC_APP_URL?.trim();
  if (!baseUrl) {
    return `/share/${token}`;
  }
  return `${baseUrl.replace(/\/+$/, "")}/share/${token}`;
}
