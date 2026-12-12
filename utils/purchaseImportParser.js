import * as XLSX from 'xlsx';
import { cleanStr, normalizeKey, matchBillItem, isIngredientProduct, resolveBillUom, parseBillDate } from './billScanMatching';

export const PURCHASE_TEMPLATE_HEADERS = [
  'Product Name',
  'Category',
  'HSN Code',
  'Part No.',
  'Qty',
  'Unit',
  'GST Rate (%)',
  'Purchase Rate (Excl. GST)',
  'Purchase Rate (Incl. GST)',
  'Discount (%)',
  'Taxable Amount',
  'Tax Amount',
  'Total Amount (Incl. GST)',
  'Supplier',
  'Invoice No.',
  'Notes',
];

export const PURCHASE_TEMPLATE_SAMPLE_ROWS = [
  [
    'Lighter',
    'Car Chargers, Cables & Lighters',
    '853690',
    'LTR-8536',
    20,
    'PCS',
    18,
    37.7,
    44.49,
    0,
    754.0,
    135.73,
    889.8,
    'Asiatick Auto Pvt Ltd',
    'INV-2026-001',
    'Sample packaged item',
  ],
  [
    'AUTO GLANZ WIPER WASH',
    'Car Care & Cleaning',
    '34029099',
    'AG-WW-01',
    2,
    'NOS',
    18,
    55.08,
    58.5,
    10,
    99.16,
    17.84,
    117.0,
    'Motobizz',
    'MB/26-27/4912',
    '10% discount applied on Rs.65 base rate',
  ],
];

export const PURCHASE_FIELD_DEFS = [
  { key: 'productName', label: 'Product Name', required: true, aliases: ['product name', 'particulars', 'description of goods', 'item description', 'item name', 'commodity', 'product', 'item', 'title', 'material name'] },
  { key: 'category', label: 'Category', required: false, aliases: ['category', 'item category', 'group', 'item group', 'dept', 'department', 'cat'] },
  { key: 'hsnCode', label: 'HSN / SAC Code', required: false, aliases: ['hsn code', 'hsn/sac', 'hsn', 'sac code', 'sac', 'tax code', 'commodity code'] },
  { key: 'productCode', label: 'Part No. / SKU', required: false, aliases: ['part no.', 'part no', 'part number', 'sku', 'item code', 'product code', 'model', 'barcode', 'ean', 'upc'] },
  { key: 'quantity', label: 'Quantity', required: true, aliases: ['qty', 'quantity', 'billed qty', 'inward qty', 'received qty', 'pcs'] },
  { key: 'unit', label: 'Unit (UOM)', required: false, aliases: ['unit', 'uom', 'uqc', 'unit of measure', 'qty unit', 'measure', 'per'] },
  { key: 'taxRate', label: 'GST / Tax %', required: false, aliases: ['gst rate (%)', 'gst rate', 'gst %', 'tax %', 'tax rate', 'vat %', 'vat rate', 'total gst %'] },
  { key: 'cgstRate', label: 'CGST %', required: false, aliases: ['cgst %', 'cgst rate'] },
  { key: 'sgstRate', label: 'SGST %', required: false, aliases: ['sgst %', 'sgst rate', 'utgst %'] },
  { key: 'igstRate', label: 'IGST %', required: false, aliases: ['igst %', 'igst rate'] },
  { key: 'rateExcl', label: 'Purchase Rate (Excl. Tax)', required: false, aliases: ['purchase rate (excl. gst)', 'rate (excl. gst)', 'excl. gst', 'rate excl tax', 'basic rate', 'unit cost', 'cost price', 'purchase price excl'] },
  { key: 'rateIncl', label: 'Purchase Rate (Incl. Tax)', required: false, aliases: ['purchase rate (incl. gst)', 'rate (incl. gst)', 'incl. gst', 'rate incl tax', 'landing rate', 'mrp rate'] },
  { key: 'rateGeneric', label: 'Unit Rate / Price (Fallback)', required: false, aliases: ['purchase rate', 'unit price', 'rate', 'price', 'cost'] },
  { key: 'discountPct', label: 'Discount (%)', required: false, aliases: ['discount (%)', 'discount %', 'disc %', 'disc pct'] },
  { key: 'discountAmt', label: 'Discount Amount', required: false, aliases: ['discount amount', 'disc amt', 'disc amount', 'discount val'] },
  { key: 'taxableAmount', label: 'Taxable Amount', required: false, aliases: ['taxable amount', 'taxable value', 'taxable val', 'net basic', 'sub total'] },
  { key: 'taxAmount', label: 'Tax Amount', required: false, aliases: ['tax amount', 'gst amount', 'total gst', 'vat amount', 'tax val'] },
  { key: 'totalAmount', label: 'Line Total (Incl. Tax)', required: false, aliases: ['total amount (incl. gst)', 'total amount', 'total value', 'net amount', 'line total', 'amount', 'val'] },
  { key: 'sellingPrice', label: 'Selling Price (Optional)', required: false, aliases: ['selling price', 'sale price', 'retail price', 'mrp'] },
  { key: 'supplier', label: 'Supplier / Vendor', required: false, aliases: ['supplier', 'supplier name', 'vendor', 'vendor name', 'party name', 'party'] },
  { key: 'supplierGstin', label: 'Supplier GSTIN / Tax ID', required: false, aliases: ['supplier gstin', 'vendor gstin', 'gstin', 'party gstin', 'vat id', 'tax id'] },
  { key: 'invoiceNo', label: 'Invoice / Bill No.', required: false, aliases: ['invoice no.', 'invoice no', 'invoice number', 'bill no.', 'bill no', 'bill number', 'voucher no', 'reference', 'ref no'] },
  { key: 'invoiceDate', label: 'Invoice Date', required: false, aliases: ['invoice date', 'bill date', 'purchase date', 'order date', 'date'] },
  { key: 'notes', label: 'Notes / Remarks', required: false, aliases: ['notes', 'remarks', 'remark', 'description', 'narration', 'comment'] },
];

const HEADER_DETECT_KEYWORDS = [
  'product name', 'particulars', 'description of goods', 'item description', 'item name',
  'hsn', 'hsn code', 'part no', 'sku', 'qty', 'quantity', 'unit', 'uom',
  'gst rate', 'tax %', 'purchase rate', 'taxable amount', 'tax amount', 'total amount',
  'supplier', 'vendor', 'invoice no', 'bill no', 'rate', 'price', 'amount',
];

const FOOTER_LABEL_RE = /^(sub\s*total|subtotal|grand\s*total|total|round\s*off|rounding|cgst|sgst|igst|utgst|freight|packing|tax\s*summary|summary)\b/i;

const STANDARD_TAX_SLABS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 9, 12, 14, 18, 28];

const COMPANY_SUFFIXES_RE = /\b(private limited|pvt\.?\s*ltd\.?|limited|ltd\.?|llp|llc|inc\.?|corp\.?|corporation|enterprises|enterprise|traders|trading|co\.?)\b/gi;

export const toNum = (val, fallback = 0) => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return fallback;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : fallback;
};

export const roundDp = (val, decimals = 2) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * factor) / factor;
};

export const sanitizeCodeText = (val) => {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s;
};

export const sanitizeUomLabel = (val, fallback = 'PCS') => {
  const s = cleanStr(val, fallback).replace(/\s+/g, ' ');
  return (s || fallback).slice(0, 20);
};

export const normalizeVendorKey = (name) => {
  const raw = cleanStr(name);
  if (!raw) return '';
  const core = raw.toLowerCase().replace(COMPANY_SUFFIXES_RE, ' ');
  return normalizeKey(core) || normalizeKey(raw);
};

export const matchVendorName = (supplierName, vendors = []) => {
  const exactKey = normalizeKey(supplierName);
  const coreKey = normalizeVendorKey(supplierName);
  if (!exactKey) return null;

  const exactMatch = vendors.find(v => normalizeKey(v?.name) === exactKey);
  if (exactMatch) return exactMatch;

  if (coreKey) {
    return vendors.find(v => normalizeVendorKey(v?.name) === coreKey) || null;
  }
  return null;
};

export const buildPurchaseTemplateCsv = () => {
  const escapeCell = (c) => {
    const s = String(c ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const rows = [PURCHASE_TEMPLATE_HEADERS, ...PURCHASE_TEMPLATE_SAMPLE_ROWS];
  return '\uFEFF' + rows.map(r => r.map(escapeCell).join(',')).join('\r\n');
};

export const buildPurchaseTemplateWorkbook = () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([PURCHASE_TEMPLATE_HEADERS, ...PURCHASE_TEMPLATE_SAMPLE_ROWS]);
  XLSX.utils.book_append_sheet(wb, ws, 'Purchase Import');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
};

const looksLikeBinarySpreadsheet = (bytes, fileName = '') => {
  const ext = cleanStr(fileName).toLowerCase();
  if (ext.endsWith('.xlsx') || ext.endsWith('.xls') || ext.endsWith('.ods') || ext.endsWith('.xlsb')) {
    return true;
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return true; // ZIP (xlsx/ods)
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf) return true; // OLE2 (xls)
  return false;
};

export const readPurchaseWorkbook = (arrayBuffer, fileName = '') => {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length === 0) {
    throw new Error('The uploaded file is empty.');
  }

  let workbook;
  if (looksLikeBinarySpreadsheet(bytes, fileName)) {
    workbook = XLSX.read(bytes, { type: 'array', cellDates: true });
  } else {
    let text = new TextDecoder('utf-8').decode(bytes);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    // raw: true keeps CSV codes like "853690", "00123", "4-128" untouched instead of Date-coercing
    workbook = XLSX.read(text, { type: 'string', raw: true });
  }

  if (!workbook?.SheetNames?.length) {
    throw new Error('No readable worksheets were found in this file.');
  }
  return workbook;
};

const normalizeHeaderCell = (val) => cleanStr(val).toLowerCase().replace(/\s+/g, ' ');

export const detectHeaderRowIndex = (rawRows = []) => {
  let bestIdx = 0;
  let bestScore = 0;
  const limit = Math.min(rawRows.length, 15);
  for (let r = 0; r < limit; r++) {
    const cells = (rawRows[r] || []).map(normalizeHeaderCell);
    let score = 0;
    for (const c of cells) {
      if (c && HEADER_DETECT_KEYWORDS.some(kw => c === kw || c.includes(kw))) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
};

const formatCellValue = (val) => {
  if (val instanceof Date && !isNaN(val.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())}`;
  }
  return val;
};

export const extractSheetTable = (sheet) => {
  if (!sheet) throw new Error('Worksheet is missing or unreadable.');
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  if (!rawRows || rawRows.length === 0) {
    throw new Error('The selected sheet is completely empty.');
  }

  const headerRowIndex = detectHeaderRowIndex(rawRows);
  const rawHeader = rawRows[headerRowIndex] || [];
  const used = new Map();
  const headers = rawHeader.map((h, i) => {
    const base = cleanStr(h) || `Column ${i + 1}`;
    const count = used.get(base) || 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });

  const rows = [];
  for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
    const arr = rawRows[r] || [];
    const hasAnyValue = arr.some(v => cleanStr(v) !== '');
    if (!hasAnyValue) continue;
    const obj = { __rowNumber: r + 1 };
    headers.forEach((hdr, idx) => {
      obj[hdr] = formatCellValue(arr[idx] ?? '');
    });
    rows.push(obj);
  }

  return { headerRowIndex, headers, rows };
};

export const autoMapColumns = (headers = []) => {
  const mapping = {};
  const normalizedHeaders = headers.map(h => ({
    raw: h,
    norm: normalizeHeaderCell(h),
    key: normalizeKey(h),
  }));

  const takenHeaders = new Set();

  // Pass 1: exact normalized / exact key matches
  for (const field of PURCHASE_FIELD_DEFS) {
    const exact = normalizedHeaders.find(h =>
      !takenHeaders.has(h.raw) &&
      field.aliases.some(alias => h.norm === alias || h.key === normalizeKey(alias))
    );
    if (exact) {
      mapping[field.key] = exact.raw;
      takenHeaders.add(exact.raw);
    }
  }

  // Pass 2: includes fallback for remaining fields
  for (const field of PURCHASE_FIELD_DEFS) {
    if (mapping[field.key]) continue;
    const partial = normalizedHeaders.find(h =>
      !takenHeaders.has(h.raw) &&
      field.aliases.some(alias => alias.length >= 3 && (h.norm.includes(alias) || alias.includes(h.norm)))
    );
    if (partial) {
      mapping[field.key] = partial.raw;
      takenHeaders.add(partial.raw);
    }
  }

  return mapping;
};

const isFooterSummaryRow = (name, row, mapping) => {
  const trimmed = cleanStr(name);
  if (!trimmed || !FOOTER_LABEL_RE.test(trimmed)) return false;
  const qtyVal = mapping.quantity ? toNum(row[mapping.quantity], NaN) : NaN;
  const skuVal = mapping.productCode ? sanitizeCodeText(row[mapping.productCode]) : '';
  const hsnVal = mapping.hsnCode ? sanitizeCodeText(row[mapping.hsnCode]) : '';
  return !Number.isFinite(qtyVal) && !skuVal && !hsnVal;
};

export const computeLineWarnings = (line) => {
  const warnings = [];
  if (toNum(line.quantity, 0) <= 0) warnings.push('INVALID_QTY');
  if (toNum(line.unitPrice, 0) <= 0) warnings.push('ZERO_COST');
  if (!cleanStr(line.hsnCode) && !cleanStr(line.matchedTaxCode)) warnings.push('MISSING_HSN');
  if (toNum(line.mathDelta, 0) > 1.0) warnings.push('MATH_MISMATCH');
  return warnings;
};

export const recalculateImportedLine = (line, field, value, decimals = 2) => {
  const updated = { ...line, [field]: value };
  const qty = Math.max(0, toNum(updated.quantity, 0));
  const unitPrice = Math.max(0, toNum(updated.unitPrice, 0));
  const taxRate = Math.max(0, toNum(updated.taxRate, 0));
  const gross = qty * unitPrice;

  if (field === 'discountPct') {
    const pct = Math.max(0, Math.min(100, toNum(value, 0)));
    updated.discountPct = pct;
    updated.discountAmount = roundDp(gross * (pct / 100), decimals);
  } else if (field === 'discountAmount') {
    const disc = Math.max(0, toNum(value, 0));
    updated.discountAmount = roundDp(disc, decimals);
    updated.discountPct = gross > 0 ? roundDp((disc / gross) * 100, 2) : 0;
  } else if (field === 'quantity' || field === 'unitPrice') {
    const pct = Math.max(0, toNum(updated.discountPct, 0));
    if (pct > 0) {
      updated.discountAmount = roundDp(gross * (pct / 100), decimals);
    }
  }

  const discountAmount = Math.max(0, toNum(updated.discountAmount, 0));
  const taxable = Math.max(0, gross - discountAmount);
  const taxAmount = roundDp((taxable * taxRate) / 100, decimals);
  const lineTotal = roundDp(taxable + taxAmount, decimals);
  const newRateIncl = roundDp(unitPrice * (1 + taxRate / 100), decimals);

  if (field === 'unitPrice' || field === 'taxRate') {
    const wasTrackingIncl = Math.abs(toNum(line.sellingPrice, 0) - toNum(line.rateIncl, 0)) < 0.05;
    if (!line.isIngredient && (wasTrackingIncl || toNum(line.sellingPrice, 0) === 0)) {
      updated.sellingPrice = newRateIncl;
    }
    updated.rateIncl = newRateIncl;
    updated.mrp = newRateIncl;
  }

  updated.taxAmount = taxAmount;
  updated.lineTotal = lineTotal;
  updated.rawTaxableAmount = roundDp(taxable, decimals);
  updated.mathDelta = toNum(updated.rawTotalAmount, 0) > 0 && field === 'hsnCode'
    ? updated.mathDelta
    : 0;
  updated.warnings = computeLineWarnings(updated);
  return updated;
};

const snapStandardTaxRate = (rawRate) => {
  if (!Number.isFinite(rawRate) || rawRate <= 0) return 0;
  for (const slab of STANDARD_TAX_SLABS) {
    if (Math.abs(rawRate - slab) <= 0.15) return slab;
  }
  return roundDp(rawRate, 2);
};

export const matchPurchaseCatalogProduct = (row, products = []) => {
  const skuKey = normalizeKey(row?.productCode);
  if (skuKey) {
    const bySku = products.find(p => normalizeKey(p?.productCode) === skuKey);
    if (bySku) {
      return { matchedProduct: bySku, isIngredient: isIngredientProduct(bySku), confidence: 'SKU' };
    }
  }
  return matchBillItem({ name: row?.productName || '' }, products);
};

export const normalizePurchaseRow = (row, mapping, options = {}) => {
  const {
    decimals = 2,
    rateAssumption = 'EXCLUSIVE', // 'EXCLUSIVE' | 'INCLUSIVE'
    defaultSupplierName = '',
    defaultInvoiceNo = '',
    products = [],
    defaultIsIngredient = false,
  } = options;

  const getVal = (field) => (mapping[field] ? row[mapping[field]] : '');

  const productName = cleanStr(getVal('productName'));
  if (!productName || isFooterSummaryRow(productName, row, mapping)) {
    return null;
  }

  const category = cleanStr(getVal('category'), 'General') || 'General';
  const hsnCode = sanitizeCodeText(getVal('hsnCode'));
  const productCode = sanitizeCodeText(getVal('productCode'));
  const rawUnit = cleanStr(getVal('unit'), 'PCS');
  const unitOfMeasure = sanitizeUomLabel(rawUnit, 'PCS');

  const rawQty = toNum(getVal('quantity'), 0);
  const qty = rawQty > 0 ? roundDp(rawQty, 4) : 0;

  const explicitTaxRate = mapping.taxRate ? toNum(getVal('taxRate'), NaN) : NaN;
  const cgstRate = mapping.cgstRate ? toNum(getVal('cgstRate'), 0) : 0;
  const sgstRate = mapping.sgstRate ? toNum(getVal('sgstRate'), 0) : 0;
  const igstRate = mapping.igstRate ? toNum(getVal('igstRate'), 0) : 0;

  const taxableCol = mapping.taxableAmount ? toNum(getVal('taxableAmount'), NaN) : NaN;
  const taxAmtCol = mapping.taxAmount ? toNum(getVal('taxAmount'), NaN) : NaN;
  const totalAmtCol = mapping.totalAmount ? toNum(getVal('totalAmount'), NaN) : NaN;

  let taxRate = 0;
  if (Number.isFinite(explicitTaxRate) && explicitTaxRate >= 0) {
    taxRate = roundDp(explicitTaxRate, 2);
  } else if (cgstRate > 0 || sgstRate > 0) {
    taxRate = roundDp(cgstRate + sgstRate, 2);
  } else if (igstRate > 0) {
    taxRate = roundDp(igstRate, 2);
  } else if (Number.isFinite(taxableCol) && taxableCol > 0 && Number.isFinite(taxAmtCol) && taxAmtCol > 0) {
    taxRate = snapStandardTaxRate((taxAmtCol / taxableCol) * 100);
  }

  const rateExclCol = mapping.rateExcl ? toNum(getVal('rateExcl'), NaN) : NaN;
  const rateInclCol = mapping.rateIncl ? toNum(getVal('rateIncl'), NaN) : NaN;
  const rateGenCol = mapping.rateGeneric ? toNum(getVal('rateGeneric'), NaN) : NaN;
  const discountPct = mapping.discountPct ? Math.max(0, toNum(getVal('discountPct'), 0)) : 0;
  const discountAmtCol = mapping.discountAmt ? Math.max(0, toNum(getVal('discountAmt'), 0)) : 0;

  const mult = 1 + taxRate / 100;
  let effectiveExcl = Number.isFinite(rateExclCol) && rateExclCol >= 0 ? rateExclCol : NaN;
  let effectiveIncl = Number.isFinite(rateInclCol) && rateInclCol >= 0 ? rateInclCol : NaN;

  if (!Number.isFinite(effectiveExcl) && Number.isFinite(rateGenCol)) {
    if (rateAssumption === 'INCLUSIVE') {
      effectiveIncl = rateGenCol;
    } else {
      effectiveExcl = rateGenCol;
    }
  }

  let unitPrice = 0;
  let discountAmount = 0;

  if (Number.isFinite(effectiveExcl) && effectiveExcl > 0) {
    unitPrice = roundDp(effectiveExcl, decimals);
  } else if (Number.isFinite(effectiveIncl) && effectiveIncl > 0) {
    const lineInclApprox = qty * effectiveIncl;
    const isPostDiscountIncl =
      discountPct > 0 &&
      discountPct < 100 &&
      Number.isFinite(taxableCol) &&
      taxableCol > 0 &&
      Number.isFinite(totalAmtCol) &&
      Math.abs(lineInclApprox - totalAmtCol) <= 1.0 &&
      qty > 0;

    unitPrice = isPostDiscountIncl
      ? roundDp((taxableCol / (1 - discountPct / 100)) / qty, decimals)
      : roundDp(effectiveIncl / mult, decimals);
  } else if (qty > 0 && Number.isFinite(taxableCol) && taxableCol > 0) {
    unitPrice = discountPct > 0 && discountPct < 100
      ? roundDp((taxableCol / (1 - discountPct / 100)) / qty, decimals)
      : roundDp(taxableCol / qty, decimals);
  } else if (qty > 0 && Number.isFinite(totalAmtCol) && totalAmtCol > 0) {
    unitPrice = roundDp((totalAmtCol / mult) / qty, decimals);
  }

  const gross = qty * unitPrice;
  if (discountAmtCol > 0) {
    discountAmount = roundDp(discountAmtCol, decimals);
  } else if (Number.isFinite(taxableCol) && gross > 0 && (discountPct > 0 || taxableCol < gross - 0.05)) {
    // Derive exact pre-tax discount so (qty * unitPrice) - discountAmount === taxableCol
    discountAmount = Math.max(0, roundDp(gross - taxableCol, decimals));
  } else if (discountPct > 0 && gross > 0) {
    discountAmount = roundDp(gross * (discountPct / 100), decimals);
  }

  const computedSub = Math.max(0, gross - discountAmount);
  const taxAmount = Number.isFinite(taxAmtCol) && taxAmtCol >= 0 && (taxRate > 0 || taxAmtCol === 0)
    ? roundDp(taxAmtCol, decimals)
    : roundDp((computedSub * taxRate) / 100, decimals);

  const lineTotal = roundDp(computedSub + taxAmount, decimals);
  const mathDelta = Number.isFinite(totalAmtCol) && totalAmtCol >= 0
    ? roundDp(Math.abs(lineTotal - totalAmtCol), decimals)
    : 0;

  const rateInclForCatalog =
    Number.isFinite(effectiveIncl) && effectiveIncl > 0 && discountPct === 0
      ? roundDp(effectiveIncl, decimals)
      : roundDp(unitPrice * mult, decimals);

  const sellingPriceCol = mapping.sellingPrice ? toNum(getVal('sellingPrice'), NaN) : NaN;
  const sellingPrice = Number.isFinite(sellingPriceCol) && sellingPriceCol > 0
    ? roundDp(sellingPriceCol, decimals)
    : (defaultIsIngredient ? 0 : rateInclForCatalog);

  const supplierName = cleanStr(getVal('supplier'), defaultSupplierName) || defaultSupplierName;
  const supplierGstin = cleanStr(getVal('supplierGstin'));
  const invoiceNo = sanitizeCodeText(getVal('invoiceNo')) || cleanStr(defaultInvoiceNo);
  const rawDate = getVal('invoiceDate');
  const parsedDate = parseBillDate(rawDate);
  const notes = cleanStr(getVal('notes'));

  const catalogMatch = matchPurchaseCatalogProduct({ productName, productCode }, products);
  const productMatch = catalogMatch.matchedProduct;

  const baseLine = {
    rowNumber: row.__rowNumber || 0,
    selected: true,
    productName,
    category,
    hsnCode,
    productCode,
    quantity: qty > 0 ? qty : 0,
    unitOfMeasure,
    taxRate,
    unitPrice,
    rateIncl: rateInclForCatalog,
    discountPct,
    discountAmount,
    taxAmount,
    lineTotal,
    rawTotalAmount: Number.isFinite(totalAmtCol) ? totalAmtCol : lineTotal,
    rawTaxableAmount: Number.isFinite(taxableCol) ? taxableCol : roundDp(computedSub, decimals),
    mathDelta,
    sellingPrice,
    mrp: rateInclForCatalog,
    supplierName,
    supplierGstin,
    invoiceNo,
    invoiceDate: parsedDate,
    notes,
    productId: productMatch ? String(productMatch.id) : '__NEW__',
    matchedProductName: productMatch?.name || '',
    matchedTaxCode: productMatch?.taxCode || '',
    matchConfidence: catalogMatch.confidence,
    isIngredient: productMatch ? catalogMatch.isIngredient : Boolean(defaultIsIngredient),
  };

  return {
    ...baseLine,
    warnings: computeLineWarnings(baseLine),
  };
};

export const parseMappedRows = (rows = [], mapping = {}, options = {}) => {
  return rows
    .map(r => normalizePurchaseRow(r, mapping, options))
    .filter(Boolean);
};

/**
 * Deduplicates new catalog products for `/api/v1/products/bulk`.
 * - Empty `productCode` becomes `null` (avoids ProductService `Duplicate product code in batch: ""`).
 * - Repeated names on a sheet resolve to one product creation entry.
 * - Distinct product names claiming the same `productCode` clear the duplicate SKU cleanly instead of failing the batch.
 */
export const buildBulkProductRequests = (lines = [], options = {}) => {
  const { existingProducts = [], catalogUoms = [], markupPct = 0 } = options;
  const existingSkus = new Set(
    existingProducts.map(p => normalizeKey(p?.productCode)).filter(Boolean)
  );
  const existingNames = new Set(
    existingProducts.map(p => normalizeKey(p?.name)).filter(Boolean)
  );

  const uniqueByProductKey = new Map();
  const claimedBatchSkus = new Set();

  for (const line of lines) {
    if (!line?.selected) continue;
    if (line.productId && line.productId !== '__NEW__') continue;

    const name = cleanStr(line.productName);
    const nameKey = normalizeKey(name);
    if (!nameKey || existingNames.has(nameKey)) continue;

    const rawSku = sanitizeCodeText(line.productCode);
    const skuKey = normalizeKey(rawSku);
    const key = nameKey;
    if (uniqueByProductKey.has(key)) continue;

    let safeSku = rawSku || null;
    if (skuKey && (existingSkus.has(skuKey) || claimedBatchSkus.has(skuKey))) {
      safeSku = null;
    } else if (skuKey) {
      claimedBatchSkus.add(skuKey);
    }

    const uomResult = resolveBillUom(line.unitOfMeasure, catalogUoms);
    const uomLabel = sanitizeUomLabel(line.unitOfMeasure, 'PCS');
    const uomPayload = uomResult.matched && uomResult.uom?.id
      ? { id: uomResult.uom.id }
      : { name: uomLabel, shortName: uomLabel };

    const taxRate = roundDp(toNum(line.taxRate, 0), 2);
    const baseSelling = toNum(line.sellingPrice, 0) > 0
      ? toNum(line.sellingPrice, 0)
      : roundDp(toNum(line.unitPrice, 0) * (1 + taxRate / 100), 2);
    const effectivePrice = line.isIngredient
      ? 0
      : roundDp(baseSelling * (1 + Math.max(0, toNum(markupPct, 0)) / 100), 2);

    uniqueByProductKey.set(key, {
      key,
      payload: {
        name,
        productCode: safeSku,
        taxCode: sanitizeCodeText(line.hsnCode) || null,
        taxRate,
        purchaseTaxRate: taxRate,
        costPrice: roundDp(toNum(line.unitPrice, 0), 2),
        price: effectivePrice,
        mrp: toNum(line.mrp, 0) > 0 ? roundDp(line.mrp, 2) : effectivePrice,
        category: { name: cleanStr(line.category, 'General') || 'General' },
        uom: uomPayload,
        description: cleanStr(line.notes).slice(0, 500),
        isPackagedGood: !line.isIngredient,
        isIngredient: Boolean(line.isIngredient),
        productType: line.isIngredient ? 'VEG' : 'GENERAL',
        isActive: true,
        isAvailable: true,
      },
    });
  }

  const entries = Array.from(uniqueByProductKey.values());
  return {
    keys: entries.map(e => e.key),
    payload: entries.map(e => e.payload),
  };
};

export const groupRowsIntoPurchaseOrders = (lines = [], options = {}) => {
  const {
    groupingMode = 'BY_INVOICE', // 'BY_INVOICE' | 'SINGLE_PO'
    decimals = 2,
    vendors = [],
    vendorOverrides = {},
    existingHistory = [],
  } = options;

  const groupsMap = new Map();

  for (const line of lines) {
    if (!line) continue;
    const supplier = cleanStr(line.supplierName, 'Unspecified Supplier') || 'Unspecified Supplier';
    const vendorKey = normalizeVendorKey(line.supplierName) || 'no_supplier';
    const invoiceNo = cleanStr(line.invoiceNo);
    const groupKey = groupingMode === 'SINGLE_PO'
      ? 'SINGLE_PO'
      : `${vendorKey}||${normalizeKey(invoiceNo) || 'no_invoice'}`;

    if (!groupsMap.has(groupKey)) {
      const overrideId = vendorOverrides[groupKey] || vendorOverrides[vendorKey];
      const matchedVendor = overrideId
        ? vendors.find(v => String(v.id) === String(overrideId))
        : matchVendorName(line.supplierName, vendors);
      groupsMap.set(groupKey, {
        groupKey,
        vendorKey,
        supplierName: line.supplierName || '',
        supplierGstin: line.supplierGstin || '',
        vendorId: matchedVendor ? String(matchedVendor.id) : (overrideId ? String(overrideId) : ''),
        invoiceNo,
        invoiceDate: line.invoiceDate || null,
        allLines: [],
        lines: [],
        noteSet: new Set(),
      });
    }

    const grp = groupsMap.get(groupKey);
    grp.allLines.push(line);
    if (line.selected) {
      if (!grp.supplierGstin && line.supplierGstin) grp.supplierGstin = line.supplierGstin;
      if (!grp.invoiceDate && line.invoiceDate) grp.invoiceDate = line.invoiceDate;
      if (line.notes) grp.noteSet.add(line.notes);
      grp.lines.push(line);
    }
  }

  return Array.from(groupsMap.values())
    .filter(grp => grp.lines.length > 0 || grp.allLines.length > 0)
    .map(grp => {
    const subtotalBeforeDisc = roundDp(
      grp.lines.reduce((s, l) => s + toNum(l.quantity) * toNum(l.unitPrice), 0),
      decimals
    );
    const totalDiscountAmount = roundDp(
      grp.lines.reduce((s, l) => s + toNum(l.discountAmount), 0),
      decimals
    );
    const taxableTotal = roundDp(Math.max(0, subtotalBeforeDisc - totalDiscountAmount), decimals);
    const totalTaxAmount = roundDp(
      grp.lines.reduce((s, l) => s + toNum(l.taxAmount), 0),
      decimals
    );
    const grandTotal = roundDp(
      grp.lines.reduce((s, l) => s + toNum(l.lineTotal), 0),
      decimals
    );

    const zeroCostCount = grp.lines.filter(l => l.warnings?.includes('ZERO_COST')).length;
    const missingHsnCount = grp.lines.filter(l => l.warnings?.includes('MISSING_HSN')).length;
    const mathMismatchCount = grp.lines.filter(l => l.warnings?.includes('MATH_MISMATCH')).length;
    const newProductCount = grp.lines.filter(l => !l.productId || l.productId === '__NEW__').length;

    const alreadyReceivedMatch = grp.vendorId && grp.invoiceNo
      ? existingHistory.find(h =>
          String(h.vendorId) === String(grp.vendorId) &&
          cleanStr(h.reference).toLowerCase() === grp.invoiceNo.toLowerCase() &&
          (h.isReceived || h.orderStatus === 'COMPLETED')
        )
      : null;

    const notesList = Array.from(grp.noteSet).slice(0, 5);
    const description = notesList.length > 0
      ? notesList.join(' | ').slice(0, 500)
      : (grp.invoiceNo ? `Imported from sheet (Ref: ${grp.invoiceNo})` : 'Imported from Excel/CSV sheet');

    return {
      ...grp,
      totalAmount: subtotalBeforeDisc,
      taxableSubtotal: taxableTotal,
      subtotal: taxableTotal,
      grossSubtotal: subtotalBeforeDisc,
      totalDiscountAmount,
      totalTaxAmount,
      grandTotal,
      zeroCostCount,
      missingHsnCount,
      mathMismatchCount,
      invalidQtyCount: grp.lines.filter(l => l.warnings?.includes('INVALID_QTY')).length,
      newProductCount,
      alreadyReceivedOrderNo: alreadyReceivedMatch?.orderNo || null,
      description,
    };
  });
};
