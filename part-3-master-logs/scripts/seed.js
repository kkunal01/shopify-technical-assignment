import crypto from 'node:crypto';
import { loadEnv } from '../src/config/env.js';
import { createDatabase } from '../src/db/database.js';
import { computeShopifyHmac } from '../src/utils/hmac.js';
import { ingestShopifyWebhook } from '../src/routes/webhooks.js';

const DEMO_STORES = [
  {
    shopDomain: 'mc-affine-assignment.myshopify.com',
    displayName: 'MC Affine Assignment (Primary Dev)',
    environment: 'development',
    apiVersion: '2026-10',
    webhookSecret: 'demo_secret_mc_affine_dev_2026',
    scopes: 'read_products,write_products,read_inventory,write_inventory,read_orders',
  },
  {
    shopDomain: 'nordic-roast-demo.myshopify.com',
    displayName: 'Nordic Roast Flagship',
    environment: 'production',
    apiVersion: '2026-10',
    webhookSecret: 'demo_secret_nordic_roast_prod_2026',
    scopes: 'read_products,read_inventory,read_orders',
  },
];

function upsertStore(db, store) {
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM stores WHERE shop_domain = ?').get(store.shopDomain);
  if (existing) {
    return existing.id;
  }
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO stores (id, shop_domain, display_name, environment, api_version, webhook_secret, scopes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  ).run(
    id,
    store.shopDomain,
    store.displayName,
    store.environment,
    store.apiVersion,
    store.webhookSecret,
    store.scopes,
    now,
    now
  );
  return id;
}

/**
 * Seeds realistic multi-store HMAC-signed Shopify events into SQLite idempotently.
 */
export function seedSampleEvents(db) {
  for (const store of DEMO_STORES) {
    upsertStore(db, store);
  }

  const events = [
    {
      shopDomain: 'mc-affine-assignment.myshopify.com',
      secret: DEMO_STORES[0].webhookSecret,
      webhookId: 'seed-mc-prod-create-001',
      topic: 'products/create',
      triggeredAt: '2026-11-28T05:10:00Z',
      payload: {
        id: 882001001,
        admin_graphql_api_id: 'gid://shopify/Product/882001001',
        title: 'Ceramic Desk Mug',
        handle: 'ceramic-desk-mug',
        status: 'draft',
        vendor: 'MC Affine',
        product_type: 'Drinkware',
        tags: 'desk, ceramic',
        created_at: '2026-11-28T05:10:00Z',
        updated_at: '2026-11-28T05:10:00Z',
        variants: [
          {
            id: 4657401001,
            title: 'Default Title',
            sku: 'CC-MUG-350',
            price: '449.00',
            compare_at_price: null,
            inventory_quantity: 15,
          },
        ],
      },
    },
    {
      shopDomain: 'mc-affine-assignment.myshopify.com',
      secret: DEMO_STORES[0].webhookSecret,
      webhookId: 'seed-mc-prod-update-002',
      topic: 'products/update',
      triggeredAt: '2026-11-28T06:25:00Z',
      payload: {
        id: 882001001,
        admin_graphql_api_id: 'gid://shopify/Product/882001001',
        title: 'Ceramic Desk Mug',
        handle: 'ceramic-desk-mug',
        status: 'active',
        vendor: 'MC Affine',
        product_type: 'Drinkware',
        tags: 'desk, ceramic, bestseller',
        created_at: '2026-11-28T05:10:00Z',
        updated_at: '2026-11-28T06:25:00Z',
        variants: [
          {
            id: 4657401001,
            title: 'Default Title',
            sku: 'CC-MUG-350',
            price: '499.00',
            compare_at_price: '599.00',
            inventory_quantity: 10,
          },
        ],
      },
    },
    {
      shopDomain: 'mc-affine-assignment.myshopify.com',
      secret: DEMO_STORES[0].webhookSecret,
      webhookId: 'seed-mc-inv-003',
      topic: 'inventory_levels/update',
      triggeredAt: '2026-11-28T07:40:00Z',
      payload: {
        inventory_item_id: 48675481092275,
        location_id: 86455845043,
        available: 15,
        updated_at: '2026-11-28T07:40:00Z',
      },
    },
    {
      shopDomain: 'mc-affine-assignment.myshopify.com',
      secret: DEMO_STORES[0].webhookSecret,
      webhookId: 'seed-mc-inv-004',
      topic: 'inventory_levels/update',
      triggeredAt: '2026-11-28T09:15:00Z',
      extraHeaders: {
        'x-middleware-actor': 'Part-2 API Service (PUT /api/products)',
      },
      payload: {
        inventory_item_id: 48675481092275,
        location_id: 86455845043,
        available: 27,
        updated_at: '2026-11-28T09:15:00Z',
      },
    },
    {
      shopDomain: 'nordic-roast-demo.myshopify.com',
      secret: DEMO_STORES[1].webhookSecret,
      webhookId: 'seed-nr-order-005',
      topic: 'orders/create',
      triggeredAt: '2026-11-28T09:45:00Z',
      payload: {
        id: 59002011,
        admin_graphql_api_id: 'gid://shopify/Order/59002011',
        name: '#NR-1042',
        source_name: 'web',
        financial_status: 'paid',
        fulfillment_status: null,
        total_price: '1299.00',
        currency: 'INR',
        created_at: '2026-11-28T09:45:00Z',
        updated_at: '2026-11-28T09:45:00Z',
        customer: {
          id: 910401,
          first_name: 'Aarav',
          last_name: 'Mehta',
          email: 'aarav.example@domain.com',
        },
        line_items: [
          { id: 1, title: 'Insulated Steel Bottle', quantity: 1 },
        ],
      },
    },
    {
      shopDomain: 'nordic-roast-demo.myshopify.com',
      secret: DEMO_STORES[1].webhookSecret,
      webhookId: 'seed-nr-order-006',
      topic: 'orders/create',
      triggeredAt: '2026-11-28T10:30:00Z',
      payload: {
        id: 59002012,
        admin_graphql_api_id: 'gid://shopify/Order/59002012',
        name: '#NR-1043',
        source_name: 'shopify_draft_order',
        user_id: 77412,
        financial_status: 'pending',
        fulfillment_status: null,
        total_price: '2499.00',
        currency: 'INR',
        created_at: '2026-11-28T10:30:00Z',
        updated_at: '2026-11-28T10:30:00Z',
        line_items: [
          { id: 2, title: 'Merino Wool Beanie', quantity: 2 },
        ],
      },
    },
  ];

  const results = [];
  for (const ev of events) {
    const rawBuffer = Buffer.from(JSON.stringify(ev.payload), 'utf8');
    const hmac = computeShopifyHmac(rawBuffer, ev.secret);
    const res = ingestShopifyWebhook({
      db,
      rawBodyBuffer: rawBuffer,
      headers: {
        'x-shopify-shop-domain': ev.shopDomain,
        'x-shopify-hmac-sha256': hmac,
        'x-shopify-topic': ev.topic,
        'x-shopify-webhook-id': ev.webhookId,
        'x-shopify-api-version': '2026-10',
        'x-shopify-triggered-at': ev.triggeredAt,
        ...(ev.extraHeaders || {}),
      },
    });
    results.push(res);
  }
  return results;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed.js')) {
  const config = loadEnv();
  const db = createDatabase(config.dbPath);
  const res = seedSampleEvents(db);
  console.log('Seed completed:', res.map((r) => `${r.topic}:${r.status}(diffs=${r.diffCount ?? 0})`).join(', '));
}

