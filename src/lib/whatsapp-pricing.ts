// What each template category means and what Meta charges for it (India).
// Rates are approximate, set by Meta, and change from time to time:
// update PRICING_AS_OF and the prices here when Meta publishes new rates.

import type { TemplateCategory } from '@/lib/template-builder';

export const PRICING_AS_OF = 'Nov 2026';
export const PRICING_CURRENCY = '₹';

export interface CategoryInfo {
  value: TemplateCategory;
  label: string;
  /** Approximate Meta charge per delivered message in India, before GST. */
  pricePerMessage: number;
  summary: string;
  useFor: string[];
  avoid: string;
}

export const CATEGORY_INFO: CategoryInfo[] = [
  {
    value: 'UTILITY',
    label: 'Utility',
    pricePerMessage: 0.115,
    summary: 'Updates about something the customer already asked for or signed up for.',
    useFor: [
      'Reply to an enquiry with the details they requested',
      'Class schedule or batch timing',
      'Fee due / payment received',
      'Appointment or demo confirmation',
    ],
    avoid: 'No offers, discounts or "join now" lines. If it promotes anything, WhatsApp changes it to Marketing.',
  },
  {
    value: 'MARKETING',
    label: 'Marketing',
    pricePerMessage: 0.8631,
    summary: 'Anything that promotes, sells or invites, including messages to old or cold leads.',
    useFor: [
      'Offers and discounts',
      'New course or batch announcements',
      'Event / webinar invites',
      'Re-engaging old leads',
    ],
    avoid: 'Costs about 7 times more than Utility, so use Utility when the message is a genuine update.',
  },
];

export function formatPrice(amount: number): string {
  return `${PRICING_CURRENCY}${amount < 1 ? amount.toFixed(3).replace(/0$/, '') : amount.toFixed(2)}`;
}

/** Approximate cost of `count` delivered messages, before GST. */
export function estimateCost(category: TemplateCategory, count: number): number {
  const info = CATEGORY_INFO.find((c) => c.value === category);
  return info ? info.pricePerMessage * count : 0;
}

export const PRICING_NOTES = [
  'You pay only for delivered template messages. Failed or undelivered messages are free.',
  'Creating, editing or deleting templates is free. Image headers cost the same as text.',
  'Normal replies within 24 hours of the customer’s last message are free up to Meta’s monthly limit.',
  'Prices are approximate, set by Meta, exclude GST and can change. WhatsApp may also re-categorise a template after review.',
];
