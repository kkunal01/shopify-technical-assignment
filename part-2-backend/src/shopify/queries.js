const PRODUCT_FIELDS_FRAGMENT = `#graphql
  id
  legacyResourceId
  title
  handle
  descriptionHtml
  vendor
  productType
  status
  tags
  totalInventory
  createdAt
  updatedAt
  onlineStoreUrl
  featuredMedia {
    id
    preview {
      image {
        url
        altText
        width
        height
      }
    }
  }
  priceRangeV2 {
    minVariantPrice {
      amount
      currencyCode
    }
    maxVariantPrice {
      amount
      currencyCode
    }
  }
  variants(first: 25) {
    nodes {
      id
      legacyResourceId
      title
      sku
      price
      compareAtPrice
      inventoryQuantity
      inventoryItem {
        id
        tracked
        inventoryLevels(first: 10) {
          nodes {
            id
            location {
              id
              name
            }
            quantities(names: ["available", "on_hand"]) {
              name
              quantity
            }
          }
        }
      }
    }
  }
`;

export const LIST_PRODUCTS_QUERY = `#graphql
  query ListProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          ${PRODUCT_FIELDS_FRAGMENT}
        }
      }
    }
  }
`;

export const GET_PRODUCT_BY_ID_QUERY = `#graphql
  query GetProductById($id: ID!) {
    product(id: $id) {
      ${PRODUCT_FIELDS_FRAGMENT}
    }
  }
`;

export const GET_LOCATIONS_QUERY = `#graphql
  query GetLocations($first: Int!) {
    locations(first: $first) {
      nodes {
        id
        name
        isActive
      }
    }
  }
`;

export const PRODUCT_CREATE_MUTATION = `#graphql
  mutation CreateProduct($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
    productCreate(product: $product, media: $media) {
      product {
        ${PRODUCT_FIELDS_FRAGMENT}
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export const PRODUCT_UPDATE_MUTATION = `#graphql
  mutation UpdateProduct($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product {
        id
        title
        status
        updatedAt
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export const PRODUCT_VARIANTS_BULK_UPDATE_MUTATION = `#graphql
  mutation UpdateProductVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      product {
        id
      }
      productVariants {
        id
        sku
        price
        compareAtPrice
        inventoryItem {
          id
          tracked
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export const PRODUCT_VARIANTS_BULK_CREATE_MUTATION = `#graphql
  mutation CreateProductVariants(
    $productId: ID!
    $variants: [ProductVariantsBulkInput!]!
    $strategy: ProductVariantsBulkCreateStrategy
  ) {
    productVariantsBulkCreate(productId: $productId, variants: $variants, strategy: $strategy) {
      product {
        id
      }
      productVariants {
        id
        title
        sku
        price
        compareAtPrice
        inventoryItem {
          id
          tracked
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Builds the 2026-10 inventoryActivate mutation with mandatory @idempotent(key).
 */
export function buildInventoryActivateMutation(idempotencyKey) {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(idempotencyKey)) {
    throw new Error('Invalid idempotencyKey format');
  }
  return `#graphql
    mutation ActivateInventory($inventoryItemId: ID!, $locationId: ID!, $available: Int) {
      inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId, available: $available) @idempotent(key: "${idempotencyKey}") {
        inventoryLevel {
          id
          location {
            id
            name
          }
          quantities(names: ["available", "on_hand"]) {
            name
            quantity
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;
}

/**
 * Builds the 2026-10 inventorySetQuantities mutation with mandatory @idempotent(key).
 */
export function buildInventorySetQuantitiesMutation(idempotencyKey) {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(idempotencyKey)) {
    throw new Error('Invalid idempotencyKey format');
  }
  return `#graphql
    mutation SetInventoryQuantities($input: InventorySetQuantitiesInput!) {
      inventorySetQuantities(input: $input) @idempotent(key: "${idempotencyKey}") {
        inventoryAdjustmentGroup {
          createdAt
          reason
          referenceDocumentUri
          changes {
            name
            delta
            quantityAfterChange
            item {
              id
            }
            location {
              id
            }
          }
        }
        userErrors {
          code
          field
          message
        }
      }
    }
  `;
}

export const PRODUCT_DELETE_MUTATION = `#graphql
  mutation DeleteProduct($input: ProductDeleteInput!) {
    productDelete(input: $input) {
      deletedProductId
      userErrors {
        field
        message
      }
    }
  }
`;
