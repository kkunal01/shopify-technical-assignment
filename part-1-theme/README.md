# Part 1 — Shopify Theme Development & Reusable Multipurpose Listing Section

## Overview

This directory contains the Shopify Online Store 2.0 theme implementation (built on the store's **Horizon** theme) for the **Multipurpose Listing** section (`sections/multipurpose-listing.liquid`). It renders **Products**, **Collections**, **Blog articles**, or **Pages** dynamically using Shopify Liquid in a responsive horizontal slider or grid layout.

### Key Files Created / Modified
- `sections/multipurpose-listing.liquid` — Main section template, dynamic source resolution, and Theme Editor `{% schema %}`.
- `snippets/listing-card.liquid` — Isolated, reusable card renderer handling all four content types and optional metafields.
- `assets/multipurpose-listing.css` — Section-scoped styles using CSS custom properties (`--ml-*`), CSS Scroll Snap, and `overflow-x: clip`.
- `assets/multipurpose-listing.js` — Multi-instance safe `<multipurpose-listing>` Web Component using vanilla JavaScript.
- `templates/index.json` — Configured with 4 independent instances (Products, Collections, Blog articles, Pages) to verify all content types and multi-instance isolation.
- `templates/collection.json` & `templates/product.json` — Additional template integrations demonstrating cross-template reuse.

---

## Architecture & Implementation Notes

### 1. Multi-Instance JavaScript Isolation
Instead of binding global `document.querySelectorAll('.slider')` listeners, the section wraps its markup in a native Custom Element (`<multipurpose-listing>`):
- Every DOM lookup (`[data-ml-track]`, `[data-ml-prev]`, `[data-ml-next]`, `[data-ml-status]`) is scoped via `this.querySelector(...)` inside the element instance.
- An `initialized` guard prevents duplicate listeners if Shopify Theme Editor re-renders sections.
- CSS variables (`--ml-bg`, `--ml-text`, `--ml-desktop-cols`, `--ml-mobile-width`, `--ml-gap`, `--ml-pt`, `--ml-pb`) are scoped directly on `#multipurpose-listing-{{ section.id }}`.

### 2. Responsive Layout, Slider Controls & Accessibility
- **Mobile horizontal swipe & phone polish:** `.ml-track--slider` uses `overflow-x: auto`, `scroll-snap-type: x proximity` (`x mandatory` under `@media (max-width: 749px)`), `overscroll-behavior-x: contain`, and `touch-action: manipulation`, while `.ml-section` applies `overflow-x: clip` and `min-width: 0` to prevent page-level horizontal overflow. Mobile rules tighten vertical padding, stack header actions cleanly, and size arrow buttons and the CTA to `44px` minimum touch targets.
- **Previous / Next controls:** Native `<button type="button">` elements scroll by visible column groups and automatically disable at start (`scrollLeft <= 2`) and end (`scrollLeft >= maxScroll - 2`). If a focused button becomes disabled, focus is shifted to the opposite active arrow button for keyboard continuity.
- **Reduced motion & keyboard support:** Smooth scrolling is applied only inside `@media (prefers-reduced-motion: no-preference)`. Left/Right Arrow keys scroll the track when focused, and a visually-hidden polite `role="status"` live region announces the active item after scrolling settles (`scrollend` with a debounced `scroll` fallback).

### 3. Template Availability & Template JSON References
- **How the section becomes available:** Including `"presets": [{ "name": "Multipurpose listing" }]` in `{% schema %}` registers the section in the Theme Editor's **Add section** picker across eligible Online Store 2.0 templates (`index`, `product`, `collection`, `page`, `blog`, `article`, etc.), while `"disabled_on": { "groups": ["header", "footer"] }` prevents merchants from adding it inside header or footer section groups.
- **How `templates/*.json` references sections:** Each JSON template defines a `"sections"` map where keys (e.g., `"ml_products"`) specify `"type": "multipurpose-listing"`, `"settings"`, and optional `"blocks"` (`"page_item"`), plus an `"order"` array controlling vertical placement on the page.

### 4. Handling Unavailable, Unpublished, or Non-Renderable Content
- Shopify automatically excludes draft/unpublished products, hidden articles, and unpublished pages from standard Liquid drops (`collection.products`, `blog.articles`, `linklists`, `pages`).
- Inside `sections/multipurpose-listing.liquid`, each candidate item is validated (`item != blank and item.title != blank and item.url != blank`) before counting or rendering.
- If zero renderable items exist:
  - **On the live storefront:** Nothing is rendered (`rendered_count > 0`), avoiding broken empty bands.
  - **In the Theme Editor (`request.design_mode`):** A helpful guidance notice prompts the merchant to select a populated collection, blog, or page items.
- **Missing images & optional fields:** Article and Page cards check Admin/Theme Editor/metafield images (`item.image`, `custom_image`, `custom.featured_image`) first, use matching bundled editorial theme assets (`assets/ml-article-cotton.jpg`, `assets/ml-page-about.jpg`, `assets/ml-page-shipping.jpg`, `assets/ml-page-care.jpg`) when present, and render a fixed-aspect-ratio SVG placeholder container (`.ml-card__placeholder`) for any item without an image so card heights align consistently. Optional fields (compare-at price, collection description, excerpt, metafield tags) are omitted cleanly when blank. Products with `item.available == false` display a `Sold out` badge instead of breaking layout.

### 5. Image Optimization, Performance & Maintainability
- Uses Shopify's `image_url: width: 960` paired with `image_tag` generating responsive `srcset` widths (`300, 480, 720, 960`) and viewport-aware `sizes` derived from `desktop_columns` and `mobile_card_sizing`.
- Images use `loading="lazy"` and `decoding="async"`, with `fetchpriority="low"` on off-screen slider cards (`card_index > desktop_columns`) so above-the-fold hero/LCP assets are not starved of bandwidth.
- All card presentation logic lives in a single snippet (`snippets/listing-card.liquid`) so markup updates apply uniformly across all four content types.

---

## Metafield Definitions & Dynamic Sources (Part 1.2)

The card snippet and section are designed to work with two custom metafields (plus optional page metafields):

| Resource | Namespace & Key | Type | Purpose |
| :--- | :--- | :--- | :--- |
| **Product** | `custom.material_note` | Single line text | Displays a short material/highlight attribute below the product title in `listing-card.liquid` and can be bound to text settings via Dynamic Sources on Product templates. |
| **Collection** | `custom.promo_tagline` | Single line text | Displays a short collection tagline below the collection title in `listing-card.liquid` and can be bound to section headings/subheadings via Dynamic Sources on Collection templates. |
| **Page** *(optional)* | `custom.featured_image`, `custom.excerpt` | File (image), Multi-line text | Supplies a featured image and summary for Page cards if not overridden in a `page_item` block. |

### Live Store Metafields & Screenshots Included
- Both definitions (`custom.material_note` on Products and `custom.promo_tagline` on Collections) are **created and populated live** on `mc-affine-assignment.myshopify.com` and exported into `docs/metafields-definitions.json`.
- Desktop & mobile screenshots covering all 4 content types are included inside `docs/screenshots/`:
  - `01-products-and-collections.jpg`, `02-articles-and-pages.png`
  - `03-desktop-hero-and-slider.jpg`
  - `04-desktop-full-showcase.jpg`
  - `05-mobile-375px-responsive.jpg`

### Using Dynamic Sources in Theme Editor
1. In **Shopify Admin -> Settings -> Metafields and metaobjects**, create:
   - **Products -> Add definition:** Name `Material note`, Namespace/key `custom.material_note`, Type `Single line text`. Populate it on a test product (e.g., `100% Combed Cotton` on *Classic Cotton Crewneck Tee*).
   - **Collections -> Add definition:** Name `Promo tagline`, Namespace/key `custom.promo_tagline`, Type `Single line text`. Populate it on a test collection (e.g., `Everyday Bestsellers` on *Featured Essentials*).
2. In **Theme Editor -> Collection template (or Product template)**, select a **Multipurpose listing** section, click the **Dynamic source** (stack/database) icon next to **Subheading**, and connect `Promo tagline` (or `Material note` on the product template).

---

## Testing & Known Limitations

### How to Test
1. Run `shopify theme check --path part-1-theme` (0 errors/warnings in `multipurpose-listing.*` and `listing-card.liquid`).
2. Preview the storefront (`https://mc-affine-assignment.myshopify.com`) and verify all 4 sections render on the homepage.
3. Resize Chrome DevTools to Desktop (`1440px`), Tablet (`768px`), and Mobile (`375px`), confirming zero horizontal page overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
4. Test Next/Previous arrow buttons, disabled boundary states, keyboard Arrow Left/Right navigation, and the Theme Editor toggles (`enable_slider`, `show_arrows`, `show_view_all`).

### Known Limitations
- **Shopify `pages` Liquid object:** Shopify's global `pages` object cannot be iterated directly as an array in Liquid (`{% for p in pages %}` is unsupported). Therefore, the `pages` content type uses repeatable `page_item` blocks or a merchant-selected `link_list` menu (`page_menu`).
- **Native Page featured image:** Shopify Pages do not have a built-in `page.image` attribute. Page cards support either an image uploaded on the `page_item` block or a `custom.featured_image` page metafield, falling back gracefully to a placeholder when absent.

