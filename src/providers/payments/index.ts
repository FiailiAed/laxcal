// Copyright 1822 LACROSSE LLC
// PLAN 9.4 PaymentProvider. WP11 adds the Stripe implementation (direct charges, D2, hidden from
// routes). WP7 books free sessions only: a paid session type is refused before any hold is made,
// so nothing here is called yet.
export type CheckoutUrls = { success: string; cancel: string };

export interface PaymentProvider {
  createCheckout(
    booking: { id: string; priceCents: number; currency: string },
    org: { id: string; stripeAccountId: string },
    urls: CheckoutUrls,
  ): Promise<{ sessionId: string; url: string }>;
  expireCheckout(org: { id: string; stripeAccountId: string }, sessionId: string): Promise<void>;
  refund(
    payment: { id: string; stripePaymentIntentId: string },
    org: { id: string; stripeAccountId: string },
    amountCents: number,
  ): Promise<{ refundId: string }>;
}
