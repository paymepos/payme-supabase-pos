// Waits for the next change of an order's payment, at most 25 seconds, and stores it.
// POST { "orderId": "<uuid>" } → { "payment": <payments row> }
// The till calls it in a loop while a payment runs. It works without webhooks, for example on
// your own machine; with webhooks the same change also arrives through Realtime.
// Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#follow-the-payment
import { applyPayment, loadPayment, loadStaffOrder, paymeConfig, requirePaymentUuid } from '../_shared/db.ts';
import { tillHandler } from '../_shared/http.ts';
import { getTerminalPayment } from '../_shared/payme.ts';

Deno.serve(tillHandler(async (request) => {
  const { db, order } = await loadStaffOrder(request);
  const uuid = requirePaymentUuid(order, 'follow');

  const stored = await loadPayment(db, uuid);
  const hold = stored && !stored.final ? { since: stored.version, wait: 25 } : undefined;
  const payment = await getTerminalPayment(paymeConfig(), uuid, hold);
  return { payment: await applyPayment(db, payment) };
}));
