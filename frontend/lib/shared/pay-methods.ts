/** How a family pays for a lesson, outside the site. */
export const PAY_METHODS = ['paybox', 'bit', 'cash'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export const PAY_METHOD_NAME: Readonly<Record<PayMethod, string>> = Object.freeze({ paybox: 'PayBox', bit: 'ביט', cash: 'מזומן' });

export const isPayMethod = (v: unknown): v is PayMethod => (PAY_METHODS as readonly unknown[]).includes(v);
