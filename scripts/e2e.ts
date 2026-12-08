// npm run e2e
//
// Rings up the four test products as the staff user, through the same edge functions the till
// uses, and checks each outcome on the virtual terminal. Then checks the integration status.
// With --expect-webhook (CI, on a hosted project) it also waits for PayMe's webhook.
//
// Needs: the edge functions running, STAFF_EMAIL and STAFF_PASSWORD, PAYME_TEST_POS_KEY, and
// SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY (or the VITE_ ones that `npm run setup` writes).
import { createClient, FunctionsHttpError } from '@supabase/supabase-js';
import { TEST_PLATFORM } from '../supabase/functions/_shared/payme.ts';
import { readRecipe, required } from './lib.ts';

interface PaymentRow {
  uuid: string;
  status: string;
  final: boolean;
  version: number;
  webhook_received_at: string | null;
}

interface Case {
  price: number;
  expected: string;
  cancel?: boolean;
}

const CASES: Case[] = [
  { price: 1000, expected: 'paid' },
  { price: 1005, expected: 'refused' },
  { price: 1010, expected: 'not_charged' },
  { price: 1030, expected: 'cancelled', cancel: true },
];

const expectWebhook = process.argv.includes('--expect-webhook');
const url = process.env.SUPABASE_URL || required('VITE_SUPABASE_URL');
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || required('VITE_SUPABASE_PUBLISHABLE_KEY');
const db = createClient(url, publishableKey, { auth: { persistSession: false } });

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function call(name: string, orderId: string): Promise<PaymentRow> {
  const { data, error } = await db.functions.invoke<{ payment: PaymentRow }>(name, { body: { orderId } });
  if (error) {
    const detail = error instanceof FunctionsHttpError ? JSON.stringify(await error.context.json()) : error.message;
    throw new Error(`${name} failed: ${detail}`);
  }
  if (!data) throw new Error(`${name} answered without a payment`);
  return data.payment;
}

async function followUntilFinal(orderId: string, payment: PaymentRow): Promise<PaymentRow> {
  const deadline = Date.now() + 150_000;
  let current = payment;
  while (!current.final) {
    if (Date.now() > deadline) throw new Error(`Payment ${current.uuid} is still ${current.status}`);
    current = await call('follow-payment', orderId);
  }
  return current;
}

async function waitForWebhook(uuid: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const { data } = await db.from('payments').select('webhook_received_at').eq('uuid', uuid).single();
    if (data?.webhook_received_at) return;
    await sleep(2000);
  }
  throw new Error(`No webhook arrived for payment ${uuid}`);
}

const signIn = await db.auth.signInWithPassword({
  email: required('STAFF_EMAIL'),
  password: required('STAFF_PASSWORD'),
});
if (signIn.error) throw signIn.error;

const { data: products, error: productsError } = await db
  .from('products')
  .select('id, name, price_minor')
  .eq('category', 'Test outcomes');
if (productsError) throw productsError;

let failed = 0;
for (const testCase of CASES) {
  const product = products.find((p) => p.price_minor === testCase.price);
  if (!product) throw new Error(`No test product of ${testCase.price}: run the seed`);

  const { data: order, error } = await db.rpc('create_order', { items: [{ productId: product.id, quantity: 1 }] });
  if (error) throw error;
  const orderId = (order as { id: string }).id;

  let payment = await call('start-terminal-payment', orderId);
  if (testCase.cancel) {
    await sleep(2000);
    payment = await call('cancel-payment', orderId);
  }
  payment = await followUntilFinal(orderId, payment);
  if (expectWebhook && payment.status === 'paid') await waitForWebhook(payment.uuid);

  const { data: stored } = await db.from('orders').select('status').eq('id', orderId).single();
  const orderStatus = testCase.expected === 'paid' ? 'paid' : 'open';
  const passed = payment.status === testCase.expected && stored?.status === orderStatus;
  if (!passed) failed += 1;
  console.log(
    `${passed ? 'PASS' : 'FAIL'}  ${product.name.padEnd(24)} payment ${payment.status.padEnd(12)} order ${stored?.status}` +
      (passed ? '' : `  (expected ${testCase.expected} / ${orderStatus})`),
  );
}

// The integration status counts the outcomes a few seconds after they happen.
const config = { baseUrl: process.env.PAYME_API_BASE_URL || TEST_PLATFORM, key: required('PAYME_TEST_POS_KEY') };
let done = false;
for (let attempt = 0; attempt < 10 && !done; attempt += 1) {
  done = (await readRecipe(config))?.done === true;
  if (!done) await sleep(3000);
}
console.log(`${done ? 'PASS' : 'FAIL'}  integration status: point-of-sale-payments ${done ? 'done' : 'not done'}`);
if (!done) failed += 1;

await db.auth.signOut();
process.exit(failed === 0 ? 0 : 1);
