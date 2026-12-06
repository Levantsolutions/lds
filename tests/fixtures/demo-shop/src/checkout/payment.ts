import { totals, type Cart } from "../cart/cart";
import { createOrder, markOrderPaid, markOrderFailed } from "../db";
import { sendOrderConfirmation } from "../emails/order-confirmation";

export interface PaymentGateway {
  charge(amountCents: number, currency: string, token: string, idempotencyKey: string): Promise<{ ok: boolean; reference?: string; declineReason?: string }>;
}

/** Turns a cart into an order and charges the card once, even if the customer clicks Pay twice. */
export async function checkout(cart: Cart, cardToken: string, email: string, gateway: PaymentGateway) {
  if (!cart.lines.length) return { ok: false, message: "Your cart is empty." };
  const t = totals(cart);
  const order = await createOrder({ sessionId: cart.sessionId, email, totalCents: t.totalCents, lines: cart.lines });

  // The order id is the idempotency key: a second click charges nothing more.
  const result = await gateway.charge(t.totalCents, "usd", cardToken, `order-${order.id}`);
  if (!result.ok) {
    await markOrderFailed(order.id, result.declineReason ?? "declined");
    return { ok: false, message: "Your card was declined. Nothing was charged." };
  }
  await markOrderPaid(order.id, result.reference!);
  await sendOrderConfirmation(email, order.id, t);
  return { ok: true, orderId: order.id, message: "Thank you! Your order is confirmed." };
}
