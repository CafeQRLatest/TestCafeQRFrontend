// Kitchen "ready" status, derived from order lines. Used by every screen that shows it.
import api from './api';

const LABELS = { PENDING: 'Pending', PARTIALLY_READY: 'Partially Ready', READY: 'Ready' };
const DEVICE_KEY = 'kitchenDeviceId';

export const activeLines = (order) =>
  (order?.lines || []).filter((line) => line && line.isActive !== false && line.isactive !== 'N');

// A paid order stays on the kitchen screens until it is ready, but can no longer be settled or changed.
export const isPaidOrder = (order) =>
  ['COMPLETED', 'PAID'].includes(String(order?.orderStatus || '').toUpperCase());

export function summarizeKitchen(order) {
  const lines = activeLines(order);
  const total = lines.length;
  const ready = lines.filter((line) => line.readyAt).length;
  let state = null;
  if (total) {
    if (ready === total) state = 'READY';
    else state = ready ? 'PARTIALLY_READY' : 'PENDING';
  }
  return { state, label: state ? LABELS[state] : null, ready, total };
}

// A paid order leaves the kitchen screens as soon as its last item is marked.
export const withoutFinishedPaid = (orders) =>
  (orders || []).filter((order) => !isPaidOrder(order) || summarizeKitchen(order).state !== 'READY');

// Which orders the order panel's Kitchen tab lists.
export function belongsOnKitchenTab(order) {
  if (isPaidOrder(order)) {
    const { state } = summarizeKitchen(order);
    return Boolean(state) && state !== 'READY';
  }
  const status = String(order?.orderStatus || '').toUpperCase();
  if (['CANCELLED', 'VOID', 'CLOSED'].includes(status)) return false;
  return ['KITCHEN', 'IN_PROGRESS', 'READY'].includes(status)
    || Boolean(order?.tableNumber || order?.tableId)
    || String(order?.fulfillmentType || '').toUpperCase() === 'DINE_IN';
}

// Settlement waits while an item can still be ticked. A line without a key cannot be, so it never holds it up.
export const awaitingKitchen = (order) => activeLines(order).some((line) => line.kitchenKey && !line.readyAt);

// The one switch under Send to Kitchen for ticks, ready times, marking and holding back payment.
export const isItemReadyOn = (config) => config?.kitchenItemReadyEnabled === true;

// The server applies the same rule.
export const blocksSettlement = (config, order) => isItemReadyOn(config) && awaitingKitchen(order);

// The server sends UTC without a zone, which Date.parse would read as this device's local time.
const utcMillis = (value) => {
  const text = String(value);
  return Date.parse(/Z|[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text}Z`);
};

export function minutesTaken(sentAt, readyAt) {
  if (!sentAt || !readyAt) return null;
  const elapsed = utcMillis(readyAt) - utcMillis(sentAt);
  // Never negative: the ready time comes from the tapping device's clock.
  return Number.isNaN(elapsed) ? null : Math.max(0, Math.floor(elapsed / 60000));
}

// One tap applied to one line, by the server's rule: only a newer tap counts.
function applyTap(line, { ready, tappedAt, deviceId }) {
  if (line.kitchenChangedAt && utcMillis(tappedAt) <= utcMillis(line.kitchenChangedAt)) return line;
  const next = { ...line, kitchenChangedAt: tappedAt };
  if (Boolean(ready) !== Boolean(line.readyAt)) {
    next.readyAt = ready ? tappedAt : null;
    next.readyBy = null;
    next.readyDevice = deviceId || null;
  }
  return next;
}

export function markLines(orders, keys, tap) {
  const wanted = new Set(keys || []);
  return (orders || []).map((order) => {
    if (!order?.lines?.some((line) => wanted.has(line.kitchenKey))) return order;
    return {
      ...order,
      lines: order.lines.map((line) => (wanted.has(line.kitchenKey) ? applyTap(line, tap) : line)),
    };
  });
}

// Taps still waiting to sync, laid over orders that came from the server or the cache.
export function applyQueuedMarks(orders, operations) {
  return (operations || [])
    .filter((op) => String(op?.path || '').endsWith('/kitchen-ready'))
    .filter((op) => String(op.status || '').toUpperCase() === 'PENDING' && op.payload?.tappedAt)
    .sort((a, b) => Date.parse(a.payload.tappedAt) - Date.parse(b.payload.tappedAt))
    .reduce((result, op) => markLines(result, op.payload.keys, op.payload), orders || []);
}

function deviceId() {
  let id = window.localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = window.crypto?.randomUUID?.() || `kitchen-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function sendKitchenMark(orderId, keys, ready) {
  return api.post(`/api/v1/orders/${orderId}/kitchen-ready`, {
    keys,
    ready,
    tappedAt: new Date().toISOString(),
    deviceId: deviceId(),
  });
}

/** Newest order first, by a time that marking does not move, so a card stays under the cook's finger. */
export const byOrderTime = (a, b) => {
  const time = (order) => new Date(order.orderDate || order.createdAt || order.created_at || 0).getTime();
  return time(b) - time(a);
};
