// Product ordering channels a POS screen can sell on.
// Mirrors the backend ProductChannel values accepted by GET /api/v1/pos/sale/products.
// QR_SCAN is customer-facing only and is never a POS channel.

/**
 * Resolves the product channel for the current POS screen.
 * Order creation derives its own channel server-side from fulfillmentType; this is
 * only used to ask the server for the product list visible on that channel.
 *
 * @param {{ isTakeawayOrder?: boolean, isDeliveryOrder?: boolean, isCounter?: boolean }} [mode]
 * @returns {'TABLE' | 'TAKEAWAY' | 'DELIVERY'}
 */
export function getPosChannel({ isTakeawayOrder, isDeliveryOrder, isCounter } = {}) {
  if (isDeliveryOrder) return 'DELIVERY';
  if (isTakeawayOrder || isCounter) return 'TAKEAWAY';
  // Mode not known yet (flags undefined): fall back to the server default.
  if (isTakeawayOrder === undefined && isDeliveryOrder === undefined) return 'TAKEAWAY';
  return 'TABLE';
}

/**
 * True unless the product's hiddenChannels (enum names) includes the channel.
 * Missing/null hiddenChannels means visible on every channel.
 */
export function isProductVisibleOnChannel(product, channel) {
  const hidden = product?.hiddenChannels;
  return !(Array.isArray(hidden) && hidden.includes(channel));
}
