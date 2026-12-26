import React, { useState, useRef, useMemo, useEffect } from 'react';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import { isVendorActive } from '../../hooks/usePurchaseOrders';
import {
  FaCamera, FaUpload, FaCheck, FaTimes, FaWarehouse, FaUserTie,
  FaCalendarAlt, FaHashtag, FaRobot, FaMagic, FaExchangeAlt,
  FaPlus, FaMinus, FaTrash, FaCheckCircle, FaExclamationTriangle, FaSearch,
  FaFileInvoiceDollar, FaLayerGroup, FaArrowRight, FaSpinner, FaEye, FaLock,
  FaChevronDown, FaChevronUp
} from 'react-icons/fa';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { getLocalISOString, businessTimeToUtc } from '../../utils/timezoneUtils';
import NiceSelect from '../NiceSelect';
import PremiumDateTimePicker from '../PremiumDateTimePicker';
import {
  cleanStr,
  normalizeKey,
  isIngredientProduct,
  matchBillItem,
  toLocalInputValue,
  parseBillDate,
  resolveBillUom,
  inferUomPrecision,
  clampVendorPayload,
  matchVendorSmart,
} from '../../utils/billScanMatching';
import { matchVendorName } from '../../utils/purchaseImportParser';

const MANAGER_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'MANAGER']);


const trimPriceSuffix = (name) => {
  if (!name || typeof name !== 'string') return '';
  return name
    .replace(/\s*[\(\[]?\s*(?:(?:RS|INR|MRP|₹)[\s\.]*\d+(?:\.\d+)?|\d+[\s\.]*(?:RS|INR|\/-))\s*[\)\]]?\s*$/i, '')
    .trim();
};

const getAiParseEndpoint = () => {
  // 1. Dedicated purchase bill endpoint env var if defined
  const dedicatedEndpoint = cleanStr(process.env.NEXT_PUBLIC_AI_PURCHASE_BILL_URL);
  if (dedicatedEndpoint) return dedicatedEndpoint;

  // 2. If generic AI parse url is configured, ensure it targets parse-purchase-bill, not parse-menu
  const genericEndpoint = cleanStr(process.env.NEXT_PUBLIC_AI_PARSE_URL);
  if (genericEndpoint) {
    if (genericEndpoint.includes('/api/ai/parse-menu')) {
      return genericEndpoint.replace('/api/ai/parse-menu', '/api/ai/parse-purchase-bill');
    }
    if (genericEndpoint.includes('/api/ai/parse-purchase-bill')) {
      return genericEndpoint;
    }
  }

  // 3. Inspect runtime environment (Cloudflare Pages or native shell)
  if (typeof window !== 'undefined') {
    const origin = window.location?.origin || '';
    const isNativeShell = window.Capacitor?.isNativePlatform?.();

    // If running on Cloudflare Pages (*.pages.dev) where Next.js /api routes don't exist:
    if (origin.includes('pages.dev')) {
      return 'https://cafe-test-qr-frontend.vercel.app/api/ai/parse-purchase-bill';
    }

    if (isNativeShell) {
      if (origin && !origin.includes('localhost') && !origin.startsWith('file:') && !origin.includes('pages.dev')) {
        return `${origin}/api/ai/parse-purchase-bill`;
      }
      return 'https://cafe-test-qr-frontend.vercel.app/api/ai/parse-purchase-bill';
    }
  }

  // 4. Default relative path for Next.js server (e.g. on Vercel or local dev)
  return '/api/ai/parse-purchase-bill';
};

export default function PurchaseBillScanModal({
  isOpen,
  onClose,
  vendors = [],
  warehouses = [],
  products = [],
  warehouseStock = {},
  currencySymbol = '',
  onApplyToPo,
  onDirectCompleted,
  onProductsCreated,
  onVendorsCreated,
  toast = () => { },
}) {
  const currencyDecimals = useCurrencyDecimals();
  const { timezone, userRole, orgId } = useAuth();
  const canProvisionCatalog = MANAGER_ROLES.has(String(userRole || '').toUpperCase());
  const [step, setStep] = useState('upload'); // 'upload' | 'scanning' | 'review' | 'saving'
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [scanProgressText, setScanProgressText] = useState('Reading document...');
  const [error, setError] = useState(null);

  // Validation messages must render inside this modal: the page-level toast sits behind the modal overlay
  const [notice, setNotice] = useState(null);
  const noticeTimer = useRef(null);
  const notify = (message) => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 5000);
  };
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => { if (e.key === 'Escape' && step !== 'saving') handleCloseModal(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Bill Header Data
  const [localVendors, setLocalVendors] = useState(vendors);
  useEffect(() => { setLocalVendors(vendors); }, [vendors]);
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [vendorDraft, setVendorDraft] = useState({ name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '' });
  const [vendorDirty, setVendorDirty] = useState(false);
  const [showVendorDetails, setShowVendorDetails] = useState(false);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => (timezone ? getLocalISOString(timezone) : toLocalInputValue(new Date())));
  const [detectedSupplierName, setDetectedSupplierName] = useState('');
  const [billRoundOff, setBillRoundOff] = useState(0);
  const [rawBillTotals, setRawBillTotals] = useState({ subtotal: 0, discountTotal: 0, taxableTotal: 0, taxTotal: 0, roundOff: 0, grandTotal: 0 });

  // Bill Items Data
  const [billItems, setBillItems] = useState([]);

  // UOMs configured in Product Management: the only units a bill line can use
  const [uoms, setUoms] = useState([]);
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    api.get('/api/v1/products/uoms')
      .then(res => {
        if (cancelled || !res.data?.success) return;
        const active = (res.data.data || []).filter(u => u.isActive !== false && u.active !== false);
        setUoms(active);
      })
      .catch(() => { if (!cancelled) setUoms([]); });
    return () => { cancelled = true; };
  }, [isOpen]);

  // Hidden file inputs
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);

  // Initialize default warehouse
  useEffect(() => {
    if (warehouses && warehouses.length > 0 && !selectedWarehouseId) {
      const def = warehouses.find(w => w.isDefault) || warehouses[0];
      if (def) setSelectedWarehouseId(String(def.id));
    }
  }, [warehouses, selectedWarehouseId]);

  // Options for Dropdowns
  const vendorOptions = useMemo(() => {
    return [
      { value: '', label: '+ Create New / Select Supplier...' },
      ...localVendors.filter(isVendorActive).map(v => ({
        value: String(v.id),
        label: v.name || v.businessName || 'Unnamed Vendor'
      }))
    ];
  }, [localVendors]);

  const resetModalState = () => {
    setStep('upload');
    setFile(null);
    setPreview(null);
    setError(null);
    setNotice(null);
    setSelectedVendorId('');
    setVendorDraft({ name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '' });
    setVendorDirty(false);
    setShowVendorDetails(false);
    setInvoiceNumber('');
    setDetectedSupplierName('');
    setBillRoundOff(0);
    setRawBillTotals({ subtotal: 0, discountTotal: 0, taxableTotal: 0, taxTotal: 0, roundOff: 0, grandTotal: 0 });
    setBillItems([]);
  };

  const handleCloseModal = () => {
    if (step === 'saving') return;
    resetModalState();
    onClose();
  };

  const handleVendorDropdownChange = (id) => {
    setSelectedVendorId(id);
    if (!id) return;
    const found = localVendors.find(v => String(v.id) === String(id));
    if (found) {
      setVendorDraft(prev => ({
        name: prev.name || found.name || '',
        contactPerson: prev.contactPerson || found.contactPerson || '',
        phone: prev.phone || found.phone || '',
        email: prev.email || found.email || '',
        gstin: prev.gstin || found.gstin || '',
        address: prev.address || found.address || '',
      }));
    }
  };

  const updateVendorField = (field, val) => {
    setVendorDirty(true);
    setVendorDraft(prev => ({ ...prev, [field]: val }));
  };

  const warehouseOptions = useMemo(() => {
    return [
      { value: '', label: 'Select Receiving Warehouse...' },
      ...warehouses.map(w => ({
        value: String(w.id),
        label: w.name || 'Warehouse'
      }))
    ];
  }, [warehouses]);

  const productOptions = useMemo(() => {
    return [
      { value: '__NEW__', label: '+ Treat as New Item' },
      ...products.map(p => {
        const isIng = isIngredientProduct(p);
        return {
          value: String(p.id),
          label: `${p.name} [${isIng ? 'Ingredient' : 'Product'}]`
        };
      })
    ];
  }, [products]);

  // Compress photo  on device
  const compressImage = async (fileToCompress) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(fileToCompress);
      reader.onload = (e) => {
        const img = new Image();
        img.src = e.target.result;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const MAX_DIM = 2048;
          let width = img.width;
          let height = img.height;

          if (width > height && width > MAX_DIM) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else if (height > MAX_DIM) {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        };
        img.onerror = reject;
      };
      reader.onerror = reject;
    });
  };

  const handleSelectFile = (e) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setPreview(URL.createObjectURL(f));
      setError(null);
    }
  };

  // Branch catalog matching (rules live in utils/billScanMatching)
  const matchWithBranch = matchBillItem;

  // Trigger AI Scan
  const startScan = async () => {
    if (!file) return;

    setStep('scanning');
    setError(null);
    setScanProgressText('Compressing and preparing bill...');

    try {
      const base64Data = await compressImage(file);
      setScanProgressText('Deciphering invoice lines, rates & quantities with AI...');

      const res = await fetch(getAiParseEndpoint(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: base64Data,
          // Branch product names, so the AI can point at an existing item instead of guessing
          catalog: products.map(p => cleanStr(p?.name)).filter(Boolean).slice(0, 400),
        })
      });

      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json.success) {
        throw new Error(json.details || json.message || 'Failed to scan bill. Please ensure image is clear.');
      }

      const data = json.data || {};

      // Match vendor by GSTIN -> phone -> normalized name and pre-fill editable vendor fields
      const extractedVendor = {
        name: cleanStr(data.supplierName),
        contactPerson: cleanStr(data.supplierContactPerson),
        phone: cleanStr(data.supplierPhone),
        email: cleanStr(data.supplierEmail),
        gstin: cleanStr(data.supplierGstin),
        address: cleanStr(data.supplierAddress),
      };
      setDetectedSupplierName(extractedVendor.name);
      const matchedVendor = matchVendorSmart(extractedVendor, localVendors.filter(isVendorActive), matchVendorName);
      if (matchedVendor) {
        setSelectedVendorId(String(matchedVendor.id));
        setVendorDraft({
          name: extractedVendor.name || matchedVendor.name || '',
          contactPerson: extractedVendor.contactPerson || matchedVendor.contactPerson || '',
          phone: extractedVendor.phone || matchedVendor.phone || '',
          email: extractedVendor.email || matchedVendor.email || '',
          gstin: extractedVendor.gstin || matchedVendor.gstin || '',
          address: extractedVendor.address || matchedVendor.address || '',
        });
        setShowVendorDetails(Boolean(extractedVendor.phone || extractedVendor.email || extractedVendor.gstin || extractedVendor.address));
      } else {
        setSelectedVendorId('');
        setVendorDraft(extractedVendor);
        setShowVendorDetails(Boolean(extractedVendor.name || extractedVendor.phone || extractedVendor.email || extractedVendor.gstin || extractedVendor.address));
      }
      setVendorDirty(false);

      // Invoice # & Date
      setInvoiceNumber(data.invoiceNumber || '');
      if (data.invoiceDate) {
        const parsedD = parseBillDate(data.invoiceDate);
        if (parsedD) {
          setPurchaseDate(toLocalInputValue(parsedD));
        }
      }

      const detectedRoundOff = Number.isFinite(Number(data.roundOff)) ? Number(data.roundOff) : 0;
      setBillRoundOff(detectedRoundOff);
      setRawBillTotals({
        subtotal: data.subtotal || 0,
        discountTotal: data.discountTotal || 0,
        taxableTotal: data.taxableTotal || data.subtotal || 0,
        taxTotal: data.taxTotal || 0,
        roundOff: detectedRoundOff,
        grandTotal: data.grandTotal || 0,
      });

      // Align Line Items keeping exact normalized discount/tax/lineTotal from invoice
      setScanProgressText('Aligning with branch products and ingredients...');
      const alignedLines = (data.items || []).map((it, idx) => {
        const cleanItemName = trimPriceSuffix(it.name) || trimPriceSuffix(it.rawName) || it.name || `Item ${idx + 1}`;
        const { matchedProduct, isIngredient, confidence } = matchWithBranch({ ...it, name: cleanItemName }, products);
        const qty = Number(it.quantity) || 1;
        const unitPrice = it.unitPrice > 0 ? Number(it.unitPrice) : '';
        const discAmt = Number(it.discountAmount) || 0;
        const taxRate = Number(it.taxRate) || 0;
        const taxAmt = Number(it.taxAmount) || 0;
        const sub = (Number(unitPrice) || 0) * qty - discAmt;
        const lineTotal = Number.isFinite(Number(it.lineTotal)) && Number(it.lineTotal) > 0
          ? Number(it.lineTotal)
          : +(sub + taxAmt).toFixed(currencyDecimals);

        return {
          id: `line_${idx}_${Date.now()}`,
          selected: true,
          billName: cleanItemName,
          rawName: it.rawName || it.name || '',
          productId: matchedProduct ? String(matchedProduct.id) : '__NEW__',
          productName: matchedProduct ? matchedProduct.name : cleanItemName,
          isIngredient: isIngredient,
          confidence: confidence,
          quantity: qty,
          ...(() => {
            // A mapped product keeps its own UOM; otherwise the printed unit is mapped to the UOM master
            if (matchedProduct) {
              return { unitOfMeasure: matchedProduct.uomName || '', uomPrecision: matchedProduct.uomPrecision ?? null, uomMatched: Boolean(matchedProduct.uomName), invoiceUnit: it.rawUnitOfMeasure || '' };
            }
            const res = resolveBillUom(it.rawUnitOfMeasure || it.unitOfMeasure, uoms);
            return {
              unitOfMeasure: res.uom ? res.uom.name : '',
              uomPrecision: res.uom ? (res.uom.uomPrecision ?? null) : null,
              uomMatched: res.matched,
              invoiceUnit: res.invoiceUnit,
            };
          })(),
          unitPrice, // blank = price not read; user must enter it
          discountAmount: +discAmt.toFixed(currencyDecimals),
          taxRate,
          taxAmount: +taxAmt.toFixed(currencyDecimals),
          lineTotal: +lineTotal.toFixed(currencyDecimals),
          oldCostPrice: matchedProduct?.costPrice || 0,
          currentStock: matchedProduct ? (warehouseStock[matchedProduct.id] ?? '—') : '—',
        };
      });

      setBillItems(alignedLines);
      setStep('review');
    } catch (err) {
      console.error('Scan error:', err);
      setError(err.message || 'Error occurred while scanning the bill.');
      setStep('upload');
    }
  };

  // Line editing helpers
  const handleToggleLine = (idx) => {
    setBillItems(prev => prev.map((l, i) => i === idx ? { ...l, selected: !l.selected } : l));
  };

  // Typing a name re-checks the catalog on every change: a name that matches an existing product maps to it
  // (including typing back the original name), otherwise the line becomes a new item.
  const handleUpdateItemName = (idx, newName) => {
    setBillItems(prev => prev.map((l, i) => {
      if (i !== idx) return l;
      const key = normalizeKey(newName);
      const match = key ? products.find(p => normalizeKey(p?.name) === key) : null;
      if (match) {
        const sameProduct = String(match.id) === String(l.productId);
        return {
          ...l,
          productName: newName,
          billName: newName,
          productId: String(match.id),
          isIngredient: isIngredientProduct(match),
          unitOfMeasure: match.uomName || l.unitOfMeasure,
          uomMatched: match.uomName ? true : l.uomMatched,
          uomPrecision: match.uomPrecision ?? l.uomPrecision ?? null,
          confidence: sameProduct ? l.confidence : 'MANUAL',
          oldCostPrice: match.costPrice || 0,
          currentStock: warehouseStock[match.id] ?? '—',
        };
      }
      return {
        ...l,
        productName: newName,
        billName: newName,
        productId: '__NEW__',
        confidence: 'NEW',
        oldCostPrice: 0,
        currentStock: '—',
      };
    }));
  };

  // Unit is chosen from the UOMs in Product Management; the printed bill label is kept for reference
  const handleUpdateUom = (idx, uomName) => {
    const uom = uoms.find(u => u.name === uomName);
    setBillItems(prev => prev.map((l, i) => i === idx
      ? { ...l, unitOfMeasure: uomName, uomPrecision: uom?.uomPrecision ?? null, uomMatched: true }
      : l));
  };

  const handleUpdateLineField = (idx, field, val) => {
    setBillItems(prev => prev.map((l, i) => {
      if (i !== idx) return l;
      const updated = { ...l, [field]: val };
      if (field === 'productName') {
        updated.billName = val;
      } else if (field === 'billName') {
        updated.productName = val;
      }
      if (field === 'quantity' || field === 'unitPrice' || field === 'taxRate' || field === 'discountAmount') {
        const q = parseFloat(field === 'quantity' ? val : updated.quantity) || 0;
        const p = parseFloat(field === 'unitPrice' ? val : updated.unitPrice) || 0;
        const d = parseFloat(field === 'discountAmount' ? val : updated.discountAmount) || 0;
        const t = parseFloat(field === 'taxRate' ? val : updated.taxRate) || 0;
        const sub = Math.max(0, q * p - d);
        const taxAmt = +(sub * t / 100).toFixed(currencyDecimals);
        updated.taxAmount = taxAmt;
        updated.lineTotal = +(sub + taxAmt).toFixed(currencyDecimals);
      }
      return updated;
    }));
  };

  const handleProductMappingChange = (idx, newProductId) => {
    setBillItems(prev => prev.map((l, i) => {
      if (i !== idx) return l;
      if (newProductId === '__NEW__') {
        return {
          ...l,
          productId: '__NEW__',
          productName: l.billName || l.productName,
          confidence: 'NEW',
          oldCostPrice: 0,
          currentStock: '—'
        };
      }
      const prod = products.find(p => String(p.id) === String(newProductId));
      if (!prod) return l;

      const isIng = isIngredientProduct(prod);
      return {
        ...l,
        productId: String(prod.id),
        productName: prod.name,
        isIngredient: isIng,
        unitOfMeasure: prod.uomName || l.unitOfMeasure,
        uomMatched: prod.uomName ? true : l.uomMatched,
        uomPrecision: prod.uomPrecision ?? null,
        confidence: 'MANUAL',
        oldCostPrice: prod.costPrice || 0,
        currentStock: warehouseStock[prod.id] ?? '—'
      };
    }));
  };

  // A line mapped to an existing product takes that product's type; only new items can choose a type.
  const isMappedLine = (l) => Boolean(l?.productId) && l.productId !== '__NEW__';

  const uomOptionsFor = (item) => {
    const options = uoms.map(u => ({ value: u.name, label: u.shortName && u.shortName !== u.name ? `${u.name} (${u.shortName})` : u.name }));
    if (item.unitOfMeasure && !options.some(o => o.value === item.unitOfMeasure)) {
      options.unshift({ value: item.unitOfMeasure, label: `${item.unitOfMeasure} (not in UOMs)` });
    }
    return options;
  };

  const handleToggleIngredient = (idx) => {
    setBillItems(prev => prev.map((l, i) => (i === idx && !isMappedLine(l)) ? { ...l, isIngredient: !l.isIngredient } : l));
  };

  const renderTypePill = (item, idx) => {
    const locked = isMappedLine(item);
    const label = item.isIngredient ? 'Ingredient' : 'Product';
    return (
      <button
        type="button"
        className={`type-pill ${item.isIngredient ? 'ingredient' : 'product'}${locked ? ' locked' : ''}`}
        onClick={() => { if (!locked) handleToggleIngredient(idx); }}
        disabled={locked}
        aria-label={locked ? `${label} (type of existing product ${item.productName || ''})` : `${label}, click to switch type`}
        title={locked
          ? `Uses the existing ${label.toLowerCase()} "${item.productName || ''}". To change its type, edit it in Product Management, or map this line to a different product.`
          : 'New item: click to switch between Ingredient and Product'}
      >
        {locked && <FaLock style={{ fontSize: 9, marginRight: 4, verticalAlign: '-1px' }} />}
        {label}
      </button>
    );
  };

  const handleDeleteLine = (idx) => {
    setBillItems(prev => prev.filter((_, i) => i !== idx));
  };

  const handleAddCustomLine = () => {
    const newLine = {
      id: `custom_${Date.now()}`,
      selected: true,
      billName: 'New Item',
      rawName: 'Manual Entry',
      productId: '__NEW__',
      productName: 'New Item',
      isIngredient: true,
      confidence: 'NEW',
      quantity: 1,
      unitOfMeasure: '',
      uomMatched: false,
      invoiceUnit: '',
      unitPrice: '',
      discountAmount: 0,
      taxRate: 0,
      taxAmount: 0,
      lineTotal: 0,
      oldCostPrice: 0,
      currentStock: '—'
    };
    setBillItems(prev => [...prev, newLine]);
  };

  // Simple PurchaseForm-parity totals + exact discount/tax/billRoundOff
  const calculatedTotals = useMemo(() => {
    const active = billItems.filter(l => l.selected);
    const subtotal = active.reduce((s, l) => s + (parseFloat(l.quantity) || 0) * (parseFloat(l.unitPrice) || 0), 0);
    const totalDiscountAmount = active.reduce((s, l) => s + (parseFloat(l.discountAmount) || 0), 0);
    const taxTotal = active.reduce((s, l) => s + (parseFloat(l.taxAmount) || 0), 0);
    const lineSum = active.reduce((s, l) => s + (parseFloat(l.lineTotal) || 0), 0);
    const ro = parseFloat(billRoundOff) || 0;
    const grandTotal = lineSum + ro;
    return {
      subtotal: +subtotal.toFixed(currencyDecimals),
      totalDiscountAmount: +totalDiscountAmount.toFixed(currencyDecimals),
      taxTotal: +Math.max(0, taxTotal).toFixed(currencyDecimals),
      billRoundOff: +ro.toFixed(currencyDecimals),
      grandTotal: +grandTotal.toFixed(currencyDecimals),
      count: active.length
    };
  }, [billItems, billRoundOff, currencyDecimals]);

  // Save/update vendor details in that client's DB on confirmation (non-destructive merge)
  const syncVendorRecord = async () => {
    const activeOrg = orgId || (typeof window !== 'undefined' ? localStorage.getItem('pos_org_id') : null);
    const existing = selectedVendorId ? localVendors.find(v => String(v.id) === String(selectedVendorId)) : null;

    if (existing) {
      const hasBlankFill =
        (cleanStr(vendorDraft.contactPerson) && !cleanStr(existing.contactPerson)) ||
        (cleanStr(vendorDraft.phone) && !cleanStr(existing.phone)) ||
        (cleanStr(vendorDraft.email) && !cleanStr(existing.email)) ||
        (cleanStr(vendorDraft.gstin) && !cleanStr(existing.gstin)) ||
        (cleanStr(vendorDraft.address) && !cleanStr(existing.address));
      if (hasBlankFill || vendorDirty) {
        setScanProgressText(`Updating supplier "${existing.name}"...`);
        const res = await api.put(`/api/v1/purchasing/vendors/${existing.id}`, clampVendorPayload(vendorDraft, existing));
        const saved = res.data?.data;
        if (saved?.id) {
          setLocalVendors(prev => prev.map(v => (String(v.id) === String(saved.id) ? saved : v)));
          if (onVendorsCreated) await onVendorsCreated();
        }
      }
      return String(existing.id);
    }

    if (!cleanStr(vendorDraft.name)) {
      return '';
    }

    setScanProgressText(`Saving supplier "${cleanStr(vendorDraft.name)}"...`);
    const res = await api.post('/api/v1/purchasing/vendors', {
      ...clampVendorPayload(vendorDraft, null),
      orgId: activeOrg || null,
    });
    const created = res.data?.data;
    if (created?.id) {
      setLocalVendors(prev => [...prev, created]);
      setSelectedVendorId(String(created.id));
      if (onVendorsCreated) await onVendorsCreated();
      return String(created.id);
    }
    return '';
  };

  // Auto-create missing bill UOMs (manager+ roles) with precision inferred from decimal quantities (0-4)
  const ensureUomsExist = async (activeLines) => {
    const missingMap = new Map();
    for (const l of activeLines) {
      if (l.uomMatched || isMappedLine(l)) continue;
      const unitLabel = cleanStr(l.unitOfMeasure || l.invoiceUnit);
      if (!unitLabel) continue;
      const check = resolveBillUom(unitLabel, uoms);
      if (!check.matched) {
        const key = unitLabel.toUpperCase();
        if (!missingMap.has(key)) missingMap.set(key, { name: unitLabel, qtys: [] });
        missingMap.get(key).qtys.push(l.quantity);
      }
    }
    if (missingMap.size === 0 || !canProvisionCatalog) return activeLines;

    const createdByKey = new Map();
    const added = [];
    for (const [key, entry] of missingMap.entries()) {
      const precision = inferUomPrecision(entry.qtys);
      setScanProgressText(`Creating unit "${entry.name}" (decimal places: ${precision})...`);
      const res = await api.post('/api/v1/products/uoms', {
        name: entry.name.slice(0, 50),
        shortName: entry.name.slice(0, 20),
        uomPrecision: precision,
        isActive: true,
      });
      if (res.data?.success && res.data.data?.id) {
        createdByKey.set(key, res.data.data);
        added.push(res.data.data);
      }
    }
    if (added.length > 0) setUoms(prev => [...prev, ...added]);

    return activeLines.map(l => {
      if (l.uomMatched || isMappedLine(l)) return l;
      const unitLabel = cleanStr(l.unitOfMeasure || l.invoiceUnit);
      const created = createdByKey.get(unitLabel.toUpperCase());
      return created
        ? { ...l, unitOfMeasure: created.name, uomPrecision: created.uomPrecision ?? 0, uomMatched: true }
        : l;
    });
  };

  // Helper to ensure any __NEW__ items are auto-created in database and have real UUIDs
  const ensureProductsExist = async (linesToEnsure) => {
    const lineNameKey = (line) => normalizeKey(cleanStr(line.productName || line.billName || 'Purchase Item'));
    const existingByKey = new Map();
    for (const p of products) {
      const key = normalizeKey(p?.name);
      if (key && !existingByKey.has(key)) existingByKey.set(key, p);
    }

    // A "new" line whose name already exists in the catalog maps to that product instead of creating another
    const preMatched = linesToEnsure.map(line => {
      if (line.productId && line.productId !== '__NEW__') return line;
      const existing = existingByKey.get(lineNameKey(line));
      return existing
        ? { ...line, productId: String(existing.id), productName: existing.name, isIngredient: isIngredientProduct(existing), confidence: 'HIGH' }
        : line;
    });

    const newLines = preMatched.filter(l => l.productId === '__NEW__' || !l.productId);
    if (newLines.length === 0) {
      return preMatched;
    }

    if (!canProvisionCatalog) {
      throw new Error(`${newLines.length} new item(s) need ADMIN or MANAGER permission to create in Catalog. Map them to existing products first.`);
    }

    setScanProgressText(`Provisioning ${newLines.length} new items in catalog...`);

    // One create request per distinct name — Q1 Option A: NEVER fabricate selling price from cost!
    const uniqueMap = new Map();
    for (const line of newLines) {
      const name = cleanStr(line.productName || line.billName || 'Purchase Item');
      const key = normalizeKey(name);
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, {
          name,
          category: { name: 'General' },
          // Sent by name: the server resolves it to the configured UOM
          uom: line.unitOfMeasure ? { name: line.unitOfMeasure } : undefined,
          price: 0,
          mrp: 0,
          costPrice: parseFloat(line.unitPrice) || 0,
          isIngredient: Boolean(line.isIngredient),
          isPackagedGood: !line.isIngredient,
          // Ingredient status is carried by isIngredient only; productType is a food type (VEG, NON_VEG, EGG)
          productType: line.isIngredient ? 'VEG' : 'GENERAL',
          taxRate: parseFloat(line.taxRate) || 0,
          purchaseTaxRate: parseFloat(line.taxRate) || 0,
          isActive: true,
          isAvailable: true,
        });
      }
    }

    const keys = Array.from(uniqueMap.keys());
    const payload = keys.map(k => uniqueMap.get(k));
    const res = await api.post('/api/v1/products/bulk', payload);
    const createdList = res.data?.data || [];

    // The server returns one product per row, in order: newly created, or the existing product with that name
    const resolvedByKey = new Map();
    if (createdList.length === payload.length) {
      keys.forEach((k, i) => {
        if (createdList[i]?.id) resolvedByKey.set(k, createdList[i]);
      });
    }
    for (const prod of createdList) {
      const k = normalizeKey(prod?.name);
      if (prod?.id && k && !resolvedByKey.has(k)) resolvedByKey.set(k, prod);
    }

    if (onProductsCreated && createdList.length > 0) {
      onProductsCreated(createdList);
    }

    const knownIds = new Set(products.map(p => String(p.id)));
    return preMatched.map(line => {
      if (line.productId !== '__NEW__' && line.productId) {
        return line;
      }
      const matched = resolvedByKey.get(lineNameKey(line));
      if (matched) {
        return {
          ...line,
          productId: String(matched.id),
          productName: matched.name,
          // The server may return an existing product of the other type; the saved product's type wins
          isIngredient: isIngredientProduct(matched),
          confidence: knownIds.has(String(matched.id)) ? 'HIGH' : 'NEW_CREATED',
        };
      }
      return line;
    });
  };

  // Lines that would create a product need a UOM (auto-created for manager+ if bill printed one)
  const lineMissingUom = (lines) => lines.find(l =>
    !l.uomMatched && !(l.productId && l.productId !== '__NEW__') && (!canProvisionCatalog || !cleanStr(l.unitOfMeasure || l.invoiceUnit))
  );

  // A selected line with a blank / non-numeric price must not be silently treated as 0.
  const lineMissingPrice = (lines) => lines.find(l =>
    l.unitPrice === '' || l.unitPrice == null || !Number.isFinite(Number(l.unitPrice))
  );

  // Option A: Populate PO Form
  const handleApplyToPurchaseOrder = async () => {
    const activeLines = billItems.filter(l => l.selected);
    if (activeLines.length === 0) {
      notify('Please select at least one item from the bill', 'error');
      return;
    }
    const missingUom = lineMissingUom(activeLines);
    if (missingUom) {
      notify(`Choose a UOM for "${missingUom.billName}" (bill unit: ${missingUom.invoiceUnit || 'not printed'})`, 'error');
      return;
    }

    setStep('saving');
    setError(null);

    try {
      const resolvedVendorId = await syncVendorRecord();
      const uomReadyLines = await ensureUomsExist(activeLines);
      const resolvedLines = await ensureProductsExist(uomReadyLines);

      // Verify all lines have a valid productId
      const unresolved = resolvedLines.find(l => !l.productId || l.productId === '__NEW__');
      if (unresolved) {
        throw new Error(`Failed to provision product for "${unresolved.billName}". Please map it to an existing product.`);
      }

      const poLines = resolvedLines.map(l => {
        const q = parseFloat(l.quantity) || 0;
        const p = parseFloat(l.unitPrice) || 0;
        const d = parseFloat(l.discountAmount) || 0;
        const t = parseFloat(l.taxRate) || 0;
        const taxAmt = Number.isFinite(parseFloat(l.taxAmount)) ? parseFloat(l.taxAmount) : +((Math.max(0, q * p - d)) * t / 100).toFixed(currencyDecimals);
        const lineTotal = Number.isFinite(parseFloat(l.lineTotal)) ? parseFloat(l.lineTotal) : +(Math.max(0, q * p - d) + taxAmt).toFixed(currencyDecimals);

        return {
          productId: l.productId,
          productName: l.productName || l.billName,
          isIngredient: l.isIngredient,
          quantity: q,
          // keep a blank price blank so the PO form flags it on confirm/complete
          unitPrice: Number.isFinite(parseFloat(l.unitPrice)) ? p : '',
          unitOfMeasure: l.unitOfMeasure,
          taxRate: t,
          taxAmount: +taxAmt.toFixed(currencyDecimals),
          discountAmount: +d.toFixed(currencyDecimals),
          lineTotal: +lineTotal.toFixed(currencyDecimals),
        };
      });

      onApplyToPo({
        vendorId: resolvedVendorId || selectedVendorId,
        warehouseId: selectedWarehouseId,
        orderDate: purchaseDate,
        reference: invoiceNumber,
        lines: poLines,
        ...calculatedTotals
      });

      toast(`✅ Loaded ${poLines.length} items from bill into Purchase Order!`, 'success');
      resetModalState();
      onClose();
    } catch (err) {
      console.error('Error preparing lines for Purchase Order:', err);
      const msg = err?.response?.data?.message || err.message || 'Failed to prepare items for Purchase Order.';
      setError(msg);
      notify(msg);
      setStep('review');
    }
  };

  // Option B: Direct Save & Complete via Existing PO API
  const handleDirectComplete = async () => {
    const activeLines = billItems.filter(l => l.selected);
    if (!selectedVendorId && !cleanStr(vendorDraft.name)) {
      notify('Please select or enter a Supplier / Vendor name', 'error');
      return;
    }
    if (!selectedWarehouseId) {
      notify('Please select a Receiving Warehouse', 'error');
      return;
    }
    if (activeLines.length === 0) {
      notify('Please select at least one item from the bill', 'error');
      return;
    }
    const missingUom = lineMissingUom(activeLines);
    if (missingUom) {
      notify(`Choose a UOM for "${missingUom.billName}" (bill unit: ${missingUom.invoiceUnit || 'not printed'})`, 'error');
      return;
    }
    const missingPrice = lineMissingPrice(activeLines);
    if (missingPrice) {
      notify(`Enter a cost price for "${missingPrice.productName || missingPrice.billName}"`, 'error');
      return;
    }

    setStep('saving');
    setError(null);

    try {
      const resolvedVendorId = await syncVendorRecord();
      if (!resolvedVendorId) {
        throw new Error('Please select or enter a valid Supplier / Vendor name.');
      }
      const uomReadyLines = await ensureUomsExist(activeLines);
      const resolvedLines = await ensureProductsExist(uomReadyLines);

      const unresolved = resolvedLines.find(l => !l.productId || l.productId === '__NEW__');
      if (unresolved) {
        throw new Error(`Failed to provision product for "${unresolved.billName}". Please map it to an existing product.`);
      }

      const poLines = resolvedLines.map(l => {
        const q = parseFloat(l.quantity) || 0;
        const p = parseFloat(l.unitPrice) || 0;
        const d = parseFloat(l.discountAmount) || 0;
        const t = parseFloat(l.taxRate) || 0;
        const taxAmt = Number.isFinite(parseFloat(l.taxAmount)) ? parseFloat(l.taxAmount) : +((Math.max(0, q * p - d)) * t / 100).toFixed(currencyDecimals);
        const lineTotal = Number.isFinite(parseFloat(l.lineTotal)) ? parseFloat(l.lineTotal) : +(Math.max(0, q * p - d) + taxAmt).toFixed(currencyDecimals);

        return {
          productId: l.productId,
          productName: l.productName || l.billName,
          quantity: q,
          unitPrice: p,
          unitOfMeasure: l.unitOfMeasure,
          taxRate: t,
          taxAmount: +taxAmt.toFixed(currencyDecimals),
          discountAmount: +d.toFixed(currencyDecimals),
          lineTotal: +lineTotal.toFixed(currencyDecimals),
        };
      });

      const payload = {
        vendorId: resolvedVendorId,
        warehouseId: selectedWarehouseId,
        // purchaseDate is a business-timezone wall-clock string; convert to the true UTC instant.
        orderDate: businessTimeToUtc(purchaseDate, timezone) || new Date().toISOString(),
        orderStatus: 'COMPLETED',
        isReceived: true,
        paymentStatus: 'PAID',
        paymentMethod: 'CASH',
        reference: invoiceNumber || undefined,
        description: `Scanned from bill: ${invoiceNumber || vendorDraft.name || detectedSupplierName || 'Supplier Bill'}`,
        lines: poLines,
        totalAmount: calculatedTotals.subtotal,
        totalDiscountAmount: calculatedTotals.totalDiscountAmount,
        totalTaxAmount: calculatedTotals.taxTotal,
        billRoundOff: calculatedTotals.billRoundOff,
        grandTotal: calculatedTotals.grandTotal
      };

      const res = await api.post('/api/v1/purchase/orders', payload);

      if (res.data?.success) {
        toast(`✅ Successfully created Purchase Order & updated warehouse stocks!`, 'success');
        if (onDirectCompleted) onDirectCompleted(res.data.data);
        resetModalState();
        onClose();
      } else {
        throw new Error(res.data?.message || 'Failed to complete purchase order.');
      }
    } catch (err) {
      console.error('Direct purchase order creation failed:', err);
      const msg = err?.response?.data?.message || err.message || 'Failed to complete purchase order.';
      setError(msg);
      notify(msg);
      setStep('review');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="bill-scan-overlay">
      <div className="bill-scan-modal">
        {/* Modal Header */}
        <div className="modal-header">
          <div className="header-title-box">
            <span className="ai-badge-icon"><FaRobot /> AI Scan</span>
            <div>
              <h2>Purchase Bill & Receipt Scanner</h2>
              <p className="header-sub">Scan supplier bills, invoices & receipts to update warehouse stock automatically</p>
            </div>
          </div>
          <button className="close-btn" onClick={handleCloseModal} aria-label="Close" title="Close"><FaTimes /></button>
        </div>

        {/* Modal Body */}
        <div className="modal-body">
          {error && (
            <div className="scan-alert-error">
              <FaExclamationTriangle />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: UPLOAD */}
          {step === 'upload' && (
            <div className="upload-view">
              {/* Native Inputs */}
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                onChange={handleSelectFile}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                style={{ display: 'none' }}
                onChange={handleSelectFile}
              />

              {!preview ? (
                <div className="upload-dropzone" onClick={() => fileInputRef.current?.click()}>
                  <div className="dropzone-icon-ring">
                    <FaFileInvoiceDollar />
                  </div>
                  <h3>Take a Photo or Upload Bill</h3>
                  <p>Supports printed invoices, wholesale cash receipts, and handwritten grocery/supply chits.</p>

                  <div className="upload-actions" onClick={e => e.stopPropagation()}>
                    <button className="action-btn camera" onClick={() => cameraInputRef.current?.click()}>
                      <FaCamera /> Take Photo
                    </button>
                    <button className="action-btn gallery" onClick={() => fileInputRef.current?.click()}>
                      <FaUpload /> Choose from Files / Gallery
                    </button>
                  </div>
                </div>
              ) : (
                <div className="preview-container">
                  <div className="preview-media-box">
                    <img src={preview} alt="Selected Purchase Bill" />
                  </div>
                  <div style={{ margin: '12px 0 6px', padding: '10px 14px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', color: '#475569', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <FaMagic style={{ color: '#ea580c', flexShrink: 0 }} />
                    <span><strong>Pro Tip:</strong> For fastest and most accurate scan, crop directly to the bill text and avoid dark background screens or window frames.</span>
                  </div>
                  <div className="preview-toolbar">
                    <button className="toolbar-btn secondary" onClick={() => { setFile(null); setPreview(null); }}>
                      <FaTimes /> Change Image
                    </button>
                    <button className="toolbar-btn primary" onClick={startScan}>
                      <FaMagic /> Start AI Scan
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: SCANNING */}
          {step === 'scanning' && (
            <div className="scanning-view">
              <div className="scanner-animation-box">
                {preview && <img src={preview} alt="Scanning" className="scanning-img" />}
                <div className="scanner-laser-line"></div>
              </div>
              <div className="scanning-status-box">
                <FaSpinner className="spinner-icon" />
                <h3>Deciphering Bill & Matching Items</h3>
                <p>{scanProgressText}</p>
              </div>
            </div>
          )}

          {/* STEP 3 & 4: REVIEW & RECONCILIATION */}
          {(step === 'review' || step === 'saving') && (
            <div className="review-view">
              {/* Bill Details Bar */}
              <div className="bill-header-grid">
                {/* Manual Vendor Selection */}
                <div className="header-field">
                  <label><FaUserTie /> Supplier / Vendor <span className="req">*</span></label>
                  <NiceSelect
                    options={vendorOptions}
                    value={selectedVendorId}
                    onChange={handleVendorDropdownChange}
                    placeholder="Create New or Choose Supplier..."
                  />
                  <div className="vendor-status-row">
                    {selectedVendorId ? (
                      <span className="match-tag high">Matched — blank/edited details save on confirm</span>
                    ) : vendorDraft.name ? (
                      <span className="match-tag new">New supplier — will be saved on confirm</span>
                    ) : null}
                    <button
                      type="button"
                      className="link-details-btn"
                      onClick={() => setShowVendorDetails(v => !v)}
                    >
                      {showVendorDetails ? <><FaChevronUp /> Hide Supplier Details</> : <><FaChevronDown /> Supplier Details</>}
                    </button>
                  </div>
                </div>

                {/* Manual Warehouse Selection */}
                <div className="header-field">
                  <label><FaWarehouse /> Receiving Warehouse <span className="req">*</span></label>
                  <NiceSelect
                    options={warehouseOptions}
                    value={selectedWarehouseId}
                    onChange={setSelectedWarehouseId}
                    placeholder="Choose Warehouse..."
                  />
                </div>

                {/* Supplier Invoice Number */}
                <div className="header-field">
                  <label><FaHashtag /> Invoice / Bill Ref</label>
                  <input
                    type="text"
                    className="text-input"
                    placeholder="e.g. INV-2024-001"
                    value={invoiceNumber}
                    onChange={e => setInvoiceNumber(e.target.value)}
                  />
                </div>

                {/* Purchase Date */}
                <div className="header-field">
                  <label><FaCalendarAlt /> Order Date & Time</label>
                  <PremiumDateTimePicker
                    value={purchaseDate}
                    onChange={setPurchaseDate}
                  />
                </div>
              </div>

              {/* Pre-filled Editable Supplier Details Card */}
              {showVendorDetails && (
                <div className="vendor-details-card">
                  <div className="vendor-details-head">
                    <strong>Supplier Details</strong>
                    <span className="vendor-details-sub">Pre-filled from uploaded bill • Saved to your Vendors list on confirm</span>
                  </div>
                  <div className="vendor-details-grid">
                    <div className="header-field">
                      <label htmlFor="scan-vendor-name">Company Name *</label>
                      <input id="scan-vendor-name" className="text-input" maxLength={200} value={vendorDraft.name} onChange={e => updateVendorField('name', e.target.value)} placeholder="Vendor company name" />
                    </div>
                    <div className="header-field">
                      <label htmlFor="scan-vendor-contact">Contact Person</label>
                      <input id="scan-vendor-contact" className="text-input" maxLength={150} value={vendorDraft.contactPerson} onChange={e => updateVendorField('contactPerson', e.target.value)} placeholder="Contact person" />
                    </div>
                    <div className="header-field">
                      <label htmlFor="scan-vendor-phone">Phone</label>
                      <input id="scan-vendor-phone" className="text-input" maxLength={50} value={vendorDraft.phone} onChange={e => updateVendorField('phone', e.target.value)} placeholder="Phone number" />
                    </div>
                    <div className="header-field">
                      <label htmlFor="scan-vendor-email">Email</label>
                      <input id="scan-vendor-email" type="email" className="text-input" maxLength={255} value={vendorDraft.email} onChange={e => updateVendorField('email', e.target.value)} placeholder="vendor@company.com" />
                    </div>
                    <div className="header-field">
                      <label htmlFor="scan-vendor-gstin">GSTIN / Tax ID</label>
                      <input id="scan-vendor-gstin" className="text-input" maxLength={50} value={vendorDraft.gstin} onChange={e => updateVendorField('gstin', e.target.value)} placeholder="GSTIN" />
                    </div>
                    <div className="header-field span-full">
                      <label htmlFor="scan-vendor-address">Address</label>
                      <input id="scan-vendor-address" className="text-input" value={vendorDraft.address} onChange={e => updateVendorField('address', e.target.value)} placeholder="Full address" />
                    </div>
                  </div>
                </div>
              )}

              {/* Items Section Header */}
              <div className="items-header-bar">
                <div>
                  <h4>Scanned Line Items ({calculatedTotals.count} items included)</h4>
                  <p>Verify quantities, cost prices, and whether each item is an Ingredient or Product</p>
                </div>
                <button className="add-line-btn" onClick={handleAddCustomLine}>
                  <FaPlus /> Add Line
                </button>
              </div>

              {/* Responsive Items Presentation — mirrors manual PurchaseForm Order Items */}
              <div className="items-container">
                {/* Desktop View Table (>= 1024px) */}
                <div className="desktop-table-wrapper">
                  <table className="items-table">
                    <thead>
                      <tr>
                        <th style={{ width: '52px' }}>#</th>
                        <th style={{ minWidth: '280px' }}>Product</th>
                        <th style={{ width: '150px' }}>Quantity</th>
                        <th style={{ width: '148px' }}>Unit Price</th>
                        <th style={{ width: '112px' }}>Tax %</th>
                        <th style={{ width: '132px', textAlign: 'right' }}>Line Total</th>
                        <th style={{ width: '48px' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {billItems.map((item, idx) => {
                        const willCreateUom = !item.uomMatched && !isMappedLine(item) && canProvisionCatalog && cleanStr(item.unitOfMeasure || item.invoiceUnit);
                        const uomPrec = item.uomPrecision ?? inferUomPrecision([item.quantity]);
                        const stepQty = (delta) => {
                          const next = Math.max(0.0001, +((parseFloat(item.quantity) || 0) + delta).toFixed(uomPrec || 4));
                          handleUpdateLineField(idx, 'quantity', next);
                        };
                        return (
                          <tr key={item.id} className={!item.selected ? 'row-deselected' : ''}>
                            <td>
                              <label className="row-num-label">
                                <input
                                  type="checkbox"
                                  checked={item.selected}
                                  onChange={() => handleToggleLine(idx)}
                                  className="checkbox-input"
                                  aria-label={`Include item ${idx + 1}`}
                                />
                                <span>{idx + 1}</span>
                              </label>
                            </td>
                            <td>
                              <div className="item-name-cell">
                                <input
                                  type="text"
                                  className="cell-input item-name-input"
                                  aria-label={`Product name item ${idx + 1}`}
                                  value={item.productName ?? item.billName ?? ''}
                                  onChange={e => handleUpdateItemName(idx, e.target.value)}
                                  placeholder="Enter product name..."
                                />
                                <div className="item-sub-meta">
                                  <NiceSelect
                                    options={productOptions}
                                    value={item.productId}
                                    onChange={(val) => handleProductMappingChange(idx, val)}
                                    maxHeight={220}
                                    style={{ minWidth: '185px' }}
                                  />
                                  {renderTypePill(item, idx)}
                                  <NiceSelect
                                    options={uomOptionsFor(item)}
                                    value={item.unitOfMeasure || item.invoiceUnit || ''}
                                    onChange={val => handleUpdateUom(idx, val)}
                                    placeholder="Choose UOM…"
                                    maxHeight={220}
                                    style={{ minWidth: '124px' }}
                                  />
                                </div>
                                <div className="item-sub-meta">
                                  {item.rawName && item.rawName !== (item.productName || item.billName) && (
                                    <span className="raw-bill-badge" title={`Original text on bill: ${item.rawName}`}>Bill: {item.rawName}</span>
                                  )}
                                  {item.confidence === 'HIGH' && <span className="match-tag high">Matched</span>}
                                  {item.confidence === 'MEDIUM' && <span className="match-tag medium">Check Match</span>}
                                  {item.confidence === 'NEW' && <span className="match-tag new">New Item</span>}
                                  {willCreateUom && (
                                    <span className="match-tag new">Will create unit: {item.unitOfMeasure || item.invoiceUnit} (dec: {uomPrec})</span>
                                  )}
                                  {!item.uomMatched && !isMappedLine(item) && !willCreateUom && (
                                    <span className="match-tag medium">Pick Unit</span>
                                  )}
                                  {Number(item.discountAmount) > 0 && (
                                    <span className="raw-bill-badge">Discount: -{currencySymbol}{Number(item.discountAmount).toFixed(currencyDecimals)}</span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td>
                              <div className="qty-ctrl">
                                <button type="button" className="qty-btn" aria-label="Decrease quantity" onClick={() => stepQty(-1)}><FaMinus /></button>
                                <input
                                  type="number"
                                  step="any"
                                  aria-label={`Quantity item ${idx + 1}`}
                                  className="qty-inp"
                                  value={item.quantity}
                                  onChange={e => handleUpdateLineField(idx, 'quantity', e.target.value)}
                                />
                                <button type="button" className="qty-btn" aria-label="Increase quantity" onClick={() => stepQty(1)}><FaPlus /></button>
                              </div>
                            </td>
                            <td>
                              <div className="cost-input-wrapper">
                                <span className="sym">{currencySymbol || '₹'}</span>
                                <input
                                  type="number"
                                  step="any"
                                  aria-label={`Unit price item ${idx + 1}`}
                                  className="cost-inp"
                                  value={item.unitPrice}
                                  onChange={e => handleUpdateLineField(idx, 'unitPrice', e.target.value)}
                                />
                              </div>
                            </td>
                            <td>
                              <div className="cost-input-wrapper">
                                <input
                                  type="number"
                                  step="any"
                                  aria-label={`Tax percent item ${idx + 1}`}
                                  className="tax-inp"
                                  value={item.taxRate}
                                  onChange={e => handleUpdateLineField(idx, 'taxRate', e.target.value)}
                                />
                                <span className="sym suffix">%</span>
                              </div>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <span className="cell-total">{currencySymbol}{Number(item.lineTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</span>
                              {Number(item.taxAmount) > 0 && (
                                <span className="cell-tax-sub">incl. {currencySymbol}{Number(item.taxAmount).toFixed(currencyDecimals)} tax</span>
                              )}
                            </td>
                            <td>
                              <button className="delete-row-btn" onClick={() => handleDeleteLine(idx)} aria-label="Remove item">
                                <FaTrash />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Tablet Card Stack (< 1024px) — 100% field parity with PurchaseForm */}
                <div className="mobile-card-stack">
                  {billItems.map((item, idx) => {
                    const willCreateUom = !item.uomMatched && !isMappedLine(item) && canProvisionCatalog && cleanStr(item.unitOfMeasure || item.invoiceUnit);
                    const uomPrec = item.uomPrecision ?? inferUomPrecision([item.quantity]);
                    const stepQty = (delta) => {
                      const next = Math.max(0.0001, +((parseFloat(item.quantity) || 0) + delta).toFixed(uomPrec || 4));
                      handleUpdateLineField(idx, 'quantity', next);
                    };
                    return (
                      <div key={item.id} className={`mobile-item-card ${!item.selected ? 'card-deselected' : ''}`}>
                        <div className="card-top-row">
                          <label className="card-select-label">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={() => handleToggleLine(idx)}
                            />
                            <span className="card-select-text">Item #{idx + 1}</span>
                          </label>
                          <div className="card-top-actions">
                            {renderTypePill(item, idx)}
                            <button className="delete-row-btn" onClick={() => handleDeleteLine(idx)} aria-label="Delete item" title="Delete row">
                              <FaTrash />
                            </button>
                          </div>
                        </div>

                        <div className="card-field-full">
                          <label>Product Name <span className="edit-hint">(Tap to edit)</span></label>
                          <input
                            type="text"
                            className="cell-input item-name-input"
                            value={item.productName ?? item.billName ?? ''}
                            onChange={e => handleUpdateItemName(idx, e.target.value)}
                            placeholder="Enter product name..."
                          />
                          <div className="item-sub-meta">
                            {item.confidence === 'HIGH' && <span className="match-tag high">Matched</span>}
                            {item.confidence === 'MEDIUM' && <span className="match-tag medium">Check Match</span>}
                            {item.confidence === 'NEW' && <span className="match-tag new">New Item</span>}
                            {willCreateUom && (
                              <span className="match-tag new">Will create unit: {item.unitOfMeasure || item.invoiceUnit} (dec: {uomPrec})</span>
                            )}
                            {Number(item.discountAmount) > 0 && (
                              <span className="raw-bill-badge">Discount: -{currencySymbol}{Number(item.discountAmount).toFixed(currencyDecimals)}</span>
                            )}
                          </div>
                        </div>

                        <div className="card-mapping-row">
                          <div className="card-mapping-field">
                            <label>Maps To</label>
                            <NiceSelect
                              options={productOptions}
                              value={item.productId}
                              onChange={(val) => handleProductMappingChange(idx, val)}
                              maxHeight={200}
                            />
                          </div>
                          <div className="card-mapping-field">
                            <label>Unit (UOM)</label>
                            <NiceSelect
                              options={uomOptionsFor(item)}
                              value={item.unitOfMeasure || item.invoiceUnit || ''}
                              onChange={val => handleUpdateUom(idx, val)}
                              placeholder="Choose UOM…"
                              maxHeight={220}
                            />
                          </div>
                        </div>

                        <div className="card-grid-inputs">
                          <div className="card-field qty-full">
                            <label>Quantity</label>
                            <div className="qty-ctrl">
                              <button type="button" className="qty-btn" aria-label="Decrease quantity" onClick={() => stepQty(-1)}><FaMinus /></button>
                              <input
                                type="number"
                                step="any"
                                className="qty-inp"
                                value={item.quantity}
                                onChange={e => handleUpdateLineField(idx, 'quantity', e.target.value)}
                              />
                              <button type="button" className="qty-btn" aria-label="Increase quantity" onClick={() => stepQty(1)}><FaPlus /></button>
                            </div>
                          </div>
                          <div className="card-field">
                            <label>Unit Price</label>
                            <div className="cost-input-wrapper">
                              <span className="sym">{currencySymbol || '₹'}</span>
                              <input
                                type="number"
                                step="any"
                                className="cost-inp"
                                value={item.unitPrice}
                                onChange={e => handleUpdateLineField(idx, 'unitPrice', e.target.value)}
                              />
                            </div>
                          </div>
                          <div className="card-field">
                            <label>Tax %</label>
                            <div className="cost-input-wrapper">
                              <input
                                type="number"
                                step="any"
                                className="tax-inp"
                                value={item.taxRate}
                                onChange={e => handleUpdateLineField(idx, 'taxRate', e.target.value)}
                              />
                              <span className="sym suffix">%</span>
                            </div>
                          </div>
                        </div>

                        <div className="mobile-line-total-bar">
                          <span>Line Total</span>
                          <div>
                            <strong>{currencySymbol}{Number(item.lineTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</strong>
                            {Number(item.taxAmount) > 0 && (
                              <small>incl. {currencySymbol}{Number(item.taxAmount).toFixed(currencyDecimals)} tax</small>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Totals Summary Comparison */}
              <div className="totals-reconciliation-bar">
                <div className="totals-col">
                  <span className="sub-label">Subtotal</span>
                  <span className="sub-val">{currencySymbol}{calculatedTotals.subtotal.toFixed(currencyDecimals)}</span>
                </div>
                {calculatedTotals.totalDiscountAmount > 0 && (
                  <div className="totals-col">
                    <span className="sub-label">Discount</span>
                    <span className="sub-val disc">-{currencySymbol}{calculatedTotals.totalDiscountAmount.toFixed(currencyDecimals)}</span>
                  </div>
                )}
                <div className="totals-col">
                  <span className="sub-label">Tax Total</span>
                  <span className="sub-val">{currencySymbol}{calculatedTotals.taxTotal.toFixed(currencyDecimals)}</span>
                </div>
                <div className="totals-col">
                  <span className="sub-label">Bill Round Off</span>
                  <input
                    type="number"
                    step="0.01"
                    className="roundoff-inp"
                    aria-label="Bill round off"
                    value={billRoundOff}
                    onChange={e => setBillRoundOff(e.target.value)}
                  />
                </div>
                <div className="totals-col grand">
                  <span className="sub-label">Order Grand Total</span>
                  <span className="sub-val-grand">{currencySymbol}{calculatedTotals.grandTotal.toFixed(currencyDecimals)}</span>
                </div>
                {rawBillTotals.grandTotal > 0 && (() => {
                  const diff = +(calculatedTotals.grandTotal - rawBillTotals.grandTotal).toFixed(currencyDecimals);
                  const matched = Math.abs(diff) < 0.01;
                  return (
                    <div className={`bill-detected-compare ${matched ? 'matched' : 'diff'}`}>
                      <span>
                        Printed on Bill: <strong>{currencySymbol}{rawBillTotals.grandTotal.toFixed(currencyDecimals)}</strong>
                        {' • '}
                        {matched ? 'Matches bill' : `Difference: ${diff > 0 ? '+' : ''}${currencySymbol}${diff.toFixed(currencyDecimals)}`}
                      </span>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer / Actions */}
        {notice && (
          <div className="footer-notice" role="alert" onClick={() => setNotice(null)}>
            <FaExclamationTriangle /> <span>{notice}</span>
          </div>
        )}

        <div className="modal-footer">
          {step === 'review' && (
            <>
              <button
                type="button"
                className="btn-footer-back"
                onClick={resetModalState}
              >
                Scan Another
              </button>
              <div className="footer-action-group">
                <button
                  type="button"
                  className="btn-footer-apply"
                  onClick={handleApplyToPurchaseOrder}
                >
                  <FaArrowRight /> Load into Purchase Order
                </button>
                <button
                  type="button"
                  className="btn-footer-direct"
                  onClick={handleDirectComplete}
                >
                  <FaCheckCircle /> Complete & Receive Stock
                </button>
              </div>
            </>
          )}

        </div>

        {step === 'saving' && (
          <div className="saving-overlay" role="status" aria-live="polite">
            <div className="saving-overlay-box">
              <FaSpinner className="spinner-icon" />
              <div className="saving-overlay-title">Creating purchase order & updating stock...</div>
              <div className="saving-overlay-sub">Please wait, do not close this window.</div>
            </div>
          </div>
        )}
      </div>

      <style jsx>{`
        .bill-scan-overlay {
          position: fixed;
          top: 0; right: 0; bottom: 0; left: 0;
          z-index: 9999;
          background: rgba(15, 23, 42, 0.7);
          backdrop-filter: blur(6px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 12px;
          animation: fadeIn 0.2s ease-out;
        }

        .bill-scan-modal {
          background: #ffffff;
          color: #0f172a;
          width: min(1400px, 96vw);
          height: min(92vh, 960px);
          height: min(92dvh, 960px);
          max-height: 92vh;
          max-height: 92dvh;
          border-radius: 20px;
          display: flex;
          flex-direction: column;
          box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.3);
          overflow: hidden;
          border: 1px solid #e2e8f0;
          position: relative;
          box-sizing: border-box;
          font-variant-numeric: tabular-nums;
        }
        .bill-scan-modal *, .bill-scan-modal *::before, .bill-scan-modal *::after {
          box-sizing: border-box;
        }
        .bill-scan-modal input, .bill-scan-modal select {
          color: #0f172a;
          -webkit-text-fill-color: currentColor;
        }
        .bill-scan-modal input:focus-visible, .bill-scan-modal button:focus-visible {
          outline: 2px solid #ea580c;
          outline-offset: 1px;
        }

        .footer-notice {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 16px;
          background: #fef2f2;
          border-top: 1px solid #fecaca;
          color: #b91c1c;
          font-size: 13px;
          font-weight: 700;
        }

        .saving-overlay {
          position: absolute;
          top: 0; right: 0; bottom: 0; left: 0;
          z-index: 50;
          background: rgba(255, 255, 255, 0.85);
          backdrop-filter: blur(2px);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: wait;
        }

        .saving-overlay-box {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          padding: 28px 36px;
          background: #ffffff;
          border-radius: 16px;
          border: 1px solid #e2e8f0;
          box-shadow: 0 12px 32px rgba(15, 23, 42, 0.15);
          text-align: center;
        }

        .saving-overlay-box :global(.spinner-icon) {
          font-size: 36px;
        }

        .saving-overlay-title {
          color: #ea580c;
          font-weight: 700;
          font-size: 15px;
        }

        .saving-overlay-sub {
          color: #64748b;
          font-size: 13px;
        }

        @media (max-width: 768px) {
          .bill-scan-overlay {
            padding: 0;
          }
          .bill-scan-modal {
            max-width: 100%;
            height: 100vh;
            height: 100dvh;
            max-height: 100vh;
            max-height: 100dvh;
            border-radius: 0;
            padding-top: env(safe-area-inset-top, 0);
            padding-bottom: env(safe-area-inset-bottom, 0);
          }
        }

        .modal-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 16px 24px;
          border-bottom: 1px solid #f1f5f9;
          background: #ffffff;
        }

        .header-title-box {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .ai-badge-icon {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: linear-gradient(135deg, #ea580c 0%, #f97316 100%);
          color: #ffffff;
          padding: 6px 12px;
          border-radius: 12px;
          font-weight: 700;
          font-size: 13px;
          box-shadow: 0 4px 12px rgba(234, 88, 12, 0.3);
        }

        .header-title-box h2 {
          margin: 0;
          font-size: 18px;
          font-weight: 800;
          color: #0f172a;
        }

        .header-sub {
          margin: 2px 0 0 0;
          font-size: 12px;
          color: #64748b;
        }

        .close-btn {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          color: #64748b;
          width: 36px;
          height: 36px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
        }

        .close-btn:hover {
          background: #fee2e2;
          color: #ef4444;
          border-color: #fca5a5;
        }

        .modal-body {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          overscroll-behavior: contain;
          padding: 18px 22px;
          background: #f8fafc;
        }

        .vendor-status-row {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
          margin-top: 4px;
        }

        .link-details-btn {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          background: #eff6ff;
          border: 1px solid #bfdbfe;
          color: #1d4ed8;
          font-size: 12px;
          font-weight: 700;
          padding: 4px 10px;
          border-radius: 8px;
          cursor: pointer;
        }

        .vendor-details-card {
          background: #ffffff;
          border: 1px solid #cbd5e1;
          border-radius: 14px;
          padding: 14px 16px;
          margin-bottom: 14px;
        }

        .vendor-details-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          margin-bottom: 10px;
          font-size: 14px;
          color: #0f172a;
        }

        .vendor-details-sub {
          font-size: 12px;
          color: #475569;
        }

        .vendor-details-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
          gap: 10px;
        }

        .vendor-details-grid .span-full {
          grid-column: 1 / -1;
        }

        @media (max-width: 768px) {
          .modal-header {
            padding: 12px 16px;
          }
          .modal-body {
            padding: 14px 12px;
          }
        }

        .scan-alert-error {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px 16px;
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #dc2626;
          border-radius: 12px;
          margin-bottom: 16px;
          font-size: 13px;
          font-weight: 600;
        }

        /* Upload Step */
        .upload-view {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          min-height: 340px;
          padding: 20px 0;
        }

        .upload-dropzone {
          border: 2px dashed #cbd5e1;
          border-radius: 20px;
          padding: 40px 24px;
          text-align: center;
          background: #ffffff;
          width: 100%;
          max-width: 650px;
          cursor: pointer;
          transition: all 0.2s;
        }

        .upload-dropzone:hover {
          border-color: #f97316;
          background: #fffaf5;
        }

        .dropzone-icon-ring {
          width: 70px;
          height: 70px;
          margin: 0 auto 16px auto;
          border-radius: 50%;
          background: #ffedd5;
          color: #ea580c;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 32px;
        }

        .upload-dropzone h3 {
          margin: 0 0 8px 0;
          font-size: 18px;
          color: #1e293b;
        }

        .upload-dropzone p {
          margin: 0 0 24px 0;
          font-size: 13px;
          color: #64748b;
          max-width: 480px;
          margin-left: auto;
          margin-right: auto;
        }

        .upload-actions {
          display: flex;
          justify-content: center;
          gap: 12px;
          flex-wrap: wrap;
        }

        .action-btn {
          border: none;
          padding: 12px 24px;
          border-radius: 14px;
          font-weight: 700;
          font-size: 14px;
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 8px;
          transition: transform 0.15s, box-shadow 0.15s;
        }

        .action-btn:active {
          transform: scale(0.98);
        }

        .action-btn.camera {
          background: linear-gradient(135deg, #f97316 0%, #ea580c 100%);
          color: #ffffff;
          box-shadow: 0 4px 14px rgba(234, 88, 12, 0.35);
        }

        .action-btn.gallery {
          background: #f1f5f9;
          color: #334155;
          border: 1px solid #cbd5e1;
        }

        .preview-container {
          width: 100%;
          max-width: 650px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
        }

        .preview-media-box {
          width: 100%;
          max-height: 400px;
          overflow: hidden;
          border-radius: 16px;
          border: 1px solid #e2e8f0;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
          background: #000;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .preview-media-box img {
          max-width: 100%;
          max-height: 400px;
          object-fit: contain;
        }

        .preview-toolbar {
          display: flex;
          gap: 12px;
          width: 100%;
          justify-content: flex-end;
        }

        .toolbar-btn {
          padding: 12px 20px;
          border-radius: 12px;
          font-weight: 700;
          font-size: 14px;
          cursor: pointer;
          border: none;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .toolbar-btn.primary {
          background: linear-gradient(135deg, #f97316 0%, #ea580c 100%);
          color: #fff;
          box-shadow: 0 4px 14px rgba(234, 88, 12, 0.3);
        }

        .toolbar-btn.secondary {
          background: #f1f5f9;
          color: #475569;
          border: 1px solid #cbd5e1;
        }

        /* Scanning State */
        .scanning-view {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          min-height: 380px;
          gap: 24px;
        }

        .scanner-animation-box {
          position: relative;
          width: 260px;
          height: 320px;
          border-radius: 16px;
          overflow: hidden;
          border: 2px solid #f97316;
          box-shadow: 0 8px 30px rgba(249, 115, 22, 0.25);
          background: #0f172a;
        }

        .scanning-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          opacity: 0.6;
        }

        .scanner-laser-line {
          position: absolute;
          top: 0;
          left: 0;
          width: 100%;
          height: 3px;
          background: linear-gradient(90deg, rgba(249, 115, 22, 0) 0%, #f97316 50%, rgba(249, 115, 22, 0) 100%);
          box-shadow: 0 0 16px #f97316;
          animation: scanLaser 2s infinite ease-in-out;
        }

        @keyframes scanLaser {
          0% { top: 0%; }
          50% { top: 98%; }
          100% { top: 0%; }
        }

        .scanning-status-box {
          text-align: center;
        }

        .spinner-icon {
          animation: spin 1s infinite linear;
          font-size: 24px;
          color: #f97316;
          margin-bottom: 8px;
        }

        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }

        .scanning-status-box h3 {
          margin: 0 0 6px 0;
          font-size: 17px;
          color: #0f172a;
        }

        .scanning-status-box p {
          margin: 0;
          font-size: 13px;
          color: #64748b;
        }

        /* Review Step */
        .bill-header-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 12px;
          background: #ffffff;
          padding: 16px;
          border-radius: 16px;
          border: 1px solid #e2e8f0;
          margin-bottom: 16px;
        }

        .header-field {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .header-field label {
          font-size: 12px;
          font-weight: 700;
          color: #475569;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .header-field label .req {
          color: #ef4444;
        }

        .field-hint-ai {
          font-size: 11px;
          color: #ea580c;
          font-weight: 600;
        }

        .text-input {
          height: 38px;
          padding: 0 12px;
          border-radius: 10px;
          border: 1px solid #cbd5e1;
          font-size: 13px;
          color: #0f172a;
          background: #ffffff;
          outline: none;
        }

        .text-input:focus {
          border-color: #f97316;
        }

        .items-header-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 12px;
        }

        .items-header-bar h4 {
          margin: 0 0 2px 0;
          font-size: 15px;
          color: #0f172a;
          font-weight: 700;
        }

        .items-header-bar p {
          margin: 0;
          font-size: 12px;
          color: #64748b;
        }

        .add-line-btn {
          background: #ffffff;
          border: 1px dashed #cbd5e1;
          color: #f97316;
          font-weight: 700;
          font-size: 12px;
          padding: 6px 14px;
          border-radius: 10px;
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .add-line-btn:hover {
          background: #fff7ed;
          border-color: #f97316;
        }

        /* Items Container & Table (Desktop >= 1024px) — mirrors manual PurchaseForm Order Items */
        .items-container {
          background: #ffffff;
          border-radius: 16px;
          border: 1px solid #cbd5e1;
          overflow: hidden;
          margin-bottom: 16px;
        }

        .desktop-table-wrapper {
          display: block;
          overflow-x: auto;
        }

        .items-table {
          width: 100%;
          min-width: 920px;
          border-collapse: collapse;
          text-align: left;
          font-size: 13px;
        }

        .items-table th {
          background: #f8fafc;
          color: #475569;
          font-weight: 800;
          font-size: 12px;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          padding: 12px 10px;
          border-bottom: 2px solid #e2e8f0;
          white-space: nowrap;
        }

        .items-table td {
          padding: 12px 10px;
          border-bottom: 1px solid #e2e8f0;
          vertical-align: top;
          color: #0f172a;
        }

        .row-num-label {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-weight: 700;
          color: #334155;
          cursor: pointer;
          min-height: 36px;
        }

        .row-deselected {
          opacity: 0.48;
          background: #f8fafc;
        }

        .checkbox-input {
          width: 18px;
          height: 18px;
          accent-color: #ea580c;
          cursor: pointer;
        }

        .item-name-cell {
          display: flex;
          flex-direction: column;
          gap: 6px;
          min-width: 260px;
        }

        .item-name-input {
          font-weight: 700 !important;
          color: #0f172a !important;
          background: #ffffff;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          padding: 8px 10px;
          min-height: 40px;
          width: 100%;
          font-size: 14px;
          transition: all 0.15s ease;
        }

        .item-name-input:hover {
          border-color: #94a3b8;
        }

        .item-name-input:focus {
          border-color: #ea580c;
          box-shadow: 0 0 0 2px rgba(234, 88, 12, 0.15);
          outline: none;
        }

        .item-sub-meta {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }

        .raw-bill-badge {
          font-size: 12px;
          color: #475569;
          font-weight: 600;
          max-width: 280px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .match-tag {
          font-size: 11px;
          font-weight: 700;
          padding: 2px 8px;
          border-radius: 6px;
          width: fit-content;
        }

        .match-tag.high {
          background: #dcfce7;
          color: #166534;
        }

        .match-tag.medium {
          background: #fef3c7;
          color: #92400e;
        }

        .match-tag.new {
          background: #dbeafe;
          color: #1e40af;
        }

        /* Type Pill (Ingredient vs Product) */
        .type-pill {
          border: none;
          min-height: 32px;
          padding: 4px 10px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 800;
          cursor: pointer;
          white-space: nowrap;
        }

        .type-pill.locked,
        .type-pill:disabled {
          cursor: not-allowed;
          opacity: 0.85;
        }

        .type-pill.ingredient {
          background: #ecfdf5;
          color: #065f46;
          border: 1px solid #6ee7b7;
        }

        .type-pill.product {
          background: #e0f2fe;
          color: #075985;
          border: 1px solid #7dd3fc;
        }

        .cell-input {
          min-height: 40px;
          padding: 0 10px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
          color: #0f172a;
          background: #ffffff;
          outline: none;
          width: 100%;
        }

        .cell-input:focus {
          border-color: #f97316;
        }

        /* Exact PurchaseForm flex controls — zero symbol overlap, zero digit clipping */
        .qty-ctrl {
          display: flex;
          align-items: center;
          border: 1.5px solid #cbd5e1;
          border-radius: 10px;
          background: #ffffff;
          overflow: hidden;
          height: 42px;
          width: 100%;
        }

        .qty-btn {
          width: 34px;
          height: 100%;
          flex-shrink: 0;
          border: none;
          background: #f1f5f9;
          color: #0f172a;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 12px;
        }

        .qty-btn:hover {
          background: #e2e8f0;
        }

        .qty-inp {
          flex: 1;
          min-width: 44px;
          width: 100%;
          height: 100%;
          border: none;
          text-align: center;
          font-size: 14px;
          font-weight: 800;
          color: #0f172a;
          background: #ffffff;
          padding: 0 4px;
          -moz-appearance: textfield;
        }

        .cost-input-wrapper {
          display: flex;
          align-items: center;
          border: 1.5px solid #cbd5e1;
          border-radius: 10px;
          background: #ffffff;
          overflow: hidden;
          height: 42px;
          width: 100%;
        }

        .cost-input-wrapper .sym {
          flex-shrink: 0;
          padding: 0 9px;
          height: 100%;
          display: flex;
          align-items: center;
          background: #f1f5f9;
          color: #334155;
          font-size: 13px;
          font-weight: 800;
          border-right: 1px solid #cbd5e1;
          user-select: none;
        }

        .cost-input-wrapper .sym.suffix {
          border-right: none;
          border-left: 1px solid #cbd5e1;
        }

        .cost-inp,
        .tax-inp {
          flex: 1;
          min-width: 0;
          width: 100%;
          height: 100%;
          border: none;
          padding: 0 8px;
          font-size: 14px;
          font-weight: 700;
          color: #0f172a;
          background: #ffffff;
          text-align: right;
          -moz-appearance: textfield;
        }

        .qty-inp::-webkit-inner-spin-button,
        .qty-inp::-webkit-outer-spin-button,
        .cost-inp::-webkit-inner-spin-button,
        .cost-inp::-webkit-outer-spin-button,
        .tax-inp::-webkit-inner-spin-button,
        .tax-inp::-webkit-outer-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }

        .cell-total {
          display: block;
          font-size: 15px;
          font-weight: 800;
          color: #0f172a;
          white-space: nowrap;
        }

        .cell-tax-sub {
          display: block;
          font-size: 12px;
          color: #475569;
          margin-top: 2px;
          white-space: nowrap;
        }

        .delete-row-btn {
          background: transparent;
          border: none;
          color: #64748b;
          cursor: pointer;
          font-size: 15px;
          min-width: 38px;
          min-height: 38px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: 8px;
        }

        .delete-row-btn:hover {
          color: #dc2626;
          background: #fee2e2;
        }

        /* Mobile & Tablet Card Stack (< 1024px) */
        .mobile-card-stack {
          display: none;
        }

        @media (max-width: 1023px) {
          .desktop-table-wrapper {
            display: none;
          }
          .mobile-card-stack {
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 12px;
          }

          .mobile-item-card {
            background: #ffffff;
            border: 1px solid #cbd5e1;
            border-radius: 14px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 10px;
          }

          .card-deselected {
            opacity: 0.52;
            background: #f8fafc;
          }

          .card-top-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 8px;
          }

          .card-select-label {
            display: flex;
            align-items: center;
            gap: 8px;
            cursor: pointer;
            min-height: 36px;
          }

          .card-select-label input {
            width: 18px;
            height: 18px;
            accent-color: #ea580c;
          }

          .card-select-text {
            font-size: 14px;
            font-weight: 800;
            color: #0f172a;
          }

          .card-field-full {
            display: flex;
            flex-direction: column;
            gap: 4px;
          }

          .card-field-full label {
            font-size: 12px;
            font-weight: 700;
            color: #334155;
            display: flex;
            align-items: center;
            gap: 6px;
          }

          .card-field-full label .edit-hint {
            font-size: 11px;
            color: #c2410c;
            font-weight: 600;
          }

          .card-top-actions {
            display: flex;
            align-items: center;
            gap: 6px;
          }

          .card-mapping-row {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
            gap: 10px;
          }

          .card-mapping-field {
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 0;
          }

          .card-mapping-field label {
            font-size: 12px;
            font-weight: 700;
            color: #334155;
          }

          .card-grid-inputs {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 10px;
          }

          .card-field {
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 0;
          }

          .card-field.qty-full {
            grid-column: span 2;
          }

          .card-field label {
            font-size: 12px;
            font-weight: 700;
            color: #334155;
          }

          .qty-ctrl,
          .cost-input-wrapper,
          .item-name-input {
            min-height: 44px;
          }

          .qty-inp,
          .cost-inp,
          .tax-inp,
          .item-name-input {
            font-size: 16px;
          }

          .mobile-line-total-bar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding-top: 8px;
            border-top: 1px dashed #cbd5e1;
            font-size: 13px;
            font-weight: 700;
            color: #334155;
          }

          .mobile-line-total-bar strong {
            display: block;
            text-align: right;
            font-size: 16px;
            font-weight: 800;
            color: #0f172a;
          }

          .mobile-line-total-bar small {
            display: block;
            text-align: right;
            font-size: 12px;
            color: #475569;
          }
        }

        @media (max-width: 320px) {
          .card-grid-inputs {
            grid-template-columns: 1fr;
          }
          .card-field.qty-full {
            grid-column: span 1;
          }
        }

        /* Totals Reconciliation Bar */
        .totals-reconciliation-bar {
          background: #ffffff;
          padding: 14px 20px;
          border-radius: 16px;
          border: 1px solid #cbd5e1;
          display: flex;
          align-items: center;
          gap: 20px;
          flex-wrap: wrap;
        }

        .totals-col {
          display: flex;
          flex-direction: column;
          gap: 3px;
        }

        .sub-label {
          font-size: 12px;
          color: #475569;
          font-weight: 700;
          text-transform: uppercase;
        }

        .sub-val {
          font-size: 15px;
          font-weight: 800;
          color: #0f172a;
        }

        .sub-val.disc {
          color: #047857;
        }

        .roundoff-inp {
          width: 92px;
          min-height: 36px;
          padding: 4px 8px;
          border: 1.5px solid #cbd5e1;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 700;
          color: #0f172a;
          background: #ffffff;
          text-align: right;
        }

        .totals-col.grand .sub-val-grand {
          font-size: 20px;
          font-weight: 900;
          color: #c2410c;
        }

        .bill-detected-compare {
          margin-left: auto;
          font-size: 13px;
          font-weight: 700;
          color: #334155;
          background: #f1f5f9;
          border: 1px solid #cbd5e1;
          padding: 8px 12px;
          border-radius: 10px;
        }

        .bill-detected-compare.matched {
          background: #ecfdf5;
          border-color: #6ee7b7;
          color: #065f46;
        }

        .bill-detected-compare.diff {
          background: #fffbeb;
          border-color: #fcd34d;
          color: #92400e;
        }

        @media (max-width: 768px) {
          .totals-reconciliation-bar {
            padding: 12px;
            gap: 12px;
          }
          .bill-detected-compare {
            margin-left: 0;
            width: 100%;
          }
          .modal-footer {
            flex-direction: column;
            align-items: stretch;
            padding: 10px 12px;
            padding-bottom: max(12px, env(safe-area-inset-bottom));
          }
          .footer-action-group {
            flex-direction: column;
            width: 100%;
          }
          .btn-footer-back, .btn-footer-apply, .btn-footer-direct {
            width: 100%;
            min-height: 44px;
            justify-content: center;
          }
        }

        @media (max-height: 500px) and (orientation: landscape) {
          .modal-header { padding: 8px 14px; }
          .header-sub { display: none; }
          .modal-footer { padding: 8px 14px; }
        }

        /* Modal Footer */
        .modal-footer {
          padding: 14px 24px;
          border-top: 1px solid #f1f5f9;
          background: #ffffff;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
        }

        .footer-action-group {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
        }

        .btn-footer-back {
          background: #f1f5f9;
          border: 1px solid #cbd5e1;
          color: #475569;
          font-weight: 700;
          font-size: 13px;
          padding: 10px 16px;
          border-radius: 12px;
          cursor: pointer;
        }

        .btn-footer-apply {
          background: #0f172a;
          color: #ffffff;
          border: none;
          font-weight: 700;
          font-size: 13px;
          padding: 10px 18px;
          border-radius: 12px;
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .btn-footer-direct {
          background: linear-gradient(135deg, #059669 0%, #047857 100%);
          color: #ffffff;
          border: none;
          font-weight: 700;
          font-size: 13px;
          padding: 10px 18px;
          border-radius: 12px;
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 6px;
          box-shadow: 0 4px 14px rgba(5, 150, 105, 0.3);
        }

        .saving-status {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #ea580c;
          font-weight: 700;
          font-size: 14px;
        }

        @keyframes fadeIn {
          from { opacity: 0; transform: scale(0.98); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  );
}
