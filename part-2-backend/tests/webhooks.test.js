import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv } from '../src/config/env.js';
import { createApp } from '../src/index.js';
import { computeShopifyHmac } from '../src/webhooks/hmac.js';

function makeConfig(overrides = {}) {
  return loadEnv({
    PORT: '0',
    NODE_ENV: 'test',
    SHOPIFY_STORE_DOMAIN: 'mc-affine-assignment.myshopify.com',
    SHOPIFY_API_VERSION: '2026-10',
    SHOPIFY_ACCESS_TOKEN: 'shpat_test_token',
    SHOPIFY_WEBHOOK_SECRET: 'webhook_signing_secret_123',
    ...overrides,
  });
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('POST /api/webhooks/products-update verifies raw-body HMAC and enforces idempotency', async () => {
  const config = makeConfig();
  const app = createApp({ config });

  // Non-compact spacing verifies exact raw bytes are hashed rather than re-serialized JSON
  const rawPayload = JSON.stringify(
    {
      id: 88200123456,
      admin_graphql_api_id: 'gid://shopify/Product/88200123456',
      title: 'Ceramic Desk Mug',
      handle: 'ceramic-desk-mug',
      status: 'active',
      updated_at: '2026-11-28T11:30:00Z',
      variants: [{ id: 1001, price: '499.00' }],
    },
    null,
    2
  );
  const signature = computeShopifyHmac(Buffer.from(rawPayload, 'utf8'), config.shopifyWebhookSecret);
  const headers = {
    'Content-Type': 'application/json',
    'X-Shopify-Hmac-Sha256': signature,
    'X-Shopify-Webhook-Id': 'wh-delivery-001',
    'X-Shopify-Topic': 'products/update',
    'X-Shopify-Shop-Domain': 'mc-affine-assignment.myshopify.com',
    'X-Shopify-API-Version': '2026-10',
  };

  await withServer(app, async (baseUrl) => {
    // First delivery -> processed
    const res1 = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers,
      body: rawPayload,
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.status, 'processed');
    assert.equal(body1.event.webhookId, 'wh-delivery-001');
    assert.equal(body1.event.productId, 'gid://shopify/Product/88200123456');

    // Duplicate delivery -> duplicate_ignored
    const res2 = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers,
      body: rawPayload,
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.status, 'duplicate_ignored');

    // Events log contains only one entry
    const eventsRes = await fetch(`${baseUrl}/api/webhooks/events`);
    assert.equal(eventsRes.status, 200);
    const eventsBody = await eventsRes.json();
    assert.equal(eventsBody.data.length, 1);
    assert.equal(eventsBody.meta.processedCount, 1);
  });
});

test('POST /api/webhooks/products-update rejects missing, invalid, or body-tampered signatures', async () => {
  const config = makeConfig();
  const app = createApp({ config });
  const rawPayload = JSON.stringify({ id: 101, title: 'Original' });
  const validSig = computeShopifyHmac(Buffer.from(rawPayload, 'utf8'), config.shopifyWebhookSecret);

  await withServer(app, async (baseUrl) => {
    const missingRes = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawPayload,
    });
    assert.equal(missingRes.status, 401);
    assert.equal((await missingRes.json()).error.code, 'MISSING_WEBHOOK_SIGNATURE');

    const badSigRes = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': 'invalidsignaturebase64==',
      },
      body: rawPayload,
    });
    assert.equal(badSigRes.status, 401);
    assert.equal((await badSigRes.json()).error.code, 'INVALID_WEBHOOK_SIGNATURE');

    // Signed original body, sent with whitespace modification -> raw HMAC detects tampering
    const tamperedRes = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': validSig,
      },
      body: `${rawPayload} `,
    });
    assert.equal(tamperedRes.status, 401);
    assert.equal((await tamperedRes.json()).error.code, 'INVALID_WEBHOOK_SIGNATURE');
  });
});

test('POST /api/webhooks/products-update returns 503 when SHOPIFY_WEBHOOK_SECRET is missing', async () => {
  const config = makeConfig({ SHOPIFY_WEBHOOK_SECRET: '' });
  const app = createApp({ config });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': 'abc',
      },
      body: '{}',
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error.code, 'WEBHOOK_SECRET_NOT_CONFIGURED');
  });
});

