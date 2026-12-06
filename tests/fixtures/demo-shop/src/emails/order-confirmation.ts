const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Sends the "thank you for your order" email. Retries twice, then gives up quietly. */
export async function sendOrderConfirmation(email: string, orderId: string, t: { subtotalCents: number; discountCents: number; shippingCents: number; totalCents: number }) {
  const body = [
    `Thanks for your order #${orderId}!`,
    `Subtotal: ${money(t.subtotalCents)}`,
    t.discountCents ? `Discount: -${money(t.discountCents)}` : "",
    `Shipping: ${t.shippingCents ? money(t.shippingCents) : "free"}`,
    `Total: ${money(t.totalCents)}`,
  ].filter(Boolean).join("\n");
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await fetch("https://mail.example/send", { method: "POST", body: JSON.stringify({ to: email, subject: `Order #${orderId}`, body }) });
      return;
    } catch {
      if (attempt === 3) return;
    }
  }
}
