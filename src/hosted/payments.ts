import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { array, object, text } from '../validation.js';

/** Services that offer no way to ask for past payments. They call us once per payment.
 * Each call also holds names, messages and amounts. Those are read past, never stored. */
export const paymentSources = ['kofi', 'buymeacoffee', 'payhip'] as const;
export type PaymentSource = (typeof paymentSources)[number];
export const isPaymentSource = (source: string): source is PaymentSource =>
  (paymentSources as readonly string[]).includes(source);
export const paymentMetrics = ['orders', 'renewals', 'refunds'];

const digest = (value: string) => createHash('sha256').update(value).digest();
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const hex = (value: unknown) =>
  Buffer.from(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : '', 'hex');
/** Payhip signs with a hash of the API key. Keep that hash, and the key is never stored. */
export const payhipSignature = (key: string) => digest(key).toString('hex');

export interface Payment {
  metric: 'orders' | 'renewals' | 'refunds';
  identity: string;
  at: number;
}
/** Undefined when the call does not come from the service. Null when there is nothing to count. */
export function payment(
  source: PaymentSource,
  secret: string,
  raw: Buffer,
  headers: Headers,
): Payment | null | undefined {
  if (source === 'buymeacoffee') {
    const mac = hex(headers.get('x-signature-sha256'));
    if (!same(createHmac('sha256', secret).update(raw).digest(), mac)) return;
    const event = object(JSON.parse(raw.toString('utf8')));
    const type = text(event.type);
    // The dashboard sends test events with the same signature.
    if (event.live_mode !== true) return null;
    const metric = type.endsWith('.refunded')
      ? 'refunds'
      : [
            'donation.created',
            'extra_purchase.created',
            'commission_order.created',
            'wishlist_payment.created',
            'membership.started',
            'recurring_donation.started',
          ].includes(type)
        ? 'orders'
        : undefined;
    return metric
      ? { metric, identity: String(event.event_id ?? ''), at: Number(event.created) * 1000 }
      : null;
  }
  if (source === 'kofi') {
    const body = object(JSON.parse(new URLSearchParams(raw.toString('utf8')).get('data') ?? '{}'));
    const token = body.verification_token;
    if (typeof token !== 'string' || !same(digest(token), digest(secret))) return;
    const identity = text(body.kofi_transaction_id);
    // The test button on Ko-fi sends the real token with a made-up number.
    if (/^0{8}-/.test(identity)) return null;
    const renewal =
      body.is_subscription_payment === true && body.is_first_subscription_payment !== true;
    return {
      metric: renewal ? 'renewals' : 'orders',
      identity,
      at: Date.parse(text(body.timestamp)),
    };
  }
  const event = object(JSON.parse(raw.toString('utf8')));
  if (!same(hex(event.signature), hex(secret))) return;
  if (event.type !== 'paid' && event.type !== 'refunded') return null;
  if (event.type === 'paid') array(event.items);
  return {
    metric: event.type === 'paid' ? 'orders' : 'refunds',
    identity: text(event.id),
    at: Number(event.type === 'paid' ? event.date : event.date_refunded) * 1000,
  };
}
