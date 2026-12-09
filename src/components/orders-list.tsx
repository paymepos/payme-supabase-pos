import type { OrderWithPayments } from '@/hooks/use-orders';
import { formatMoney } from '@/lib/money';

interface OrdersListProps {
  orders: OrderWithPayments[];
  onOpen: (orderId: string) => void;
}

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The latest orders. Realtime keeps it current, also when a webhook changes a payment later. */
export function OrdersList({ orders, onOpen }: OrdersListProps): React.JSX.Element {
  if (orders.length === 0) return <p className="muted">No orders yet.</p>;
  return (
    <table className="orders">
      <thead>
        <tr>
          <th>Time</th>
          <th>Total</th>
          <th>Order</th>
          <th>Last payment</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => {
          const last = order.payments.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
          return (
            <tr key={order.id}>
              <td>{time.format(new Date(order.created_at))}</td>
              <td>{formatMoney(order.total_minor, order.currency)}</td>
              <td>
                <span className={`chip chip-${order.status}`}>{order.status}</span>
              </td>
              <td>
                {last ? last.status.replace('_', ' ') : '–'}
                {last?.late_approval && <span className="tag">late approval</span>}
                {last?.webhook_received_at && <span className="tag">webhook</span>}
                {order.payments.some((p) => p.possible_double_charge) && (
                  <span className="tag tag-warning">possible double charge</span>
                )}
              </td>
              <td>
                {order.status === 'open' && (
                  <button type="button" className="link" onClick={() => onOpen(order.id)}>
                    Open
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
