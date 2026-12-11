// The PayMe client of this sample. Every call comes from @paymepos/node; the map of all guides
// is https://www.paymepos.com/docs/llms.txt
import { createPaymeClient, type PaymeClient } from '@paymepos/node';

/** The PayMe test platform: test keys, the virtual terminal, no real money. */
export const TEST_PLATFORM = 'https://api.paymepos.dev';

/**
 * A PayMe client for one key, in Deno (the edge functions) and in Node (the scripts).
 * `baseUrl`: `https://api.paymepos.dev` (test platform, the default) or `https://api.paymepos.com` (live).
 */
export const paymeClient = (key: string, baseUrl?: string): PaymeClient =>
  createPaymeClient({ key, baseUrl: baseUrl || TEST_PLATFORM });
