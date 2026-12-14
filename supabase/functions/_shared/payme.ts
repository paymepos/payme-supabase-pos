// The PayMe client of this sample. Every call comes from @paymepos/node; the map of all guides
// is https://www.paymepos.com/docs/llms.txt
import { createPaymeClient, type PaymeClient } from '@paymepos/node';

/**
 * A PayMe client for one key, in Deno (the edge functions) and in Node (the scripts).
 * The key picks the host: `test_` the test platform (https://api.paymepos.dev), `live_` live
 * (https://api.paymepos.com). A `baseUrl` that is set and not empty wins over the key.
 */
export const paymeClient = (key: string, baseUrl?: string): PaymeClient =>
  createPaymeClient({ key, baseUrl: baseUrl || undefined });
