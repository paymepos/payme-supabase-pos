import { StatusPill } from '@/components/status-pill';
import type { OrderWithPayments } from '@/hooks/use-orders';
import { formatMoney } from '@/lib/money';
import { orderStatus, paymentStatus } from '@/lib/status';

interface OrdersListProps {
  orders: OrderWithPayments[];
  onOpen: (orderId: string) => void;
}

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The latest orders. Realtime keeps it current, also when a webhook changes a payment later. */
export function OrdersList({ orders, onOpen }: OrdersListProps): React.JSX.Element {
  if (orders.length === 0) return <p className="muted">No orders yet.</p>;
  return (
    <div className="table-box">
      <table className="orders">
        <thead>
          <tr>
            <th>Time</th>
            <th>Total</th>
            <th>Order</th>
            <th>Last payment</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => {
            const last = order.payments.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
            const notes = [last?.late_approval && 'Late approval', last?.webhook_received_at && 'Webhook'].filter(Boolean);
            return (
              <tr key={order.id}>
                <td className="num muted">{time.format(new Date(order.created_at))}</td>
                <td className="num">
                  <strong>{formatMoney(order.total_minor, order.currency)}</strong>
                </td>
                <td>
                  <StatusPill {...orderStatus(order.status)} />
                </td>
                <td>
                  <div className="payment-cell">
                    {last ? <StatusPill {...paymentStatus(last.status)} /> : <span className="caption">No payment</span>}
                    {order.payments.some((p) => p.possible_double_charge) && (
                      <StatusPill label="Possible double charge" tone="warning" />
                    )}
                    {notes.length > 0 && <span className="caption">{notes.join(' · ')}</span>}
                  </div>
                </td>
                <td>
                  {order.status === 'open' && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(order.id)}>
                      Open
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
