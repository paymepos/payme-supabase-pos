// Asks the terminal to stop an order's payment. The shopper can still approve in time, so the
// till keeps following the payment until it is final.
// POST { "orderId": "<uuid>" } → { "payment": <payments row> }
// Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#cancel-a-payment
import { adminClient, applyPayment, loadOrder, paymeConfig, readOrderId, requireStaff } from '../_shared/db.ts';
import { HttpError, tillHandler } from '../_shared/http.ts';
import { cancelTerminalPayment, getTerminalPayment, PaymeError, type TerminalPayment } from '../_shared/payme.ts';

Deno.serve(tillHandler(async (request) => {
  const db = adminClient();
  await requireStaff(request, db);
  const order = await loadOrder(db, await readOrderId(request));
  if (!order.terminal_payment_uuid) {
    throw new HttpError(409, 'no_payment', 'This order has no payment to cancel.');
  }

  const config = paymeConfig();
  let payment: TerminalPayment;
  try {
    payment = await cancelTerminalPayment(config, order.terminal_payment_uuid);
  } catch (error) {
    // cancel_not_possible: the payment is final or in review. Show it as it stands.
    if (!(error instanceof PaymeError) || error.reason !== 'cancel_not_possible') throw error;
    payment = await getTerminalPayment(config, order.terminal_payment_uuid);
  }
  return { payment: await applyPayment(db, payment) };
}));
