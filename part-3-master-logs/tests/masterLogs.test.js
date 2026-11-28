import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv } from '../src/config/env.js';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/index.js';
import { computeShopifyHmac } from '../src/utils/hmac.js';
import { UNKNOWN_ACTOR_LABEL } from '../src/services/actorResolver.js';
import { seedSampleEvents } from '../scripts/seed.js';

function createTestServerContext() {
  const config = loadEnv({ PORT: '0', NODE_ENV: 'test', DB_PATH: ':memory:' });
  const db = createDatabase(':memory:');
  return createApp({ config, db });
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('POST /api/stores/connect onboards multiple stores and masks webhook secrets on GET', async () => {
  const { app } = createTestServerContext();

  await withServer(app, async (baseUrl) => {
    const res1 = await fetch(`${baseUrl}/api/stores/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopDomain: 'store-alpha.myshopify.com',
        displayName: 'Store Alpha',
        environment: 'production',
        webhookSecret: 'secret_alpha_1234',
      }),
    });
    assert.equal(res1.status, 201);
    const body1 = await res1.json();
    assert.equal(body1.data.shopDomain, 'store-alpha.myshopify.com');
    assert.equal(body1.data.secretConfigured, true);
    assert.equal(JSON.stringify(body1).includes('secret_alpha_1234'), false);

    const listRes = await fetch(`${baseUrl}/api/stores`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.length, 1);
    assert.equal(JSON.stringify(listBody).includes('secret_alpha_1234'), false);
  });
});

test('POST /api/webhooks/shopify verifies per-store HMAC, computes snapshot diffs, and attributes actors honestly', async () => {
  const { app } = createTestServerContext();
  const secret = 'store_beta_secret_9876';

  await withServer(app, async (baseUrl) => {
    await fetch(`${baseUrl}/api/stores/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopDomain: 'store-beta.myshopify.com',
        displayName: 'Store Beta',
        webhookSecret: secret,
      }),
    });

    const payloadV1 = JSON.stringify({
      id: 5001,
      admin_graphql_api_id: 'gid://shopify/Product/5001',
      title: 'Espresso Tumbler',
      status: 'draft',
      vendor: 'Beta',
      updated_at: '2026-11-28T08:00:00Z',
      variants: [{ id: 11, sku: 'TUM-01', price: '29.00', inventory_quantity: 5 }],
    });
    const sigV1 = computeShopifyHmac(Buffer.from(payloadV1, 'utf8'), secret);

    const r1 = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-beta.myshopify.com',
        'X-Shopify-Hmac-Sha256': sigV1,
        'X-Shopify-Topic': 'products/create',
        'X-Shopify-Webhook-Id': 'wh-beta-1',
      },
      body: payloadV1,
    });
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(b1.status, 'recorded');
    assert.equal(b1.diffStatus, 'initial_snapshot');
    assert.equal(b1.actorName, UNKNOWN_ACTOR_LABEL);
    assert.match(b1.occurredAtIst, /IST$/);

    // Invalid HMAC rejected
    const badHmacRes = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-beta.myshopify.com',
        'X-Shopify-Hmac-Sha256': 'bad_sig',
        'X-Shopify-Topic': 'products/update',
      },
      body: payloadV1,
    });
    assert.equal(badHmacRes.status, 401);

    // Duplicate delivery ignored cleanly
    const dupRes = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-beta.myshopify.com',
        'X-Shopify-Hmac-Sha256': sigV1,
        'X-Shopify-Topic': 'products/create',
        'X-Shopify-Webhook-Id': 'wh-beta-1',
      },
      body: payloadV1,
    });
    assert.equal(dupRes.status, 200);
    assert.equal((await dupRes.json()).status, 'duplicate_ignored');

    // Second update computes exact before/after field diffs
    const payloadV2 = JSON.stringify({
      id: 5001,
      admin_graphql_api_id: 'gid://shopify/Product/5001',
      title: 'Espresso Tumbler Pro',
      status: 'active',
      vendor: 'Beta',
      updated_at: '2026-11-28T08:15:00Z',
      variants: [{ id: 11, sku: 'TUM-01', price: '34.00', inventory_quantity: 5 }],
    });
    const sigV2 = computeShopifyHmac(Buffer.from(payloadV2, 'utf8'), secret);

    const r2 = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-beta.myshopify.com',
        'X-Shopify-Hmac-Sha256': sigV2,
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Webhook-Id': 'wh-beta-2',
      },
      body: payloadV2,
    });
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(b2.diffStatus, 'computed');
    assert.equal(b2.diffCount, 3);

    const detailRes = await fetch(`${baseUrl}/api/activities/${b2.activityId}`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    const fieldsChanged = detail.data.diffs.map((d) => d.field);
    assert.deepEqual(fieldsChanged, ['status', 'title', 'variants.TUM-01.price']);
  });
});

test('Seeded multi-store data filters cleanly across stores, categories, actors, and redacts PII', async () => {
  const { app, db } = createTestServerContext();
  seedSampleEvents(db);
  // Confirm idempotent re-run creates duplicates ignored
  const secondRun = seedSampleEvents(db);
  assert.equal(secondRun.every((r) => r.status === 'duplicate_ignored'), true);

  await withServer(app, async (baseUrl) => {
    const sumRes = await fetch(`${baseUrl}/api/activities/summary`);
    assert.equal(sumRes.status, 200);
    const summary = await sumRes.json();
    assert.equal(summary.data.totalEvents, 6);
    assert.equal(summary.data.connectedStores, 2);
    assert.equal(summary.data.unknownActorEvents, 3);
    assert.equal(summary.data.diffComputedEvents, 2);

    const invRes = await fetch(`${baseUrl}/api/activities?category=inventory`);
    assert.equal(invRes.status, 200);
    const invBody = await invRes.json();
    assert.equal(invBody.data.length, 2);
    assert.equal(invBody.data[0].diffs[0].field, 'available');
    assert.equal(invBody.data[0].diffs[0].before, 15);
    assert.equal(invBody.data[0].diffs[0].after, 27);

    // Check customer PII is redacted in rawPayload
    const ordRes = await fetch(`${baseUrl}/api/activities?category=orders&actorType=customer`);
    const ordList = await ordRes.json();
    assert.equal(ordList.data.length, 1);
    const ordDetailRes = await fetch(`${baseUrl}/api/activities/${ordList.data[0].id}`);
    const ordDetail = await ordDetailRes.json();
    assert.equal(ordDetail.data.rawPayload.customer.email, '[REDACTED_EMAIL]');
  });
});

