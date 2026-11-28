import crypto from 'node:crypto';

/**
 * Computes Shopify's base64 HMAC-SHA256 digest over raw request bytes.
 */
export function computeShopifyHmac(rawBodyBuffer, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(rawBodyBuffer)
    .digest('base64');
}

/**
 * Constant-time HMAC verification against a store's webhook signing secret.
 */
export function verifyShopifyHmac(rawBodyBuffer, hmacHeader, secret) {
  if (!secret || typeof hmacHeader !== 'string' || !hmacHeader.trim()) {
    return false;
  }
  const expected = Buffer.from(computeShopifyHmac(rawBodyBuffer, secret), 'utf8');
  const received = Buffer.from(hmacHeader.trim(), 'utf8');
  if (expected.length !== received.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, received);
}

