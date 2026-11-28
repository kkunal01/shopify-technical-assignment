import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv } from '../src/config/env.js';
import { createShopifyGraphQLClient } from '../src/shopify/graphqlClient.js';
import { createTokenProvider } from '../src/shopify/tokenProvider.js';
import { createApp } from '../src/index.js';

function makeConfig(overrides = {}) {
  return loadEnv({
    PORT: '0',
    NODE_ENV: 'test',
    SHOPIFY_STORE_DOMAIN: 'mc-affine-assignment.myshopify.com',
    SHOPIFY_API_VERSION: '2026-10',
    SHOPIFY_ACCESS_TOKEN: 'shpat_test_token',
    ...overrides,
  });
}

function sampleProductNode(overrides = {}) {
  return {
    id: 'gid://shopify/Product/101',
    legacyResourceId: '101',
    title: 'Ceramic Desk Mug',
    handle: 'ceramic-desk-mug',
    descriptionHtml: '<p>Stoneware mug</p>',
    vendor: 'MC Affine',
    productType: 'Drinkware',
    status: 'ACTIVE',
    tags: ['mug'],
    totalInventory: 12,
    createdAt: '2026-11-28T09:00:00Z',
    updatedAt: '2026-11-28T10:00:00Z',
    onlineStoreUrl: 'https://mc-affine-assignment.myshopify.com/products/ceramic-desk-mug',
    featuredMedia: {
      id: 'gid://shopify/MediaImage/501',
      preview: {
        image: {
          url: 'https://cdn.shopify.com/mug.jpg',
          altText: 'Ceramic mug',
          width: 800,
          height: 800,
        },
      },
    },
    priceRangeV2: {
      minVariantPrice: { amount: '499.00', currencyCode: 'USD' },
      maxVariantPrice: { amount: '499.00', currencyCode: 'USD' },
    },
    variants: {
      nodes: [
        {
          id: 'gid://shopify/ProductVariant/201',
          legacyResourceId: '201',
          title: 'Default Title',
          sku: 'MUG-01',
          price: '499.00',
          compareAtPrice: null,
          inventoryQuantity: 12,
          inventoryItem: {
            id: 'gid://shopify/InventoryItem/301',
            tracked: true,
            inventoryLevels: {
              nodes: [
                {
                  id: 'gid://shopify/InventoryLevel/401',
                  location: { id: 'gid://shopify/Location/901', name: 'Shop location' },
                  quantities: [
                    { name: 'available', quantity: 12 },
                    { name: 'on_hand', quantity: 12 },
                  ],
                },
              ],
            },
          },
        },
      ],
    },
    ...overrides,
  };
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

test('GET /health reports configuration readiness without exposing secrets', async () => {
  const config = makeConfig({ SHOPIFY_WEBHOOK_SECRET: 'super_secret' });
  const app = createApp({ config });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.storeDomain, 'mc-affine-assignment.myshopify.com');
    assert.equal(body.apiVersion, '2026-10');
    assert.equal(body.authMode, 'static_token');
    assert.equal(body.webhookSecretConfigured, true);
    assert.equal(JSON.stringify(body).includes('super_secret'), false);
    assert.equal(JSON.stringify(body).includes('shpat_test_token'), false);
  });
});

test('GET /api/products forwards cursor pagination, status filter, and normalizes variants/inventory', async () => {
  const captured = [];
  const mockFetch = async (_url, options) => {
    captured.push(JSON.parse(options.body));
    return new Response(
      JSON.stringify({
        data: {
          products: {
            pageInfo: {
              hasNextPage: true,
              hasPreviousPage: false,
              startCursor: 'cur_start',
              endCursor: 'cur_end',
            },
            edges: [{ cursor: 'cur_end', node: sampleProductNode() }],
          },
        },
        extensions: {
          cost: {
            throttleStatus: {
              maximumAvailable: 2000,
              currentlyAvailable: 1960,
              restoreRate: 100,
            },
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const config = makeConfig();
  const shopifyClient = createShopifyGraphQLClient(config, { fetchImpl: mockFetch });
  const app = createApp({ config, shopifyClient });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/products?limit=5&status=active&after=prev_cur`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0].variables, {
      first: 5,
      after: 'prev_cur',
      query: 'status:active',
    });

    assert.equal(body.pagination.hasNextPage, true);
    assert.equal(body.pagination.nextCursor, 'cur_end');
    assert.equal(body.data.length, 1);
    assert.equal(body.data[0].title, 'Ceramic Desk Mug');
    assert.equal(body.data[0].variants[0].inventoryLevels[0].available, 12);
  });
});

test('GET /api/products validates bad query params cleanly with 400', async () => {
  const config = makeConfig();
  const app = createApp({ config });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/products?status=INVALID&limit=200`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
  });
});

test('POST /api/products creates product, updates default variant SKU/price, and sets inventory', async () => {
  const operations = [];
  let fetchCount = 0;
  const mockFetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    operations.push(payload);
    fetchCount += 1;

    if (payload.query.includes('mutation CreateProduct')) {
      return new Response(
        JSON.stringify({
          data: {
            productCreate: {
              product: sampleProductNode({ id: 'gid://shopify/Product/777', title: 'Test Lamp' }),
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (payload.query.includes('mutation UpdateProductVariants')) {
      return new Response(
        JSON.stringify({
          data: {
            productVariantsBulkUpdate: {
              product: { id: 'gid://shopify/Product/777' },
              productVariants: [
                {
                  id: 'gid://shopify/ProductVariant/201',
                  sku: 'LAMP-01',
                  price: '45.00',
                  compareAtPrice: null,
                  inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true },
                },
              ],
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (payload.query.includes('query GetLocations')) {
      return new Response(
        JSON.stringify({
          data: {
            locations: {
              nodes: [{ id: 'gid://shopify/Location/901', name: 'Shop location', isActive: true }],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (payload.query.includes('mutation SetInventoryQuantities')) {
      assert.match(payload.query, /@idempotent\(key:\s*"[a-f0-9-]+"/);
      return new Response(
        JSON.stringify({
          data: {
            inventorySetQuantities: {
              inventoryAdjustmentGroup: {
                createdAt: '2026-11-28T11:00:00Z',
                reason: 'correction',
                changes: [{ name: 'available', delta: 13, quantityAfterChange: 25 }],
              },
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (payload.query.includes('query GetProductById')) {
      return new Response(
        JSON.stringify({
          data: {
            product: sampleProductNode({
              id: 'gid://shopify/Product/777',
              title: 'Test Lamp',
              totalInventory: 25,
            }),
          },
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected GraphQL query #${fetchCount}: ${payload.query}`);
  };

  const config = makeConfig();
  const app = createApp({
    config,
    shopifyClient: createShopifyGraphQLClient(config, { fetchImpl: mockFetch }),
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Test Lamp',
        status: 'ACTIVE',
        price: 45,
        sku: 'LAMP-01',
        quantity: 25,
      }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.data.title, 'Test Lamp');
    assert.equal(body.data.totalInventory, 25);
    assert.equal(operations.some((op) => op.query.includes('@idempotent')), true);
  });
});

test('PUT /api/products/:id updates product details, variant price, and inventorySetQuantities', async () => {
  const capturedInvVariables = [];
  const mockFetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (payload.query.includes('query GetProductById')) {
      return new Response(JSON.stringify({ data: { product: sampleProductNode() } }), { status: 200 });
    }
    if (payload.query.includes('mutation UpdateProduct(')) {
      return new Response(
        JSON.stringify({
          data: {
            productUpdate: {
              product: { id: 'gid://shopify/Product/101', title: 'Updated Mug', status: 'ACTIVE' },
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (payload.query.includes('mutation UpdateProductVariants')) {
      return new Response(
        JSON.stringify({
          data: {
            productVariantsBulkUpdate: {
              product: { id: 'gid://shopify/Product/101' },
              productVariants: [],
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (payload.query.includes('mutation SetInventoryQuantities')) {
      capturedInvVariables.push(payload.variables);
      return new Response(
        JSON.stringify({
          data: {
            inventorySetQuantities: {
              inventoryAdjustmentGroup: {
                createdAt: '2026-11-28T11:05:00Z',
                reason: 'correction',
                changes: [{ name: 'available', delta: 8, quantityAfterChange: 20 }],
              },
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected GraphQL query: ${payload.query}`);
  };

  const config = makeConfig();
  const app = createApp({
    config,
    shopifyClient: createShopifyGraphQLClient(config, { fetchImpl: mockFetch }),
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/products/101`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Updated Mug',
        price: '549.00',
        quantity: 20,
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(capturedInvVariables.length, 1);
    assert.deepEqual(capturedInvVariables[0].input.quantities[0], {
      inventoryItemId: 'gid://shopify/InventoryItem/301',
      locationId: 'gid://shopify/Location/901',
      quantity: 20,
      changeFromQuantity: 12,
    });
  });
});

test('PUT /api/products/:id returns 404 when Shopify product is missing', async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ data: { product: null } }), { status: 200 });

  const config = makeConfig();
  const app = createApp({
    config,
    shopifyClient: createShopifyGraphQLClient(config, { fetchImpl: mockFetch }),
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/products/999999`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Does Not Exist' }),
    });
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error.code, 'PRODUCT_NOT_FOUND');
  });
});

test('GraphQL client retries HTTP 429 and GraphQL THROTTLED errors with backoff', async () => {
  let calls = 0;
  const sleeps = [];
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response('Rate limited', {
        status: 429,
        headers: { 'Retry-After': '0.1' },
      });
    }
    if (calls === 2) {
      return new Response(
        JSON.stringify({
          errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        data: { shop: { name: 'mc-affine-assignment' } },
        extensions: { cost: { throttleStatus: { currentlyAvailable: 1990 } } },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const client = createShopifyGraphQLClient(makeConfig(), {
    fetchImpl: mockFetch,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
    baseDelayMs: 10,
    randomFn: () => 0,
  });

  const result = await client.request('query { shop { name } }', {}, 'shopCheck');
  assert.equal(calls, 3);
  assert.equal(sleeps.length, 2);
  assert.equal(result.data.shop.name, 'mc-affine-assignment');
});

test('TokenProvider exchanges and caches Dev Dashboard client_credentials tokens', async () => {
  let tokenRequests = 0;
  let clock = 1_000_000;
  const mockFetch = async () => {
    tokenRequests += 1;
    return new Response(
      JSON.stringify({
        access_token: `shpat_dynamic_${tokenRequests}`,
        expires_in: 3600,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const config = makeConfig({
    SHOPIFY_ACCESS_TOKEN: '',
    SHOPIFY_CLIENT_ID: 'client_123',
    SHOPIFY_CLIENT_SECRET: 'secret_456',
  });
  const provider = createTokenProvider(config, { fetchImpl: mockFetch, now: () => clock });

  const t1 = await provider.getToken();
  const t2 = await provider.getToken();
  assert.equal(t1, 'shpat_dynamic_1');
  assert.equal(t2, 'shpat_dynamic_1');
  assert.equal(tokenRequests, 1);

  clock += 3550 * 1000;
  const t3 = await provider.getToken();
  assert.equal(t3, 'shpat_dynamic_2');
  assert.equal(tokenRequests, 2);
});
