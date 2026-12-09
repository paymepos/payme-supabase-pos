import { createClient, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../supabase/functions/_shared/database.types.ts';

export type Product = Database['public']['Tables']['products']['Row'];
export type Order = Database['public']['Tables']['orders']['Row'];
export type Payment = Database['public']['Tables']['payments']['Row'];

/** What a till function answers when it refuses: a stable `reason` and a message for people. */
export interface TillError {
  reason: string;
  message: string;
}

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** Null until `npm run setup` wrote VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env. */
export const supabase: SupabaseClient<Database> | null =
  url && publishableKey ? createClient<Database>(url, publishableKey) : null;

export function db(): SupabaseClient<Database> {
  if (!supabase) throw new Error('Supabase is not configured. Run npm run setup.');
  return supabase;
}

async function toTillError(error: unknown): Promise<TillError> {
  if (error instanceof FunctionsHttpError) {
    const body: unknown = await error.context.json().catch(() => null);
    if (body && typeof body === 'object' && 'reason' in body && 'message' in body) {
      return { reason: String(body.reason), message: String(body.message) };
    }
  }
  return { reason: 'network_error', message: error instanceof Error ? error.message : 'The till function did not answer.' };
}

type TillFunction = 'start-terminal-payment' | 'follow-payment' | 'cancel-payment';

/** Calls a till edge function for an order. Throws a TillError when it refuses. */
export async function callTill(name: TillFunction, orderId: string): Promise<Payment> {
  const { data, error } = await db().functions.invoke<{ payment: Payment }>(name, { body: { orderId } });
  if (error || !data) throw await toTillError(error);
  return data.payment;
}

export const isTillError = (value: unknown): value is TillError =>
  typeof value === 'object' && value !== null && 'reason' in value && 'message' in value;

/** The message of anything thrown: an Error, a TillError or a Supabase error. */
export const errorMessage = (cause: unknown): string =>
  typeof cause === 'object' && cause !== null && 'message' in cause ? String(cause.message) : String(cause);

/** Creates an order in Postgres. The database takes the prices from the products table. */
export async function createOrder(items: Array<{ productId: string; quantity: number }>): Promise<Order> {
  const { data, error } = await db().rpc('create_order', { items });
  if (error) throw { reason: 'order_failed', message: error.message } satisfies TillError;
  return data;
}
