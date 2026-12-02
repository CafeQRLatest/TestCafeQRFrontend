import React, { useState, useRef } from 'react';
import { useCurrencySymbol } from '../../hooks/useCurrencySymbol';
import { FaImage, FaMagic, FaCheckCircle, FaExclamationCircle, FaTrash, FaLayerGroup } from 'react-icons/fa';
import api from '../../utils/api';
import CafeQRPopup from '../CafeQRPopup';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanText = (value, fallback = '') => String(value ?? fallback).trim();
const keyFor = (value) => cleanText(value).toLowerCase();
const toMoney = (value) => {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : 0;
};
const getRequestErrorMessage = (err, fallback = 'Request failed') => {
  const data = err?.response?.data;
  const message = data?.message || data?.error || err?.message || fallback;
  return data?.errorReference ? `${message} (ref ${data.errorReference})` : message;
};
const getAiParseEndpoint = () => {
  const configuredEndpoint = cleanText(process.env.NEXT_PUBLIC_AI_PARSE_URL);
  if (configuredEndpoint) return configuredEndpoint;

  if (typeof window !== 'undefined') {
    const origin = window.location?.origin || '';
    const isNativeShell = window.Capacitor?.isNativePlatform?.();

    // If running on Cloudflare Pages (*.pages.dev) where Next.js /api routes don't exist:
    if (origin.includes('pages.dev')) {
      return 'https://cafe-test-qr-frontend.vercel.app/api/ai/parse-menu';
    }

    if (isNativeShell) {
      if (origin && !origin.includes('localhost') && !origin.startsWith('file:') && !origin.includes('pages.dev')) {
        return `${origin}/api/ai/parse-menu`;
      }
      return 'https://cafe-test-qr-frontend.vercel.app/api/ai/parse-menu';
    }
  }

  return '/api/ai/parse-menu';
};

const parseOptionEntry = (option) => {
  if (typeof option === 'string') {
    const match = cleanText(option).match(/^([A-Za-z0-9\s.\-()]+?)[\s:\-–—]+(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*$/i);
    if (match) {
      return { name: cleanText(match[1]), price: toMoney(match[2]) };
    }
    return { name: cleanText(option), price: 0 };
  }
  const name = cleanText(
    option?.name || option?.option || option?.label || option?.size || option?.portion || option?.type
  );
  const price = toMoney(option?.price ?? option?.amount ?? option?.rate);
  return { name, price };
};

const normalizeImportedVariants = (variants) => {
  if (!variants) return [];

  // Handle plain option map object like { Quarter: 220, Half: 400, Full: 800 }
  if (!Array.isArray(variants) && typeof variants === 'object') {
    const entries = Object.entries(variants)
      .filter(([key, val]) => cleanText(key) && Number.isFinite(Number.parseFloat(val)))
      .map(([name, price]) => ({ name: cleanText(name), price: toMoney(price) }));
    return entries.length ? [{ template: 'Size', required: true, options: entries }] : [];
  }

  if (!Array.isArray(variants)) return [];

  return variants
    .map((variant) => {
      const template = cleanText(
        variant?.template || variant?.name || variant?.group || variant?.variantGroup,
        'Options'
      ) || 'Options';
      const rawOptions = variant?.options ?? variant?.choices ?? variant?.values ?? variant?.items;
      const candidateOptions = Array.isArray(rawOptions)
        ? rawOptions
        : (rawOptions && typeof rawOptions === 'object'
            ? Object.entries(rawOptions).map(([name, price]) => ({ name, price }))
            : []);

      const optionSeen = new Set();
      const options = candidateOptions
        .map(parseOptionEntry)
        .filter((option) => {
          if (!option.name) return false;
          const optionKey = keyFor(option.name);
          if (optionSeen.has(optionKey)) return false;
          optionSeen.add(optionKey);
          return true;
        });

      return {
        template,
        required: variant?.required !== false,
        options,
      };
    })
    .filter((variant) => variant.options.length > 0);
};

const normalizeImportedItem = (item) => {
  const variants = normalizeImportedVariants(item?.variants);
  const variantPrices = variants
    .flatMap((variant) => variant.options.map((option) => toMoney(option.price)))
    .filter((price) => price > 0);
  const parsedPrice = toMoney(
    item?.price ||
    item?.amount ||
    item?.totalValue ||
    item?.lineTotal ||
    item?.costPrice
  );
  const hsnCode = cleanText(
    item?.hsnCode ||
    item?.hsn_sac ||
    item?.hsn_code ||
    item?.hsnSacCode ||
    item?.hsnSac ||
    item?.hsn ||
    item?.taxCode ||
    item?.sacCode ||
    item?.sac
  );
  const taxRate = toMoney(item?.taxRate ?? item?.tax ?? item?.gstRate);
  const isPackagedGood = Boolean(
    item?.isPackagedGood !== undefined
      ? item.isPackagedGood
      : Boolean(hsnCode || taxRate > 0)
  );

  return {
    name: cleanText(item?.name),
    category: cleanText(item?.category, 'General') || 'General',
    price: parsedPrice || (variantPrices.length ? Math.min(...variantPrices) : 0),
    costPrice: toMoney(item?.costPrice),
    mrp: toMoney(item?.mrp),
    hsnCode,
    taxRate,
    isPackagedGood,
    productCode: cleanText(item?.productCode || item?.itemCode || item?.sku),
    uom: cleanText(item?.uom || item?.unit, isPackagedGood ? 'Pcs' : 'Each') || (isPackagedGood ? 'Pcs' : 'Each'),
    productType: cleanText(item?.productType),
    description: cleanText(item?.description),
    veg: Boolean(item?.veg),
    variants,
    selected: true,
  };
};

export default function MenuImageImport({ onClose, onImported, existingItems = [], uoms = [], categories = [] }) {
  const currencySymbol = useCurrencySymbol();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [items, setItems] = useState([]);
  const [step, setStep] = useState('upload'); // upload, processing, review, importing
  const [error, setError] = useState(null);
  const fileInputRef = useRef();

  const handleFileChange = (e) => {
    const f = e.target.files[0];
    if (f) {
      setFile(f);
      setPreview(URL.createObjectURL(f));
      setError(null);
    }
  };

  const compressImage = async (file) => {
    const renderScaled = (img, maxWidth, quality) => {
      const canvas = document.createElement('canvas');
      let width = img.width;
      let height = img.height;
      if (width > maxWidth) {
        height *= maxWidth / width;
        width = maxWidth;
      }
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', quality);
    };

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (e) => {
        const img = new Image();
        img.src = e.target.result;
        img.onload = () => {
          const primary = renderScaled(img, 1400, 0.78);
          resolve(primary.length > 2_800_000 ? renderScaled(img, 1000, 0.68) : primary);
        };
      };
    });
  };

  const processImage = async () => {
    if (!file) return;
    setStep('processing');
    setError(null);
    try {
      const base64 = await compressImage(file);
      let data = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const res = await fetch(getAiParseEndpoint(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: base64 })
        });

        data = await res.json().catch(() => ({}));
        if (res.ok) break;

        if ((res.status === 503 || res.status === 504) && attempt === 1) {
          await sleep(2500);
          continue;
        }

        throw new Error(data.details || data.message || 'Failed to parse menu');
      }

      const existingNames = new Set(
        (existingItems || [])
          .map((item) => keyFor(item?.name))
          .filter(Boolean)
      );
      const processedItems = (data.items || [])
        .map(normalizeImportedItem)
        .filter((it) => it.name)
        .map((it) => {
          const isDupe = existingNames.has(keyFor(it.name));
          return { ...it, isDupe, selected: !isDupe };
        });

      setItems(processedItems);
      setStep('review');
    } catch (err) {
      setError(err.message);
      setStep('upload');
    }
  };

  const loadVariantGroupsWithOptions = async () => {
    let groups = [];
    try {
      const resp = await api.get('/api/v1/products/variants/groups');
      groups = resp.data?.data || [];
    } catch (err) {
      throw new Error(getRequestErrorMessage(err, 'Failed to load variant groups'));
    }

    return Promise.all(groups.map(async (group) => {
      if (Array.isArray(group.options)) {
        return group;
      }

      try {
        const optionsResp = await api.get(`/api/v1/products/variants/groups/${group.id}/options`);
        return { ...group, options: optionsResp.data?.data || group.options || [] };
      } catch {
        return { ...group, options: group.options || [] };
      }
    }));
  };

  const ensureVariantGroup = async (cache, variant) => {
    const groupKey = keyFor(variant.template);
    const existingIndex = cache.findIndex((group) => keyFor(group.name) === groupKey);

    if (existingIndex === -1) {
      const createResp = await api.post('/api/v1/products/variants/groups', {
        name: variant.template,
        isActive: true,
        options: variant.options.map((option) => ({
          name: option.name,
          additionalPrice: 0,
          isActive: true,
        })),
      });

      const created = createResp.data?.data;
      if (!created?.id) throw new Error(`Variant group "${variant.template}" could not be created.`);

      let createdOptions = created.options || [];
      if (!Array.isArray(created.options) || !createdOptions.length) {
        const optionsResp = await api.get(`/api/v1/products/variants/groups/${created.id}/options`);
        createdOptions = optionsResp.data?.data || [];
      }

      const hydrated = { ...created, options: createdOptions };
      cache.push(hydrated);
      return hydrated;
    }

    const group = { ...cache[existingIndex], options: cache[existingIndex].options || [] };
    const optionKeys = new Set(group.options.map((option) => keyFor(option.name)));
    const missingOptions = variant.options.filter((option) => !optionKeys.has(keyFor(option.name)));

    for (const option of missingOptions) {
      const optionResp = await api.post('/api/v1/products/variants/options', {
        name: option.name,
        additionalPrice: 0,
        isActive: true,
        groupId: group.id,
        group: { id: group.id },
      });
      if (optionResp.data?.data?.id) {
        group.options.push(optionResp.data.data);
      }
    }

    cache[existingIndex] = group;
    return group;
  };

  const buildProductPayload = async (selectedItems) => {
    const variantCache = await loadVariantGroupsWithOptions();
    const payload = [];

    for (const item of selectedItems) {
      const variants = normalizeImportedVariants(item.variants);
      const variantMappings = [];
      const variantPricings = [];

      for (const variant of variants) {
        const group = await ensureVariantGroup(variantCache, variant);
        const optionsByName = new Map((group.options || []).map((option) => [keyFor(option.name), option]));

        variantMappings.push({
          variantGroup: { id: group.id },
          isRequired: variant.required !== false,
        });

        variant.options.forEach((option) => {
          const resolvedOption = optionsByName.get(keyFor(option.name));
          if (!resolvedOption?.id) return;
          variantPricings.push({
            variantOption: { id: resolvedOption.id },
            overridePrice: toMoney(option.price),
            isAvailable: true,
          });
        });
      }

      payload.push({
        name: cleanText(item.name),
        price: toMoney(item.price),
        costPrice: toMoney(item.costPrice) > 0 ? toMoney(item.costPrice) : null,
        mrp: toMoney(item.mrp) > 0 ? toMoney(item.mrp) : toMoney(item.price),
        taxCode: cleanText(item.hsnCode || item.taxCode),
        taxRate: toMoney(item.taxRate),
        productCode: cleanText(item.productCode) || null,
        uom: item.uom ? { name: cleanText(item.uom) } : null,
        description: cleanText(item.description),
        category: { name: cleanText(item.category, 'General') || 'General' },
        productType: item.productType || (item.veg ? 'VEG' : (item.isPackagedGood ? 'GENERAL' : 'NON_VEG')),
        isAvailable: true,
        isActive: true,
        isIngredient: false,
        isPackagedGood: Boolean(item.isPackagedGood),
        isVariant: variants.length > 0,
        variantMappings,
        variantPricings,
      });
    }

    return payload;
  };

  const handleImport = async () => {
    const selectedItems = items.filter(it => it.selected);
    if (selectedItems.length === 0) return;

    setStep('importing');
    try {
      const payload = await buildProductPayload(selectedItems);

      const res = await api.post('/api/v1/products/bulk', payload);
      if (res.data.success) {
        onImported(res.data.data);
        onClose();
      } else {
        throw new Error(res.data.message || 'Failed to import products');
      }
    } catch (err) {
      setError(getRequestErrorMessage(err, 'Failed to import products'));
      setStep('review');
    }
  };

  const toggleItem = (idx) => {
    const updated = [...items];
    updated[idx].selected = !updated[idx].selected;
    setItems(updated);
  };

  const updateItemField = (idx, field, value) => {
    const updated = [...items];
    if (field === 'price' || field === 'costPrice' || field === 'mrp' || field === 'taxRate') {
      updated[idx][field] = value === '' ? '' : parseFloat(value) || 0;
    } else if (field === 'isPackagedGood') {
      updated[idx][field] = Boolean(value);
    } else {
      updated[idx][field] = value;
    }
    setItems(updated);
  };

  const handleMarkAllPackaged = (status) => {
    setItems((prev) => prev.map((it) => ({ ...it, isPackagedGood: status })));
  };

  const handleBulkSetTaxRate = (rate) => {
    if (rate === '') return;
    const num = toMoney(rate);
    setItems((prev) => prev.map((it) => ({ ...it, taxRate: num })));
  };

  const handleBulkSetCategory = (catName) => {
    if (!catName) return;
    setItems((prev) => prev.map((it) => ({ ...it, category: catName })));
  };

  const updateVariantField = (itemIdx, variantIdx, field, value) => {
    const updated = [...items];
    const variants = [...(updated[itemIdx].variants || [])];
    variants[variantIdx] = { ...variants[variantIdx], [field]: value };
    updated[itemIdx] = { ...updated[itemIdx], variants };
    setItems(updated);
  };

  const updateVariantOption = (itemIdx, variantIdx, optionIdx, field, value) => {
    const updated = [...items];
    const variants = [...(updated[itemIdx].variants || [])];
    const options = [...(variants[variantIdx].options || [])];
    options[optionIdx] = {
      ...options[optionIdx],
      [field]: field === 'price' ? toMoney(value) : value,
    };
    variants[variantIdx] = { ...variants[variantIdx], options };
    updated[itemIdx] = { ...updated[itemIdx], variants };
    setItems(updated);
  };

  const removeVariantOption = (itemIdx, variantIdx, optionIdx) => {
    const updated = [...items];
    const variants = [...(updated[itemIdx].variants || [])];
    const options = (variants[variantIdx].options || []).filter((_, index) => index !== optionIdx);
    variants[variantIdx] = { ...variants[variantIdx], options };
    updated[itemIdx] = {
      ...updated[itemIdx],
      variants: variants.filter((variant) => variant.options.length > 0),
    };
    setItems(updated);
  };

  const getSaveLabel = () => {
    if (step === 'upload') return 'Start AI Analysis';
    if (step === 'review') return `Complete Import (${items.filter(it => it.selected).length})`;
    return 'Save';
  };

  const baseInputStyle = {
    color: '#0f172a',
    WebkitTextFillColor: '#0f172a',
    caretColor: '#f97316',
  };
  const categoryInputStyle = {
    color: '#f97316',
    WebkitTextFillColor: '#f97316',
    caretColor: '#f97316',
  };

  return (
    <CafeQRPopup
      title="AI Product & Menu Import"
      onClose={onClose}
      onSave={step === 'processing' || step === 'importing' ? null : (step === 'upload' ? (file ? processImage : null) : handleImport)}
      saveLabel={getSaveLabel()}
      isSaving={step === 'processing' || step === 'importing'}
      icon={FaMagic}
    >
      <div className="import-body-content">
        {error && (
          <div className="import-error">
            <FaExclamationCircle /> {error}
          </div>
        )}

        {step === 'upload' && (
          <div className="upload-section">
            {preview ? (
              <div className="preview-container">
                <img src={preview} alt="Menu Preview" className="menu-preview" />
                <button className="change-file-btn" onClick={() => { setFile(null); setPreview(null); }}>
                  Change Image
                </button>
              </div>
            ) : (
              <div className="drop-zone" onClick={() => fileInputRef.current.click()}>
                <FaImage className="drop-icon" />
                <p>Click to upload a clear photo of your invoice, menu, or price list</p>
                <span>Supports invoices, product sheets, rate cards & menus (PNG, JPG Max 5MB)</span>
                <input type="file" ref={fileInputRef} onChange={handleFileChange} accept="image/*" hidden />
              </div>
            )}
          </div>
        )}

        {step === 'processing' && (
          <div className="processing-state">
            <div className="ai-loader"></div>
            <h4>AI is analyzing your document...</h4>
            <p>Extracting products, HSN codes, tax rates, and prices. This usually takes 10-20 seconds.</p>
          </div>
        )}

        {step === 'review' && (
          <div className="review-section">
            <div className="review-header">
              <div className="review-header-left">
                <strong>{items.filter(i => i.selected).length}</strong> items selected for import
              </div>
              <div className="review-header-tools">
                <button 
                  type="button" 
                  className="batch-tool-btn" 
                  onClick={() => handleMarkAllPackaged(true)}
                  title="Mark all as packaged retail goods with barcode & tax support"
                >
                  📦 All Packaged
                </button>
                <button 
                  type="button" 
                  className="batch-tool-btn" 
                  onClick={() => handleMarkAllPackaged(false)}
                  title="Mark all as food menu items"
                >
                  🍽️ All Food
                </button>
                <select 
                  className="batch-select"
                  defaultValue="" 
                  onChange={(e) => { handleBulkSetTaxRate(e.target.value); e.target.value = ''; }}
                >
                  <option value="" disabled>Set Tax Rate...</option>
                  <option value="0">0% (Nil)</option>
                  <option value="5">5% GST</option>
                  <option value="12">12% GST</option>
                  <option value="18">18% GST</option>
                  <option value="28">28% GST</option>
                </select>
              </div>
            </div>
            <div className="items-list">
              {items.map((it, idx) => (
                <div key={idx} className={`review-item ${!it.selected ? 'disabled' : ''}`}>
                  <div className="item-checkbox" onClick={() => toggleItem(idx)}>
                    {it.selected ? <FaCheckCircle className="checked" /> : <div className="unchecked" />}
                  </div>
                  <div className="item-fields">
                    {/* Row 1: Product Name, SKU/Code, Duplicate Badge, Selling Price (Inclusive) */}
                    <div className="field-row">
                      <input 
                        className="name-input" 
                        value={it.name} 
                        onChange={(e) => updateItemField(idx, 'name', e.target.value)} 
                        placeholder="Product Name" 
                        style={baseInputStyle}
                      />
                      <input
                        className="code-input"
                        value={it.productCode || ''}
                        onChange={(e) => updateItemField(idx, 'productCode', e.target.value)}
                        placeholder="SKU / Model"
                        style={baseInputStyle}
                        title="Item Code / SKU (e.g. POR-1814)"
                      />
                      {it.isDupe && <span className="duplicate-badge">Duplicate</span>}
                      <div className="price-input-wrap" title="Selling Price (Tax Inclusive / Total Value)">
                        <span>{currencySymbol}</span>
                        <input 
                          type="number" 
                          value={it.price} 
                          onChange={(e) => updateItemField(idx, 'price', e.target.value)} 
                          style={baseInputStyle}
                        />
                      </div>
                    </div>

                    {/* Row 2: Packaged Toggle, HSN Code, Tax %, UOM, Taxable Hint */}
                    <div className="field-row tax-row">
                      <button
                        type="button"
                        className={`packaged-toggle-btn ${it.isPackagedGood ? 'active' : ''}`}
                        onClick={() => updateItemField(idx, 'isPackagedGood', !it.isPackagedGood)}
                        title="Toggle Packaged Good status (enables Barcode & HSN)"
                      >
                        {it.isPackagedGood ? '📦 Packaged' : '🍽️ Food/Dish'}
                      </button>
                      <input
                        className="hsn-input"
                        value={it.hsnCode || ''}
                        onChange={(e) => updateItemField(idx, 'hsnCode', e.target.value)}
                        placeholder="HSN Code (e.g. 85444999)"
                        style={baseInputStyle}
                        title="HSN / SAC Code"
                      />
                      <div className="tax-rate-wrap" title="GST Percentage (e.g. 18)">
                        <input
                          type="number"
                          className="tax-rate-input"
                          value={it.taxRate !== undefined && it.taxRate !== null ? it.taxRate : ''}
                          onChange={(e) => updateItemField(idx, 'taxRate', e.target.value)}
                          placeholder="0"
                          style={baseInputStyle}
                        />
                        <span>% GST</span>
                      </div>
                      <input
                        className="uom-input"
                        value={it.uom || 'Each'}
                        onChange={(e) => updateItemField(idx, 'uom', e.target.value)}
                        placeholder="Unit (Pcs)"
                        style={baseInputStyle}
                        title="Unit of Measurement (UOM)"
                      />
                      {it.costPrice > 0 && (
                        <div className="cost-tag" title="Taxable / Purchase Base Rate">
                          Taxable: {currencySymbol}{it.costPrice}
                        </div>
                      )}
                    </div>

                    {/* Row 3: Category & Description */}
                    <div className="field-row secondary">
                      <input 
                        className="cat-input" 
                        value={it.category} 
                        onChange={(e) => updateItemField(idx, 'category', e.target.value)} 
                        placeholder="Category" 
                        style={categoryInputStyle}
                      />
                      <input 
                        className="desc-input" 
                        value={it.description} 
                        onChange={(e) => updateItemField(idx, 'description', e.target.value)} 
                        placeholder="Description (Optional)" 
                        style={baseInputStyle}
                      />
                    </div>
                    {it.variants?.length > 0 && (
                      <div className="variant-section">
                        <div className="variant-title">
                          <FaLayerGroup />
                          <span>{it.variants.length} variant group{it.variants.length > 1 ? 's' : ''}</span>
                        </div>
                        {it.variants.map((variant, variantIdx) => (
                          <div className="variant-card" key={`${idx}-${variantIdx}`}>
                            <div className="variant-card-head">
                              <input
                                className="variant-template-input"
                                value={variant.template}
                                onChange={(e) => updateVariantField(idx, variantIdx, 'template', e.target.value)}
                                placeholder="Variant group, e.g. Size"
                                style={baseInputStyle}
                              />
                              <label className="required-toggle">
                                <input
                                  type="checkbox"
                                  checked={variant.required !== false}
                                  onChange={(e) => updateVariantField(idx, variantIdx, 'required', e.target.checked)}
                                />
                                Required
                              </label>
                            </div>
                            <div className="variant-options">
                              <div className="variant-options-head">
                                <span>Option</span>
                                <span>Price</span>
                              </div>
                              {variant.options.map((option, optionIdx) => (
                                <div className="variant-option-row" key={`${idx}-${variantIdx}-${optionIdx}`}>
                                  <input
                                    className="variant-option-name"
                                    value={option.name}
                                    onChange={(e) => updateVariantOption(idx, variantIdx, optionIdx, 'name', e.target.value)}
                                    placeholder="Option name"
                                    style={baseInputStyle}
                                  />
                                  <div className="variant-price-wrap">
                                    <span>{currencySymbol}</span>
                                    <input
                                      type="number"
                                      value={option.price}
                                      onChange={(e) => updateVariantOption(idx, variantIdx, optionIdx, 'price', e.target.value)}
                                      placeholder="0"
                                      style={baseInputStyle}
                                    />
                                  </div>
                                  <button className="variant-option-delete" onClick={() => removeVariantOption(idx, variantIdx, optionIdx)}>
                                    <FaTrash />
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <button className="item-delete" onClick={() => {
                      const updated = items.filter((_, i) => i !== idx);
                      setItems(updated);
                  }}>
                    <FaTrash />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 'importing' && (
          <div className="processing-state">
            <div className="simple-loader"></div>
            <h4>Importing to your catalog...</h4>
          </div>
        )}
      </div>

      <style jsx>{`
        .import-header h3 { margin: 0; font-size: 18px; font-weight: 800; color: #0f172a; }

        .upload-section { min-height: 300px; display: flex; flex-direction: column; }
        .drop-zone {
          flex: 1; border: 2px dashed #e2e8f0; border-radius: 20px; display: flex; flex-direction: column; align-items: center; 
          justify-content: center; gap: 12px; cursor: pointer; transition: 0.2s; padding: 40px; text-align: center;
        }
        .drop-zone:hover { border-color: #f97316; background: #fff7ed; }
        .drop-icon { font-size: 48px; color: #cbd5e1; }
        .drop-zone p { margin: 0; font-size: 15px; font-weight: 700; color: #334155; }
        .drop-zone span { font-size: 12px; color: #94a3b8; font-weight: 600; }

        .preview-container { display: flex; flex-direction: column; gap: 16px; align-items: center; }
        .menu-preview { max-width: 100%; max-height: 400px; border-radius: 12px; border: 1px solid #e2e8f0; }
        .change-file-btn { background: #f8fafc; border: 1px solid #e2e8f0; padding: 8px 16px; border-radius: 8px; font-size: 13px; font-weight: 700; color: #64748b; cursor: pointer; }

        .processing-state { text-align: center; padding: 40px 0; }
        .ai-loader { width: 48px; height: 48px; border: 4px solid #fff7ed; border-top-color: #f97316; border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 24px; }
        .simple-loader { width: 32px; height: 32px; border: 3px solid #f1f5f9; border-top-color: #64748b; border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 24px; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .processing-state h4 { margin: 0 0 8px; font-size: 18px; font-weight: 800; color: #0f172a; }
        .processing-state p { margin: 0; color: #64748b; font-size: 14px; font-weight: 500; }

        .review-section { display: flex; flex-direction: column; gap: 16px; }
        .review-header { 
          display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
          font-size: 13px; font-weight: 700; color: #64748b; background: #f8fafc; padding: 10px 16px; border-radius: 10px; border: 1px solid #e2e8f0;
        }
        .review-header-left { display: flex; align-items: center; gap: 6px; }
        .review-header-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .batch-tool-btn { 
          background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 12px; font-size: 12px; font-weight: 700; color: #475569; cursor: pointer; transition: 0.2s;
        }
        .batch-tool-btn:hover { background: #fff7ed; border-color: #f97316; color: #ea580c; }
        .batch-select {
          background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 700; color: #475569; outline: none; cursor: pointer;
        }
        .batch-select:focus { border-color: #f97316; }

        .items-list { display: flex; flex-direction: column; gap: 12px; }
        .review-item { 
          display: flex; align-items: flex-start; gap: 14px; padding: 16px; border-radius: 16px; border: 1px solid #e2e8f0; 
          transition: 0.2s; background: white;
        }
        .review-item.disabled { opacity: 0.6; background: #f8fafc; }
        .item-checkbox { cursor: pointer; padding-top: 4px; }
        .checked { color: #f97316; font-size: 20px; }
        .unchecked { width: 20px; height: 20px; border: 2px solid #cbd5e1; border-radius: 50%; }
        
        .item-fields { flex: 1; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
        .field-row { display: flex; gap: 12px; }
        .field-row.secondary { gap: 8px; }
        .field-row.tax-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .review-item input {
          color: #0f172a !important;
          -webkit-text-fill-color: #0f172a;
          opacity: 1;
        }
        .review-item input::placeholder {
          color: #94a3b8;
          -webkit-text-fill-color: #94a3b8;
          opacity: 1;
        }
        .name-input { flex: 1; font-weight: 800; border: 1px solid #e2e8f0; outline: none; padding: 8px 10px; border-radius: 8px; font-size: 15px; background: #ffffff; min-width: 0; }
        .name-input:focus { background: white; box-shadow: 0 0 0 2px #fff7ed; }
        .code-input { width: 120px; font-weight: 700; border: 1px solid #e2e8f0; outline: none; padding: 8px 10px; border-radius: 8px; font-size: 13px; background: #ffffff; }
        .duplicate-badge { align-self: center; border: 1px solid #fde68a; background: #fffbeb; color: #b45309; border-radius: 999px; padding: 5px 8px; font-size: 10px; font-weight: 900; text-transform: uppercase; white-space: nowrap; }
        .price-input-wrap { display: flex; align-items: center; gap: 4px; background: #ffffff; padding: 8px 10px; border-radius: 8px; width: 120px; border: 1px solid #e2e8f0; }
        .price-input-wrap span { font-weight: 800; color: #64748b; }
        .price-input-wrap input { border: none; background: none; font-weight: 800; font-size: 14px; width: 100%; outline: none; }
        
        .packaged-toggle-btn {
          border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 800; cursor: pointer; transition: 0.2s; white-space: nowrap;
        }
        .packaged-toggle-btn.active {
          background: #fff7ed; border-color: #fdba74; color: #ea580c;
        }
        .hsn-input {
          width: 140px; border: 1px solid #e2e8f0; background: #ffffff; padding: 6px 10px; border-radius: 8px; font-size: 12px; font-weight: 700; outline: none;
        }
        .tax-rate-wrap {
          display: flex; align-items: center; gap: 4px; border: 1px solid #e2e8f0; background: #ffffff; border-radius: 8px; padding: 6px 10px; width: 95px;
        }
        .tax-rate-input {
          border: none; background: transparent; font-size: 12px; font-weight: 800; width: 100%; outline: none;
        }
        .tax-rate-wrap span { font-size: 11px; font-weight: 700; color: #94a3b8; white-space: nowrap; }
        .uom-input {
          width: 80px; border: 1px solid #e2e8f0; background: #ffffff; padding: 6px 10px; border-radius: 8px; font-size: 12px; font-weight: 700; outline: none;
        }
        .cost-tag {
          font-size: 11px; font-weight: 700; color: #64748b; background: #f1f5f9; padding: 4px 8px; border-radius: 6px; white-space: nowrap;
        }

        .cat-input, .desc-input { border: 1px solid #e2e8f0; background: #ffffff; padding: 8px 10px; border-radius: 8px; font-size: 12px; font-weight: 700; outline: none; }
        .cat-input { width: 140px; color: #f97316; }
        .cat-input:not(:focus) { -webkit-text-fill-color: #f97316; }
        .desc-input { flex: 1; color: #334155; min-width: 0; }
        .cat-input:focus, .desc-input:focus { border-color: #e2e8f0; background: white; }

        .variant-section { margin-top: 6px; padding: 12px; border-radius: 12px; background: #f8fafc; border: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 10px; }
        .variant-title { display: flex; align-items: center; gap: 8px; color: #475569; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; }
        .variant-title svg { color: #f97316; }
        .variant-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
        .variant-card-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; }
        .variant-template-input { border: 1px solid #e2e8f0; background: #ffffff; border-radius: 8px; padding: 8px 10px; font-size: 13px; font-weight: 800; outline: none; }
        .required-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 800; color: #64748b; white-space: nowrap; }
        .required-toggle input { accent-color: #f97316; }
        .variant-options { display: flex; flex-direction: column; gap: 8px; }
        .variant-options-head { display: grid; grid-template-columns: minmax(0, 1fr) 110px 32px; gap: 8px; color: #94a3b8; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; padding: 0 2px; }
        .variant-option-row { display: grid; grid-template-columns: minmax(0, 1fr) 110px 32px; gap: 8px; align-items: center; }
        .variant-option-name { border: 1px solid #e2e8f0; background: #ffffff; border-radius: 8px; padding: 8px 10px; font-size: 12px; font-weight: 700; outline: none; min-width: 0; }
        .variant-price-wrap { display: flex; align-items: center; gap: 4px; border: 1px solid #e2e8f0; background: #ffffff; border-radius: 8px; padding: 8px 10px; }
        .variant-price-wrap span { color: #64748b; font-weight: 800; font-size: 12px; }
        .variant-price-wrap input { border: none; outline: none; width: 100%; background: transparent; font-size: 12px; font-weight: 800; }
        .variant-option-delete { width: 32px; height: 32px; border: none; border-radius: 8px; background: #f8fafc; color: #94a3b8; display: flex; align-items: center; justify-content: center; cursor: pointer; }
        .variant-option-delete:hover { background: #fef2f2; color: #ef4444; }

        .item-delete { background: none; border: none; color: #94a3b8; cursor: pointer; padding: 8px; font-size: 14px; border-radius: 8px; }
        .item-delete:hover { color: #ef4444; background: #fef2f2; }

        .import-error { background: #fef2f2; color: #b91c1c; padding: 12px 16px; border-radius: 12px; margin-bottom: 16px; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
        @media (max-width: 640px) {
          .review-item { gap: 10px; padding: 12px; }
          .field-row, .field-row.secondary, .variant-card-head, .variant-option-row, .variant-options-head { grid-template-columns: 1fr; display: grid; }
          .price-input-wrap, .cat-input { width: 100%; }
          .variant-options-head { display: none; }
          .variant-option-row { position: relative; padding-right: 40px; }
          .variant-option-delete { position: absolute; right: 0; top: 50%; transform: translateY(-50%); }
        }
      `}</style>
    </CafeQRPopup>
  );
}

export { normalizeImportedVariants, normalizeImportedItem };
