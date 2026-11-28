# Part 2 — Shopify Admin GraphQL Product, Inventory & Webhook Backend

Node.js (`>=20`, tested on `v22.14.0`) + Express integration service connecting to the **Shopify Admin GraphQL API (`2026-10`)** for `mc-affine-assignment.myshopify.com`.

---

## 1. Architecture & Scope Decisions

- **API & Version:** Shopify Admin GraphQL API **`2026-10`** (`https://<store>/admin/api/2026-10/graphql.json`).
- **Minimal Scopes Requested:**
  - `read_products`, `write_products` (list, create, update products & variants)
  - `read_inventory`, `write_inventory` (read levels, activate inventory at a location, update quantities via `inventorySetQuantities`)
  - `read_locations` (resolve active fulfillment `locationId` when omitted by callers)
- **Authentication Support:** Supports both:
  1. **Shopify Dev Dashboard `client_credentials` OAuth grant (2026 default):** exchanges `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET` via `application/x-www-form-urlencoded` `POST /admin/oauth/access_token`, caches the 24-hour `shpat_...` token in memory, and refreshes cleanly on expiry or HTTP `401`.
  2. **Static `SHOPIFY_ACCESS_TOKEN`:** if configured in `.env`, sends it directly in `X-Shopify-Access-Token`.
- **Rate Limiting & Retries:** [graphqlClient.js](src/shopify/graphqlClient.js) reads `extensions.cost.throttleStatus`, handles `HTTP 429` (respecting `Retry-After`), `HTTP 5xx`, network failures, and GraphQL `THROTTLED` errors with bounded exponential backoff + jitter (up to 3 retries).

---

## 2. Setup & Running Locally

1. Install dependencies:
   ```bash
   cd part-2-backend
   npm install
   ```
2. Copy `.env.example` to `.env` (already gitignored) and configure credentials:
   ```env
   PORT=3001
   NODE_ENV=development
   SHOPIFY_STORE_DOMAIN=mc-affine-assignment.myshopify.com
   SHOPIFY_API_VERSION=2026-10

   # Option A (static token) OR Option B (Dev Dashboard Client ID + Secret)
   SHOPIFY_ACCESS_TOKEN=
   SHOPIFY_CLIENT_ID=your_client_id
   SHOPIFY_CLIENT_SECRET=your_client_secret

   # Webhook HMAC signing secret
   SHOPIFY_WEBHOOK_SECRET=your_webhook_secret
   ```
3. Run automated tests:
   ```bash
   npm test
   ```
4. Start the API server:
   ```bash
   npm start
   ```

---

## 3. API Endpoints

### `GET /health`
Reports server readiness, target store, configured API version, active auth mode (`client_credentials` / `static_token` / `unconfigured`), and whether `SHOPIFY_WEBHOOK_SECRET` is configured—without exposing secret values.

### `GET /api/products`
Fetches products from Shopify with Relay cursor pagination and optional filtering.

- **Query parameters:**
  - `limit` (integer `1..50`, default `20`)
  - `after` (Shopify cursor from previous `pagination.nextCursor`)
  - `status` (`ACTIVE`, `DRAFT`, or `ARCHIVED`, case-insensitive)
  - `search` (optional text filter)
- **Sample response (`200 OK`):**
  ```json
  {
    "data": [
      {
        "id": "gid://shopify/Product/88200123456",
        "legacyId": "88200123456",
        "title": "Ceramic Desk Mug",
        "handle": "ceramic-desk-mug",
        "status": "ACTIVE",
        "totalInventory": 10,
        "variants": [
          {
            "id": "gid://shopify/ProductVariant/46574017478835",
            "sku": "CC-MUG-350",
            "price": "499.00",
            "inventoryItemId": "gid://shopify/InventoryItem/48675481092275",
            "tracked": true,
            "inventoryLevels": [
              {
                "locationId": "gid://shopify/Location/86455845043",
                "locationName": "Shop location",
                "available": 10,
                "onHand": 10
              }
            ]
          }
        ]
      }
    ],
    "pagination": {
      "limit": 20,
      "count": 1,
      "hasNextPage": false,
      "nextCursor": "eyJsYXN0X2lkIjo..."
    }
  }
  ```

### `GET /api/products/:id`
Accepts either a numeric legacy ID (`88200123456`) or full Shopify GID (`gid://shopify/Product/88200123456`).

### `POST /api/products`
Creates a product (`productCreate`), applies SKU/price/tracking via `productVariantsBulkUpdate` (or `productVariantsBulkCreate` when options/multiple variants are supplied), and initializes stock at the target or default active location (`inventoryActivate` / `inventorySetQuantities`).

- **Sample body:**
  ```json
  {
    "title": "Walnut Desk Organizer",
    "descriptionHtml": "<p>Hand-finished desk tray.</p>",
    "vendor": "MC Affine",
    "productType": "Desk Accessories",
    "status": "DRAFT",
    "tags": ["desk"],
    "price": "599.00",
    "sku": "WDO-001",
    "quantity": 15
  }
  ```

### `PUT /api/products/:id`
Updates product attributes (`productUpdate`), variant attributes (`productVariantsBulkUpdate`), and inventory quantities (`inventorySetQuantities`).

- **Why inventory is updated separately (`2026-10` contract):**
  Shopify does not allow setting stock levels directly on a `Product` or `ProductVariant` field. The backend looks up the variant's `inventoryItemId` and `locationId`, and executes `inventoryActivate` (when not yet stocked at that location) or `inventorySetQuantities` using:
  - the field-level `@idempotent(key: "<uuid>")` directive required on both `inventoryActivate` and `inventorySetQuantities` in Shopify API `2026-04+` / `2026-10`
  - `changeFromQuantity` populated with the variant's current `available` count (or `null` when unknown) to prevent stale concurrent overwrites.

### `POST /api/webhooks/products-update`
Receives Shopify `products/update` webhooks safely:
- **Raw-body HMAC verification:** Mounted before global `express.json()` using `express.raw({ type: 'application/json' })` in [index.js](src/index.js) and verified with `crypto.timingSafeEqual` against `X-Shopify-Hmac-Sha256` ([hmac.js](src/webhooks/hmac.js)).
- **Idempotency:** Tracks `X-Shopify-Webhook-Id` in [idempotencyStore.js](src/webhooks/idempotencyStore.js); duplicate redeliveries return `200 OK` with `{ "status": "duplicate_ignored" }` without re-processing.
- Inspect recent verified webhook summaries via `GET /api/webhooks/events`.

---

## 4. Testing with Postman & Local Tunnels

1. Import [shopify-part-2.postman_collection.json](postman/shopify-part-2.postman_collection.json) into Postman.
2. Run **List Products** first — its test script captures `cursor` and `productId` collection variables automatically.
3. To test signed webhooks locally without exposing a public URL, set the collection variable `webhookSecret` to match `SHOPIFY_WEBHOOK_SECRET` in `.env` and run **Webhook: products/update (HMAC Signed)** — its Postman pre-request script generates a valid `X-Shopify-Hmac-Sha256` over the exact raw request body.
4. To receive live Shopify Admin webhooks from `mc-affine-assignment.myshopify.com`, expose port `3001` via a tunnel (e.g., `cloudflared tunnel --url http://localhost:3001`) and register `https://<tunnel-host>/api/webhooks/products-update` for topic `products/update`, copying the signing secret into `SHOPIFY_WEBHOOK_SECRET`.

---

## 5. Security Notes

- `.env` is excluded by `.gitignore` and never committed; `.env.example` contains placeholders only.
- Secrets (`SHOPIFY_ACCESS_TOKEN`, `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_WEBHOOK_SECRET`) are never logged or returned in API/error responses.
- Invalid webhook HMAC headers return `401 Unauthorized`; missing secret config fails closed with `503`.

