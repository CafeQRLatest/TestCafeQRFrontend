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

/** Takeaway always sells every sellable product, so it can never be hidden per product. */
export function isFilterableChannel(channel) {
  return channel !== 'TAKEAWAY';
}

/**
 * True unless the product's hiddenChannels (enum names) includes the channel.
 * Missing/null hiddenChannels means visible on every channel; TAKEAWAY is never filtered.
 */
export function isProductVisibleOnChannel(product, channel) {
  if (!isFilterableChannel(channel)) return true;
  const hidden = product?.hiddenChannels;
  return !(Array.isArray(hidden) && hidden.includes(channel));
}

/**
 * Channels the owner can hide a product on, in fixed display order, limited to the
 * channels the client has switched on in Configurations. Takeaway is never offered (it
 * always sells every product). Every flag is treated as on only when truthy (a missing
 * config offers no options).
 *
 * @param {object} [config] client configuration
 * @returns {Array<{ key: string, label: string }>}
 */
export function getChannelOptions(config) {
  const options = [];
  if (config?.onlineDeliveryEnabled) options.push({ key: 'DELIVERY', label: 'Delivery' });
  if (config?.qrOrderingEnabled) options.push({ key: 'QR_SCAN', label: 'QR Scan' });
  if (config?.tableManagementEnabled) options.push({ key: 'TABLE', label: 'Table Ordering' });
  return options;
}
