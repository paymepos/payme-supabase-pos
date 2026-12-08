import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { HttpError } from './http.ts';
import { TEST_PLATFORM, type PaymeConfig, type TerminalPayment } from './payme.ts';

export interface OrderRow {
  id: string;
  status: 'open' | 'paid';
  total_minor: number;
  currency: string;
  attempt_key: string | null;
  terminal_payment_uuid: string | null;
}

export interface PaymentRow {
  uuid: string;
  order_id: string;
  status: TerminalPayment['status'];
  final: boolean;
  can_retry: boolean;
  version: number;
  reason: string | null;
  environment: string | null;
}

export type AttemptPlan<P> =
  | { kind: 'follow'; payment: P }
  | { kind: 'start'; attemptKey: string; storeKey: boolean };

/**
 * Decides what Charge does for an order:
 * - a payment that runs, or is in review, is followed: never a second payment;
 * - a stored key without a known payment (the start timed out or the till crashed) is sent again,
 *   so PayMe answers the payment it already started, or starts it now;
 * - otherwise a new attempt gets a new key, stored before the start is sent.
 */
export function planAttempt<P extends Pick<PaymentRow, 'final' | 'can_retry'>>(
  order: Pick<OrderRow, 'attempt_key'>,
  current: P | null,
  newKey: () => string = () => crypto.randomUUID(),
): AttemptPlan<P> {
  if (current && !(current.final && current.can_retry)) return { kind: 'follow', payment: current };
  if (order.attempt_key && !current) return { kind: 'start', attemptKey: order.attempt_key, storeKey: false };
  return { kind: 'start', attemptKey: newKey(), storeKey: true };
}

const requiredEnv = (name: string): string => {
  const value = Deno.env.get(name);
  if (!value) {
    throw new HttpError(500, 'not_configured', `${name} is not set. Run npm run setup (local) or npm run deploy (hosted).`);
  }
  return value;
};

/** Service-role client: bypasses RLS, so it never leaves the edge functions. */
export const adminClient = (): SupabaseClient =>
  createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/** The till's PayMe key and host. For live payments: a `live_` key and https://api.paymepos.com */
export const paymeConfig = (): PaymeConfig => ({
  baseUrl: Deno.env.get('PAYME_API_BASE_URL') || TEST_PLATFORM,
  key: requiredEnv('PAYME_POS_KEY'),
});

/** The terminal at this till's counter. */
export const terminalUuid = (): string => requiredEnv('PAYME_TERMINAL_UUID');

/**
 * Only staff may start or cancel payments: users whose app_metadata.role is 'staff'. Only the
 * service role sets app_metadata, so a user who signed up on their own is refused.
 */
export async function requireStaff(request: Request, db: SupabaseClient): Promise<string> {
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const { data, error } = token ? await db.auth.getUser(token) : { data: { user: null }, error: null };
  if (error || !data.user) throw new HttpError(401, 'sign_in_required', 'Sign in to use the till.');
  if (data.user.app_metadata?.role !== 'staff') {
    throw new HttpError(403, 'staff_only', 'Only staff can use the till.');
  }
  return data.user.id;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads `{ "orderId": "<uuid>" }` from the request body. */
export async function readOrderId(request: Request): Promise<string> {
  const body: unknown = await request.json().catch(() => null);
  const orderId = (body as { orderId?: unknown } | null)?.orderId;
  if (typeof orderId !== 'string' || !UUID.test(orderId)) {
    throw new HttpError(422, 'validation_failed', 'Send { "orderId": "<uuid>" }.');
  }
  return orderId;
}

export async function loadOrder(db: SupabaseClient, orderId: string): Promise<OrderRow> {
  const { data, error } = await db
    .from('orders')
    .select('id, status, total_minor, currency, attempt_key, terminal_payment_uuid')
    .eq('id', orderId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'order_not_found', 'This order does not exist.');
  return data as OrderRow;
}

export async function loadPayment(db: SupabaseClient, uuid: string): Promise<PaymentRow | null> {
  const { data, error } = await db.from('payments').select('*').eq('uuid', uuid).maybeSingle();
  if (error) throw error;
  return data as PaymentRow | null;
}

export async function updateOrder(db: SupabaseClient, orderId: string, changes: Partial<OrderRow>): Promise<void> {
  const { error } = await db.from('orders').update(changes).eq('id', orderId);
  if (error) throw error;
}

/**
 * Stores a terminal payment as PayMe returned it, at its highest version, and marks the order paid
 * when the payment is paid. `source` is `webhook` when a webhook triggered the read.
 */
export async function applyPayment(
  db: SupabaseClient,
  payment: TerminalPayment,
  source: 'api' | 'webhook' = 'api',
): Promise<PaymentRow | null> {
  const { data, error } = await db.rpc('apply_terminal_payment', { p: payment, source });
  if (error) throw error;
  const row = data as PaymentRow | null;
  return row?.uuid ? row : null;
}
