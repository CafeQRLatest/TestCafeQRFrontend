/**
 * utils/enteredAmounts.js
 *
 * Display-only helpers for printed documents (receipt, invoice PDF) that work from SAVED order/invoice lines.
 *
 * Saved discounts are customer-visible (face) amounts. For an EXCLUSIVE taxed line the discount the cashier
 * entered was pre-tax (100 - 10 = 90, +5% = 94.50), so its face value is 10.50. Documents show the amounts
 * "as entered": EXCLUSIVE lines pre-tax, INCLUSIVE (packaged / MRP) and NONE lines in face amounts.
 * Mirrors gross_entered_amount / discount_entered_amount in orderCalculations.js. Totals are never changed.
 */

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pick(line, keys) {
  for (const k of keys) {
    if (line?.[k] !== undefined && line?.[k] !== null && line?.[k] !== '') return line[k];
  }
  return undefined;
}

function isPreTaxLine(line) {
  const type = String(pick(line, ['taxType', 'tax_type', 'tax_type_resolved']) || '').trim().toUpperCase();
  const rate = num(pick(line, ['taxRate', 'tax_rate', 'taxSnapshotRate', 'tax_snapshot_rate']));
  return type === 'EXCLUSIVE' && rate > 0;
}

/**
 * Ratio (entered / face) to apply to saved face discount figures.
 * Returns 1 when lines carry no discount or no tax-type information (leaves the figures untouched).
 */
export function enteredDiscountRatio(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return 1;
  let face = 0;
  let entered = 0;
  let hasTaxType = false;
  for (const line of lines) {
    const d = num(pick(line, ['discountAmount', 'discount_amount']));
    if (pick(line, ['taxType', 'tax_type', 'tax_type_resolved']) !== undefined) hasTaxType = true;
    face += d;
    if (isPreTaxLine(line)) {
      const rate = num(pick(line, ['taxRate', 'tax_rate', 'taxSnapshotRate', 'tax_snapshot_rate']));
      entered += d / (1 + rate / 100);
    } else {
      entered += d;
    }
  }
  if (!hasTaxType || face <= 0) return 1;
  return entered / face;
}

/**
 * Gross as entered: sum of unit price × quantity. Unit price is the ex-tax price on EXCLUSIVE lines and the
 * MRP / face price on INCLUSIVE lines, so no conversion is needed. Returns null when it cannot be derived.
 */
export function enteredGrossFromLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const total = lines.reduce(
    (s, l) => s + num(pick(l, ['unitPrice', 'unit_price', 'price'])) * num(pick(l, ['quantity', 'qty']) ?? 1),
    0
  );
  return total > 0 ? total : null;
}

/** Discount of one saved line as entered (pre-tax for EXCLUSIVE taxed lines, face otherwise). */
export function enteredLineDiscount(line) {
  const face = num(pick(line, ['discountAmount', 'discount_amount']));
  if (face <= 0 || !isPreTaxLine(line)) return face;
  const rate = num(pick(line, ['taxRate', 'tax_rate', 'taxSnapshotRate', 'tax_snapshot_rate']));
  return face / (1 + rate / 100);
}
