import crypto from 'node:crypto';

/**
 * Computes Shopify's base64 HMAC-SHA256 signature over raw request bytes.
 */
export function computeShopifyHmac(rawBodyBuffer, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(rawBodyBuffer)
    .digest('base64');
}

/**
 * Constant-time check comparing X-Shopify-Hmac-Sha256 header against expected digest.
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

