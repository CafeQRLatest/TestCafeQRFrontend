// utils/printUtils.js
const ESC = "\x1b";
const GS = "\x1d";

import { billSectionHeading } from './combinedBill';
import { readBoldFromLocalStorage } from "./printBoldOptions";
import { formatTzDate } from './timezoneUtils';
import { buildUpiUri, buildEscposQrCommands } from './upiQrGenerator';
import { formatQty } from '../components/CounterSale/domain/quantity';
import { buildTaxBreakdown } from './taxSplit';
import { enteredDiscountRatio } from './enteredAmounts';

function b(n) {
  return String.fromCharCode(n & 0xff);
}
function b2(n) {
  return b(n & 0xff) + b((n >> 8) & 0xff);
}

// ESC/POS Modes
const MODE_RESET = ESC + "!" + b(0);
const MODE_BOLD = ESC + "E" + b(49);
const MODE_NO_BOLD = ESC + "E" + b(48);
const MODE_DOUBLE = ESC + "!" + b(0x11); // Double-height + Double-width
const MODE_NORMAL = ESC + "!" + b(0);
const MODE_TALL = ESC + "!" + b(0x01); // double-height only

// Alignment Commands
const ALIGN_LEFT = ESC + "a" + b(48);
const ALIGN_CENTER = ESC + "a" + b(49);
const ALIGN_RIGHT = ESC + "a" + b(50);

// character size magnification
const SIZE_1X = GS + "!" + b(0x00); // 1x width, 1x height
const SIZE_2X = GS + "!" + b(0x11); // 2x width, 2x height
const SIZE_2H = GS + "!" + b(0x01); // 1x width, 2x height

const DEFAULT_BILL_FOOTER_TEXT = "Please consume the food within 2 hours";

function getLocalString(key, fallback = "") {
  try {
    if (typeof window === "undefined") return fallback;
    const v = window.localStorage.getItem(key);
    return v !== null ? v : fallback;
  } catch {
    return fallback;
  }
}

function getLocalBool(key, fallback = true) {
  try {
    if (typeof window === "undefined") return fallback;
    const v = window.localStorage.getItem(key);
    if (v === "true" || v === "1") return true;
    if (v === "false" || v === "0") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function isDisableEscMargins() {
  return typeof window !== 'undefined' && (localStorage.getItem('DISABLE_ESC_MARGINS') === '1' || localStorage.getItem('DISABLE_ESC_MARGINS') === 'true');
}

function getFontSizeCmd(size) {
  if (size === 'DOUBLE') return SIZE_2X;
  // ESC/POS only supports whole-number multipliers; 1.5x prints double-height (same column count).
  if (size === 'DOUBLE_HEIGHT' || size === 'ONE_HALF') return SIZE_2H;
  if (size === 'DOUBLE_WIDTH') return GS + "!" + b(0x10);
  return SIZE_1X;
}

export function parseDate(raw) {
  if (!raw) return new Date();
  if (raw instanceof Date) return raw;
  let s = String(raw);
  // Backend timestamps are UTC. If the time part has no zone designator
  // (Z, +hh:mm, -hh:mm), mark it as UTC. Only look after the 'T' —
  // the date part always contains '-'.
  const tIdx = s.indexOf('T');
  if (tIdx >= 0 && !/[Zz+-]/.test(s.slice(tIdx + 1))) {
    s += 'Z';
  }
  const d = new Date(s);
  return isNaN(d) ? new Date() : d;
}

function pickValue(obj, keys, fallback = undefined) {
  for (const key of keys) {
    const value = obj?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return fallback;
}

function pickNumber(obj, keys, fallback = 0) {
  const value = Number(pickValue(obj, keys, fallback));
  return Number.isFinite(value) ? value : fallback;
}

function pickOptionalNumber(obj, keys) {
  const value = pickValue(obj, keys, undefined);
  if (value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function pickBool(obj, keys, fallback = true) {
  const value = pickValue(obj, keys, undefined);
  if (value === undefined) return fallback;
  if (value === true || value === "true" || value === "1") return true;
  if (value === false || value === "false" || value === "0") return false;
  return fallback;
}

function parseDeliveryDetails(description) {
  if (!description || typeof description !== 'string') return null;
  const emailMatch = description.match(/email:(.*?)(?=\s+\w+:|$)/);
  const nameMatch = description.match(/name:(.*?)(?=\s+\w+:|$)/);
  const phoneMatch = description.match(/phone:(.*?)(?=\s+\w+:|$)/);
  const addressMatch = description.match(/address:(.*?)(?=\s+\w+:|$)/);
  const noteMatch = description.match(/note:(.*?)(?=\s+\w+:|$)/);

  if (!emailMatch && !nameMatch && !phoneMatch && !addressMatch && !noteMatch) {
    return null;
  }

  return {
    email: emailMatch ? emailMatch[1].trim() : '',
    name: nameMatch ? nameMatch[1].trim() : '',
    phone: phoneMatch ? phoneMatch[1].trim() : '',
    address: addressMatch ? addressMatch[1].trim() : '',
    note: noteMatch ? noteMatch[1].trim() : ''
  };
}

function extractOrderRemarks(order) {
  const raw = pickValue(order, ["remarks", "special_instructions", "specialInstructions", "instructions", "description"], "");
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) return '';
  const delivery = parseDeliveryDetails(str);
  if (delivery) {
    return delivery.note || '';
  }
  return str;
}

function customerDisplay(order) {
  const customers = Array.isArray(order?.customers) ? order.customers : [];
  if (customers.length) {
    return customers
      .map((customer) => {
        const name = String(customer?.name || '').trim();
        const phone = String(customer?.phone || '').trim();
        if (name && phone) return `${name} (${phone})`;
        return name || phone;
      })
      .filter(Boolean)
      .join(', ');
  }
  const custName = String(pickValue(order, ["customer_name", "customerName"], "")).trim();
  const custPhone = String(pickValue(order, ["customer_phone", "customerPhone"], "")).trim();
  if (custName && custPhone) return `${custName} (${custPhone})`;
  return custName || custPhone;
}

const ORDER_ITEM_KEYS = ["lines", "orderLines", "lineItems", "order_items", "orderItems", "items"];

function getCategoryName(raw, menu) {
  const category = raw?.category ?? raw?.categoryName ?? raw?.category_name ?? menu?.category ?? menu?.categoryName;
  if (!category) return "";
  if (typeof category === "string") return category;
  return String(category.name || category.categoryName || category.label || "").trim();
}

function normalizeDisplayItem(raw) {
  const menu = raw?.menu_items || raw?.menuItem || raw?.product || raw?.productDto || raw?.item || {};
  const name = String(
    pickValue(
      raw,
      ["productName", "product_name", "product_name_snapshot", "menuItemName", "menu_item_name", "item_name", "itemName", "displayName", "display_name", "name", "description"],
      pickValue(menu, ["name", "productName", "product_name", "menuItemName", "item_name", "itemName", "displayName"], "Item")
    ) || "Item"
  ).trim() || "Item";
  const quantity = pickNumber(raw, ["quantity", "qty"], 1);
  const price = pickNumber(
    raw,
    ["unitPrice", "unit_price", "price", "rate", "unitPriceIncTax", "unit_price_inc_tax"],
    0
  );
  const lineDisc = pickNumber(raw, ["line_discount_amount", "lineDiscountAmount"], 0);
  const orderShare = pickNumber(raw, ["order_discount_share", "orderDiscountShare"], 0);
  const discount = pickNumber(raw, ["discountAmount", "discount_amount"], lineDisc + orderShare);
  const taxAmount = pickNumber(raw, ["taxAmount", "tax_amount"], 0);
  const lineTotal = pickNumber(
    raw,
    ["lineTotal", "line_total", "total", "amount", "totalPrice"],
    price * quantity
  );

  return {
    name,
    variant_name: pickValue(raw, ["variantName", "variant_name", "variantname"], pickValue(menu, ["variantName", "variant_name"], undefined)),
    quantity,
    price,
    line_discount_amount: lineDisc,
    order_discount_share: orderShare,
    discount_amount: discount,
    tax_amount: taxAmount,
    tax_rate: pickNumber(raw, ["taxRate", "tax_rate", "taxSnapshotRate", "tax_snapshot_rate"], 0),
    tax_type: pickValue(raw, ["taxType", "tax_type"], undefined),
    taxable_amount: pickNumber(raw, ["taxableAmount", "taxable_amount"], 0),
    line_total: lineTotal,
    productId: pickValue(raw, ["productId", "product_id", "pid", "id"], pickValue(menu, ["id", "productId"], undefined)),
    is_packaged_good: Boolean(
      pickValue(raw, ["isPackagedGood", "is_packaged_good", "is_packaged"], pickValue(menu, ["isPackagedGood", "is_packaged_good"], false))
    ),
    category: getCategoryName(raw, menu),
    uom_precision: raw?.uom_precision ?? raw?.uomPrecision ?? menu?.uomPrecision ?? menu?.uom?.uomPrecision,
    description: pickValue(raw, ["description", "notes", "line_notes", "itemNotes", "kitchenNote", "kitchen_note"], null) || null,
    line_name: getLineCustomName(raw) || null,
  };
}

export function toDisplayItems(order) {
  const source = ORDER_ITEM_KEYS
    .map(key => order?.[key])
    .find(items => Array.isArray(items) && items.length > 0);

  if (!source) return [];

  return source
    .map(normalizeDisplayItem)
    .filter(item => item.name || Number(item.quantity) > 0 || Number(item.price) > 0);
}

function getOrderTypeLabel(order) {
  if (!order) return "";
  const tableNumber = pickValue(order, ["table_label", "tableLabel", "table_number", "tableNumber"], null);
  if (tableNumber && tableNumber !== null)
    return `Dine in (Table ${tableNumber})`;
  const type = String(pickValue(order, ["fulfillment_type", "fulfillmentType", "order_type", "orderType"], "")).toLowerCase();
  if (type === "parcel" || type === "takeaway") return "Takeaway";
  if (type === "delivery") return "Delivery";
  if (type === "dine_in" || type === "dine-in") return "Dine in";
  return "";
}

function getKotReference(order) {
  const saleOrderNo = String(pickValue(order, ["order_no", "orderNo", "saleOrderNo", "sale_order_no"], "")).trim();
  if (saleOrderNo) return saleOrderNo;

  return order?.id?.slice(0, 8)?.toUpperCase() || "N/A";
}

function getTableHighlightLabel(order) {
  const type = String(pickValue(order, ["fulfillment_type", "fulfillmentType", "order_type", "orderType"], "")).toLowerCase();
  if (type === "parcel" || type === "takeaway") {
    return "TAKEAWAY";
  }
  if (type === "delivery") {
    return "DELIVERY";
  }

  const tableNumber = String(pickValue(order, ["table_label", "tableLabel", "table_number", "tableNumber"], "")).trim();
  const isIgnoredTable = !tableNumber || ["null", "undefined", "n/a", "na", "-"].includes(tableNumber.toLowerCase());

  if (!isIgnoredTable) {
    return `TABLE: ${tableNumber}`;
  }

  return getOrderTypeLabel(order).toUpperCase();
}

function wrapText(text, width) {
  if (!text) return [];
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (t.length <= width) line = t;
    else {
      if (line) lines.push(line);
      line = w.length > width ? w.slice(0, width) : w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function clip(s, w) {
  const x = String(s ?? "");
  return x.length > w ? x.slice(0, w) : x;
}
function rightAlign(s, w) {
  const x = clip(s, w);
  return " ".repeat(Math.max(0, w - x.length)) + x;
}
function rightAlignEnd(s, w) {
  const x = String(s ?? "");
  const y = x.length > w ? x.slice(-w) : x;
  return " ".repeat(Math.max(0, w - y.length)) + y;
}
function leftAlign(s, w) {
  const x = clip(s, w);
  return x + " ".repeat(Math.max(0, w - x.length));
}
function center(s, w) {
  const x = clip(s, w);
  const padL = Math.max(0, Math.floor((w - x.length) / 2));
  return " ".repeat(padL) + x;
}

function kvLine(label, value, W) {
  const l = String(label);
  const v = String(value);
  if (l.length + v.length + 1 > W) return `${l} ${v}`;
  return l + " ".repeat(W - l.length - v.length) + v;
}

function kvLineScaled(label, value, W, scaleW = 1) {
  const effW = Math.max(10, Math.floor(W / scaleW));
  return kvLine(label, value, effW);
}

function pushWrappedCenteredText(lines, text, W, layout) {
  const value = String(text || "").trim();
  if (!value) return;
  value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((line) => {
    wrapText(line, W).forEach((wrapped) => {
      lines.push(withMargins(center(wrapped, W), layout));
    });
  });
}

function getLocalNumAny(keys, fallback = 0, allowZero = false) {
  const list = Array.isArray(keys) ? keys : [keys];
  try {
    if (typeof window === "undefined") return fallback;
    for (const key of list) {
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === "") continue;
      const value = Number(raw);
      if (Number.isFinite(value) && (allowZero ? value >= 0 : value > 0)) {
        return value;
      }
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function getDocumentString(documentKey, suffix, genericKey, fallback = "") {
  const prefix = documentKey === "KOT" ? "PRINT_KOT_" : "PRINT_RECEIPT_";
  return getLocalString(prefix + suffix, getLocalString(genericKey, fallback));
}

function getDocumentBool(documentKey, suffix, genericKey, fallback = true) {
  const prefix = documentKey === "KOT" ? "PRINT_KOT_" : "PRINT_RECEIPT_";
  return getLocalBool(prefix + suffix, getLocalBool(genericKey, fallback));
}

/** Per-order display name typed in the open-price popup (never the product master). */
export function getLineCustomName(line) {
  const v = line?.lineName ?? line?.line_name;
  const t = typeof v === "string" ? v.trim() : "";
  return t || "";
}

/**
 * Returns a copy of `order` whose lines show their per-order custom name (open-price items)
 * instead of the product name. Lines without a custom name keep the product name.
 * `documentKey` ("KOT" | "RECEIPT") is kept for callers but no longer changes the result.
 * Safe to call more than once.
 */
export function applyLineCustomNames(order, documentKey = "RECEIPT") {
  if (!order || typeof order !== "object") return order;
  let changed = false;
  const next = { ...order };
  for (const key of ORDER_ITEM_KEYS) {
    const arr = order[key];
    if (!Array.isArray(arr) || !arr.length) continue;
    next[key] = arr.map((l) => {
      const custom = getLineCustomName(l);
      if (!custom) return l;
      changed = true;
      return { ...l, productName: custom, product_name: custom, name: custom, item_name: custom, itemName: custom, displayName: custom, display_name: custom };
    });
  }
  return changed ? next : order;
}

function fmtRate(n) {
  const x = Number(n || 0);
  if (!Number.isFinite(x)) return "0";
  return Number.isInteger(x) ? String(x) : x.toFixed(2);
}

function getReceiptWidthCols(restaurantProfile, documentKey = "RECEIPT") {
  const prefix = documentKey === "KOT" ? "PRINT_KOT_" : "PRINT_RECEIPT_";
  const fromLocal = getLocalNumAny([`${prefix}WIDTH_COLS`, "PRINT_WIDTH_COLS"], 0);
  const fromProfile = Number(restaurantProfile?.receipt_cols || 0) || 0;
  const paperMm = getLocalNumAny([`${prefix}PAPER_MM`, "PRINT_PAPER_MM"], 0);
  const autoDefault = paperMm >= 76 ? 48 : 32;
  const cols = fromLocal || fromProfile || autoDefault;
  return Math.max(20, Math.min(64, cols));
}

function getLayout(restaurantProfile, documentKey = "RECEIPT") {
  const prefix = documentKey === "KOT" ? "PRINT_KOT_" : "PRINT_RECEIPT_";
  const cols = getReceiptWidthCols(restaurantProfile, documentKey);
  const paperMm = getLocalNumAny([`${prefix}PAPER_MM`, "PRINT_PAPER_MM"], cols >= 48 ? 80 : 58);
  const dotWidth = getLocalNumAny([`${prefix}PRINTABLE_DOTS`], paperMm >= 76 ? 576 : 384);
  const defaultMargin = paperMm >= 76 ? 12 : 0;
  const leftDots = getLocalNumAny([`${prefix}LEFT_MARGIN_DOTS`, "PRINT_LEFT_MARGIN_DOTS"], defaultMargin, true);
  const rightDots = getLocalNumAny([`${prefix}RIGHT_MARGIN_DOTS`, "PRINT_RIGHT_MARGIN_DOTS"], defaultMargin, true);
  const areaDots = Math.max(200, dotWidth - leftDots - rightDots);
  const guardColsDefault = 0;
  const guardCols = getLocalNumAny([`${prefix}GUARD_COLS`, "PRINT_GUARD_COLS"], guardColsDefault, true);
  const safeCols = getLocalNumAny([`${prefix}SAFE_COLS`, "PRINT_SAFE_COLS"], 0, true);
  const charDots = 12;
  const maxColsFromDots = Math.floor(areaDots / charDots);
  const marginCols = 0;
  const innerCols = Math.max(16, Math.min(cols - guardCols - safeCols, maxColsFromDots));

  return {
    cols,
    innerCols,
    marginCols,
    paperMm,
    dotWidth,
    leftDots,
    rightDots,
    areaDots,
    guardCols,
    maxColsFromDots,
  };
}

function withMargins(line, layout) {
  return " ".repeat(layout.marginCols) + clip(line, layout.innerCols);
}

function escposPageSetup(layout) {
  const disableMargins = isDisableEscMargins();
  if (disableMargins) return "";
  
  let cmd = ESC + "@"; // hard reset
  cmd += ESC + " " + b(0) +    // right-side character spacing = 0
         ESC + "a" + b(48);    // left align (default)

  if (layout.leftDots > 0) {
    cmd += GS + "L" + b2(layout.leftDots);
  }
  if (layout.leftDots > 0 || layout.rightDots > 0 || (layout.paperMm >= 76 && layout.areaDots < layout.dotWidth)) {
    cmd += GS + "W" + b2(layout.areaDots);
  }

  cmd += ESC + "M" + b(48) +   // Font A
         ESC + "E" + b(0);     // bold off
         
  return cmd;
}

function buildLogoEscPos(restaurantProfile) {
  const bits = restaurantProfile?.print_logo_bitmap;
  const cols = Number(restaurantProfile?.print_logo_cols || 0);
  const rows = Number(restaurantProfile?.print_logo_rows || 0);
  if (!bits || !cols || !rows || bits.length !== cols * rows) return "";
  const bytesPerRow = Math.ceil(cols / 8);
  let out = "";
  out += ALIGN_CENTER;
  out += GS + "v" + "0" + b(0) + b2(bytesPerRow) + b2(rows);
  for (let y = 0; y < rows; y++) {
    for (let bx = 0; bx < bytesPerRow; bx++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = bx * 8 + bit;
        if (x < cols && bits[y * cols + x] === "1") byte |= 0x80 >> bit;
      }
      out += b(byte);
    }
  }
  out += "\r\n";
  out += ALIGN_LEFT;
  return out;
}

// amountW = chars needed for the largest amount the bill can show (5 integer digits + decimals).
function getBillCols(innerW, hasDiscount, amountW = 8) {
  const showDiscCol = false;
  const gaps = showDiscCol ? 4 : 3;
  // Qty fits the 4-decimal maximum (e.g. 12.3456 = 7 chars) plus a space.
  let qty = innerW >= 38 ? 8 : 7;
  // Rate and total must fit 5-digit amounts; a narrower column silently drops leading digits (rightAlignEnd).
  let rate = Math.max(amountW, innerW >= 44 ? 7 : innerW >= 38 ? 7 : 5);
  let disc = showDiscCol ? (innerW >= 44 ? 7 : 6) : 0;
  let total = Math.max(amountW, innerW >= 44 ? 8 : innerW >= 38 ? 7 : 7);
  const fixed = qty + rate + total + disc + gaps;
  let name = innerW - fixed;
  if (name < 8) {
    qty = 7; rate = Math.max(amountW, 5); disc = 0; total = Math.max(amountW, 7);
    const fixed2 = qty + rate + total + disc + gaps;
    name = Math.max(6, innerW - fixed2);
  }
  return { name, qty, rate, disc, total, showDiscCol };
}

export function buildKotText(order, restaurantProfile) {
  try {
    const disableEsc = isDisableEscMargins();
    const MODE_BOLD = ESC + "E" + b(49);
    const MODE_NO_BOLD = ESC + "E" + b(48);
    const ALIGN_LEFT = disableEsc ? "" : (ESC + "a" + b(48));
    const ALIGN_CENTER = disableEsc ? "" : (ESC + "a" + b(49));
    const ALIGN_RIGHT = disableEsc ? "" : (ESC + "a" + b(50));
    const SIZE_1X = GS + "!" + b(0x00);

    const items = toDisplayItems(applyLineCustomNames(order, "KOT"));
    const _rawRemoved = Array.isArray(order?.removed_items) && order.removed_items.length
      ? order.removed_items
      : Array.isArray(order?.removedItems) && order.removedItems.length
        ? order.removedItems
        : [];
    const removedItems = _rawRemoved.filter((ri) => Number(ri?.quantity ?? ri?.qty ?? 0) > 0);

    const layout = getLayout(restaurantProfile, "KOT");
    const W = layout.innerCols;
    const dashes = () => "-".repeat(W);

    const restaurantName = String(
      restaurantProfile?.restaurant_name ||
      order?.restaurant_name ||
      "RESTAURANT"
    ).toUpperCase();

    const kotReference = getKotReference(order);
    const tableLabel = getTableHighlightLabel(order);

    const orderDate = parseDate(pickValue(order, ["created_at", "createdAt", "order_date", "orderDate"], Date.now()));
    const profileTz = order?.timezone || restaurantProfile?.timezone || null;
    const dateStr = formatTzDate(orderDate, profileTz, {
      format: "date",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    const timeStr = formatTzDate(orderDate, profileTz, {
      format: "time",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    // Qty fits the 4-decimal maximum (e.g. 12.3456 = 7 chars) plus a space.
    const qtyW = 8;
    const nameW = Math.max(10, W - (qtyW + 1));
    const lines = [];

    const is80 = layout.paperMm >= 76;

    const tFontSize = getDocumentString("KOT", "TITLE_FONT_SIZE", "PRINT_KOT_TITLE_FONT_SIZE", is80 ? 'DOUBLE' : 'NORMAL');
    const bFontSize = getDocumentString("KOT", "FONT_SIZE", "PRINT_KOT_FONT_SIZE", is80 ? 'DOUBLE' : 'NORMAL');
    const dbFontSize = getDocumentString("KOT", "DAILY_BILL_NO_FONT_SIZE", "PRINT_KOT_DAILY_BILL_NO_FONT_SIZE", 'NORMAL');
    const showRestaurantName = getDocumentBool("KOT", "SHOW_RESTAURANT_NAME", "PRINT_SHOW_RESTAURANT_NAME", true);
    const showDailyBillNo = getDocumentBool("KOT", "SHOW_DAILY_BILL_NO", "PRINT_SHOW_DAILY_BILL_NO", true);
    const showCustomerDetails = getDocumentBool("KOT", "SHOW_CUSTOMER_DETAILS", "PRINT_SHOW_CUSTOMER_DETAILS", true);
    const showTableLabel = getDocumentBool("KOT", "SHOW_TABLE_LABEL", "PRINT_SHOW_TABLE_LABEL", true);
    const showInstructions = getDocumentBool("KOT", "SHOW_INSTRUCTIONS", "PRINT_KOT_SHOW_INSTRUCTIONS", true);
    const showCreatedBy = getDocumentBool("KOT", "SHOW_CREATED_BY", "PRINT_KOT_SHOW_CREATED_BY", false);
    const kotHeader = getLocalString('PRINT_KOT_HEADER', '*** KOT ***');
    const kotFooter = getLocalString('PRINT_KOT_FOOTER', '*** SEND TO KITCHEN ***');
    // Per-section bold toggles (Templates & Paper > KOT). Defaults match the previous fixed behaviour.
    const bold = readBoldFromLocalStorage("kot");
    const B = (on) => (on ? MODE_BOLD : MODE_NO_BOLD);
    const wrapBold = (on, text) => (on ? MODE_BOLD + text + MODE_NO_BOLD : text);

    const titleScale = (tFontSize === 'DOUBLE' || tFontSize === 'DOUBLE_WIDTH') ? 2 : 1;
    const effTitleW = Math.max(8, Math.floor(W / titleScale));

    lines.push(ALIGN_CENTER);
    if (showRestaurantName) {
      wrapText(restaurantName, effTitleW).forEach((l) => {
        lines.push(
          B(bold.boldRestaurantName) +
          getFontSizeCmd(tFontSize) +
          withMargins(disableEsc ? center(l, effTitleW) : l, layout) +
          SIZE_1X +
          MODE_NO_BOLD
        );
      });
    }
    lines.push(ALIGN_LEFT);
    lines.push(withMargins(dashes(), layout));
    if (kotHeader && kotHeader.trim()) {
      lines.push(wrapBold(bold.boldHeader, withMargins(center(kotHeader, W), layout)));
    }
    const isEditedOrder = Boolean(order?.is_edited || order?.isEdited);
    if (isEditedOrder) {
      lines.push(ALIGN_CENTER);
      lines.push(wrapBold(bold.boldEditedBanner, center("** EDITED ORDER **", W)));
      lines.push(ALIGN_LEFT);
    }
    lines.push(wrapBold(bold.boldDateTime, withMargins(`${dateStr} ${timeStr}`, layout)));
    // 58mm paper holds 32 columns; wrap the number rather than let clip() cut its suffix off.
    const saleOrderLine = `Sale Order No: ${kotReference}`;
    if (saleOrderLine.length <= layout.innerCols) {
      lines.push(wrapBold(bold.boldOrderNo, withMargins(saleOrderLine, layout)));
    } else {
      lines.push(wrapBold(bold.boldOrderNo, withMargins('Sale Order No:', layout)));
      lines.push(wrapBold(bold.boldOrderNo, withMargins(kotReference, layout)));
    }
    const dailyBillNo = pickValue(order, ["dailyBillNo", "daily_bill_no"], null);
    const updatedByRaw = String(pickValue(order, ["updatedByName", "updated_by_name", "updatedBy", "updated_by"], '')).trim();
    const staffName = updatedByRaw && updatedByRaw.toUpperCase() !== 'SYSTEM' && !updatedByRaw.includes('(customer)') ? updatedByRaw : '';
    if (showCreatedBy && staffName) {
      lines.push(wrapBold(bold.boldStaff, withMargins(`Updated by: ${staffName}`, layout)));
    }
    const customerCount = pickValue(order, ["number_of_customers", "numberOfCustomers", "numberofcustomers"], null);
    if (customerCount)
      lines.push(wrapBold(bold.boldCustomerCount, withMargins(`No. of Customers: ${customerCount}`, layout)));

    const customerText = customerDisplay(order);
    const inst = extractOrderRemarks(order);

    if (showCustomerDetails && customerText) lines.push(wrapBold(bold.boldCustomer, withMargins(`Customer: ${customerText}`, layout)));
    if (showInstructions && inst) {
      lines.push(withMargins(dashes(), layout));
      const remSize = getDocumentString("KOT", "REMARKS_FONT_SIZE", "PRINT_KOT_REMARKS_FONT_SIZE", 'NORMAL');
      const remW = Math.max(8, Math.floor(W / ((remSize === 'DOUBLE' || remSize === 'DOUBLE_WIDTH') ? 2 : 1)));
      lines.push(getFontSizeCmd(remSize) + withMargins(wrapBold(bold.boldInstructions, "Instructions:"), layout) + SIZE_1X);
      inst.split('\n').map(s => s.trim()).filter(Boolean).forEach(line => {
        wrapText(line, remW).forEach(wl => {
          lines.push(getFontSizeCmd(remSize) + withMargins(wrapBold(bold.boldInstructions, wl), layout) + SIZE_1X);
        });
      });
    }

    if (showDailyBillNo && dailyBillNo) {
      lines.push(withMargins(dashes(), layout));
      lines.push(B(bold.boldDailyBillNo) + getFontSizeCmd(dbFontSize) + withMargins(`Daily Bill No: ${dailyBillNo}`, layout) + SIZE_1X + MODE_NO_BOLD);
    }

    lines.push(withMargins(dashes(), layout));

    if (showTableLabel && tableLabel) {
      const tableScale = (tFontSize === 'DOUBLE' || tFontSize === 'DOUBLE_WIDTH') ? 2 : 1;
      const effTableW = Math.max(8, Math.floor(W / tableScale));
      lines.push(ALIGN_CENTER);
      wrapText(tableLabel.toUpperCase(), effTableW).forEach((l) => {
        lines.push(
          B(bold.boldTable) +
          getFontSizeCmd(tFontSize) +
          withMargins(disableEsc ? center(l, effTableW) : l, layout) +
          SIZE_1X +
          MODE_NO_BOLD
        );
      });
      lines.push(ALIGN_LEFT);
      lines.push(withMargins(dashes(), layout));
    }

    if (items.length) {
      const itemScale = (bFontSize === 'DOUBLE' || bFontSize === 'DOUBLE_WIDTH') ? 2 : 1;
      const itemCols = Math.max(16, Math.floor(W / itemScale));
      const itemQtyW = itemScale === 2 ? 7 : qtyW;
      const itemNameW = Math.max(8, itemCols - itemQtyW - 1);

      lines.push(wrapBold(bold.boldItemHeader, withMargins(leftAlign("ITEM", nameW) + " " + rightAlign("QTY", qtyW), layout)));
      lines.push(withMargins(dashes(), layout));
      lines.push(B(bold.boldItems) + getFontSizeCmd(bFontSize));
      items.forEach((it) => {
        let baseName = it.name || "Item";
        if (it.variant_name) {
          const suffix = ` (${it.variant_name})`;
          if (baseName.endsWith(suffix)) {
            baseName = baseName.slice(0, -suffix.length);
          }
        }
        const displayName = it.variant_name ? `${baseName} (${it.variant_name})` : baseName;
        const nameLines = wrapText(displayName || "Item", itemNameW);
        const qtyNum = Number(it?.quantity || 1);
        const p = Number.isInteger(it?.uom_precision) ? it.uom_precision : qtyNum % 1 === 0 ? 0 : 2;
        if (!nameLines.length) return;
        const qty = rightAlign(formatQty(qtyNum, p), itemQtyW);
        lines.push(withMargins(leftAlign(nameLines[0], itemNameW) + " " + qty, layout));
        for (let i = 1; i < nameLines.length; i++) lines.push(withMargins(nameLines[i], layout));
        // Item-level kitchen note
        const itemNote = String(it?.description || it?.notes || it?.line_notes || it?.itemNotes || "").trim();
        if (itemNote) {
          lines.push(SIZE_1X + MODE_NO_BOLD);
          const noteSize = getDocumentString("KOT", "ITEM_NOTES_FONT_SIZE", "PRINT_KOT_ITEM_NOTES_FONT_SIZE", 'NORMAL');
          const noteW = Math.max(8, Math.floor(W / ((noteSize === 'DOUBLE' || noteSize === 'DOUBLE_WIDTH') ? 2 : 1)));
          wrapText(`  >> ${itemNote}`, noteW).forEach(noteLine => {
            lines.push(getFontSizeCmd(noteSize) + withMargins(wrapBold(bold.boldItemNotes, noteLine), layout) + SIZE_1X);
          });
          lines.push(B(bold.boldItems) + getFontSizeCmd(bFontSize));
        }
      });
      lines.push(SIZE_1X + MODE_NO_BOLD);
    }

    if (removedItems.length) {
      lines.push(withMargins(dashes(), layout));
      lines.push(wrapBold(bold.boldRemovedTitle, withMargins(center("*** REMOVED ITEMS ***", W), layout)));
      lines.push(wrapBold(bold.boldItemHeader, withMargins(leftAlign("ITEM", nameW) + " " + rightAlign("QTY", qtyW), layout)));
      lines.push(B(bold.boldRemovedItems));
      removedItems.forEach((ri) => {
        const riName = ri.name || ri.productName || ri.product_name || ri.item_name || "Item";
        const riVariant = ri.variant_name || ri.variantName || ri.variant_label || null;
        const displayName = riVariant ? `${riName} (${riVariant})` : riName;
        const nameLines = wrapText(displayName, nameW);
        const qtyNum = Number(ri?.quantity ?? ri?.qty ?? 1);
        const p = Number.isInteger(ri?.uom_precision) ? ri.uom_precision : qtyNum % 1 === 0 ? 0 : 2;
        if (!nameLines.length) return;
        const qty = rightAlign(formatQty(qtyNum, p), qtyW);
        lines.push(withMargins(leftAlign("- " + nameLines[0], nameW) + " " + qty, layout));
        for (let i = 1; i < nameLines.length; i++) lines.push(withMargins("  " + nameLines[i], layout));
      });
      lines.push(MODE_NO_BOLD);
    }

    lines.push(withMargins(dashes(), layout));
    if (kotFooter && kotFooter.trim()) {
      lines.push(wrapBold(bold.boldFooter, withMargins(center(kotFooter, W), layout)));
    }
    lines.push("");

    return escposPageSetup(layout) + lines.join("\n");
  } catch (e) {
    console.error(e);
    return "PRINT ERROR";
  }
}

export async function downloadTextAndShare(order, bill, restaurantProfile) {
  try {
    const text = buildReceiptText(order, bill, restaurantProfile)
      .replace(/[\x00-\x1f\x7f]/g, (c) => c === "\n" || c === "\r" || c === "\t" ? c : "")
      .trim();
    const orderId = order?.id?.slice(0, 8)?.toUpperCase() || "N/A";
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `BILL-${orderId}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return { success: true, method: "download" };
  } catch (error) {
    console.error(error);
    return { success: false, error: error?.message || String(error) };
  }
}

export function buildReceiptText(order, bill, restaurantProfile) {
  try {
    const disableEsc = isDisableEscMargins();
    const MODE_BOLD = ESC + "E" + b(49);
    const MODE_NO_BOLD = ESC + "E" + b(48);
    const ALIGN_LEFT = disableEsc ? "" : (ESC + "a" + b(48));
    const ALIGN_CENTER = disableEsc ? "" : (ESC + "a" + b(49));
    const ALIGN_RIGHT = disableEsc ? "" : (ESC + "a" + b(50));
    const SIZE_1X = GS + "!" + b(0x00);

    const items = toDisplayItems(applyLineCustomNames(order, "RECEIPT"));
    const layout = getLayout(restaurantProfile, "RECEIPT");
    const W = layout.innerCols;
    const dashes = () => "-".repeat(W);

    const restaurantName = String(
      restaurantProfile?.restaurant_name ||
      order?.restaurant_name ||
      "RESTAURANT"
    ).toUpperCase();

    const addressParts = [
      restaurantProfile?.shipping_address_line1,
      restaurantProfile?.shipping_address_line2,
      restaurantProfile?.shipping_city,
      restaurantProfile?.shipping_address_state,
      restaurantProfile?.shipping_pincode,
    ].filter(Boolean);
    const address = addressParts.length ? addressParts.join(", ") : order?.restaurant_address || "";

    const phone = restaurantProfile?.shipping_phone || restaurantProfile?.phone || order?.restaurant_phone || "";
    const taxLabel = String(restaurantProfile?.tax_label_global || 'GST').toUpperCase();
    const taxIdLabel = taxLabel === 'GST' ? 'GSTIN' : taxLabel === 'VAT' ? 'VAT No.' : `${taxLabel} ID`;
    const orderType = getOrderTypeLabel(order);
    const invoiceNo = pickValue(bill, ["invoice_no", "invoiceNo"], pickValue(order, ["invoice_no", "invoiceNo"], ""));
    const billNo = pickValue(bill, ["bill_no", "billNo"], pickValue(order, ["bill_no", "billNo"], ""));

    const orderDate = parseDate(pickValue(order, ["created_at", "createdAt", "order_date", "orderDate"], Date.now()));
    const profileTz = order?.timezone || restaurantProfile?.timezone || null;
    const dateStr = formatTzDate(orderDate, profileTz, {
      format: "date",
      day: "2-digit",
      month: "2-digit",
      year: "numeric"
    });
    const timeStr = formatTzDate(orderDate, profileTz, {
      format: "time",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    const roundOff = pickNumber(order, ["round_off_amount", "roundOffAmount"], pickNumber(bill, ["round_off_amount", "roundOffAmount"], 0));
    const oTotalTax = pickNumber(order, ["total_tax", "totalTax", "totalTaxAmount"], pickNumber(bill, ["total_tax", "totalTax", "tax_total", "taxTotal"], 0));
    const explicitGrandTotal = pickOptionalNumber(order, ["grandTotal", "grand_total"])
      ?? pickOptionalNumber(bill, ["grandTotal", "grand_total"]);
    const explicitInvoiceTotal = pickOptionalNumber(order, ["totalAmount", "total_amount"])
      ?? pickOptionalNumber(bill, ["totalAmount", "total_amount"]);
    const oGrandTotal = explicitGrandTotal ?? explicitInvoiceTotal ?? 0;
    const hasRoundOff = Math.abs(roundOff) > 0.001;
    const invoiceTotal = Math.max(0, hasRoundOff ? oGrandTotal - roundOff : (explicitInvoiceTotal ?? oGrandTotal));
    const subtotalTaxable = Math.max(0, Number((invoiceTotal - oTotalTax).toFixed(2)));
    const isInclusiveOrder = (order?.prices_include_tax === true || order?.pricesIncludeTax === true || bill?.prices_include_tax === true || bill?.pricesIncludeTax === true);
    const isAllPackaged = items.length > 0 && items.every(it => it.is_packaged_good);
    const isInclusiveMode = isAllPackaged || isInclusiveOrder;

    const hasLineDiscount = items.some((it) => Number(it.discount_amount || 0) > 0.001);

    const is80 = layout.paperMm >= 76;

    const tFontSize = getDocumentString("RECEIPT", "TITLE_FONT_SIZE", "PRINT_TITLE_FONT_SIZE", is80 ? 'DOUBLE' : 'NORMAL');
    const bFontSize = getDocumentString("RECEIPT", "FONT_SIZE", "PRINT_FONT_SIZE", 'NORMAL');
    const totalFontSize = getDocumentString("RECEIPT", "TOTAL_FONT_SIZE", "PRINT_TOTAL_FONT_SIZE", 'DOUBLE');
    const dbFontSize = getDocumentString("RECEIPT", "DAILY_BILL_NO_FONT_SIZE", "PRINT_DAILY_BILL_NO_FONT_SIZE", 'NORMAL');
    const showRestaurantName = getDocumentBool("RECEIPT", "SHOW_RESTAURANT_NAME", "PRINT_SHOW_RESTAURANT_NAME", true);
    const showDailyBillNo = getDocumentBool("RECEIPT", "SHOW_DAILY_BILL_NO", "PRINT_SHOW_DAILY_BILL_NO", true);
    const showCustomerDetails = getDocumentBool("RECEIPT", "SHOW_CUSTOMER_DETAILS", "PRINT_SHOW_CUSTOMER_DETAILS", true);
    const showTableLabel = getDocumentBool("RECEIPT", "SHOW_TABLE_LABEL", "PRINT_SHOW_TABLE_LABEL", true);
    const showFssai = getDocumentBool("RECEIPT", "SHOW_FSSAI", "PRINT_SHOW_FSSAI", true);
    const showGstBreakdown = getDocumentBool("RECEIPT", "SHOW_GST_BREAKDOWN", "PRINT_SHOW_GST_BREAKDOWN", true);
    const showRemarks = getDocumentBool("RECEIPT", "SHOW_REMARKS", "PRINT_SHOW_REMARKS", true);

    // Per-section bold toggles (Templates & Paper > Final Bill Receipt).
    const bold = readBoldFromLocalStorage("receipt");
    const B = (on) => (on ? MODE_BOLD : MODE_NO_BOLD);
    // Wrap every line pushed since `from` in bold.
    const boldFrom = (from, on) => {
      if (!on) return;
      for (let i = from; i < lines.length; i++) {
        if (lines[i]) lines[i] = MODE_BOLD + lines[i] + MODE_NO_BOLD;
      }
    };

    const receiptHeader = getLocalString('PRINT_RECEIPT_HEADER', '*** TAX INVOICE ***');
    const receiptFooter = getLocalString('PRINT_RECEIPT_FOOTER', '* THANK YOU! VISIT AGAIN !! *');
    const billFooterEnabled = pickBool(restaurantProfile, ["bill_footer_enabled", "billFooterEnabled"], true);
    const billFooterText = billFooterEnabled
      ? String(pickValue(restaurantProfile, ["bill_footer_text", "billFooter", "bill_footer"], "") || "").trim()
      : "";

    const itemScale = (bFontSize === 'DOUBLE' || bFontSize === 'DOUBLE_WIDTH') ? 2 : 1;
    const effW = Math.max(16, Math.floor(W / itemScale));
    const rawAmountDp = restaurantProfile?.currency_decimals;
    const amountDp = rawAmountDp != null && rawAmountDp !== '' && Number.isInteger(Number(rawAmountDp)) ? Number(rawAmountDp) : 2;
    const amountW = 5 + (amountDp > 0 ? amountDp + 1 : 0);
    const cols = getBillCols(effW, hasLineDiscount, amountW);
    const { name, qty, rate, disc, total, showDiscCol } = cols;
    const lines = [];

    const titleScale = (tFontSize === 'DOUBLE' || tFontSize === 'DOUBLE_WIDTH') ? 2 : 1;
    const effTitleW = Math.max(8, Math.floor(W / titleScale));

    lines.push(ALIGN_CENTER);
    if (showRestaurantName) {
      wrapText(restaurantName, effTitleW).forEach((l) => {
        lines.push(
          B(bold.boldRestaurantName) +
          getFontSizeCmd(tFontSize) +
          withMargins(disableEsc ? center(l, effTitleW) : l, layout) +
          SIZE_1X +
          MODE_NO_BOLD
        );
      });
    }
    lines.push(ALIGN_LEFT);

    const boldLine = (on, text) => (on ? MODE_BOLD + text + MODE_NO_BOLD : text);
    wrapText(address, W).forEach((l) => lines.push(boldLine(bold.boldAddress, withMargins(center(l, W), layout))));
    if (phone) lines.push(boldLine(bold.boldPhone, withMargins(center(`Contact No.: ${phone}`, W), layout)));
    if (showFssai && restaurantProfile?.fssai_license) lines.push(boldLine(bold.boldFssai, withMargins(center(`FSSAI: ${restaurantProfile.fssai_license}`, W), layout)));
    if (showGstBreakdown && (restaurantProfile?.tax_enabled || restaurantProfile?.tax_enabled === 'true' || restaurantProfile?.gst_enabled || restaurantProfile?.gst_enabled === 'true') && restaurantProfile?.gstin) {
      lines.push(boldLine(bold.boldTaxId, withMargins(center(`${taxIdLabel}: ${restaurantProfile.gstin}`, W), layout)));
    }
    lines.push(withMargins(dashes(), layout));
    lines.push(boldLine(bold.boldDateTime, withMargins(`${dateStr} ${timeStr}`, layout)));
    // A merged bill prints each invoice number above its own items instead.
    const sections = Array.isArray(order?.billSections) ? order.billSections : null;
    if (invoiceNo && !sections) lines.push(boldLine(bold.boldInvoiceNo, withMargins(`Invoice: ${invoiceNo}`, layout)));
    if (billNo) lines.push(boldLine(bold.boldInvoiceNo, withMargins(`Bill No: ${billNo}`, layout)));
    const dailyBillNo = pickValue(bill, ["dailyBillNo", "daily_bill_no"], pickValue(order, ["dailyBillNo", "daily_bill_no"], null));
    const shouldShowType = !restaurantProfile?.posType || String(restaurantProfile.posType).trim().toUpperCase() !== 'OTHERS';
    // Each section of a merged bill names its own table.
    if (showTableLabel && orderType && shouldShowType && !sections) lines.push(boldLine(bold.boldOrderType, withMargins(`Order Type: ${orderType}`, layout)));

    const customerText = customerDisplay(order);
    if (showCustomerDetails && customerText) {
      lines.push(boldLine(bold.boldCustomer, withMargins(`Customer: ${customerText}`, layout)));
      const custPts = pickOptionalNumber(order, ["customerLoyaltyPoints", "customer_loyalty_points", "loyaltyPoints", "loyalty_points"])
        ?? (Array.isArray(order?.customers) && order.customers[0]?.loyaltyPoints);
      if (custPts !== null && custPts !== undefined) {
        lines.push(boldLine(bold.boldCustomer, withMargins(`Loyalty Points: ${custPts} pts`, layout)));
      }
    }

    const receiptRemarks = extractOrderRemarks(order);
    if (showRemarks && receiptRemarks) {
      const remSize = getDocumentString("RECEIPT", "REMARKS_FONT_SIZE", "PRINT_REMARKS_FONT_SIZE", 'NORMAL');
      const remW = Math.max(8, Math.floor(W / ((remSize === 'DOUBLE' || remSize === 'DOUBLE_WIDTH') ? 2 : 1)));
      wrapText(`Remarks: ${receiptRemarks}`, remW).forEach(line => {
        lines.push(getFontSizeCmd(remSize) + boldLine(bold.boldRemarks, withMargins(line, layout)) + SIZE_1X);
      });
    }

    if (showDailyBillNo && dailyBillNo) {
      lines.push(withMargins(dashes(), layout));
      lines.push(B(bold.boldDailyBillNo) + getFontSizeCmd(dbFontSize) + withMargins(`Daily Bill No: ${dailyBillNo}`, layout) + SIZE_1X + MODE_NO_BOLD);
    }

    if (receiptHeader) {
      lines.push(withMargins(dashes(), layout));
      const headerStart = lines.length;
      pushWrappedCenteredText(lines, receiptHeader, W, layout);
      boldFrom(headerStart, bold.boldHeader);
    }

    lines.push(withMargins(dashes(), layout));
    let header = leftAlign("ITEM", name) + " " + rightAlign("QTY", qty) + " " + rightAlign("RATE", rate);
    if (showDiscCol) header += " " + rightAlign("DISC", disc);
    header += " " + rightAlign("TOTAL", total);

    if (itemScale === 2) {
      lines.push(B(bold.boldItemHeader) + getFontSizeCmd(bFontSize) + withMargins(header, layout) + SIZE_1X + MODE_NO_BOLD);
    } else {
      lines.push(bold.boldItemHeader ? MODE_BOLD + withMargins(header, layout) + MODE_NO_BOLD : withMargins(header, layout));
    }
    lines.push(withMargins(dashes(), layout));

    lines.push(B(bold.boldItems) + getFontSizeCmd(bFontSize));
    // Receipt setting: the name gets the full width and the amounts go on the line below it.
    const nameOnOwnLine = getDocumentBool("RECEIPT", "ITEM_NAME_OWN_LINE", "PRINT_ITEM_NAME_OWN_LINE", false);
    const pushItem = (it) => {
      const qtyNum = Number(it.quantity || 1);
      const rateNum = Number(it.price || 0);
      const lineTotalNum = rateNum * qtyNum;
      const label = it.variant_name ? `${it.name} (${it.variant_name})` : it.name;
      const nameLines = wrapText(label, nameOnOwnLine ? Math.max(8, Math.floor(W / itemScale)) : name);
      const qtyP = Number.isInteger(it?.uom_precision) ? it.uom_precision : Number.isInteger(qtyNum) ? 0 : 2;
      const qtyStr = formatQty(qtyNum, qtyP);
      const totalStr = lineTotalNum.toFixed(restaurantProfile?.currency_decimals ?? 2);
      if (nameOnOwnLine) nameLines.forEach((l) => lines.push(withMargins(l, layout)));
      let row = leftAlign(nameOnOwnLine ? "" : nameLines[0], name) + " " + rightAlignEnd(qtyStr, qty) + " " + rightAlignEnd(fmtRate(rateNum), rate);
      if (showDiscCol) row += " " + rightAlignEnd("", disc);
      row += " " + rightAlignEnd(totalStr, total);
      lines.push(withMargins(row, layout));
      for (let i = 1; !nameOnOwnLine && i < nameLines.length; i++) lines.push(withMargins(nameLines[i], layout));
    };
    if (sections) {
      sections.forEach((section) => {
        const heading = billSectionHeading(section);
        wrapText(heading, W).forEach((l) => lines.push(withMargins(l, layout)));
        toDisplayItems(applyLineCustomNames(section, "RECEIPT")).forEach(pushItem);
        lines.push(withMargins(kvLine("Order total:", fmtRate(section.total), W), layout));
      });
    } else {
      items.forEach(pushItem);
    }
    lines.push(SIZE_1X + MODE_NO_BOLD);

    lines.push(withMargins(dashes(), layout));
    const itemsGrossTotal = items.reduce((s, it) => s + (Number(it.price || 0) * Number(it.quantity || 1)), 0);
    const explicitTotalDiscount = pickOptionalNumber(order, ["totalDiscountAmount", "total_discount_amount"])
      ?? pickOptionalNumber(bill, ["totalDiscountAmount", "total_discount_amount"]);
    const lineDiscountTotal = items.reduce((s, it) => s + Number(it.discount_amount || 0), 0);
    const orderLevelDiscount = pickNumber(order, ["discount_amount", "discountAmount"], pickNumber(bill, ["discount_amount", "discountAmount"], 0));
    // Saved discounts are face (tax-inclusive) amounts; show EXCLUSIVE lines' discount as entered (pre-tax).
    const enteredRatio = enteredDiscountRatio(items);
    const totalReduction = Math.max(explicitTotalDiscount ?? 0, lineDiscountTotal + orderLevelDiscount) * enteredRatio;
    const shouldShowGrossTotal = totalReduction > 0.01 || Math.abs(itemsGrossTotal - subtotalTaxable) > 0.01;
    const shouldShowSubtotal = oTotalTax > 0.01 || totalReduction > 0.01 || shouldShowGrossTotal;

    if (shouldShowGrossTotal) {
      lines.push(boldLine(bold.boldGrossTotal, withMargins(kvLine(isInclusiveMode ? "Items Total:" : "Gross Total:", fmtRate(itemsGrossTotal), W), layout)));
    }

    const loyaltyAmt = pickNumber(order, ["loyalty_amount", "loyaltyAmount"], pickNumber(bill, ["loyalty_amount", "loyaltyAmount"], 0)) * enteredRatio;
    const redeemPts = pickNumber(order, ["redeem_points", "redeemPoints", "loyalty_points_redeemed", "loyaltyPointsRedeemed"], pickNumber(bill, ["redeem_points", "redeemPoints"], 0));
    const generalDisc = Math.max(0, totalReduction - loyaltyAmt);

    if (generalDisc > 0.01) {
      lines.push(boldLine(bold.boldDiscount, withMargins(kvLine("Discount:", "-" + fmtRate(generalDisc), W), layout)));
    }
    if (loyaltyAmt > 0.01) {
      const ptsSuffix = redeemPts > 0 ? ` (${redeemPts} pts):` : ":";
      lines.push(boldLine(bold.boldDiscount, withMargins(kvLine(`Loyalty Disc${ptsSuffix}`, "-" + fmtRate(loyaltyAmt), W), layout)));
    } else if (totalReduction > 0.01 && generalDisc <= 0.01) {
      lines.push(boldLine(bold.boldDiscount, withMargins(kvLine("Discount:", "-" + fmtRate(totalReduction), W), layout)));
    }
    if (shouldShowSubtotal) {
      lines.push(boldLine(bold.boldSubtotal, withMargins(kvLine("Subtotal:", fmtRate(subtotalTaxable), W), layout)));
    }
    if (showGstBreakdown && oTotalTax > 0.01) {
      // Components (names/%) come from Tax Settings; split only when enabled there.
      const rawDp = restaurantProfile?.currency_decimals;
      const taxDp = rawDp != null && rawDp !== '' && Number.isInteger(Number(rawDp)) ? Number(rawDp) : 2;
      const breakdown = buildTaxBreakdown({
        lines: items,
        totalTax: oTotalTax,
        taxRates: restaurantProfile?.tax_rates,
        splitEnabled: restaurantProfile?.tax_split_enabled === true || restaurantProfile?.tax_split_enabled === 'true',
        taxLabel,
        decimals: taxDp,
      });
      const inclSuffix = isInclusiveOrder ? " (incl)" : "";
      if (breakdown.isSplit) {
        breakdown.summaryLines.forEach((t) => {
          lines.push(boldLine(bold.boldTax, withMargins(kvLine(`${t.label}${inclSuffix}:`, fmtRate(t.amount), W), layout)));
        });
      } else {
        lines.push(boldLine(bold.boldTax, withMargins(kvLine(`${taxLabel}${inclSuffix}:`, fmtRate(oTotalTax), W), layout)));
      }
    }
    if (hasRoundOff) {
      lines.push(boldLine(bold.boldRoundOff, withMargins(kvLine("Round Off:", (roundOff > 0 ? "+" : "") + fmtRate(roundOff), W), layout)));
    }
    lines.push(withMargins(dashes(), layout));
    const totalScale = (totalFontSize === 'DOUBLE' || totalFontSize === 'DOUBLE_WIDTH') ? 2 : 1;
    const totalSizeCmd = getFontSizeCmd(totalFontSize);
    lines.push(B(bold.boldGrandTotal) + totalSizeCmd + withMargins(kvLineScaled("TOTAL:", fmtRate(oGrandTotal), W, totalScale), layout) + SIZE_1X + MODE_NO_BOLD);
    if (sections && Array.isArray(order.payments) && order.payments.length > 0) {
      const tenders = new Map();
      order.payments.forEach((p) => {
        const method = String(p.paymentMethod || '').toUpperCase();
        tenders.set(method, (tenders.get(method) || 0) + Number(p.amount || 0));
      });
      tenders.forEach((amount, method) => {
        lines.push(withMargins(kvLine(`${method}:`, amount.toFixed(amountDp), W), layout));
      });
    }

    lines.push(withMargins(dashes(), layout));

    const showUpiQr = getDocumentBool("RECEIPT", "SHOW_UPI_QR", "PRINT_SHOW_UPI_QR", true);
    const hasProfileUpiId = restaurantProfile != null && (
      Object.prototype.hasOwnProperty.call(restaurantProfile, "upi_id") ||
      Object.prototype.hasOwnProperty.call(restaurantProfile, "upiId")
    );
    const hasProfileUpiPayee = restaurantProfile != null && (
      Object.prototype.hasOwnProperty.call(restaurantProfile, "upi_payee_name") ||
      Object.prototype.hasOwnProperty.call(restaurantProfile, "upiPayeeName")
    );
    const upiId = String(
      hasProfileUpiId
        ? (restaurantProfile.upi_id ?? restaurantProfile.upiId ?? "")
        : getLocalString("PRINT_UPI_ID", "")
    ).trim();
    const upiPayeeName = String(
      hasProfileUpiPayee
        ? (restaurantProfile.upi_payee_name ?? restaurantProfile.upiPayeeName ?? "")
        : getLocalString("PRINT_UPI_PAYEE_NAME", restaurantName)
    ).trim() || restaurantName;

    if (!disableEsc && showUpiQr && upiId && upiId.includes('@')) {
      const billRef = invoiceNo || billNo || order?.order_no || order?.orderNo || (order?.id ? String(order.id).slice(0, 8).toUpperCase() : '');
      const upiUri = buildUpiUri({
        upiId,
        payeeName: upiPayeeName,
        amount: oGrandTotal,
        billRef,
        note: `Bill ${billRef}`.trim(),
        currencyCode: restaurantProfile?.currency_code,
        currencyDecimals: restaurantProfile?.currency_decimals,
      });

      if (upiUri) {
        lines.push(ALIGN_CENTER + boldLine(bold.boldUpiLabel, withMargins("SCAN & PAY VIA UPI", layout)));
        const qrCmd = buildEscposQrCommands(upiUri, { is80, moduleSize: is80 ? 6 : 5 });
        const SET_TIGHT_FEED = ESC + "3" + b(8); // Tight 8-dot line feed (~1mm) for post-symbol advance
        const RESET_FEED = ESC + "2";            // Reset to default line spacing (~30 dots)
        lines.push(SET_TIGHT_FEED + qrCmd + ALIGN_LEFT + RESET_FEED + withMargins(dashes(), layout));
      }
    }

    if (receiptFooter) {
      const footerStart = lines.length;
      pushWrappedCenteredText(lines, receiptFooter, W, layout);
      boldFrom(footerStart, bold.boldFooter);
    }
    if (billFooterText) {
      const bfStart = lines.length;
      pushWrappedCenteredText(lines, billFooterText, W, layout);
      boldFrom(bfStart, bold.boldBillFooter);
    }
    const poweredStart = lines.length;
    pushWrappedCenteredText(lines, "Powered by Cafe QR POS", W, layout);
    boldFrom(poweredStart, bold.boldPoweredBy);
    lines.push("");

    return escposPageSetup(layout) + buildLogoEscPos(restaurantProfile) + lines.join("\n");
  } catch (e) {
    console.error(e);
    return "PRINT ERROR";
  }
}

export async function downloadPdfAndShare(order, bill, restaurantProfile) {
  return downloadTextAndShare(order, bill, restaurantProfile);
}
