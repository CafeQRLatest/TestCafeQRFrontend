// Matching rules for the AI purchase bill scanner: which existing product a scanned bill line belongs to.

export const cleanStr = (val, fb = '') => String(val ?? fb).trim();
export const normalizeKey = (val) => cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');

export const isIngredientProduct = (p) =>
  p?.isIngredient === true;

// Pack size, weight, volume and count tokens ("300g", "1l", "x20", "72p"). Different sizes are different SKUs.
const SIZE_UNIT_ALIASES = [
  [/^(gms|gm|grams?)$/, 'g'],
  [/^(kgs|kilos?)$/, 'kg'],
  [/^(ltrs?|litres?|liters?)$/, 'l'],
  [/^(pcs|pc|pkts?|packs?|nos?)$/, 'p'],
];

export const sizeTokens = (name) => {
  const text = cleanStr(name).toLowerCase();
  const tokens = [];
  const re = /(\d+(?:\.\d+)?)\s*(kgs?|kilos?|gms?|grams?|g|ml|ltrs?|litres?|liters?|l|pcs|pc|pkts?|packs?|nos?|p)\b|x\s*(\d+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[3]) {
      tokens.push(`${Number(m[3])}p`);
      continue;
    }
    let unit = m[2];
    for (const [pattern, canonical] of SIZE_UNIT_ALIASES) {
      if (pattern.test(unit)) { unit = canonical; break; }
    }
    tokens.push(`${Number(m[1])}${unit}`);
  }
  return [...new Set(tokens)];
};

// True when the names do not state conflicting sizes. A name without any size cannot conflict.
export const sizesCompatible = (a, b) => {
  const sa = sizeTokens(a);
  const sb = sizeTokens(b);
  if (!sa.length || !sb.length) return true;
  const [shorter, longer] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  return shorter.every(t => longer.includes(t));
};

const wordsOf = (name) => cleanStr(name).toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 2 && !/^\d/.test(t));

/**
 * Finds the existing product for a scanned bill line.
 * Returns { matchedProduct, isIngredient, confidence } where confidence is HIGH, MEDIUM or NEW.
 */
export const matchBillItem = (extractedItem, productsList = []) => {
  const fullName = cleanStr(extractedItem?.name || extractedItem?.rawName);
  const billNameKey = normalizeKey(fullName);
  const catalogCandidateKey = normalizeKey(extractedItem?.matchedCatalogItem);
  const named = productsList.filter(p => cleanStr(p?.name));

  // 1. AI picked a catalog item: accept it only if it exists and its size does not conflict with the bill line
  if (catalogCandidateKey) {
    const direct = named.find(p => normalizeKey(p.name) === catalogCandidateKey);
    if (direct && sizesCompatible(fullName, direct.name)) {
      return { matchedProduct: direct, isIngredient: isIngredientProduct(direct), confidence: 'HIGH' };
    }
  }

  // 2. Exact name match (ignoring case, spaces and punctuation)
  if (billNameKey) {
    const exact = named.find(p => normalizeKey(p.name) === billNameKey);
    if (exact) {
      return { matchedProduct: exact, isIngredient: isIngredientProduct(exact), confidence: 'HIGH' };
    }
  }

  // 3. Fuzzy match. Never match across conflicting pack sizes, and require most words to agree,
  //    so "Marie Gold 120g" is not booked into "Marie Gold 300g".
  const tokens = wordsOf(fullName);
  let bestMatch = null;
  let bestScore = 0;

  for (const p of named) {
    if (!sizesCompatible(fullName, p.name)) continue;

    const pNameKey = normalizeKey(p.name);
    if (billNameKey && pNameKey.length >= 6 && billNameKey.includes(pNameKey)) {
      return { matchedProduct: p, isIngredient: isIngredientProduct(p), confidence: 'MEDIUM' };
    }

    const pTokens = wordsOf(p.name);
    if (!pTokens.length || !tokens.length) continue;
    const overlap = tokens.filter(t => pTokens.some(pt => pt === t || (pt.length > 4 && t.includes(pt))));
    const ratio = overlap.length / Math.min(tokens.length, pTokens.length);
    if (overlap.length >= 2 && ratio >= 0.6 && overlap.length > bestScore) {
      bestScore = overlap.length;
      bestMatch = p;
    }
  }

  if (bestMatch) {
    return { matchedProduct: bestMatch, isIngredient: isIngredientProduct(bestMatch), confidence: 'MEDIUM' };
  }

  // 4. No match: a new item, using the AI's ingredient guess
  return {
    matchedProduct: null,
    isIngredient: Boolean(extractedItem?.isIngredientLikely),
    confidence: 'NEW',
  };
};

// Local "YYYY-MM-DDTHH:mm" for the date-time picker (toISOString would shift it to UTC).
export const toLocalInputValue = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

// Bill dates like "2026-11-10" are calendar dates; read them as local, not UTC midnight.
export const parseBillDate = (raw) => {
  const text = cleanStr(raw);
  if (!text) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(text);
  return isNaN(d.getTime()) ? null : d;
};

// Units that mean the same thing. Each group lists the spellings that can appear on a bill.
const UOM_GROUPS = [
  ['kg', ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms']],
  ['g', ['g', 'gm', 'gms', 'gr', 'gram', 'grams']],
  ['l', ['l', 'ltr', 'ltrs', 'lt', 'litre', 'litres', 'liter', 'liters']],
  ['ml', ['ml', 'mls', 'millilitre', 'millilitres', 'milliliter', 'milliliters']],
  ['pcs', ['pc', 'pcs', 'pce', 'pces', 'piece', 'pieces', 'no', 'nos', 'nr', 'each', 'ea', 'unit', 'units']],
  ['pkt', ['pkt', 'pkts', 'pk', 'pack', 'packs', 'packet', 'packets']],
  ['box', ['box', 'boxes', 'bx', 'cb']],
  ['carton', ['ctn', 'ctns', 'carton', 'cartons']],
  ['dozen', ['doz', 'dozen', 'dozens']],
  ['bag', ['bag', 'bags', 'sack', 'sacks']],
  ['tin', ['tin', 'tins']],
  ['can', ['can', 'cans']],
  ['bottle', ['bottle', 'bottles', 'btl', 'btls']],
];

// Letters only, lowercase: "Kgs." -> "kgs", "Pkt (500g)" -> "pktg".
const uomKey = (val) => cleanStr(val).toLowerCase().replace(/[^a-z]/g, '');

/**
 * Maps a unit label from the bill to a UOM from Product Management.
 * uoms: [{ name, shortName, uomPrecision }] (active UOMs for the branch).
 * Returns { uom, matched, invoiceUnit } where uom is the matched UOM record or null.
 */
export const resolveBillUom = (rawLabel, uoms = []) => {
  const invoiceUnit = cleanStr(rawLabel);
  const key = uomKey(invoiceUnit);
  if (!key || !uoms.length) {
    return { uom: null, matched: false, invoiceUnit };
  }

  // 1. The bill uses the exact name or short name of a configured UOM
  const exact = uoms.find(u => uomKey(u.name) === key || uomKey(u.shortName) === key);
  if (exact) {
    return { uom: exact, matched: true, invoiceUnit };
  }

  // 2. A known alias of a configured UOM (e.g. "KGS" -> "Kg", "PKT" -> "Packet")
  const group = UOM_GROUPS.find(([, spellings]) => spellings.includes(key));
  if (group) {
    const [canonical, spellings] = group;
    const byAlias = uoms.find(u => spellings.includes(uomKey(u.name)) || spellings.includes(uomKey(u.shortName))
      || uomKey(u.name) === canonical || uomKey(u.shortName) === canonical);
    if (byAlias) {
      return { uom: byAlias, matched: true, invoiceUnit };
    }
  }

  // 3. No configured UOM fits: the user must pick one (or auto-create on confirm for manager roles)
  return { uom: null, matched: false, invoiceUnit };
};

/**
 * Counts fractional decimal places on a numeric quantity value (e.g. 12 -> 0, 1.25 -> 2, 0.12345 -> 4).
 * Capped at 4 to match Uom.MAX_PRECISION and DB CHECK (uom_precision BETWEEN 0 AND 4).
 */
export const countQtyDecimals = (val) => {
  if (val === null || val === undefined || val === '') return 0;
  const n = Number(val);
  if (!Number.isFinite(n) || Number.isInteger(n)) return 0;
  const s = String(n);
  if (!s.includes('.')) return 0;
  return Math.min(4, s.split('.')[1].replace(/0+$/, '').length);
};

export const inferUomPrecision = (quantities = []) => {
  let max = 0;
  for (const q of quantities) {
    const d = countQtyDecimals(q);
    if (d > max) max = d;
  }
  return Math.min(4, max);
};

/**
 * Clamps vendor fields to Vendor.java column lengths and trims whitespace.
 * Preserves null/undefined for omitted financial fields so updates stay non-destructive.
 */
export const clampVendorPayload = (draft = {}, existing = null) => {
  const cut = (v, max) => {
    const s = cleanStr(v);
    return s ? s.slice(0, max) : (existing ? undefined : null);
  };
  const payload = {
    name: cleanStr(draft.name || existing?.name).slice(0, 200),
    contactPerson: cut(draft.contactPerson, 150),
    phone: cut(draft.phone, 50),
    email: cut(draft.email, 255),
    gstin: cut(draft.gstin, 50),
    address: cleanStr(draft.address) || (existing ? undefined : null),
  };
  if (existing) {
    // Non-destructive: only fill blank fields or explicitly edited values, preserving financials.
    return {
      ...payload,
      contactPerson: cleanStr(draft.contactPerson) ? cleanStr(draft.contactPerson).slice(0, 150) : (existing.contactPerson ?? null),
      phone: cleanStr(draft.phone) ? cleanStr(draft.phone).slice(0, 50) : (existing.phone ?? null),
      email: cleanStr(draft.email) ? cleanStr(draft.email).slice(0, 255) : (existing.email ?? null),
      gstin: cleanStr(draft.gstin) ? cleanStr(draft.gstin).slice(0, 50) : (existing.gstin ?? null),
      address: cleanStr(draft.address) ? cleanStr(draft.address) : (existing.address ?? null),
      openingBalance: existing.openingBalance ?? 0,
      creditLimit: existing.creditLimit ?? 0,
      pricelistId: existing.pricelistId ?? null,
      isActive: existing.isActive ?? existing.isactive ?? 'Y',
      isactive: existing.isactive ?? existing.isActive ?? 'Y',
    };
  }
  return {
    ...payload,
    isActive: 'Y',
    isactive: 'Y',
  };
};

/**
 * Finds an existing vendor matching GSTIN first, then phone digits, then normalized name.
 */
export const matchVendorSmart = (info = {}, vendors = [], matchByNameFn = null) => {
  const gstin = cleanStr(info.gstin || info.supplierGstin).replace(/\s+/g, '').toUpperCase();
  if (gstin && gstin.length >= 10) {
    const byGstin = vendors.find(v => cleanStr(v?.gstin).replace(/\s+/g, '').toUpperCase() === gstin);
    if (byGstin) return byGstin;
  }
  const phoneDigits = cleanStr(info.phone || info.supplierPhone).replace(/\D/g, '');
  if (phoneDigits && phoneDigits.length >= 7) {
    const tail = phoneDigits.slice(-10);
    const byPhone = vendors.find(v => {
      const vp = cleanStr(v?.phone).replace(/\D/g, '');
      return vp && vp.length >= 7 && vp.slice(-10) === tail;
    });
    if (byPhone) return byPhone;
  }
  const name = cleanStr(info.name || info.supplierName);
  if (name && typeof matchByNameFn === 'function') {
    return matchByNameFn(name, vendors);
  }
  if (name) {
    const key = normalizeKey(name);
    return vendors.find(v => normalizeKey(v?.name) === key) || null;
  }
  return null;
};

/**
 * Distributes an exact total across weighted buckets using largest-remainder rounding
 * so Σ(allocated) === targetTotal to the exact decimal place (dp).
 */
export const allocateProportional = (weights = [], targetTotal = 0, dp = 2) => {
  const factor = 10 ** dp;
  const targetUnits = Math.round(Number(targetTotal || 0) * factor);
  if (!weights.length || targetUnits === 0) return weights.map(() => 0);

  const totalWeight = weights.reduce((s, w) => s + Math.max(0, Number(w || 0)), 0);
  if (totalWeight <= 0) return weights.map(() => 0);

  const raw = weights.map((w, idx) => {
    const exact = (Math.max(0, Number(w || 0)) / totalWeight) * targetUnits;
    const flo = Math.floor(exact);
    return { idx, flo, rem: exact - flo };
  });

  let remainder = targetUnits - raw.reduce((s, r) => s + r.flo, 0);
  const byRem = [...raw].sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < byRem.length && remainder > 0; i++) {
    byRem[i].flo += 1;
    remainder -= 1;
  }

  return raw.map(r => r.flo / factor);
};
