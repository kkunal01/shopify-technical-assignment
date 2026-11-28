import 'dotenv/config';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SHOPIFY_STORE_DOMAIN: z
    .string()
    .trim()
    .default('')
    .transform((val) => val.replace(/^https?:\/\//i, '').replace(/\/+$/, '')),
  SHOPIFY_API_VERSION: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, 'SHOPIFY_API_VERSION must follow YYYY-MM (e.g. 2026-10)')
    .default('2026-10'),
  SHOPIFY_ACCESS_TOKEN: z.string().trim().default(''),
  SHOPIFY_CLIENT_ID: z.string().trim().default(''),
  SHOPIFY_CLIENT_SECRET: z.string().trim().default(''),
  SHOPIFY_WEBHOOK_SECRET: z.string().trim().default(''),
});

/**
 * Parses environment variables from the given source (defaults to process.env).
 */
export function loadEnv(source = process.env) {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new AppError(500, 'INVALID_ENV_CONFIG', 'Invalid environment configuration', parsed.error.flatten());
  }

  const data = parsed.data;
  const authMode = data.SHOPIFY_ACCESS_TOKEN
    ? 'static_token'
    : data.SHOPIFY_CLIENT_ID && data.SHOPIFY_CLIENT_SECRET
      ? 'client_credentials'
      : 'unconfigured';

  return {
    port: data.PORT,
    nodeEnv: data.NODE_ENV,
    shopifyStoreDomain: data.SHOPIFY_STORE_DOMAIN,
    shopifyApiVersion: data.SHOPIFY_API_VERSION,
    shopifyAccessToken: data.SHOPIFY_ACCESS_TOKEN,
    shopifyClientId: data.SHOPIFY_CLIENT_ID,
    shopifyClientSecret: data.SHOPIFY_CLIENT_SECRET,
    shopifyWebhookSecret: data.SHOPIFY_WEBHOOK_SECRET,
    authMode,
  };
}

/**
 * Ensures Shopify store domain and at least one credential mechanism are present.
 */
export function assertShopifyConfig(config) {
  if (!config.shopifyStoreDomain) {
    throw new AppError(
      503,
      'SHOPIFY_STORE_MISSING',
      'SHOPIFY_STORE_DOMAIN is not configured in .env (expected e.g. your-store.myshopify.com).'
    );
  }
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(config.shopifyStoreDomain)) {
    throw new AppError(
      500,
      'INVALID_STORE_DOMAIN',
      'SHOPIFY_STORE_DOMAIN must be a valid *.myshopify.com hostname.'
    );
  }
  if (config.authMode === 'unconfigured') {
    throw new AppError(
      503,
      'SHOPIFY_AUTH_NOT_CONFIGURED',
      'Configure either SHOPIFY_ACCESS_TOKEN or both SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET in .env.'
    );
  }
}
