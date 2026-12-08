// Receives PayMe webhook events: POST from PayMe, signed with Standard Webhooks.
// Checks the signature, stores the event once per webhook-id, reads the payment from the API with
// the till's own key, and stores it. That is one read and one write, so it happens before the
// answer: when it fails, the answer is 500 and PayMe sends the same event again later.
// The payments row changes, and Realtime shows it on the till.
// Guide: https://www.paymepos.com/docs/guides/webhooks.md
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { adminClient, applyPayment, paymeConfig } from '../_shared/db.ts';
import { environmentOfKey, getTerminalPayment, PaymeError } from '../_shared/payme.ts';
import { type PaymeEvent, verifyEvent } from '../_shared/webhook.ts';

/** Returns a note for events that need no retry, such as an ignored payment. Throws to get a retry. */
async function processEvent(db: SupabaseClient, event: PaymeEvent): Promise<string | null> {
  if (event.type !== 'terminalPayment.updated') return null;
  const config = paymeConfig();
  let payment;
  try {
    // Trust the API, not the payload.
    payment = await getTerminalPayment(config, String(event.data.uuid));
  } catch (error) {
    // 404: not a payment of this key. Nothing to do, now or later.
    if (error instanceof PaymeError && error.status === 404) return 'Ignored: not a payment of this till.';
    throw error;
  }
  // A test payment must never pay a real order, and the other way round.
  const expected = environmentOfKey(config.key);
  if (payment.environment !== expected) {
    return `Ignored: a ${payment.environment} payment, but this till uses a ${expected} key.`;
  }
  await applyPayment(db, payment, 'webhook');
  return null;
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const secret = Deno.env.get('PAYME_WEBHOOK_SECRET');
  if (!secret) {
    console.error('PAYME_WEBHOOK_SECRET is not set. Run npm run deploy.');
    return new Response('Webhook secret not configured', { status: 500 });
  }

  // Verify the exact bytes received, before parsing.
  const rawBody = await request.text();
  let event: PaymeEvent;
  try {
    event = verifyEvent(rawBody, request.headers, secret);
  } catch {
    return new Response('Invalid signature', { status: 400 });
  }

  // webhook-id stays the same across retries: store it once, and skip it once it was processed.
  const eventId = request.headers.get('webhook-id') ?? event.id;
  const db = adminClient();
  const stored = await db
    .from('webhook_events')
    .upsert({ id: eventId, type: event.type, payload: event }, { onConflict: 'id', ignoreDuplicates: true });
  const known = await db.from('webhook_events').select('processed_at').eq('id', eventId).single();
  if (stored.error || known.error) {
    console.error('Could not store the webhook event', stored.error ?? known.error);
    return new Response('Could not store the event', { status: 500 });
  }
  if (known.data.processed_at) return Response.json({ received: true, duplicate: true });

  try {
    const note = await processEvent(db, event);
    await db.from('webhook_events').update({ processed_at: new Date().toISOString(), error: note }).eq('id', eventId);
    return Response.json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Could not process the webhook event; PayMe will send it again', message);
    await db.from('webhook_events').update({ error: message }).eq('id', eventId);
    return new Response('Could not process the event', { status: 500 });
  }
});
