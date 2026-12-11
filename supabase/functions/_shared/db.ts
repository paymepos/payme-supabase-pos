import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import type { Database, Json, Tables, TablesUpdate } from './database.types.ts';
import { HttpError } from './http.ts';
import { TEST_PLATFORM, type PaymeConfig, type PaymeError, type TerminalPayment } from './payme.ts';

export type Db = SupabaseClient<Database>;
export type PaymentRow = Tables<'payments'>;
export type OrderRow = Pick<
  Tables<'orders'>,
  'id' | 'status' | 'total_minor' | 'currency' | 'attempt_key' | 'terminal_payment_uuid'
>;
type JsonObject = { [key: string]: Json | undefined };

/** Types a parsed JSON answer, such as a PayMe payment or event, for a jsonb column or argument. */
export const asJson = (value: object): JsonObject => value as JsonObject;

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

/**
 * Whether a failed start drops the order's attempt key, so a reload does not send that attempt again:
 * - a refusal (1–499) drops it: PayMe decides every refusal before anything reaches the terminal;
 * - no answer (status 0, a timeout or network error) or a PayMe fault (500 and up) keeps it: the
 *   start may have gone through, and a retry with the same key gets that payment back.
 */
export const dropsAttemptKey = (error: PaymeError): boolean => error.status > 0 && error.status < 500;

const requiredEnv = (name: string): string => {
  const value = Deno.env.get(name);
  if (!value) {
    throw new HttpError(500, 'not_configured', `${name} is not set. Run npm run setup (local) or npm run deploy (hosted).`);
  }
  return value;
};

/** Service-role client: bypasses RLS, so it never leaves the edge functions. */
export const adminClient = (): Db =>
  createClient<Database>(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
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
export async function requireStaff(request: Request, db: Db): Promise<void> {
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const { data, error } = token ? await db.auth.getUser(token) : { data: { user: null }, error: null };
  if (error || !data.user) throw new HttpError(401, 'sign_in_required', 'Sign in to use the till.');
  if (data.user.app_metadata?.role !== 'staff') {
    throw new HttpError(403, 'staff_only', 'Only staff can use the till.');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads `{ "orderId": "<uuid>" }` from the request body. */
async function readOrderId(request: Request): Promise<string> {
  const body: unknown = await request.json().catch(() => null);
  const orderId = (body as { orderId?: unknown } | null)?.orderId;
  if (typeof orderId !== 'string' || !UUID.test(orderId)) {
    throw new HttpError(422, 'validation_failed', 'Send { "orderId": "<uuid>" }.');
  }
  return orderId;
}

async function loadOrder(db: Db, orderId: string): Promise<OrderRow> {
  const { data, error } = await db
    .from('orders')
    .select('id, status, total_minor, currency, attempt_key, terminal_payment_uuid')
    .eq('id', orderId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'order_not_found', 'This order does not exist.');
  return data;
}

/** The start of every till function: checks the staff member, then loads the order the request names. */
export async function loadStaffOrder(request: Request): Promise<{ db: Db; order: OrderRow }> {
  const db = adminClient();
  await requireStaff(request, db);
  return { db, order: await loadOrder(db, await readOrderId(request)) };
}

/** The uuid of the order's current terminal payment. Refuses with 409 when the order has none. */
export function requirePaymentUuid(order: OrderRow, action: 'cancel' | 'follow'): string {
  if (!order.terminal_payment_uuid) {
    throw new HttpError(409, 'no_payment', `This order has no payment to ${action}.`);
  }
  return order.terminal_payment_uuid;
}

export async function loadPayment(db: Db, uuid: string): Promise<PaymentRow | null> {
  const { data, error } = await db.from('payments').select('*').eq('uuid', uuid).maybeSingle();
  if (error) throw error;
  return data;
}

export async function updateOrder(db: Db, orderId: string, changes: TablesUpdate<'orders'>): Promise<void> {
  const { error } = await db.from('orders').update(changes).eq('id', orderId);
  if (error) throw error;
}

/**
 * Stores a terminal payment as PayMe returned it, at its highest version, and marks the order paid
 * when the payment is paid. `source` is `webhook` when a webhook triggered the read.
 */
export async function applyPayment(
  db: Db,
  payment: TerminalPayment,
  source: 'api' | 'webhook' = 'api',
): Promise<PaymentRow | null> {
  const { data, error } = await db.rpc('apply_terminal_payment', { p: asJson(payment), source });
  if (error) throw error;
  return data?.uuid ? data : null;
}
