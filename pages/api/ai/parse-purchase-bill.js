// pages/api/ai/parse-purchase-bill.js
// Universal AI Purchase Bill, Invoice & Receipt Scanner for Cafe QR POS

export const config = {
  maxDuration: 60,
  api: {
    bodyParser: {
      sizeLimit: "8mb",
    },
  },
};

const BILL_SCHEMA = {
  type: "OBJECT",
  properties: {
    supplierName: { type: "STRING" },
    supplierContactPerson: { type: "STRING" },
    supplierPhone: { type: "STRING" },
    supplierEmail: { type: "STRING" },
    supplierAddress: { type: "STRING" },
    supplierGstin: { type: "STRING" },
    invoiceNumber: { type: "STRING" },
    invoiceDate: { type: "STRING" },
    taxMode: { type: "STRING" },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          rawName: { type: "STRING" },
          quantity: { type: "NUMBER" },
          unitOfMeasure: { type: "STRING" },
          unitPrice: { type: "NUMBER" },
          discountAmount: { type: "NUMBER" },
          taxableAmount: { type: "NUMBER" },
          taxRate: { type: "NUMBER" },
          taxAmount: { type: "NUMBER" },
          lineTotal: { type: "NUMBER" },
          isIngredientLikely: { type: "BOOLEAN" },
          matchedCatalogItem: { type: "STRING" },
        },
        required: ["name", "quantity", "unitPrice"],
      },
    },
    subtotal: { type: "NUMBER" },
    discountTotal: { type: "NUMBER" },
    cgstTotal: { type: "NUMBER" },
    sgstTotal: { type: "NUMBER" },
    igstTotal: { type: "NUMBER" },
    taxTotal: { type: "NUMBER" },
    roundOff: { type: "NUMBER" },
    grandTotal: { type: "NUMBER" },
  },
  required: ["items"],
};

// Branch product names sent by the scanner. Capped and cleaned so the prompt stays small.
function sanitizeCatalog(catalog) {
  if (!Array.isArray(catalog)) return [];
  const seen = new Set();
  const names = [];
  for (const raw of catalog) {
    const name = String(raw ?? "").replace(/[\r\n\t"`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= 400) break;
  }
  return names;
}

function buildCatalogSection(catalogNames) {
  if (!catalogNames.length) {
    return `
Catalog matching:
- No branch catalog was provided. Always return "matchedCatalogItem" as "".
`;
  }
  return `
Catalog matching:
The branch already stocks the products listed below (one per line). For each bill line, set "matchedCatalogItem" to the EXACT text of the catalog product only when it is the SAME item: same brand, same product, same size/weight/volume and same pack count. If the size or pack count differs, or you are not sure, return "".
Never invent a catalog name and never pick a catalog item just because it shares a generic word.
<catalog>
${catalogNames.join("\n")}
</catalog>
`;
}

function buildPrompt(catalogNames = []) {
  return `
You are an expert procurement and accounting AI specializing in restaurant, cafe, and grocery purchase bills, supplier invoices, delivery challans, and cash memos.
The image provided may be a printed tax invoice, a cash receipt, or a HANDWRITTEN supplier chit/bill. Decipher handwriting, cursive writing, abbreviations, brand names, and regional terms accurately.

Tasks:
1. Extract ALL Seller/Supplier/Vendor details (from the top header/logo/stamp — NOT the "Buyer / Bill to" section!):
   - "supplierName": Company / business name (e.g. "FRUITEX AGRO PRIVATE LIMITED 2025-26"). Return "" if absent.
   - "supplierContactPerson": Individual contact person name if printed, else "".
   - "supplierPhone": Seller contact phone/mobile number(s) (e.g. "9745637363"), else "".
   - "supplierEmail": Seller email address (e.g. "yasinvp@gmail.com"), else "".
   - "supplierAddress": Complete seller address with city, state, PIN/postal code, else "".
   - "supplierGstin": Seller GSTIN / UIN / VAT / Tax ID (e.g. "32AAECF9793L1Z1"), else "".
2. Extract the Supplier Invoice / Bill Number / Reference (e.g. "FTX-B2B/94"). If not visible, return "".
3. Extract the Invoice Date (format as YYYY-MM-DD or ISO string if readable, e.g. "2026-12-21"). If missing, return "".
4. Set "taxMode": "EXCLUSIVE" if line rates/amounts are BEFORE tax (GST/VAT added in footer), "INCLUSIVE" if tax is already included inside line rates/amounts, or "UNKNOWN".
5. Extract EVERY SINGLE line item purchased across the ENTIRE invoice table:
   - "name": The COMPLETE, FULL, and DESCRIPTIVE product name preserving all specifications: brand/sub-brand prefix (e.g., "Britannia", "B GD", "B50-50"), product title, flavor/variety, net weight/grammage (e.g., "200g", "150g", "300g"), and pack configuration / packet count (e.g., "x20p", "*16p", "60P", "72p").
     CRITICAL: TRIM and EXCLUDE any printed retail price / MRP suffix (e.g. trim "Rs 45", "RS 40", "Rs 25", "Rs 10", "MRP 50", "(Rs 45)", etc.) from the product name, as that price belongs to the rate/price column.
     Examples:
       * "B GD Cashew 200gx20p Rs 45" -> "Britannia Good Day Cashew 200g x 20p" or "B GD Cashew 200gx20p" (TRIM the "Rs 45")
       * "B Arrowroot 300g*16p Rs 50" -> "Britannia Arrowroot 300g x 16p" (TRIM the "Rs 50")
       * "B50-50 Maska Chaska 120gx72p Rs 30" -> "Britannia 50-50 Maska Chaska 120g x 72p" (TRIM the "Rs 30")
       * "BVita Marie Gold 300G ATC*20p RS45" -> "Britannia Vita Marie Gold 300g x 20p" (TRIM the "RS45")
     CRITICAL: DO NOT truncate, abbreviate, or simplify product names to single generic words like "Cashew", "Arrowroot", or "Marie Gold". Different package sizes, weights, and pack counts are distinct inventory SKUs and MUST be preserved in full so each SKU is distinguishable.
   - "rawName": Text exactly as printed or handwritten in the commodity/description column of the bill.
   - "quantity": Number purchased. On wholesale invoices with both "Qty CB" (Carton Box) and "Qty NO" (Packets/Pieces), use "Qty NO" if it represents the billed individual units/packets, otherwise use the billed quantity. If unreadable, default to 1.
   - "unitOfMeasure": The unit EXACTLY as printed on the invoice for that line (e.g. "PKT", "PCS", "NOS", "KG", "GMS", "CTN", "DOZ", "LTR"). Copy the printed label; do not translate, expand or standardise it. Return "" if the invoice prints no unit.
   - "unitPrice": Cost price / rate per unit. If only the line total is given, calculate unitPrice = lineTotal / quantity.
   - "discountAmount": Per-line discount amount if printed on that row (0 if none).
   - "taxableAmount": Pre-tax value for that row (if printed Amount === Quantity × Rate before footer GST, set taxableAmount to that printed Amount).
   - "taxRate": Total tax rate percentage for the line (GST, VAT or sales tax, whatever the bill shows). When the tax is split into parts (e.g. Indian CGST 2.5% + SGST 2.5%), add the parts together (e.g. 5.0). If the bill shows no tax for the line, return 0.
   - "taxAmount": Total tax printed specifically on this row (0 if tax is only printed in the invoice footer / Tax Analysis section).
   - "lineTotal": Printed Amount/Total for this row. IMPORTANT: on Tally / Indian tax invoices where Amount = Quantity × Rate and CGST/SGST are added at the bottom, keep the printed Amount and set "taxMode": "EXCLUSIVE".
   - "isIngredientLikely": Set to TRUE if this is a raw cooking material, food ingredient, vegetable, dairy, oil, meat, grain, spice, bakery raw material, or packaging item used to prepare cafe dishes. Set to FALSE if it is a pre-packaged finished good for direct retail resale (e.g., packaged biscuits, snacks, canned soda, bottled beverage, prepackaged chips).
6. Extract EXACT footer totals (never round off the final invoice total!):
   - "subtotal": Pre-discount goods total (or Taxable Value sum if no separate pre-discount subtotal exists).
   - "discountTotal": Invoice-level discount such as "Less : Discount Allowed (-)617.40" as a POSITIVE number (e.g. 617.40). Return 0 if none.
   - "cgstTotal": Printed CGST total (e.g. 138.98), else 0.
   - "sgstTotal": Printed SGST/UTGST total (e.g. 138.98), else 0.
   - "igstTotal": Printed IGST total, else 0.
   - "taxTotal": Exact Total Tax printed in the bill / Tax Analysis (e.g. 277.96).
   - "roundOff": Signed invoice-level round-off adjustment (positive e.g. 0.02 if added to reach total, negative e.g. -0.02 if subtracted). Return 0 if none.
   - "grandTotal": EXACT final payable Invoice Net Total printed on the bill (e.g. 5836.94).

Important Rules:
- Extract EVERY line item in the table from top to bottom. Do NOT omit or stop after a few items. If the invoice has 23 items, extract all 23 items!
- Strictly maintain 1:1 row alignment: the commodity name in row N must correspond to the quantity, rate, tax, and line total of row N. NEVER mix up rows.
- Discard header rows, phone numbers, bank details, or footer notes from the items list.
- Strip currency symbols and codes (e.g. ₹, Rs., /-, INR, R, ZAR, AED, SAR, $, €) and thousands separators from all amounts and return plain numbers. Keep every decimal digit printed on the bill.
${buildCatalogSection(catalogNames)}
- Return only structured JSON matching the schema.
`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const keyState =
  globalThis.__cafeQrGeminiKeyState ||
  {
    cursor: Math.floor(Math.random() * 1000000),
    cooldowns: new Map(),
  };

globalThis.__cafeQrGeminiKeyState = keyState;

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const QUOTA_COOLDOWN_MS = envNumber("GEMINI_QUOTA_COOLDOWN_MS", 12 * 60 * 60 * 1000);
const AUTH_COOLDOWN_MS = envNumber("GEMINI_AUTH_COOLDOWN_MS", 60 * 60 * 1000);

function getApiKeys() {
  const keysEnv = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || "";
  const keys = [...new Set(
    keysEnv
      .split(",")
      .map((key) => key.trim())
      .filter(Boolean)
  )];

  if (!keys.length) return [];

  const now = Date.now();
  const start = keyState.cursor % keys.length;
  keyState.cursor = (keyState.cursor + 1) % keys.length;

  const ordered = [...keys.slice(start), ...keys.slice(0, start)];
  const active = [];

  for (const key of ordered) {
    const cooldownUntil = keyState.cooldowns.get(key);
    if (cooldownUntil && cooldownUntil > now) {
      continue;
    }

    if (cooldownUntil) keyState.cooldowns.delete(key);
    active.push(key);
  }

  return active.length ? active : ordered;
}

function getModels() {
  const envModels = (process.env.GEMINI_MODELS || "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  const envModel = (process.env.GEMINI_MODEL || process.env.AI_MODEL_NAME || "").trim();
  const defaults = [
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-1.5-flash-8b",
    "gemini-2.5-flash",
    "gemini-2.0-flash-lite",
  ];

  return [...new Set([
    ...envModels,
    ...(envModel ? [envModel] : []),
    ...defaults,
  ])];
}

function extractErrorMessage(status, body) {
  if (!body) return `Gemini API error (Status ${status})`;

  try {
    const parsed = JSON.parse(body);
    return parsed?.error?.message || parsed?.message || body;
  } catch {
    return body.slice(0, 800);
  }
}

function coolDownKey(key, durationMs, reason) {
  keyState.cooldowns.set(key, Date.now() + durationMs);
  console.warn(`Gemini API key temporarily skipped for ${Math.ceil(durationMs / 60000)} minutes: ${reason}`);
}

function isQuotaError(error) {
  const details = String(error?.details || error?.message || "");
  return error?.status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit|rate-limit/i.test(details);
}

function isAuthError(error) {
  const details = String(error?.details || error?.message || "");
  return error?.status === 401 ||
    error?.status === 403 ||
    /API_KEY_INVALID|API key not valid|permission denied|forbidden|unauthorized/i.test(details);
}

function isRetryableModelError(error) {
  const details = String(error?.details || error?.message || "");
  return error?.name === "AbortError" ||
    (error?.provider === "gemini" && error?.status === 500) ||
    error?.status === 503 ||
    error?.status === 504 ||
    /high demand|spikes in demand|temporarily unavailable|unavailable|overloaded|overload|try again later|deadline|timeout|timed out|internal error/i.test(details);
}

function responseStatusForError(error) {
  if (isQuotaError(error) || isRetryableModelError(error)) return 503;
  if (error?.status === 413) return 413;
  if (error?.status >= 400 && error?.status < 500 && !isAuthError(error)) return error.status;
  return 500;
}

function responseMessageForError(error) {
  if (isRetryableModelError(error)) {
    return "AI service is temporarily busy.";
  }

  if (isQuotaError(error)) {
    return "AI quota is temporarily unavailable.";
  }

  return "Purchase bill extraction failed.";
}

function responseDetailsForError(error) {
  const modelTag = error?.model ? ` (${error.model})` : "";
  if (isRetryableModelError(error)) {
    return `The AI engine is temporarily experiencing high demand${modelTag}. Please retry in a few moments.`;
  }

  if (isQuotaError(error)) {
    return `All configured Gemini API keys are currently rate-limited${modelTag}. Please try again after quota reset or configure GEMINI_API_KEYS.`;
  }

  return error?.details || error?.message || "Please try again with a clearer photo of the bill.";
}

function parseJsonText(text) {
  if (!text || typeof text !== "string") {
    throw new Error("AI returned no readable JSON content.");
  }

  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("AI response did not contain a JSON object.");
    return JSON.parse(match[0]);
  }
}

function toPrice(value) {
  const price = Number.parseFloat(value);
  return Number.isFinite(price) ? Math.max(0, price) : 0;
}

function toSignedNumber(value) {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function allocateExact(weights, targetTotal) {
  const targetPaise = Math.round(Number(targetTotal || 0) * 100);
  if (!weights.length || targetPaise === 0) return weights.map(() => 0);
  const sumW = weights.reduce((s, w) => s + Math.max(0, Number(w || 0)), 0);
  if (sumW <= 0) return weights.map(() => 0);
  const rows = weights.map((w, i) => {
    const exact = (Math.max(0, Number(w || 0)) / sumW) * targetPaise;
    const flo = Math.floor(exact);
    return { i, flo, rem: exact - flo };
  });
  let left = targetPaise - rows.reduce((s, r) => s + r.flo, 0);
  [...rows].sort((a, b) => b.rem - a.rem).forEach((r) => {
    if (left > 0) { r.flo += 1; left -= 1; }
  });
  return rows.map((r) => r.flo / 100);
}

function toQuantity(value) {
  const qty = Number.parseFloat(value);
  return Number.isFinite(qty) && qty > 0 ? qty : 1;
}

function cleanString(value, fallback = "") {
  return String(value ?? fallback).replace(/\s+/g, " ").trim();
}

function trimPriceSuffix(name) {
  if (!name || typeof name !== "string") return "";
  return name
    .replace(/\s*[\(\[]?\s*(?:(?:RS|INR|MRP|₹)[\s\.]*\d+(?:\.\d+)?|\d+[\s\.]*(?:RS|INR|\/-))\s*[\)\]]?\s*$/i, "")
    .trim();
}

function normalizeUom(uomStr) {
  const raw = cleanString(uomStr).toUpperCase().replace(/[^A-Z]/g, '');
  if (!raw) return 'units';
  if (/^KGS?$/i.test(raw) || raw === 'KILOGRAM') return 'kg';
  if (/^GM?S?$/i.test(raw) || raw === 'GRAM') return 'gm';
  if (/^L(?:TR|ITRE?|ITER)?S?$/i.test(raw)) return 'ltr';
  if (/^ML$/i.test(raw) || raw === 'MILLILITRE') return 'ml';
  if (/^(PCS?|PCES?|PIECES?|NOS?|NR|EACH|EA)$/.test(raw)) return 'pcs';
  if (/^(CTNS?|CARTONS?)$/.test(raw)) return 'carton';
  if (/^(DOZ|DOZENS?)$/.test(raw)) return 'dozen';
  if (/^(PKTS?|PACKETS?|PACKS?|PK)$/.test(raw)) return 'packet';
  if (/^BOX(?:ES)?$/i.test(raw)) return 'box';
  if (/^BAGS?$/i.test(raw) || raw === 'SACK') return 'bag';
  if (/^TINS?$/i.test(raw)) return 'tin';
  if (/^CANS?$/i.test(raw)) return 'can';
  if (/^BOTTLES?$/i.test(raw)) return 'bottle';
  return uomStr.trim().toLowerCase();
}

export function normalizeBillResult(raw) {
  const items = Array.isArray(raw?.items) ? raw.items : [];
  const taxMode = cleanString(raw?.taxMode).toUpperCase();

  const normalizedItems = items
    .map((item) => {
      const name = trimPriceSuffix(cleanString(item?.name || item?.rawName || ''));
      const rawName = cleanString(item?.rawName || item?.name || '');
      const quantity = toQuantity(item?.quantity);
      let unitPrice = toPrice(item?.unitPrice);
      const rawLineTotal = toPrice(item?.lineTotal);
      const rawTaxable = toPrice(item?.taxableAmount);
      const discountAmount = toPrice(item?.discountAmount);
      const taxRate = toPrice(item?.taxRate);
      let taxAmount = toPrice(item?.taxAmount);

      if (unitPrice === 0 && (rawTaxable > 0 || rawLineTotal > 0) && quantity > 0) {
        const baseAmt = rawTaxable > 0 ? rawTaxable : (taxMode === 'INCLUSIVE' && taxRate > 0 ? rawLineTotal / (1 + taxRate / 100) : rawLineTotal);
        unitPrice = baseAmt / quantity;
      }

      const grossAmount = round2(unitPrice * quantity);
      const lineAppearsPreTax = taxRate > 0 && taxAmount === 0 && (
        taxMode === 'EXCLUSIVE' ||
        (rawLineTotal > 0 && Math.abs(rawLineTotal - grossAmount) <= 0.05) ||
        (rawTaxable > 0 && Math.abs(rawTaxable - grossAmount) <= 0.05)
      );

      if (rawLineTotal === 0 && unitPrice > 0 && taxAmount === 0) {
        taxAmount = round2(Math.max(0, grossAmount - discountAmount) * (taxRate / 100));
      }

      return {
        name: name || 'Purchase Item',
        rawName: rawName || name || 'Purchase Item',
        quantity: Math.round(quantity * 10000) / 10000,
        unitOfMeasure: normalizeUom(item?.unitOfMeasure),
        // The unit as printed on the bill; the client maps it to Product Management UOMs
        rawUnitOfMeasure: cleanString(item?.unitOfMeasure),
        // Keep 4 decimals: unit prices derived from tax-inclusive totals need them
        unitPrice: Math.round(unitPrice * 10000) / 10000,
        grossAmount,
        discountAmount: round2(discountAmount),
        taxableAmount: round2(rawTaxable > 0 ? rawTaxable : Math.max(0, grossAmount - discountAmount)),
        taxRate: Math.round(taxRate * 100) / 100,
        taxAmount: round2(taxAmount),
        lineTotal: round2(rawLineTotal || (Math.max(0, grossAmount - discountAmount) + taxAmount)),
        _lineAppearsPreTax: lineAppearsPreTax,
        isIngredientLikely: Boolean(item?.isIngredientLikely),
        matchedCatalogItem: cleanString(item?.matchedCatalogItem),
      };
    })
    .filter((it) => it.name && (it.quantity > 0 || it.unitPrice > 0));

  // Invoice-level discount allocation (e.g., Tally "Less : Discount Allowed (-)617.40")
  const rawDiscountTotal = Math.abs(toSignedNumber(raw?.discountTotal));
  const lineDiscSum = round2(normalizedItems.reduce((s, it) => s + it.discountAmount, 0));
  if (rawDiscountTotal > 0 && lineDiscSum === 0 && normalizedItems.length > 0) {
    const allocatedDisc = allocateExact(
      normalizedItems.map((it) => it.grossAmount),
      rawDiscountTotal
    );
    normalizedItems.forEach((it, idx) => {
      it.discountAmount = allocatedDisc[idx];
      it.taxableAmount = round2(Math.max(0, it.grossAmount - it.discountAmount));
    });
  } else {
    normalizedItems.forEach((it) => {
      it.taxableAmount = round2(Math.max(0, it.grossAmount - it.discountAmount));
    });
  }

  // Exact invoice-level tax reconciliation (CGST + SGST + IGST or printed taxTotal)
  const cgstTotal = round2(toPrice(raw?.cgstTotal));
  const sgstTotal = round2(toPrice(raw?.sgstTotal));
  const igstTotal = round2(toPrice(raw?.igstTotal));
  const splitTaxTotal = round2(cgstTotal + sgstTotal + igstTotal);
  const extractedTaxTotal = round2(toPrice(raw?.taxTotal) || splitTaxTotal);
  const currentLineTaxSum = round2(normalizedItems.reduce((s, it) => s + it.taxAmount, 0));

  if (extractedTaxTotal > 0 && Math.abs(currentLineTaxSum - extractedTaxTotal) > 0.009 && normalizedItems.length > 0) {
    const taxWeights = normalizedItems.map((it) => (it.taxRate > 0 ? it.taxableAmount * it.taxRate : 0));
    const hasRateWeights = taxWeights.some((w) => w > 0);
    const allocatedTax = allocateExact(
      hasRateWeights ? taxWeights : normalizedItems.map((it) => it.taxableAmount),
      extractedTaxTotal
    );
    normalizedItems.forEach((it, idx) => {
      it.taxAmount = allocatedTax[idx];
      it.lineTotal = round2(it.taxableAmount + it.taxAmount);
    });
  } else if (extractedTaxTotal === 0 && currentLineTaxSum === 0) {
    normalizedItems.forEach((it) => {
      if (it._lineAppearsPreTax) {
        it.taxAmount = round2(it.taxableAmount * (it.taxRate / 100));
        it.lineTotal = round2(it.taxableAmount + it.taxAmount);
      } else {
        it.lineTotal = round2(it.taxableAmount + it.taxAmount);
      }
    });
  } else {
    normalizedItems.forEach((it) => {
      it.lineTotal = round2(it.taxableAmount + it.taxAmount);
    });
  }

  // Strip internal helper flag
  normalizedItems.forEach((it) => { delete it._lineAppearsPreTax; });

  const sumGross = round2(normalizedItems.reduce((acc, it) => acc + it.grossAmount, 0));
  const sumDiscount = round2(normalizedItems.reduce((acc, it) => acc + it.discountAmount, 0));
  const taxableTotal = round2(Math.max(0, sumGross - sumDiscount));
  const sumTax = round2(normalizedItems.reduce((acc, it) => acc + it.taxAmount, 0));
  const subtotal = round2(sumGross || toPrice(raw?.subtotal));
  const taxTotal = round2(extractedTaxTotal > 0 ? extractedTaxTotal : sumTax);

  const rawGrand = toPrice(raw?.grandTotal);
  let roundOff = round2(toSignedNumber(raw?.roundOff));
  if (roundOff === 0 && rawGrand > 0 && taxableTotal > 0) {
    const residual = round2(rawGrand - (taxableTotal + taxTotal));
    if (Math.abs(residual) > 0 && Math.abs(residual) <= 1.0) {
      roundOff = residual;
    }
  }
  const grandTotal = round2(rawGrand > 0 ? rawGrand : (taxableTotal + taxTotal + roundOff));

  return {
    supplierName: cleanString(raw?.supplierName),
    supplierContactPerson: cleanString(raw?.supplierContactPerson),
    supplierPhone: cleanString(raw?.supplierPhone),
    supplierEmail: cleanString(raw?.supplierEmail),
    supplierAddress: cleanString(raw?.supplierAddress),
    supplierGstin: cleanString(raw?.supplierGstin),
    invoiceNumber: cleanString(raw?.invoiceNumber),
    invoiceDate: cleanString(raw?.invoiceDate),
    taxMode: taxMode || 'UNKNOWN',
    items: normalizedItems,
    subtotal,
    discountTotal: sumDiscount,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    taxTotal,
    roundOff,
    grandTotal,
  };
}

async function callGemini({ key, model, mimeType, base64Data, prompt, signal, useSchema }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const generationConfig = {
    temperature: 0.1,
    maxOutputTokens: 8192,
    response_mime_type: "application/json",
  };

  if (useSchema) {
    generationConfig.response_schema = BILL_SCHEMA;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": key,
    },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig,
    }),
    signal,
  });

  const body = await response.text();
  if (!response.ok) {
    const message = extractErrorMessage(response.status, body);
    const error = new Error(`Gemini API error (Status ${response.status}): ${message}`);
    error.status = response.status;
    error.details = message;
    error.provider = "gemini";
    throw error;
  }

  const data = JSON.parse(body);
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason;
    throw new Error(reason ? `AI returned no content (${reason}).` : "AI returned no content.");
  }

  return parseJsonText(text);
}

const ALLOWED_ORIGINS = new Set([
  "https://cafeqr-frontend.pages.dev",
  "https://app.cafeqr.in",
  "https://cafe-test-qr-frontend.vercel.app",
  "http://localhost:3000",
]);

function setCorsHeaders(req, res) {
  const origin = req.headers.origin || "";
  if (
    ALLOWED_ORIGINS.has(origin) ||
    origin.endsWith(".pages.dev") ||
    origin.endsWith(".cafeqr.in") ||
    origin.includes("localhost:")
  ) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  const hardDeadline = Date.now() + 56_000;

  try {
    const { image, catalog } = req.body || {};
    if (!image || typeof image !== "string") {
      return res.status(400).json({ message: "No image provided" });
    }

    const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/);
    if (!match) {
      return res.status(400).json({ message: "Invalid image format. Expected a base64 image data URI." });
    }

    const mimeType = match[1];
    const base64Data = match[2];
    if (base64Data.length > 5_000_000) {
      return res.status(413).json({ message: "Image too large. Please upload a compressed image below 4MB." });
    }

    const keys = getApiKeys();
    if (!keys.length) {
      return res.status(500).json({
        message: "Gemini API key not configured on server.",
        details: "Set GEMINI_API_KEY or GEMINI_API_KEYS in the environment variables, then redeploy.",
      });
    }

    const prompt = buildPrompt(sanitizeCatalog(catalog));

    const models = getModels();
    let lastError = null;

    for (const key of keys) {
      let moveToNextKey = false;

      for (const model of models) {
        let moveToNextModel = false;
        if (moveToNextKey) break;

        for (const useSchema of [true, false]) {
          if (moveToNextKey || moveToNextModel) break;

          for (let attempt = 1; attempt <= 2; attempt++) {
            if (Date.now() > hardDeadline - 8_000) {
              break;
            }

            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 18_000);

            try {
              const parsed = await callGemini({
                key,
                model,
                mimeType,
                base64Data,
                prompt,
                signal: controller.signal,
                useSchema,
              });

              const normalized = normalizeBillResult(parsed);
              if (!normalized.items || normalized.items.length === 0) {
                return res.status(422).json({
                  message: "No purchase items detected on this bill.",
                  details: "Ensure the bill is legible and item names with rates or quantities are visible.",
                });
              }

              return res.status(200).json({
                success: true,
                data: normalized,
              });
            } catch (error) {
              error.model = model;
              lastError = error;
              console.warn(`Gemini bill parse failed. model=${model}, schema=${useSchema}, attempt=${attempt}, status=${error.status || "n/a"}:`, error.message);

              if (error.name === "AbortError") {
                if (attempt < 2) {
                  await sleep(600);
                  continue;
                }
                moveToNextModel = true;
                break;
              }

              if (error.status === 404) {
                moveToNextModel = true;
                break;
              }

              if (isAuthError(error)) {
                coolDownKey(key, AUTH_COOLDOWN_MS, error.message);
                moveToNextKey = true;
                break;
              }

              if (isQuotaError(error)) {
                coolDownKey(key, QUOTA_COOLDOWN_MS, error.message);
                moveToNextKey = true;
                break;
              }

              if (isRetryableModelError(error)) {
                await sleep(500 * attempt);
                moveToNextModel = true;
                break;
              }

              if (error.status === 400 && useSchema) {
                break;
              }

              if (!useSchema) {
                moveToNextModel = true;
                break;
              }
            } finally {
              clearTimeout(timeout);
            }
          }
        }
      }
    }

    const status = responseStatusForError(lastError);
    return res.status(status).json({
      message: responseMessageForError(lastError),
      details: responseDetailsForError(lastError),
    });
  } catch (err) {
    console.error("Unhandled error in parse-purchase-bill API:", err);
    return res.status(500).json({
      message: "Server encountered an error while scanning the bill.",
      details: err.message,
    });
  }
}
