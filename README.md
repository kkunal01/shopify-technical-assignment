# Shopify Technical Assignment — Complete Submission

Full implementation across all three parts of the Shopify Technical Assignment (`Part 1`, `Part 2`, and `Part 3 MVP + Architecture Walkthrough`), targeting Shopify Development Store **`mc-affine-assignment.myshopify.com`**.

---

## Environment, API Version & Scopes Summary

| Setting | Value / Details |
| :--- | :--- |
| **Target Store** | `mc-affine-assignment.myshopify.com` *(Shopify Partner Development Store — Horizon Theme `#156542435507`)* |
| **Runtime** | Node.js `v22.14.0` (`>=20` for Part 2; `>=22.5.0` for Part 3 built-in `node:sqlite`) |
| **Shopify Admin API** | **GraphQL Admin API `2026-10`** |
| **Minimal API Scopes** | `read_products`, `write_products`, `read_inventory`, `write_inventory`, `read_locations` |
| **Display Timezone (Part 3)** | `Asia/Kolkata` (**IST**), stored canonically in **UTC ISO-8601** |
| **Secret Hygiene** | **Zero live secrets or `.env` files committed/packaged.** Only `.env.example` placeholder templates are included. |

---

## Deliverable Index

| Component | Folder | Key Highlights | Documentation & Proof |
| :--- | :--- | :--- | :--- |
| **Part 1 — Shopify Theme & Frontend** *(Mandatory)* | [`part-1-theme/`](part-1-theme/README.md) | Reusable OS 2.0 `multipurpose-listing` section supporting **Products, Collections, Blog Articles, Pages**; isolated `<multipurpose-listing>` Custom Element JS; section-scoped CSS `--ml-*` vars; phone-responsive swipe (`44px` touch targets, `0` horizontal overflow); custom metafields (`custom.material_note`, `custom.promo_tagline`). | [part-1-theme/README.md](part-1-theme/README.md)<br>[Screenshots](part-1-theme/docs/screenshots/)<br>[Metafield Definitions](part-1-theme/docs/metafields-definitions.json) |
| **Part 2 — Product, Inventory & Webhook API** *(Mandatory)* | [`part-2-backend/`](part-2-backend/README.md) | Node.js + Express + Shopify Admin GraphQL (`2026-10`) backend with `GET /api/products` (Relay cursor pagination + status/search filters), `POST /api/products`, `PUT /api/products/:id` (`inventoryItem` + `locationId` + `@idempotent` `inventorySetQuantities`), raw-body HMAC `POST /api/webhooks/products-update` + idempotency, backoff retries, and 11 automated tests. | [part-2-backend/README.md](part-2-backend/README.md)<br>[Postman Collection](part-2-backend/postman/shopify-part-2.postman_collection.json)<br>[`.env.example`](part-2-backend/.env.example) |
| **Part 3 — Centralized Multi-Store Audit Logs** *(MVP + Architecture)* | [`part-3-master-logs/`](part-3-master-logs/README.md) | Multi-store SQLite (`node:sqlite`) audit console with `POST /api/stores/connect`, `POST /api/webhooks/shopify`, honest actor attribution (`Unknown / not supplied by event source`), snapshot Before/After diff engine, IST timestamps, PII redaction, interactive UI (`http://localhost:3002`), and 3 integration tests. | [part-3-master-logs/README.md](part-3-master-logs/README.md)<br>[ARCHITECTURE.md](part-3-master-logs/ARCHITECTURE.md)<br>[Dashboard Screenshot](part-3-master-logs/docs/screenshots/dashboard-overview.jpg) |

---

## Quick Setup & Verification Commands

### Part 1 — Shopify Theme (`part-1-theme/`)
*Already pushed live to `mc-affine-assignment.myshopify.com` (`Horizon` `#156542435507`).*
```bash
shopify theme check --path part-1-theme --fail-level error
# Inspected 387 files: 0 errors (0 warnings in multipurpose-listing.* or listing-card.liquid)
```

### Part 2 — Shopify Admin GraphQL & Webhook Backend (`part-2-backend/`)
1. Copy placeholders into `.env` and fill in your credentials (`SHOPIFY_ACCESS_TOKEN` or `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET`, plus `SHOPIFY_WEBHOOK_SECRET`):
   ```bash
   cd part-2-backend
   cp .env.example .env
   npm install
   ```
2. Run automated unit/integration tests (mocked Shopify GraphQL + raw-body HMAC + idempotency + token cache):
   ```bash
   npm test
   # 11 / 11 tests passing
   ```
3. Start the server (`http://localhost:3001`) and import `part-2-backend/postman/shopify-part-2.postman_collection.json` into Postman:
   ```bash
   npm start
   ```

### Part 3 — Centralized Master Audit Logs (`part-3-master-logs/`)
1. Install dependencies, initialize/seed SQLite with 2 stores & 6 realistic HMAC-signed events, and run tests:
   ```bash
   cd part-3-master-logs
   npm install
   npm test
   npm run seed
   ```
2. Launch the server & Audit Console UI (`http://localhost:3002`):
   ```bash
   npm start
   ```

---

## Key Architecture & Engineering Decisions

1. **Part 1 — Multi-Instance Safe Section & Graceful Fallbacks:**
   - All JS queries (`this.querySelector`) operate inside the `<multipurpose-listing>` Web Component boundary so placing 4+ instances on `templates/index.json` causes zero cross-section conflicts.
   - Because Shopify Pages lack a native featured image and `pages` cannot be looped directly in Liquid, Page items use repeatable `page_item` blocks or `link_list` menus with editorial asset fallbacks (`assets/ml-page-*.jpg`), Admin/Theme Editor overrides taking first priority, and an SVG placeholder fallback for unmapped items.
2. **Part 2 — Modern `2026-10` Inventory Model & Raw-Body Security:**
   - Shopify prohibits updating stock counts directly on a product/variant mutation. `POST /api/products` and `PUT /api/products/:id` create/update variants via `productVariantsBulkUpdate` / `productVariantsBulkCreate`, resolve active `locationId`, and update quantities via `inventoryActivate` or `inventorySetQuantities` using field-level `@idempotent(key: "<uuid>")` and `changeFromQuantity` concurrency checks.
   - `POST /api/webhooks/products-update` mounts `express.raw({ type: 'application/json' })` *before* `express.json()` so HMAC-SHA256 digests match Shopify's exact wire bytes.
3. **Part 3 — Honest Actor Attribution & Snapshot Diffing:**
   - Standard Shopify resource webhooks (`products/update`, `inventory_levels/update`) omit which Admin staff member performed the edit. Rather than fabricating user attribution, `actorResolver.js` explicitly records `Unknown / not supplied by event source` (`confidence: unavailable`) while extracting `order.user_id`, `customer`, `order.app_id`, or first-party middleware correlation headers where supplied.
   - `resource_snapshots` persists last-known canonical state inside the same SQLite transaction as `activity_logs` so subsequent updates compute exact field-level Before/After diffs.
   - Full **Mermaid diagram**, **10-category coverage matrix**, **Section 3.10 platform limitations**, and **all 7 Section 3.11 walkthrough Q&As** live in [part-3-master-logs/ARCHITECTURE.md](part-3-master-logs/ARCHITECTURE.md).

---

## Visual Verification Gallery

- **Part 1 Desktop (Hero & Product Slider):** [`part-1-theme/docs/screenshots/03-desktop-hero-and-slider.jpg`](part-1-theme/docs/screenshots/03-desktop-hero-and-slider.jpg)
- **Part 1 Desktop Full Showcase (Products, Collections, Articles, Pages + Metafields):** [`part-1-theme/docs/screenshots/04-desktop-full-showcase.jpg`](part-1-theme/docs/screenshots/04-desktop-full-showcase.jpg)
- **Part 1 Mobile Responsive (`375px`):** [`part-1-theme/docs/screenshots/05-mobile-375px-responsive.jpg`](part-1-theme/docs/screenshots/05-mobile-375px-responsive.jpg)
- **Part 3 Master Audit Console (`localhost:3002`, IST Timestamps, Multi-Store Filters & Diffs):** [`part-3-master-logs/docs/screenshots/dashboard-overview.jpg`](part-3-master-logs/docs/screenshots/dashboard-overview.jpg)

---

## Known Limitations & Trade-Offs

- **Shopify Dev Store Password Gate:** Development stores require either the storefront preview password or logging into Shopify Admin before viewing `https://mc-affine-assignment.myshopify.com`.
- **Part 2 Token Mode:** Shopify Dev Dashboard custom apps (`2026`) issue short-lived 24-hour tokens via `client_credentials` rather than permanent UI tokens; `tokenProvider.js` handles both automatic `client_credentials` refresh and static `SHOPIFY_ACCESS_TOKEN`.
- **Part 3 Storage Scale:** SQLite (`node:sqlite`) provides zero-config local persistence for this MVP; Section 5 of `ARCHITECTURE.md` details migrating to queued ingestion (`SQS/BullMQ`) + partitioned PostgreSQL + KMS secret encryption for production multi-tenant scale.
