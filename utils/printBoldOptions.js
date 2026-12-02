// utils/printBoldOptions.js
// Per-section bold toggles for thermal templates (KOT and Final Bill Receipt).
// `key` = template field, `ls` = localStorage suffix (PRINT_<KOT|RECEIPT>_BOLD_<ls>),
// `group` = 'heading' | 'body' (used by the "Headings" preset), `def` = default.
// Defaults match the printing behaviour from before these toggles existed.
const o = (key, ls, label, group, def) => ({ key, ls, label, group, def });

export const BOLD_OPTIONS = {
  kot: [
    o('boldRestaurantName', 'RESTAURANT_NAME', 'Restaurant name', 'heading', true),
    o('boldHeader', 'HEADER', 'Header text', 'heading', false),
    o('boldEditedBanner', 'EDITED_BANNER', '** EDITED ORDER **', 'heading', true),
    o('boldDateTime', 'DATE_TIME', 'Date & time', 'body', false),
    o('boldOrderNo', 'ORDER_NO', 'Sale order no.', 'body', false),
    o('boldStaff', 'STAFF', 'Updated by (staff)', 'body', false),
    o('boldCustomerCount', 'CUSTOMER_COUNT', 'No. of customers', 'body', false),
    o('boldCustomer', 'CUSTOMER', 'Customer', 'body', false),
    o('boldInstructions', 'INSTRUCTIONS', 'Instructions', 'body', true),
    o('boldDailyBillNo', 'DAILY_BILL_NO', 'Daily bill number', 'heading', true),
    o('boldTable', 'TABLE', 'Table / order type', 'heading', true),
    o('boldItemHeader', 'ITEM_HEADER', 'ITEM / QTY heading', 'heading', false),
    o('boldItems', 'ITEMS', 'Items', 'body', true),
    o('boldItemNotes', 'ITEM_NOTES', 'Item notes', 'body', true),
    o('boldRemovedTitle', 'REMOVED_TITLE', '*** REMOVED ITEMS *** title', 'heading', true),
    o('boldRemovedItems', 'REMOVED_ITEMS', 'Removed items', 'body', true),
    o('boldFooter', 'FOOTER', 'Footer text', 'heading', false),
  ],
  receipt: [
    o('boldRestaurantName', 'RESTAURANT_NAME', 'Restaurant name', 'heading', true),
    o('boldAddress', 'ADDRESS', 'Address', 'body', false),
    o('boldPhone', 'PHONE', 'Contact no.', 'body', false),
    o('boldFssai', 'FSSAI', 'FSSAI license', 'body', false),
    o('boldTaxId', 'TAX_ID', 'GSTIN / tax ID', 'body', false),
    o('boldDateTime', 'DATE_TIME', 'Date & time', 'body', false),
    o('boldInvoiceNo', 'INVOICE_NO', 'Invoice & bill no.', 'body', false),
    o('boldOrderType', 'ORDER_TYPE', 'Order type', 'body', false),
    o('boldCustomer', 'CUSTOMER', 'Customer & loyalty points', 'body', false),
    o('boldRemarks', 'REMARKS', 'Remarks', 'body', false),
    o('boldDailyBillNo', 'DAILY_BILL_NO', 'Daily bill number', 'heading', true),
    o('boldHeader', 'HEADER', 'Header text', 'heading', false),
    o('boldItemHeader', 'ITEM_HEADER', 'ITEM / QTY / RATE heading', 'heading', false),
    o('boldItems', 'ITEMS', 'Items', 'body', false),
    o('boldGrossTotal', 'GROSS_TOTAL', 'Gross / items total', 'body', false),
    o('boldDiscount', 'DISCOUNT', 'Discount & loyalty discount', 'body', false),
    o('boldSubtotal', 'SUBTOTAL', 'Subtotal', 'body', false),
    o('boldTax', 'TAX', 'Tax / GST lines', 'body', false),
    o('boldRoundOff', 'ROUND_OFF', 'Round off', 'body', false),
    o('boldGrandTotal', 'GRAND_TOTAL', 'Grand total', 'heading', true),
    o('boldUpiLabel', 'UPI_LABEL', 'SCAN & PAY VIA UPI', 'heading', true),
    o('boldFooter', 'FOOTER', 'Footer text', 'heading', false),
    o('boldBillFooter', 'BILL_FOOTER', 'Bill footer message', 'body', false),
    o('boldPoweredBy', 'POWERED_BY', 'Powered by line', 'body', false),
  ],
};

export const boldDefaults = (kind) =>
  Object.fromEntries(BOLD_OPTIONS[kind].map((o) => [o.key, o.def]));

export const isBold = (template, kind, key) => {
  const v = template?.[key];
  if (typeof v === 'boolean') return v;
  return BOLD_OPTIONS[kind].find((o) => o.key === key)?.def ?? false;
};

// preset: 'none' | 'headings' | 'all'
export const boldPresetValues = (kind, preset) =>
  Object.fromEntries(BOLD_OPTIONS[kind].map((o) => [
    o.key,
    preset === 'all' ? true : preset === 'headings' ? o.group === 'heading' : false,
  ]));

export const currentBoldPreset = (template, kind) => {
  for (const preset of ['none', 'headings', 'all']) {
    const vals = boldPresetValues(kind, preset);
    if (Object.entries(vals).every(([k, v]) => isBold(template, kind, k) === v)) return preset;
  }
  return 'custom';
};

export function syncBoldToLocalStorage(kind, template) {
  const prefix = kind === 'kot' ? 'PRINT_KOT_BOLD_' : 'PRINT_RECEIPT_BOLD_';
  BOLD_OPTIONS[kind].forEach((o) => {
    localStorage.setItem(prefix + o.ls, isBold(template, kind, o.key) ? '1' : '0');
  });
}

// Reads the synced bold flags for a document from localStorage (used by the thermal printers).
export function readBoldFromLocalStorage(kind) {
  const prefix = kind === 'kot' ? 'PRINT_KOT_BOLD_' : 'PRINT_RECEIPT_BOLD_';
  const out = {};
  BOLD_OPTIONS[kind].forEach((opt) => {
    let v = opt.def;
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(prefix + opt.ls) : null;
      if (raw === '1' || raw === 'true') v = true;
      else if (raw === '0' || raw === 'false') v = false;
    } catch { /* ignore */ }
    out[opt.key] = v;
  });
  return out;
}
