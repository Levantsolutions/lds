export interface CartLine {
  sku: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
}

export interface Cart {
  sessionId: string;
  lines: CartLine[];
  couponCode?: string;
}

/** Most of one item a cart can hold. */
export const MAX_QUANTITY = 20;

export function addToCart(cart: Cart, line: CartLine): Cart {
  const existing = cart.lines.find((l) => l.sku === line.sku);
  if (existing) {
    existing.quantity = Math.min(MAX_QUANTITY, existing.quantity + line.quantity);
    return cart;
  }
  cart.lines.push({ ...line, quantity: Math.min(MAX_QUANTITY, line.quantity) });
  return cart;
}

export function removeFromCart(cart: Cart, sku: string): Cart {
  cart.lines = cart.lines.filter((l) => l.sku !== sku);
  return cart;
}

/** Coupons: a percentage off the subtotal. Unknown codes are ignored. */
const COUPONS: Record<string, number> = { WELCOME10: 10, SPRING20: 20 };

export function totals(cart: Cart): { subtotalCents: number; discountCents: number; shippingCents: number; totalCents: number } {
  const subtotalCents = cart.lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
  const percent = cart.couponCode ? (COUPONS[cart.couponCode.toUpperCase()] ?? 0) : 0;
  const discountCents = Math.round((subtotalCents * percent) / 100);
  // Free shipping from $50 after the discount.
  const shippingCents = subtotalCents - discountCents >= 5_000 || subtotalCents === 0 ? 0 : 599;
  return { subtotalCents, discountCents, shippingCents, totalCents: subtotalCents - discountCents + shippingCents };
}
