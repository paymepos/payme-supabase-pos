// Waits for the next change of an order's payment, at most 25 seconds, and stores it.
// POST { "orderId": "<uuid>" } → { "payment": <payments row> }
// The till calls it in a loop while a payment runs. It works without webhooks, for example on
// your own machine; with webhooks the same change also arrives through Realtime.
// Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#follow-the-payment
import { adminClient, applyPayment, loadOrder, loadPayment, paymeConfig, readOrderId, requireStaff } from '../_shared/db.ts';
import { HttpError, tillHandler } from '../_shared/http.ts';
import { getTerminalPayment } from '../_shared/payme.ts';

Deno.serve(tillHandler(async (request) => {
  const db = adminClient();
  await requireStaff(request, db);
  const order = await loadOrder(db, await readOrderId(request));
  if (!order.terminal_payment_uuid) {
    throw new HttpError(409, 'no_payment', 'This order has no payment to follow.');
  }

  const stored = await loadPayment(db, order.terminal_payment_uuid);
  const hold = stored && !stored.final ? { since: stored.version, wait: 25 } : undefined;
  const payment = await getTerminalPayment(paymeConfig(), order.terminal_payment_uuid, hold);
  return { payment: await applyPayment(db, payment) };
}));
