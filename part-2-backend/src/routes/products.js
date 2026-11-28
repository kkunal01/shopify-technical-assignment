import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { assertNoUserErrors } from '../shopify/graphqlClient.js';
import {
  buildInventoryActivateMutation,
  buildInventorySetQuantitiesMutation,
  GET_LOCATIONS_QUERY,
  GET_PRODUCT_BY_ID_QUERY,
  LIST_PRODUCTS_QUERY,
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
} from '../shopify/queries.js';

const productStatusSchema = z
  .string()
  .trim()
  .transform((val) => val.toUpperCase())
  .pipe(z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']));

const moneyStringSchema = z.union([
  z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Price must be a valid non-negative decimal'),
  z.number().nonnegative().transform((n) => n.toFixed(2)),
]);

const listProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  after: z.string().trim().min(1).optional(),
  status: productStatusSchema.optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

const variantInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  price: moneyStringSchema.optional(),
  compareAtPrice: moneyStringSchema.nullable().optional(),
  sku: z.string().trim().max(100).optional(),
  tracked: z.boolean().optional(),
  quantity: z.number().int().min(0).optional(),
  locationId: z.string().trim().min(1).optional(),
  optionValues: z
    .array(
      z.object({
        optionName: z.string().trim().min(1),
        name: z.string().trim().min(1),
      })
    )
    .optional(),
});

const createProductBodySchema = z.object({
  title: z.string().trim().min(1, 'Product title is required').max(255),
  descriptionHtml: z.string().optional(),
  vendor: z.string().trim().max(255).optional(),
  productType: z.string().trim().max(255).optional(),
  handle: z.string().trim().max(255).optional(),
  status: productStatusSchema.default('DRAFT'),
  tags: z.array(z.string().trim().min(1)).optional(),
  options: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        values: z.array(z.string().trim().min(1)).min(1),
      })
    )
    .optional(),
  // Shorthand fields for simple single-variant creation
  price: moneyStringSchema.optional(),
  compareAtPrice: moneyStringSchema.nullable().optional(),
  sku: z.string().trim().max(100).optional(),
  tracked: z.boolean().optional(),
  quantity: z.number().int().min(0).optional(),
  locationId: z.string().trim().min(1).optional(),
  variants: z.array(variantInputSchema).min(1).max(50).optional(),
  imageUrl: z.string().trim().url().optional(),
  imageAltText: z.string().trim().max(255).optional(),
});

const updateProductBodySchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    descriptionHtml: z.string().optional(),
    vendor: z.string().trim().max(255).optional(),
    productType: z.string().trim().max(255).optional(),
    handle: z.string().trim().max(255).optional(),
    status: productStatusSchema.optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    // Shorthand fields targeting the first/default variant
    price: moneyStringSchema.optional(),
    compareAtPrice: moneyStringSchema.nullable().optional(),
    sku: z.string().trim().max(100).optional(),
    tracked: z.boolean().optional(),
    quantity: z.number().int().min(0).optional(),
    locationId: z.string().trim().min(1).optional(),
    inventoryReason: z.string().trim().min(1).max(64).default('correction'),
    variants: z.array(variantInputSchema).min(1).max(50).optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.descriptionHtml !== undefined ||
      body.vendor !== undefined ||
      body.productType !== undefined ||
      body.handle !== undefined ||
      body.status !== undefined ||
      body.tags !== undefined ||
      body.price !== undefined ||
      body.compareAtPrice !== undefined ||
      body.sku !== undefined ||
      body.tracked !== undefined ||
      body.quantity !== undefined ||
      body.variants !== undefined,
    { message: 'Provide at least one product, variant, or inventory field to update.' }
  );

function toShopifyGid(idOrNumeric, typeName) {
  const raw = String(idOrNumeric).trim();
  if (/^\d+$/.test(raw)) {
    return `gid://shopify/${typeName}/${raw}`;
  }
  const expectedPrefix = `gid://shopify/${typeName}/`;
  if (raw.startsWith(expectedPrefix) && raw.length > expectedPrefix.length) {
    return raw;
  }
  throw new AppError(
    400,
    'INVALID_RESOURCE_ID',
    `Invalid ${typeName} identifier "${raw}". Pass either a numeric ID or a ${expectedPrefix}<id> GID.`
  );
}

function buildShopifyProductSearchQuery({ status, search }) {
  const parts = [];
  if (status) {
    parts.push(`status:${status.toLowerCase()}`);
  }
  if (search) {
    const sanitized = search.replace(/["\\]/g, '').trim();
    if (sanitized) {
      parts.push(`"${sanitized}"`);
    }
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function normalizeVariant(variant) {
  const levels = (variant.inventoryItem?.inventoryLevels?.nodes || []).map((level) => {
    const quantities = Object.fromEntries(
      (level.quantities || []).map((q) => [q.name, q.quantity])
    );
    return {
      inventoryLevelId: level.id,
      locationId: level.location?.id || null,
      locationName: level.location?.name || null,
      available: quantities.available ?? null,
      onHand: quantities.on_hand ?? null,
    };
  });

  return {
    id: variant.id,
    legacyId: variant.legacyResourceId,
    title: variant.title,
    sku: variant.sku || null,
    price: variant.price,
    compareAtPrice: variant.compareAtPrice || null,
    inventoryQuantity: variant.inventoryQuantity ?? null,
    inventoryItemId: variant.inventoryItem?.id || null,
    tracked: variant.inventoryItem?.tracked ?? false,
    inventoryLevels: levels,
  };
}

function normalizeProduct(productNode) {
  const featuredImage = productNode.featuredMedia?.preview?.image || null;
  return {
    id: productNode.id,
    legacyId: productNode.legacyResourceId,
    title: productNode.title,
    handle: productNode.handle,
    descriptionHtml: productNode.descriptionHtml || '',
    vendor: productNode.vendor || null,
    productType: productNode.productType || null,
    status: productNode.status,
    tags: productNode.tags || [],
    totalInventory: productNode.totalInventory ?? 0,
    priceRange: productNode.priceRangeV2 || null,
    featuredImage: featuredImage
      ? {
          url: featuredImage.url,
          altText: featuredImage.altText || null,
          width: featuredImage.width || null,
          height: featuredImage.height || null,
        }
      : null,
    variants: (productNode.variants?.nodes || []).map(normalizeVariant),
    onlineStoreUrl: productNode.onlineStoreUrl || null,
    createdAt: productNode.createdAt,
    updatedAt: productNode.updatedAt,
  };
}

function buildBulkVariantInput(existingVariantId, input) {
  const bulkInput = {};
  if (existingVariantId) {
    bulkInput.id = existingVariantId;
  }
  if (input.price !== undefined) {
    bulkInput.price = input.price;
  }
  if (input.compareAtPrice !== undefined) {
    bulkInput.compareAtPrice = input.compareAtPrice;
  }
  if (input.optionValues?.length) {
    bulkInput.optionValues = input.optionValues;
  }

  const shouldTrack =
    input.tracked !== undefined ? input.tracked : input.quantity !== undefined ? true : undefined;
  if (input.sku !== undefined || shouldTrack !== undefined) {
    bulkInput.inventoryItem = {
      ...(input.sku !== undefined ? { sku: input.sku } : {}),
      ...(shouldTrack !== undefined ? { tracked: shouldTrack } : {}),
    };
  }
  return bulkInput;
}

async function resolveDefaultLocationId(shopifyClient, explicitLocationId) {
  if (explicitLocationId) {
    return toShopifyGid(explicitLocationId, 'Location');
  }
  const { data } = await shopifyClient.request(GET_LOCATIONS_QUERY, { first: 10 }, 'getLocations');
  const locations = data?.locations?.nodes || [];
  const active = locations.find((loc) => loc.isActive) || locations[0];
  if (!active?.id) {
    throw new AppError(
      422,
      'NO_ACTIVE_LOCATION',
      'No active Shopify fulfillment location was found on this store.'
    );
  }
  return active.id;
}

/**
 * Sets or activates inventory quantities per variant/location using inventorySetQuantities
 * (or inventoryActivate when an item is not yet stocked at the target location).
 */
async function syncVariantInventories({ shopifyClient, variantTargets, reason = 'correction' }) {
  const quantitiesToSet = [];
  const activatedAdjustments = [];

  for (const target of variantTargets) {
    if (target.quantity === undefined) continue;
    if (!target.inventoryItemId) {
      throw new AppError(
        422,
        'INVENTORY_ITEM_MISSING',
        `Variant ${target.variantId} does not expose an inventoryItemId.`
      );
    }

    const existingLevel = (target.inventoryLevels || []).find(
      (lvl) => lvl.locationId === target.locationId
    );

    if (!existingLevel) {
      const idempotencyKey = crypto.randomUUID();
      const { data: actData } = await shopifyClient.request(
        buildInventoryActivateMutation(idempotencyKey),
        {
          inventoryItemId: target.inventoryItemId,
          locationId: target.locationId,
          available: target.quantity,
        },
        'inventoryActivate'
      );
      assertNoUserErrors(actData?.inventoryActivate?.userErrors, 'inventoryActivate');
      activatedAdjustments.push({
        inventoryItemId: target.inventoryItemId,
        locationId: target.locationId,
        available: target.quantity,
        mode: 'activated',
      });
    } else {
      quantitiesToSet.push({
        inventoryItemId: target.inventoryItemId,
        locationId: target.locationId,
        quantity: target.quantity,
        changeFromQuantity: existingLevel.available ?? null,
      });
    }
  }

  let setAdjustmentGroup = null;
  if (quantitiesToSet.length > 0) {
    const idempotencyKey = crypto.randomUUID();
    const mutation = buildInventorySetQuantitiesMutation(idempotencyKey);
    const { data: invData } = await shopifyClient.request(
      mutation,
      {
        input: {
          name: 'available',
          reason,
          referenceDocumentUri: `gid://part-2-backend/InventorySync/${idempotencyKey}`,
          quantities: quantitiesToSet,
        },
      },
      'inventorySetQuantities'
    );
    assertNoUserErrors(invData?.inventorySetQuantities?.userErrors, 'inventorySetQuantities');
    setAdjustmentGroup = invData?.inventorySetQuantities?.inventoryAdjustmentGroup || null;
  }

  return { activatedAdjustments, setAdjustmentGroup };
}

async function fetchNormalizedProduct(shopifyClient, productId) {
  const { data } = await shopifyClient.request(GET_PRODUCT_BY_ID_QUERY, { id: productId }, 'getProductById');
  if (!data?.product) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', `Shopify product ${productId} was not found.`);
  }
  return normalizeProduct(data.product);
}

/**
 * Registers product and inventory API routes against the given Shopify client.
 */
export function createProductsRouter({ shopifyClient, config }) {
  const router = express.Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { limit, after, status, search } = listProductsQuerySchema.parse(req.query);
      const queryFilter = buildShopifyProductSearchQuery({ status, search });

      const { data, throttleStatus } = await shopifyClient.request(
        LIST_PRODUCTS_QUERY,
        {
          first: limit,
          after: after ?? null,
          query: queryFilter,
        },
        'listProducts'
      );

      const connection = data?.products;
      const edges = connection?.edges || [];
      const pageInfo = connection?.pageInfo || {};

      res.json({
        data: edges.map((edge) => normalizeProduct(edge.node)),
        pagination: {
          limit,
          count: edges.length,
          hasNextPage: Boolean(pageInfo.hasNextPage),
          hasPreviousPage: Boolean(pageInfo.hasPreviousPage),
          startCursor: pageInfo.startCursor || null,
          nextCursor: pageInfo.endCursor || null,
        },
        filters: {
          status: status || null,
          search: search || null,
        },
        meta: {
          storeDomain: config.shopifyStoreDomain,
          apiVersion: config.shopifyApiVersion,
          throttleStatus,
        },
      });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const productId = toShopifyGid(req.params.id, 'Product');
      const product = await fetchNormalizedProduct(shopifyClient, productId);
      res.json({
        data: product,
        meta: {
          storeDomain: config.shopifyStoreDomain,
          apiVersion: config.shopifyApiVersion,
        },
      });
    })
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const body = createProductBodySchema.parse(req.body);

      const productInput = {
        title: body.title,
        status: body.status,
        ...(body.descriptionHtml !== undefined ? { descriptionHtml: body.descriptionHtml } : {}),
        ...(body.vendor !== undefined ? { vendor: body.vendor } : {}),
        ...(body.productType !== undefined ? { productType: body.productType } : {}),
        ...(body.handle !== undefined ? { handle: body.handle } : {}),
        ...(body.tags !== undefined ? { tags: body.tags } : {}),
        ...(body.options !== undefined ? { productOptions: body.options } : {}),
      };

      const mediaInput = body.imageUrl
        ? [
            {
              originalSource: body.imageUrl,
              mediaContentType: 'IMAGE',
              ...(body.imageAltText ? { alt: body.imageAltText } : {}),
            },
          ]
        : undefined;

      const { data: createData, throttleStatus } = await shopifyClient.request(
        PRODUCT_CREATE_MUTATION,
        {
          product: productInput,
          ...(mediaInput ? { media: mediaInput } : {}),
        },
        'productCreate'
      );
      assertNoUserErrors(createData?.productCreate?.userErrors, 'productCreate');

      const createdProduct = normalizeProduct(createData.productCreate.product);
      const requestedVariants = body.variants
        ? body.variants
        : body.price !== undefined ||
            body.compareAtPrice !== undefined ||
            body.sku !== undefined ||
            body.tracked !== undefined ||
            body.quantity !== undefined
          ? [
              {
                price: body.price,
                compareAtPrice: body.compareAtPrice,
                sku: body.sku,
                tracked: body.tracked,
                quantity: body.quantity,
                locationId: body.locationId,
              },
            ]
          : [];

      let inventorySyncResult = null;
      if (requestedVariants.length > 0) {
        const useBulkCreate =
          Boolean(body.options?.length) || requestedVariants.length > 1 || requestedVariants[0]?.optionValues?.length;

        if (useBulkCreate) {
          const bulkInputs = requestedVariants.map((v) => buildBulkVariantInput(undefined, v));
          const { data: varData } = await shopifyClient.request(
            PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
            {
              productId: createdProduct.id,
              variants: bulkInputs,
              strategy: 'REMOVE_STANDALONE_VARIANT',
            },
            'productVariantsBulkCreate'
          );
          assertNoUserErrors(varData?.productVariantsBulkCreate?.userErrors, 'productVariantsBulkCreate');
        } else {
          const defaultVariant = createdProduct.variants[0];
          const bulkInput = buildBulkVariantInput(defaultVariant?.id, requestedVariants[0]);
          if (Object.keys(bulkInput).length > 1) {
            const { data: varData } = await shopifyClient.request(
              PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
              {
                productId: createdProduct.id,
                variants: [bulkInput],
              },
              'productVariantsBulkUpdate'
            );
            assertNoUserErrors(varData?.productVariantsBulkUpdate?.userErrors, 'productVariantsBulkUpdate');
          }
        }

        const hasQuantities = requestedVariants.some((v) => v.quantity !== undefined);
        if (hasQuantities) {
          const refreshed = await fetchNormalizedProduct(shopifyClient, createdProduct.id);
          const needsDefaultLocation = requestedVariants.some((v) => v.quantity !== undefined && !v.locationId && !body.locationId);
          const defaultLocationId = needsDefaultLocation
            ? await resolveDefaultLocationId(shopifyClient, body.locationId)
            : body.locationId
              ? toShopifyGid(body.locationId, 'Location')
              : null;

          const variantTargets = requestedVariants.map((reqVar, index) => {
            const matched = refreshed.variants[index];
            if (!matched) {
              throw new AppError(422, 'VARIANT_SYNC_MISMATCH', `Could not match created variant at index ${index}.`);
            }
            return {
              variantId: matched.id,
              inventoryItemId: matched.inventoryItemId,
              inventoryLevels: matched.inventoryLevels,
              quantity: reqVar.quantity,
              locationId: reqVar.locationId ? toShopifyGid(reqVar.locationId, 'Location') : defaultLocationId,
            };
          });

          inventorySyncResult = await syncVariantInventories({
            shopifyClient,
            variantTargets,
            reason: 'correction',
          });
        }
      }

      const finalProduct = await fetchNormalizedProduct(shopifyClient, createdProduct.id);
      res.status(201).json({
        data: finalProduct,
        ...(inventorySyncResult ? { inventorySync: inventorySyncResult } : {}),
        meta: {
          storeDomain: config.shopifyStoreDomain,
          apiVersion: config.shopifyApiVersion,
          throttleStatus,
        },
      });
    })
  );

  router.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const productId = toShopifyGid(req.params.id, 'Product');
      const body = updateProductBodySchema.parse(req.body);

      // Verify product exists before updating variants/inventory
      const existingProduct = await fetchNormalizedProduct(shopifyClient, productId);

      const productFields = {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.descriptionHtml !== undefined ? { descriptionHtml: body.descriptionHtml } : {}),
        ...(body.vendor !== undefined ? { vendor: body.vendor } : {}),
        ...(body.productType !== undefined ? { productType: body.productType } : {}),
        ...(body.handle !== undefined ? { handle: body.handle } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.tags !== undefined ? { tags: body.tags } : {}),
      };

      let throttleStatus = null;
      if (Object.keys(productFields).length > 0) {
        const updateRes = await shopifyClient.request(
          PRODUCT_UPDATE_MUTATION,
          {
            product: { id: productId, ...productFields },
          },
          'productUpdate'
        );
        throttleStatus = updateRes.throttleStatus;
        assertNoUserErrors(updateRes.data?.productUpdate?.userErrors, 'productUpdate');
      }

      const requestedVariants = body.variants
        ? body.variants
        : body.price !== undefined ||
            body.compareAtPrice !== undefined ||
            body.sku !== undefined ||
            body.tracked !== undefined ||
            body.quantity !== undefined
          ? [
              {
                id: existingProduct.variants[0]?.id,
                price: body.price,
                compareAtPrice: body.compareAtPrice,
                sku: body.sku,
                tracked: body.tracked,
                quantity: body.quantity,
                locationId: body.locationId,
              },
            ]
          : [];

      let inventorySyncResult = null;
      if (requestedVariants.length > 0) {
        const matchedPairs = requestedVariants.map((reqVar, index) => {
          let existingVar = null;
          if (reqVar.id) {
            const targetVarId = toShopifyGid(reqVar.id, 'ProductVariant');
            existingVar = existingProduct.variants.find((v) => v.id === targetVarId);
          } else if (reqVar.sku) {
            existingVar =
              existingProduct.variants.find((v) => v.sku === reqVar.sku) ||
              (existingProduct.variants.length === 1 ? existingProduct.variants[0] : null);
          } else {
            existingVar = existingProduct.variants[index] || null;
          }

          if (!existingVar) {
            throw new AppError(
              404,
              'VARIANT_NOT_FOUND',
              `Target variant not found on product ${productId} (index ${index}).`
            );
          }
          return { reqVar, existingVar };
        });

        const variantUpdates = matchedPairs
          .map(({ reqVar, existingVar }) => buildBulkVariantInput(existingVar.id, reqVar))
          .filter((input) => Object.keys(input).length > 1);

        if (variantUpdates.length > 0) {
          const varRes = await shopifyClient.request(
            PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
            {
              productId,
              variants: variantUpdates,
            },
            'productVariantsBulkUpdate'
          );
          throttleStatus = varRes.throttleStatus || throttleStatus;
          assertNoUserErrors(
            varRes.data?.productVariantsBulkUpdate?.userErrors,
            'productVariantsBulkUpdate'
          );
        }

        const hasQuantities = matchedPairs.some(({ reqVar }) => reqVar.quantity !== undefined);
        if (hasQuantities) {
          const latestProduct =
            variantUpdates.length > 0
              ? await fetchNormalizedProduct(shopifyClient, productId)
              : existingProduct;
          const needsDefaultLocation = matchedPairs.some(
            ({ reqVar, existingVar }) =>
              reqVar.quantity !== undefined &&
              !reqVar.locationId &&
              !body.locationId &&
              !existingVar.inventoryLevels[0]?.locationId
          );
          const defaultLocationId = needsDefaultLocation
            ? await resolveDefaultLocationId(shopifyClient, body.locationId)
            : body.locationId
              ? toShopifyGid(body.locationId, 'Location')
              : null;

          const variantTargets = matchedPairs.map(({ reqVar, existingVar }) => {
            const refreshedVar =
              latestProduct.variants.find((v) => v.id === existingVar.id) || existingVar;
            return {
              variantId: refreshedVar.id,
              inventoryItemId: refreshedVar.inventoryItemId,
              inventoryLevels: refreshedVar.inventoryLevels,
              quantity: reqVar.quantity,
              locationId: reqVar.locationId
                ? toShopifyGid(reqVar.locationId, 'Location')
                : refreshedVar.inventoryLevels[0]?.locationId || defaultLocationId,
            };
          });

          inventorySyncResult = await syncVariantInventories({
            shopifyClient,
            variantTargets,
            reason: body.inventoryReason,
          });
        }
      }

      const updatedProduct = await fetchNormalizedProduct(shopifyClient, productId);
      res.json({
        data: updatedProduct,
        ...(inventorySyncResult ? { inventorySync: inventorySyncResult } : {}),
        meta: {
          storeDomain: config.shopifyStoreDomain,
          apiVersion: config.shopifyApiVersion,
          throttleStatus,
        },
      });
    })
  );

  return router;
}
