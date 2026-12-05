// pages/api/ai/parse-menu.js

export const config = {
  maxDuration: 60,
  api: {
    bodyParser: {
      sizeLimit: "8mb",
    },
  },
};

const MENU_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: {
            type: "STRING",
            description: "Full descriptive product/item name, e.g. 'Portronics Konnect X 2M Type C POR 2141'. Never omit the product name.",
          },
          printedName: {
            type: "STRING",
            description: "Exact original printed item/menu line before cleanup, preserving slashes, portion letters, and price expressions.",
          },
          productCode: {
            type: "STRING",
            description: "Model number, SKU, or item code, e.g. 'POR 2141', 'POR-1445', 'DC1.5m'.",
          },
          category: {
            type: "STRING",
            description: "Category inferred from item (e.g. 'Cables', 'Chargers', 'Accessories', 'General').",
          },
          price: {
            type: "NUMBER",
            description: "Total tax-inclusive selling price per unit or line total from Amount(₹) / Total Amount / Total Value, or the lowest variant option price on multi-price menu items. E.g. 170 for ₹170.00. NEVER return 0 if amount is printed.",
          },
          costPrice: {
            type: "NUMBER",
            description: "Taxable purchase base price or unit price before tax from Price / Rate / Taxable column (e.g. 144.06).",
          },
          mrp: { type: "NUMBER" },
          priceText: {
            type: "STRING",
            description: "Exact raw price string as printed when multiple prices/sizes exist, e.g. '₹ Q 220/H 400/F 800' or '₹ H 560/F 1000'.",
          },
          hsnCode: {
            type: "STRING",
            description: "The 4, 6, or 8 digit HSN or SAC code from HSN/SAC Code column (e.g. '85444999', '85044030', '85369090'). MUST be extracted if present.",
          },
          taxRate: {
            type: "NUMBER",
            description: "Total GST percentage rate as a number (e.g. 18 for 18%). If CGST 9% and SGST 9% are separate columns, sum them to 18.",
          },
          isPackagedGood: {
            type: "BOOLEAN",
            description: "Set to true for manufactured retail goods, electronics, cables, accessories, packaged foods, or items with an HSN code.",
          },
          uom: {
            type: "STRING",
            description: "Unit of measure, e.g. 'Pcs', 'Nos', 'Box', 'Kg'. Default 'Pcs' for retail packaged goods.",
          },
          productType: { type: "STRING" },
          description: { type: "STRING" },
          veg: { type: "BOOLEAN" },
          variants: {
            type: "ARRAY",
            description: "Extract variant groups whenever an item has multiple sizes, portions (Q/Quarter, H/Half, F/Full, S/M/L), or protein/preparation choices with different prices. Leave [] for single-price retail invoice items.",
            items: {
              type: "OBJECT",
              properties: {
                template: {
                  type: "STRING",
                  description: "Variant group name, e.g. 'Size', 'Protein', or 'Preparation'.",
                },
                required: { type: "BOOLEAN" },
                options: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      name: {
                        type: "STRING",
                        description: "Expanded option label, e.g. 'QUARTER' (from Q), 'HALF' (from H), 'FULL' (from F), 'SMALL', 'MEDIUM', 'LARGE', 'CHICKEN', 'PANEER'.",
                      },
                      price: {
                        type: "NUMBER",
                        description: "Selling price for this variant option as a plain number.",
                      },
                    },
                    required: ["name"],
                  },
                },
              },
              required: ["template", "options"],
            },
          },
        },
        required: ["name"],
      },
    },
  },
  required: ["items"],
};

const PROMPT = `
Extract products, menu items, or invoice line items from this image and return only structured JSON.
This image may be a restaurant menu, an electronics/retail price list, a GST tax invoice, a wholesale purchase bill, or a product catalog.

Rules:
1. Product Identification:
- Include all real products/goods/services. Discard document titles, seller addresses, bank account details, and phone numbers.
- Preserve the complete product name as printed, including brand, model, and specifications (e.g. "Portronics Konnect X 2M Type C POR 2141", "Portronics Adapto 45 POR-1445", "Digitek Aux Cable 1.5m DC1.5m Aux").
- If a model number or item code is clearly identifiable (e.g. "POR 2141", "POR-1445", "DC1.5m"), extract it in "productCode", while keeping the full descriptive name in "name".

2. GST / Tax & HSN Code Extraction:
- Look for columns or table cells titled "HSN/SAC Code", "HSN/SAC", "HSN Code", "Commodity Code", "HSN", or "SAC":
  * "hsnCode": Extract the 4 to 8 digit HSN/SAC code as a string (e.g. "85444999", "85044030", "85369090").
  * CRITICAL: If the document table has an HSN/SAC column, you MUST extract the HSN code for each row into "hsnCode". Do not leave it null, empty, or omit it.
  * "taxRate": Extract the total GST percentage for this row as a number (e.g., 18 for 18%, 12 for 12%, 5 for 5%, 0 for nil-rated).
  * If CGST and SGST rates are listed in separate columns (e.g. "CGST Rate 9.00 %" and "SGST Rate 9.00 %"), sum them together (e.g. 9 + 9 = 18).
  * If tax % is not directly printed but "Total GST" and "Taxable Amount" are visible, calculate taxRate = (Total GST / Taxable Amount) * 100.
  * Whenever an HSN code is present, taxRate > 0, or the item is a manufactured/retail item (electronics, cables, chargers, phones, packaged foods, cosmetics), set "isPackagedGood" to true.

3. Pricing (Tax-Inclusive Standard):
- Parse prices as plain numbers without currency symbols (Rs, ₹, /-, INR).
- In GST invoices, wholesale bills, and retail price lists:
  * "price": Set to the tax-inclusive line total or final price from columns like "Amount(₹)", "Amount", "Total", "Total Value", "Total Amount", or "Net Amount" (e.g., 170.00 for ₹170.00, 450.00 for ₹450.00, 65.00 for ₹65.00).
  * "costPrice": Set to the pre-tax base rate or unit rate from columns like "Price", "Rate", "Taxable Amount", or "Unit Price" (e.g., 144.06, 381.36, 55.08).
  * CRITICAL: NEVER return "price" as 0 when amounts are visible in "Price" or "Amount(₹)" columns! If only one amount is printed on the row, set "price" to that amount.

4. Categories & UOM:
- Infer "category" from headers, section titles, or product type (e.g., "Cables", "Smartphones", "Chargers", "Beverages", "Starters"). Default to "General" if unclear.
- If a unit of measure is printed (e.g. "Pcs", "Nos", "Kg", "Box", "Pkt", "Ltr"), extract it in "uom". Default to "Pcs" for retail packaged goods.

5. Restaurant Menus & Food Variants:
- ALWAYS check if a dish lists multiple prices separated by "/", "|", ",", or across size columns:
  * Portion/size prefixes or headers:
    - "Q" / "Qtr" -> "QUARTER", "H" -> "HALF", "F" -> "FULL"
    - "S" / "Reg" -> "SMALL" / "REGULAR", "M" / "Med" -> "MEDIUM", "L" / "Lrg" -> "LARGE"
    - Example: "Mandi Arabiyat  ₹ Q 220/H 400/F 800" -> "name": "Mandi Arabiyat", "price": 220, "priceText": "₹ Q 220/H 400/F 800", "isPackagedGood": false, "variants": [{"template": "Size", "required": true, "options": [{"name": "QUARTER", "price": 220}, {"name": "HALF", "price": 400}, {"name": "FULL", "price": 800}]}]
    - Example: "Mandi Dragon  ₹ H 560/F 1000" -> "name": "Mandi Dragon", "price": 560, "priceText": "₹ H 560/F 1000", "isPackagedGood": false, "variants": [{"template": "Size", "required": true, "options": [{"name": "HALF", "price": 560}, {"name": "FULL", "price": 1000}]}]
  * Multi-column menu tables (e.g. headers "Item | Half | Full" or "Quarter | Half | Full" or "Small | Medium | Large"): emit ONE item per dish with a "Size" variant group mapping each column's price, and set "price" to the lowest positive option price.
  * Slash-separated choices in the name (e.g. "PANEER / CHICKEN BUTTER MASALA RS 200/220"): treat as variants with base name "BUTTER MASALA" and group "Protein" (PANEER 200, CHICKEN 220).
- Always copy the raw multi-price string into "priceText" even when you extract "variants".
- For pure restaurant dining dishes, set "isPackagedGood" to false and set "veg" to true for vegetarian dishes.

Return JSON in this shape:
{
  "items": [
    {
      "name": "Portronics Konnect X 2M Type C POR 2141",
      "productCode": "POR 2141",
      "category": "Cables",
      "price": 170,
      "costPrice": 144.06,
      "hsnCode": "85444999",
      "taxRate": 18,
      "isPackagedGood": true,
      "uom": "Pcs",
      "description": "",
      "veg": false,
      "variants": []
    },
    {
      "name": "Mandi Arabiyat",
      "category": "Al-Faham Mandi",
      "price": 220,
      "priceText": "₹ Q 220/H 400/F 800",
      "isPackagedGood": false,
      "veg": false,
      "variants": [
        {
          "template": "Size",
          "required": true,
          "options": [
            { "name": "QUARTER", "price": 220 },
            { "name": "HALF", "price": 400 },
            { "name": "FULL", "price": 800 }
          ]
        }
      ]
    }
  ]
}
`;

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
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-4-hydrogen",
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
    return "Gemini is temporarily busy.";
  }

  if (isQuotaError(error)) {
    return "Gemini quota is temporarily unavailable.";
  }

  return "Menu extraction failed.";
}

function responseDetailsForError(error) {
  if (isRetryableModelError(error)) {
    return "Gemini is temporarily busy. The app tried the configured fallback models/keys. Please retry in a minute, or set GEMINI_MODELS=gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash-lite for steadier hosted imports.";
  }

  if (isQuotaError(error)) {
    return "All available Gemini API keys are currently quota-limited or rate-limited. Try again after quota reset or add another key in GEMINI_API_KEYS.";
  }

  return error?.details || error?.message || "Please try again with a clearer image.";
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

function cleanString(value, fallback = "") {
  return String(value ?? fallback).replace(/\s+/g, " ").trim();
}

function toUpperClean(value) {
  return cleanString(value)
    .replace(/[()]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function toPrice(value) {
  const price = Number.parseFloat(value);
  return Number.isFinite(price) ? price : 0;
}

const OPTION_ALIASES = new Map([
  ["CH", "CHICKEN"],
  ["CHK", "CHICKEN"],
  ["CHKN", "CHICKEN"],
  ["CHICK", "CHICKEN"],
  ["CHICKN", "CHICKEN"],
  ["CHICKEN", "CHICKEN"],
  ["VEGETABLE", "VEG"],
  ["VEGETARIAN", "VEG"],
  ["VEG", "VEG"],
  ["EGG", "EGG"],
  ["BEEF", "BEEF"],
  ["MUTTON", "MUTTON"],
  ["FISH", "FISH"],
  ["PRAWN", "PRAWN"],
  ["PRAWNS", "PRAWNS"],
  ["PANEER", "PANEER"],
  ["GOBI", "GOBI"],
  ["CURRY", "CURRY"],
  ["ROAST", "ROAST"],
  ["FRY", "FRY"],
  ["FRIED", "FRIED"],
  ["DRY", "DRY"],
  ["GRAVY", "GRAVY"],
  ["QTR", "QUARTER"],
  ["QUARTER", "QUARTER"],
  ["HALF", "HALF"],
  ["FULL", "FULL"],
  ["SMALL", "SMALL"],
  ["MEDIUM", "MEDIUM"],
  ["MED", "MEDIUM"],
  ["LARGE", "LARGE"],
  ["LRG", "LARGE"],
  ["REGULAR", "REGULAR"],
  ["REG", "REGULAR"],
  ["JUMBO", "JUMBO"],
]);

// Single-letter/micro size abbreviations expand only when matching an entire standalone token,
// preventing mutation of multi-word names or retail model codes.
const STANDALONE_OPTION_ALIASES = new Map([
  ["Q", "QUARTER"],
  ["QRT", "QUARTER"],
  ["H", "HALF"],
  ["HLF", "HALF"],
  ["F", "FULL"],
  ["FL", "FULL"],
  ["S", "SMALL"],
  ["SM", "SMALL"],
  ["M", "MEDIUM"],
  ["MD", "MEDIUM"],
  ["L", "LARGE"],
  ["LG", "LARGE"],
  ["MINI", "MINI"],
  ["SINGLE", "SINGLE"],
  ["DOUBLE", "DOUBLE"],
]);

const PROTEIN_OPTIONS = new Set([
  "VEG",
  "EGG",
  "CHICKEN",
  "BEEF",
  "MUTTON",
  "FISH",
  "PRAWN",
  "PRAWNS",
  "PANEER",
  "GOBI",
]);

const PREPARATION_OPTIONS = new Set([
  "CURRY",
  "ROAST",
  "FRY",
  "FRIED",
  "DRY",
  "GRAVY",
]);

const SIZE_OPTIONS = new Set([
  "QUARTER",
  "HALF",
  "FULL",
  "SMALL",
  "MEDIUM",
  "LARGE",
  "REGULAR",
  "MINI",
  "SINGLE",
  "DOUBLE",
  "JUMBO",
]);

function wordsFor(value) {
  return toUpperClean(value).split(/\s+/).filter(Boolean);
}

function normalizeOptionName(value) {
  const label = toUpperClean(value).replace(/[.,:;]+$/g, "");
  if (!label) return "";

  const alias = OPTION_ALIASES.get(label) || STANDALONE_OPTION_ALIASES.get(label);
  if (alias) return alias;

  const words = label.split(/\s+/);
  if (words.length === 1) return label;

  return words.map((word) => OPTION_ALIASES.get(word) || word).join(" ");
}

function optionToken(word) {
  return normalizeOptionName(word);
}

function isKnownOptionName(value) {
  const label = normalizeOptionName(value);
  return PROTEIN_OPTIONS.has(label) || PREPARATION_OPTIONS.has(label) || SIZE_OPTIONS.has(label);
}

function inferVariantGroup(options) {
  const labels = options.map((option) => normalizeOptionName(option)).filter(Boolean);
  if (labels.length && labels.every((label) => PROTEIN_OPTIONS.has(label))) return "Protein";
  if (labels.length && labels.every((label) => PREPARATION_OPTIONS.has(label))) return "Preparation";
  if (labels.length && labels.every((label) => SIZE_OPTIONS.has(label))) return "Size";
  return "Options";
}

function stripPriceText(value) {
  return cleanString(value)
    .replace(/(?:₹|rs\.?|inr)\s*(?:[a-z]+\s*[:\-–—]?\s*)?(?:\d+(?:\.\d+)?(?:\s*[\/|]\s*(?:[a-z]+\s*[:\-–—]?\s*)?\d+(?:\.\d+)?)*)\s*(?:\/-)?/gi, " ")
    .replace(/\s+(?:(?:qtr|quarter|half|full|small|medium|large|reg|regular|med|lrg|q|h|f|s|m|l)\s*[:\-–—]?\s*\d+(?:\.\d+)?\s*[\/|]\s*)+(?:qtr|quarter|half|full|small|medium|large|reg|regular|med|lrg|q|h|f|s|m|l)\s*[:\-–—]?\s*\d+(?:\.\d+)?\s*(?:\/-)?$/gi, " ")
    .replace(/\s+\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)+\s*$/g, " ")
    .replace(/\s+\d+(?:\.\d+)?\s*\/-\s*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DISALLOWED_PRICE_UNITS = new Set([
  "KG", "KGS", "G", "GM", "GMS", "MG", "ML", "LTR", "LTRS", "LITRE", "LITRES",
  "PCS", "PC", "NOS", "NO", "BOX", "PKT", "PKTS", "PACK", "W", "WATT", "WATTS",
  "V", "VOLT", "MAH", "GB", "MB", "TB", "RAM", "ROM", "USB", "PIN", "MM", "CM", "MTR",
]);

function parseLabelPricePairs(segmentText, { allowDishTrim = false, allowDigitLabel = false } = {}) {
  const parts = cleanString(segmentText)
    .replace(/\/-\s*$/g, "")
    .split(/\s*[\/|,]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length < 2) return [];

  const labelPattern = allowDigitLabel
    ? /^\(?([A-Za-z0-9][A-Za-z0-9\s.\-]{0,28}?)\)?[\s:\-–—]+(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*$/i
    : /^\(?([A-Za-z][A-Za-z0-9\s.\-]{0,28}?)\)?[\s:\-–—]+(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*$/i;

  const pairs = [];
  for (let idx = 0; idx < parts.length; idx++) {
    const part = parts[idx].replace(/^(?:₹|rs\.?|inr)\s*/i, "").trim();
    const match = part.match(labelPattern);
    if (!match) return [];

    let rawLabel = cleanString(match[1]);
    if (!/[A-Za-z]/.test(rawLabel)) return [];
    const price = toPrice(match[2]);
    if (!(price > 0)) return [];

    if (idx === 0 && allowDishTrim) {
      const labelWords = rawLabel.split(/\s+/).filter(Boolean);
      if (labelWords.length > 1) {
        const lastWord = labelWords[labelWords.length - 1];
        if (isKnownOptionName(lastWord)) {
          rawLabel = lastWord;
        }
      }
    }

    const normalizedName = normalizeOptionName(rawLabel);
    const upperRaw = toUpperClean(rawLabel);
    if (!normalizedName || DISALLOWED_PRICE_UNITS.has(upperRaw) || DISALLOWED_PRICE_UNITS.has(normalizedName)) {
      return [];
    }

    pairs.push({ name: normalizedName, price });
  }

  const uniqueNames = new Set(pairs.map((pair) => pair.name.toLowerCase()));
  if (pairs.length < 2 || uniqueNames.size < 2) return [];

  const knownCount = pairs.filter((pair) => isKnownOptionName(pair.name)).length;
  if (allowDishTrim && knownCount < 2) {
    return [];
  }

  return pairs;
}

function extractLabelledPriceOptions(source, isPriceTextField = false) {
  const text = cleanString(source);
  if (!text) return [];

  const currencyTail = text.match(/(?:₹|rs\.?|inr)\s*(.+)$/i);
  if (currencyTail) {
    const fromCurrency = parseLabelPricePairs(currencyTail[1], {
      allowDishTrim: false,
      allowDigitLabel: isPriceTextField,
    });
    if (fromCurrency.length >= 2) return fromCurrency;
  }

  return parseLabelPricePairs(text, {
    allowDishTrim: !isPriceTextField,
    allowDigitLabel: isPriceTextField,
  });
}

function extractPriceValuesFromText(value, allowBare = false) {
  const text = cleanString(value);
  if (!text) return [];

  const values = [];
  const prefixedPattern = /(?:₹|rs\.?|inr)\s*((?:\d+(?:\.\d+)?\s*\/\s*)*\d+(?:\.\d+)?)/gi;
  let match;

  while ((match = prefixedPattern.exec(text)) !== null) {
    values.push(
      ...match[1]
        .split("/")
        .map((part) => toPrice(part))
        .filter((price) => price > 0)
    );
  }

  if (!values.length && allowBare && /^\s*(?:\d+(?:\.\d+)?\s*\/\s*)+\d+(?:\.\d+)?\s*$/.test(text)) {
    values.push(
      ...text
        .split("/")
        .map((part) => toPrice(part))
        .filter((price) => price > 0)
    );
  }

  return values;
}

function collectPriceValues(rawItem, fallbackPrice) {
  const sources = [
    [rawItem?.priceText, true],
    [rawItem?.printedName, false],
    [rawItem?.rawName, false],
    [rawItem?.name, false],
  ];

  for (const [source, allowBare] of sources) {
    const values = extractPriceValuesFromText(source, allowBare);
    if (values.length) return values;
  }

  return fallbackPrice > 0 ? [fallbackPrice] : [];
}

function priceForOption(prices, index, fallback) {
  if (!prices.length) return fallback || 0;
  if (prices.length === 1) return prices[0];
  return prices[Math.min(index, prices.length - 1)];
}

function compactVariantOptions(options) {
  const seen = new Set();

  return options
    .map((option) => ({
      name: normalizeOptionName(option?.name),
      price: toPrice(option?.price),
    }))
    .filter((option) => {
      if (!option.name) return false;
      const key = option.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function normalizeVariants(variants) {
  if (!Array.isArray(variants)) return [];

  return variants
    .map((variant) => {
      const rawOptions =
        variant?.options ?? variant?.choices ?? variant?.values ?? variant?.items ?? [];
      const options = compactVariantOptions(Array.isArray(rawOptions) ? rawOptions : []);

      return {
        template: cleanString(variant?.template || variant?.name || variant?.group, "Options") || "Options",
        required: variant?.required !== false,
        options,
      };
    })
    .filter((variant) => variant.options.length);
}

function mergeVariants(...variantGroups) {
  const byTemplate = new Map();

  for (const variants of variantGroups) {
    for (const variant of variants || []) {
      const template = cleanString(variant.template, "Options") || "Options";
      const key = template.toLowerCase();
      const current = byTemplate.get(key) || {
        template,
        required: variant.required !== false,
        options: [],
      };
      const optionKeys = new Set(current.options.map((option) => option.name.toLowerCase()));

      for (const option of compactVariantOptions(variant.options)) {
        const optionKey = option.name.toLowerCase();
        if (!optionKeys.has(optionKey)) {
          current.options.push(option);
          optionKeys.add(optionKey);
        } else {
          current.options = current.options.map((existing) => (
            existing.name.toLowerCase() === optionKey && !existing.price && option.price
              ? { ...existing, price: option.price }
              : existing
          ));
        }
      }

      byTemplate.set(key, current);
    }
  }

  return Array.from(byTemplate.values()).filter((variant) => variant.options.length);
}

function standaloneOptionPart(part) {
  const words = wordsFor(part);
  return words.length === 1 && isKnownOptionName(words[0]);
}

function buildSlashVariantFromName(sourceName, rawItem, fallbackPrice) {
  const cleanName = stripPriceText(sourceName);
  if (!cleanName.includes("/")) return null;

  const segments = cleanName
    .split("/")
    .map((segment) => toUpperClean(segment).replace(/^[\-–—]+|[\-–—]+$/g, "").trim())
    .filter(Boolean);

  if (segments.length < 2) return null;

  const parts = segments.map((segment) => {
    const words = wordsFor(segment);
    const first = words[0] || "";
    const last = words[words.length - 1] || "";

    return {
      segment,
      words,
      leadingOption: optionToken(first),
      trailingOption: optionToken(last),
      leadingKnown: isKnownOptionName(first),
      trailingKnown: isKnownOptionName(last),
    };
  });

  const first = parts[0];
  const last = parts[parts.length - 1];
  let baseWords = [];
  let options = [];

  const middleParts = parts.slice(1, -1);
  const middlePartsAreOptions = middleParts.every((part) => standaloneOptionPart(part.segment));

  if (
    first.words.length > 1 &&
    first.trailingKnown &&
    middlePartsAreOptions &&
    (last.words.length === 1 ? last.trailingKnown : last.leadingKnown)
  ) {
    const prefixWords = first.words.slice(0, -1);
    const suffixWords = last.words.length > 1 ? last.words.slice(1) : [];

    baseWords = [...prefixWords, ...suffixWords];
    options = [
      first.trailingOption,
      ...middleParts.map((part) => normalizeOptionName(part.segment)),
      last.words.length > 1 ? last.leadingOption : last.trailingOption,
    ];
  } else if (
    last.words.length > 1 &&
    last.leadingKnown &&
    parts.slice(0, -1).every((part) => standaloneOptionPart(part.segment))
  ) {
    baseWords = last.words.slice(1);
    options = [
      ...parts.slice(0, -1).map((part) => normalizeOptionName(part.segment)),
      last.leadingOption,
    ];
  } else {
    return null;
  }

  const baseName = baseWords.join(" ").trim();
  const normalizedOptions = options.map(normalizeOptionName).filter(Boolean);
  const uniqueOptions = [...new Set(normalizedOptions)];

  if (!baseName || uniqueOptions.length < 2) return null;

  const prices = collectPriceValues(rawItem, fallbackPrice);
  const variantOptions = uniqueOptions.map((name, index) => ({
    name,
    price: priceForOption(prices, index, fallbackPrice),
  }));
  const positivePrices = variantOptions.map((option) => option.price).filter((price) => price > 0);

  return {
    name: baseName,
    price: positivePrices.length ? Math.min(...positivePrices) : fallbackPrice,
    variants: [
      {
        template: inferVariantGroup(uniqueOptions),
        required: true,
        options: variantOptions,
      },
    ],
  };
}

function deriveSlashVariant(item, rawItem) {
  const sources = [
    rawItem?.printedName,
    rawItem?.rawName,
    rawItem?.name,
    item.name,
  ];

  for (const source of sources) {
    const derived = buildSlashVariantFromName(source, rawItem, item.price);
    if (derived) return derived;
  }

  return null;
}

function deriveLabelledPriceVariant(item, rawItem) {
  if (item.isPackagedGood || item.hsnCode) return null;

  const sources = [
    [rawItem?.priceText, true],
    [rawItem?.printedName, false],
    [rawItem?.rawName, false],
    [rawItem?.name, false],
  ];

  for (const [source, isPriceTextField] of sources) {
    const options = extractLabelledPriceOptions(source, isPriceTextField);
    if (options.length < 2) continue;

    const positivePrices = options.map((option) => option.price).filter((price) => price > 0);
    return {
      price: positivePrices.length ? Math.min(...positivePrices) : item.price,
      variants: [
        {
          template: inferVariantGroup(options.map((option) => option.name)),
          required: true,
          options,
        },
      ],
    };
  }

  return null;
}

function splitTrailingSizeSuffix(name) {
  const trimmed = cleanString(name);
  if (!trimmed) return null;

  const delimited = trimmed.match(/^(.*?)\s*(?:\(([^()]+)\)|\[([^\[\]]+)\]|[-–—:]\s*([A-Za-z]+))\s*$/);
  if (delimited) {
    const baseName = cleanString(delimited[1]);
    const token = cleanString(delimited[2] || delimited[3] || delimited[4]);
    const normalizedOption = normalizeOptionName(token);
    if (baseName && SIZE_OPTIONS.has(normalizedOption)) {
      return { baseName, sizeOption: normalizedOption };
    }
  }

  const spaced = trimmed.match(/^(.*?)\s+(quarter|qtr|half|full|small|medium|med|large|lrg|regular|reg|jumbo|single|double|mini)\s*$/i);
  if (spaced) {
    const baseName = cleanString(spaced[1]);
    const normalizedOption = normalizeOptionName(spaced[2]);
    if (baseName && SIZE_OPTIONS.has(normalizedOption)) {
      return { baseName, sizeOption: normalizedOption };
    }
  }

  return null;
}

function consolidateSizeSiblings(items) {
  const buckets = new Map();

  items.forEach((item, index) => {
    if (item.isPackagedGood || item.hsnCode || item.costPrice || item.variants?.length || !(item.price > 0)) return;
    const split = splitTrailingSizeSuffix(item.name);
    if (!split) return;
    const key = `${item.category.toLowerCase()}::${split.baseName.toLowerCase()}`;
    const list = buckets.get(key) || [];
    list.push({ index, item, ...split });
    buckets.set(key, list);
  });

  const consumedIndices = new Set();
  const replacementByFirstIndex = new Map();

  for (const entries of buckets.values()) {
    const distinctOptions = new Set(entries.map((entry) => entry.sizeOption));
    if (entries.length < 2 || distinctOptions.size < 2) continue;

    const first = entries[0];
    const options = entries.map((entry) => ({ name: entry.sizeOption, price: entry.item.price }));
    const prices = options.map((option) => option.price).filter((price) => price > 0);

    replacementByFirstIndex.set(first.index, {
      ...first.item,
      name: first.baseName,
      price: prices.length ? Math.min(...prices) : first.item.price,
      variants: mergeVariants([
        {
          template: "Size",
          required: true,
          options,
        },
      ]),
    });

    for (let i = 1; i < entries.length; i++) {
      consumedIndices.add(entries[i].index);
    }
  }

  const result = [];
  items.forEach((item, index) => {
    if (consumedIndices.has(index)) return;
    result.push(replacementByFirstIndex.get(index) || item);
  });
  return result;
}

function mergeItems(items) {
  const merged = [];
  const byKey = new Map();

  for (const item of items) {
    if (!item.name) continue;
    const key = `${item.category.toLowerCase()}::${item.name.toLowerCase()}`;
    const existingIndex = byKey.get(key);

    if (existingIndex === undefined) {
      byKey.set(key, merged.length);
      merged.push(item);
      continue;
    }

    const existing = merged[existingIndex];
    const prices = [existing.price, item.price].filter((price) => price > 0);
    merged[existingIndex] = {
      ...existing,
      price: prices.length ? Math.min(...prices) : 0,
      costPrice: existing.costPrice || item.costPrice,
      mrp: existing.mrp || item.mrp,
      description: existing.description || item.description,
      veg: existing.veg || item.veg,
      variants: mergeVariants(existing.variants, item.variants),
      hsnCode: existing.hsnCode || item.hsnCode,
      taxRate: existing.taxRate !== undefined ? existing.taxRate : item.taxRate,
      isPackagedGood: existing.isPackagedGood || item.isPackagedGood,
      productCode: existing.productCode || item.productCode,
      uom: existing.uom || item.uom,
      productType: existing.productType || item.productType,
    };
  }

  return consolidateSizeSiblings(merged);
}

function normalizeItems(raw) {
  const items = Array.isArray(raw?.items) ? raw.items : [];

  const normalized = items
    .map((item) => {
      const name = stripPriceText(item?.name || item?.printedName || "");
      const category = cleanString(item?.category, "General") || "General";
      const variants = normalizeVariants(item?.variants);

      // Extract HSN code across all common aliases
      const rawHsn = cleanString(
        item?.hsnCode ||
        item?.hsn_sac ||
        item?.hsn_code ||
        item?.hsnSacCode ||
        item?.hsnSac ||
        item?.hsn ||
        item?.taxCode ||
        item?.sacCode ||
        item?.sac ||
        ""
      );

      const rawTax = toPrice(item?.taxRate ?? item?.tax ?? item?.gstRate);
      let taxRate = rawTax;
      const taxableAmount = toPrice(item?.costPrice ?? item?.taxableAmount ?? item?.rate ?? item?.unitPrice);
      const lineTotal = toPrice(item?.amount ?? item?.totalAmount ?? item?.totalValue ?? item?.lineTotal ?? item?.total ?? item?.netAmount);
      const totalGst = toPrice(item?.totalGst ?? item?.gstAmount ?? item?.taxAmount);
      if (!taxRate && taxableAmount > 0 && totalGst > 0) {
        taxRate = Math.round((totalGst / taxableAmount) * 100);
      }

      let price = toPrice(item?.price);
      if (!price && lineTotal > 0) {
        price = lineTotal;
      } else if (!price && toPrice(item?.mrp) > 0) {
        price = toPrice(item?.mrp);
      } else if (!price && taxableAmount > 0) {
        if (taxRate > 0) {
          price = Math.round(taxableAmount * (1 + taxRate / 100) * 100) / 100;
        } else {
          price = taxableAmount;
        }
      }

      let costPrice = taxableAmount > 0 ? taxableAmount : undefined;
      if (!costPrice && price > 0 && taxRate > 0) {
        costPrice = Math.round((price / (1 + taxRate / 100)) * 100) / 100;
      }

      const isPackagedGood = Boolean(
        item?.isPackagedGood !== undefined
          ? item.isPackagedGood
          : Boolean(rawHsn || taxRate > 0)
      );

      let normalizedItem = {
        name,
        category,
        price,
        costPrice,
        mrp: toPrice(item?.mrp) > 0 ? toPrice(item?.mrp) : undefined,
        hsnCode: rawHsn || undefined,
        taxRate: taxRate > 0 ? taxRate : undefined,
        isPackagedGood,
        productCode: cleanString(item?.productCode || item?.itemCode || item?.sku) || undefined,
        uom: cleanString(item?.uom || item?.unit) || (isPackagedGood ? "Pcs" : undefined),
        productType: cleanString(item?.productType) || undefined,
        description: cleanString(item?.description),
        veg: Boolean(item?.veg),
        variants,
      };

      const isProtectedRetailItem = Boolean(
        item?.isPackagedGood === true || rawHsn || (costPrice !== undefined && costPrice > 0)
      );

      if (!isProtectedRetailItem) {
        const derived = deriveSlashVariant(normalizedItem, item);
        if (derived) {
          normalizedItem = {
            ...normalizedItem,
            name: derived.name,
            price: derived.price || normalizedItem.price,
            variants: mergeVariants(normalizedItem.variants, derived.variants),
          };
        }

        const totalVariantOptions = normalizedItem.variants.reduce(
          (count, variant) => count + (variant.options?.length || 0),
          0
        );
        const hasUnpricedOptions = normalizedItem.variants.some((variant) =>
          (variant.options || []).some((option) => !(option.price > 0))
        );

        if (totalVariantOptions < 2 || hasUnpricedOptions) {
          const labelled = deriveLabelledPriceVariant(normalizedItem, item);
          if (labelled) {
            const targetTemplate = normalizedItem.variants.length === 1
              ? normalizedItem.variants[0].template
              : labelled.variants[0].template;
            const remappedVariants = labelled.variants.map((variant) => ({
              ...variant,
              template: targetTemplate,
            }));
            normalizedItem = {
              ...normalizedItem,
              price: labelled.price || normalizedItem.price,
              variants: mergeVariants(normalizedItem.variants, remappedVariants),
            };
          }
        }
      }

      if (!(normalizedItem.price > 0) && normalizedItem.variants.length) {
        const optionPrices = normalizedItem.variants
          .flatMap((variant) => (variant.options || []).map((option) => option.price))
          .filter((optionPrice) => optionPrice > 0);
        if (optionPrices.length) {
          normalizedItem = {
            ...normalizedItem,
            price: Math.min(...optionPrices),
          };
        }
      }

      return normalizedItem;
    });

  return mergeItems(normalized).filter((item) => item.name);
}

async function callGemini({ key, model, mimeType, base64Data, signal, useSchema }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const isLegacyV2 = /^gemini-2\./i.test(model);
  const isGemini4 = /^gemini-4/i.test(model);
  const generationConfig = {
    ...(isLegacyV2 ? { temperature: 0.1 } : {}),
    maxOutputTokens: isGemini4 ? 32768 : 8192,
    response_mime_type: "application/json",
    ...(isGemini4 ? { thinkingConfig: { thinkingLevel: "LOW" } } : {}),
  };

  if (useSchema) {
    generationConfig.response_schema = MENU_SCHEMA;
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
            { text: PROMPT },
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
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((part) => !part?.thought && typeof part?.text === "string")
    .map((part) => part.text)
    .join("") || parts[0]?.text;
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
    origin.includes("localhost:") ||
    origin.startsWith("capacitor://")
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
    const { image } = req.body || {};
    if (!image || typeof image !== "string") {
      return res.status(400).json({ message: "No image provided" });
    }

    const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/);
    if (!match) {
      return res.status(400).json({ message: "Invalid image format. Expected a base64 image data URI." });
    }

    const mimeType = match[1];
    const base64Data = match[2];
    if (base64Data.length > 4_000_000) {
      return res.status(413).json({ message: "Image too large. Please upload a clearer, smaller image below about 3MB." });
    }

    const keys = getApiKeys();
    if (!keys.length) {
      return res.status(500).json({
        message: "Gemini API key not configured on server.",
        details: "Set GEMINI_API_KEY or GEMINI_API_KEYS in the Vercel project environment variables, then redeploy.",
      });
    }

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
            const timeout = setTimeout(() => controller.abort(), 25_000);

            try {
              const parsed = await callGemini({
                key,
                model,
                mimeType,
                base64Data,
                signal: controller.signal,
                useSchema,
              });

              const items = normalizeItems(parsed);
              if (!items.length) {
                return res.status(422).json({
                  message: "No menu items found.",
                  details: "Try a clearer photo with item names and prices visible.",
                });
              }

              return res.status(200).json({ items });
            } catch (error) {
              lastError = error;
              console.error(`Gemini menu parse failed. model=${model}, schema=${useSchema}, attempt=${attempt}, status=${error.status || "n/a"}:`, error.message);

              if (error.name === "AbortError") {
                if (attempt < 2) {
                  await sleep(800);
                  continue;
                }

                moveToNextModel = true;
                break;
              }

              if (error.status === 404) {
                break;
              }

              if (isQuotaError(error)) {
                coolDownKey(key, QUOTA_COOLDOWN_MS, "quota or rate limit reached");
                moveToNextKey = true;
                break;
              }

              if (isRetryableModelError(error)) {
                await sleep(500 * attempt);
                moveToNextModel = true;
                break;
              }

              if (isAuthError(error)) {
                coolDownKey(key, AUTH_COOLDOWN_MS, "authorization failed");
                moveToNextKey = true;
                break;
              }

              if (error.status === 400 && useSchema) {
                break;
              }

              if (error.status === 400 && model !== models[models.length - 1]) {
                break;
              }

              break;
            } finally {
              clearTimeout(timeout);
            }
          }
        }
      }
    }

    return res.status(responseStatusForError(lastError)).json({
      message: responseMessageForError(lastError),
      details: responseDetailsForError(lastError),
      retryable: isQuotaError(lastError) || isRetryableModelError(lastError),
    });
  } catch (error) {
    console.error("Parse Menu API Route Error:", error);
    return res.status(500).json({
      message: "Internal Server Error during menu parsing",
      details: error.message,
    });
  }
}

export { MENU_SCHEMA, PROMPT, getModels, normalizeItems, normalizeVariants };
