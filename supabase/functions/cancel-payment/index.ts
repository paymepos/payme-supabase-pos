// Asks the terminal to stop an order's payment. The shopper can still approve in time, so the
// till keeps following the payment until it is final.
// POST { "orderId": "<uuid>" } → { "payment": <payments row> }
// Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#cancel-a-payment
import { applyPayment, loadStaffOrder, paymeConfig, requirePaymentUuid } from '../_shared/db.ts';
import { tillHandler } from '../_shared/http.ts';
import { cancelTerminalPayment, getTerminalPayment, PaymeError, type TerminalPayment } from '../_shared/payme.ts';

Deno.serve(tillHandler(async (request) => {
  const { db, order } = await loadStaffOrder(request);
  const uuid = requirePaymentUuid(order, 'cancel');

  const config = paymeConfig();
  let payment: TerminalPayment;
  try {
    payment = await cancelTerminalPayment(config, uuid);
  } catch (error) {
    // cancel_not_possible: the payment is final or in review. Show it as it stands.
    if (!(error instanceof PaymeError) || error.reason !== 'cancel_not_possible') throw error;
    payment = await getTerminalPayment(config, uuid);
  }
  return { payment: await applyPayment(db, payment) };
}));
