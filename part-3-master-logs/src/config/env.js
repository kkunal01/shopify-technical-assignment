import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..', '..');

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3002),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DB_PATH: z.string().trim().min(1).default('./db/master_logs.sqlite'),
  DISPLAY_TIMEZONE: z.string().trim().min(1).default('Asia/Kolkata'),
  DEFAULT_SHOPIFY_API_VERSION: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/)
    .default('2026-10'),
});

/**
 * Loads and validates Part 3 runtime configuration.
 */
export function loadEnv(source = process.env) {
  const parsed = envSchema.parse(source);
  const resolvedDbPath =
    parsed.DB_PATH === ':memory:'
      ? ':memory:'
      : path.isAbsolute(parsed.DB_PATH)
        ? parsed.DB_PATH
        : path.resolve(projectRoot, parsed.DB_PATH);

  return {
    port: parsed.PORT,
    nodeEnv: parsed.NODE_ENV,
    dbPath: resolvedDbPath,
    displayTimezone: parsed.DISPLAY_TIMEZONE,
    defaultApiVersion: parsed.DEFAULT_SHOPIFY_API_VERSION,
    projectRoot,
  };
}

