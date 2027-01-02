/*
 * Order lines as the edit screen holds them. One product can sit on two lines that the kitchen marks
 * separately (their kitchenKey differs), so those are never folded into one.
 */

const sameItem = (a, b) => {
  if ((a.kitchenKey || null) !== (b.kitchenKey || null)) return false;
  if (a.cartKey && a.cartKey === b.cartKey) return true;
  const productId = String(a.productId || '');
  return Boolean(productId) && productId === String(b.productId || '')
    && String(a.variantId || 'base') === String(b.variantId || 'base');
};

export function consolidateLines(lines) {
  const consolidated = [];
  lines.forEach((line) => {
    const existing = consolidated.find((other) => sameItem(other, line));
    if (existing) {
      existing.quantity += line.quantity;
      existing.originalQuantity = (existing.originalQuantity || 0) + (line.originalQuantity || 0);
      return;
    }
    // The screen finds rows by cartKey, so each row needs its own.
    const taken = consolidated.some((other) => other.cartKey === line.cartKey);
    consolidated.push({ ...line, cartKey: taken ? `${line.cartKey}:${line.kitchenKey || consolidated.length}` : line.cartKey });
  });
  return consolidated;
}

export function quantityByVariant(lines) {
  return lines.reduce((totals, line) => {
    if (line.variantId) {
      const key = String(line.variantId);
      totals[key] = (totals[key] || 0) + line.quantity;
    }
    return totals;
  }, {});
}

/** Brings the lines of one item to a new total, changing the latest ones first. */
export function resizeLines(lines, quantity) {
  let change = quantity - lines.reduce((sum, line) => sum + line.quantity, 0);
  const resized = [...lines];
  for (let i = resized.length - 1; i >= 0 && change !== 0; i -= 1) {
    const next = Math.max(0, resized[i].quantity + change);
    change -= next - resized[i].quantity;
    resized[i] = { ...resized[i], quantity: next };
  }
  return resized.filter((line) => line.quantity > 0);
}
