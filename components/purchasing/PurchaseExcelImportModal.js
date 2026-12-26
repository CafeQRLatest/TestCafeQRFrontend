import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  FaFileExcel, FaUpload, FaDownload, FaTimes, FaCheckCircle, FaExclamationTriangle,
  FaSpinner, FaUserPlus, FaSlidersH, FaArrowRight, FaFileCsv, FaBoxes, FaStore,
  FaPlus, FaMinus, FaChevronDown, FaChevronUp
} from 'react-icons/fa';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import { getLocalISOString, businessTimeToUtc } from '../../utils/timezoneUtils';
import { isVendorActive } from '../../hooks/usePurchaseOrders';
import {
  cleanStr,
  normalizeKey,
  isIngredientProduct,
  toLocalInputValue,
  resolveBillUom,
  inferUomPrecision,
  clampVendorPayload,
} from '../../utils/billScanMatching';
import {
  PURCHASE_FIELD_DEFS,
  readPurchaseWorkbook,
  extractSheetTable,
  autoMapColumns,
  parseMappedRows,
  recalculateImportedLine,
  buildBulkProductRequests,
  groupRowsIntoPurchaseOrders,
  buildPurchaseTemplateCsv,
  buildPurchaseTemplateWorkbook,
  matchVendorName,
  normalizeVendorKey,
  roundDp,
  toNum,
} from '../../utils/purchaseImportParser';

const MANAGER_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'MANAGER']);

const triggerBlobDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const safeErrorMsg = (err, fallback) =>
  err?.response?.data?.message || err?.response?.data?.error || err?.message || fallback;

export default function PurchaseExcelImportModal({
  isOpen,
  onClose,
  vendors = [],
  warehouses = [],
  products = [],
  history = [],
  paymentTypes = [],
  currencySymbol = '',
  onApplyToPo,
  onBatchCompleted,
  onDone,
  onProductsCreated,
  onVendorsCreated,
  toast = () => { },
}) {
  const currencyDecimals = useCurrencyDecimals();
  const { timezone, userRole, orgId } = useAuth();
  const canProvisionCatalog = MANAGER_ROLES.has(String(userRole || '').toUpperCase());

  const [step, setStep] = useState('upload'); // 'upload' | 'review' | 'importing' | 'done'
  const [uploadSessionId, setUploadSessionId] = useState(() => Date.now().toString(36));
  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState(null);
  const [sheetNames, setSheetNames] = useState([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [headers, setHeaders] = useState([]);
  const [rawRows, setRawRows] = useState([]);
  const [mapping, setMapping] = useState({});
  const [showMapper, setShowMapper] = useState(false);

  const [rateAssumption, setRateAssumption] = useState('EXCLUSIVE'); // 'EXCLUSIVE' | 'INCLUSIVE'
  const [groupingMode, setGroupingMode] = useState('BY_INVOICE'); // 'BY_INVOICE' | 'SINGLE_PO'
  const [defaultIsIngredient, setDefaultIsIngredient] = useState(false);
  const [markupPct, setMarkupPct] = useState(0);
  const [enrichBlankFields, setEnrichBlankFields] = useState(false);

  const [lines, setLines] = useState([]);
  const [uoms, setUoms] = useState([]);
  const [localVendors, setLocalVendors] = useState(vendors);
  const [vendorOverrides, setVendorOverrides] = useState({});
  const [vendorDrafts, setVendorDrafts] = useState({});
  const [expandedVendorKey, setExpandedVendorKey] = useState('');
  const [expandedRows, setExpandedRows] = useState(() => new Set());
  const [creatingVendors, setCreatingVendors] = useState(false);

  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [targetOrderStatus, setTargetOrderStatus] = useState('DRAFT'); // 'DRAFT' | 'COMPLETED'
  const [paymentMethod, setPaymentMethod] = useState('CREDIT');

  const [selectedGroupKeys, setSelectedGroupKeys] = useState(new Set());
  const [activeGroupKey, setActiveGroupKey] = useState('');

  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [progressText, setProgressText] = useState('');
  const [importResults, setImportResults] = useState([]);

  const fileInputRef = useRef(null);
  const noticeTimerRef = useRef(null);

  const notify = useCallback((msg) => {
    setNotice(msg);
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 5000);
  }, []);

  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => { if (e.key === 'Escape' && step !== 'importing') handleCloseModal(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    setLocalVendors(vendors);
  }, [vendors]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    api.get('/api/v1/products/uoms')
      .then((res) => {
        if (cancelled || !res.data?.success) return;
        const active = (res.data.data || []).filter((u) => u.isActive !== false && u.active !== false);
        setUoms(active);
      })
      .catch(() => { if (!cancelled) setUoms([]); });
    return () => { cancelled = true; };
  }, [isOpen]);

  useEffect(() => {
    if (warehouses?.length > 0 && !selectedWarehouseId) {
      const def = warehouses.find((w) => w.isDefault) || warehouses[0];
      if (def) setSelectedWarehouseId(String(def.id));
    }
  }, [warehouses, selectedWarehouseId]);

  const payMethodOptions = useMemo(() => {
    const base = (paymentTypes || [])
      .filter((pt) => {
        const act = pt.isActive ?? pt.isactive ?? 'Y';
        const isPur = pt.purchase === 'Y' || (Array.isArray(pt.applicableFor) ? pt.applicableFor.includes('PURCHASES') : pt.applicableFor === 'PURCHASES');
        return act === 'Y' && isPur !== false;
      })
      .map((pt) => ({
        value: (pt.paymentType || '').toUpperCase() === 'CREDIT'
          ? 'CREDIT'
          : (pt.displayName ? pt.displayName.toUpperCase().replace(/\s+/g, '_') : (pt.paymentType || 'CASH')),
        label: pt.displayName || pt.paymentType,
      }));
    if (base.length === 0) {
      return [
        { value: 'CREDIT', label: 'Credit' },
        { value: 'CASH', label: 'Cash' },
        { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
        { value: 'UPI', label: 'UPI / Digital' },
      ];
    }
    if (!base.some((o) => o.value === 'CREDIT')) {
      base.push({ value: 'CREDIT', label: 'Credit' });
    }
    return base;
  }, [paymentTypes]);

  useEffect(() => {
    if (payMethodOptions.length > 0 && !payMethodOptions.some((o) => o.value === paymentMethod)) {
      setPaymentMethod(payMethodOptions[0].value);
    }
  }, [payMethodOptions, paymentMethod]);

  const resetModalState = useCallback(() => {
    setStep('upload');
    setFileName('');
    setWorkbook(null);
    setSheetNames([]);
    setSelectedSheet('');
    setHeaders([]);
    setRawRows([]);
    setMapping({});
    setShowMapper(false);
    setLines([]);
    setVendorOverrides({});
    setVendorDrafts({});
    setExpandedVendorKey('');
    setExpandedRows(new Set());
    setSelectedGroupKeys(new Set());
    setActiveGroupKey('');
    setError(null);
    setNotice(null);
    setProgressText('');
    setImportResults([]);
  }, []);

  const handleCloseModal = () => {
    if (step === 'importing') return;
    const hadCreated = step === 'done' && importResults.some((r) => r.status === 'CREATED');
    resetModalState();
    onClose();
    if (hadCreated && onDone) {
      onDone();
    }
  };

  const applySheetParse = useCallback((wb, sheetName, customMap = null, overrides = {}) => {
    const nextRateAssumption = overrides.rateAssumption ?? rateAssumption;
    const nextDefaultIng = overrides.defaultIsIngredient ?? defaultIsIngredient;

    const { headers: hdrs, rows } = extractSheetTable(wb.Sheets[sheetName]);
    if (rows.length === 0) {
      throw new Error(`Worksheet "${sheetName}" contains no data rows.`);
    }

    const activeMap = customMap || autoMapColumns(hdrs, rows);
    const parsed = parseMappedRows(rows, activeMap, {
      decimals: currencyDecimals,
      rateAssumption: nextRateAssumption,
      products,
      defaultIsIngredient: nextDefaultIng,
    });

    if (parsed.length === 0) {
      throw new Error('No product rows detected. Check your Product Name column mapping.');
    }

    const needsMapper = !activeMap.productName || !activeMap.quantity;
    setHeaders(hdrs);
    setRawRows(rows);
    setMapping(activeMap);
    setShowMapper(needsMapper);
    setLines(parsed);
    setVendorOverrides({});
    setVendorDrafts({});
    setExpandedVendorKey('');
    setExpandedRows(new Set());

    const nextGroups = groupRowsIntoPurchaseOrders(parsed, {
      groupingMode: overrides.groupingMode ?? groupingMode,
      decimals: currencyDecimals,
      vendors: localVendors,
      existingHistory: history,
    });
    setSelectedGroupKeys(new Set(nextGroups.map((g) => g.groupKey)));
    setActiveGroupKey(nextGroups.length > 1 ? '__ALL__' : (nextGroups[0]?.groupKey || ''));
    setStep('review');
  }, [rateAssumption, defaultIsIngredient, currencyDecimals, products, groupingMode, localVendors, history]);

  const handleFileUpload = async (file) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const buffer = await file.arrayBuffer();
      const wb = readPurchaseWorkbook(buffer, file.name);
      const firstSheet = wb.SheetNames[0];
      setUploadSessionId(Date.now().toString(36));
      setFileName(file.name);
      setWorkbook(wb);
      setSheetNames(wb.SheetNames);
      setSelectedSheet(firstSheet);
      applySheetParse(wb, firstSheet);
    } catch (err) {
      setError(err?.message || 'Failed to read spreadsheet file.');
    }
  };

  const handleRemapField = (fieldKey, colHeader) => {
    const nextMap = { ...mapping, [fieldKey]: colHeader || undefined };
    setMapping(nextMap);
    if (!rawRows.length) return;
    const parsed = parseMappedRows(rawRows, nextMap, {
      decimals: currencyDecimals,
      rateAssumption,
      products,
      defaultIsIngredient,
    });
    setLines(parsed);
  };

  const handleRateAssumptionChange = (mode) => {
    setRateAssumption(mode);
    if (!rawRows.length) return;
    const parsed = parseMappedRows(rawRows, mapping, {
      decimals: currencyDecimals,
      rateAssumption: mode,
      products,
      defaultIsIngredient,
    });
    setLines(parsed);
  };

  const handleDefaultItemTypeChange = (isIng) => {
    setDefaultIsIngredient(isIng);
    setLines((prev) =>
      prev.map((l) =>
        l.productId === '__NEW__'
          ? { ...l, isIngredient: isIng, sellingPrice: isIng ? '' : l.sellingPrice }
          : l
      )
    );
  };

  const poGroups = useMemo(
    () =>
      groupRowsIntoPurchaseOrders(lines, {
        groupingMode,
        decimals: currencyDecimals,
        vendors: localVendors,
        vendorOverrides,
        existingHistory: history,
      }),
    [lines, groupingMode, currencyDecimals, localVendors, vendorOverrides, history]
  );

  useEffect(() => {
    if (poGroups.length === 0) return;
    if (activeGroupKey !== '__ALL__' && (!activeGroupKey || !poGroups.some((g) => g.groupKey === activeGroupKey))) {
      setActiveGroupKey(poGroups.length > 1 ? '__ALL__' : poGroups[0].groupKey);
    }
    setSelectedGroupKeys((prev) => {
      const next = new Set();
      for (const g of poGroups) {
        if (prev.size === 0 || prev.has(g.groupKey)) next.add(g.groupKey);
      }
      return next.size > 0 ? next : new Set(poGroups.map((g) => g.groupKey));
    });
  }, [poGroups, activeGroupKey]);

  const focusedGroup = useMemo(() => {
    if (activeGroupKey === '__ALL__' && poGroups.length > 1) {
      const allSelected = poGroups.every((g) => selectedGroupKeys.has(g.groupKey));
      return {
        groupKey: '__ALL__',
        supplierName: `All Suppliers & Invoices (${poGroups.length} POs)`,
        invoiceNo: '',
        description: 'Showing all rows across every PO group. Click any supplier/invoice card above to filter to a single PO.',
        allLines: lines,
        lines: lines.filter((l) => l.selected),
        totalAmount: roundDp(poGroups.reduce((s, g) => s + g.totalAmount, 0), currencyDecimals),
        totalDiscountAmount: roundDp(poGroups.reduce((s, g) => s + g.totalDiscountAmount, 0), currencyDecimals),
        totalTaxAmount: roundDp(poGroups.reduce((s, g) => s + g.totalTaxAmount, 0), currencyDecimals),
        grandTotal: roundDp(poGroups.reduce((s, g) => s + g.grandTotal, 0), currencyDecimals),
        isAllSelected: allSelected,
      };
    }
    return poGroups.find((g) => g.groupKey === activeGroupKey) || poGroups[0] || null;
  }, [poGroups, activeGroupKey, lines, selectedGroupKeys, currencyDecimals]);

  const uniqueSuppliers = useMemo(() => {
    const map = new Map();
    for (const grp of poGroups) {
      const name = cleanStr(grp.supplierName);
      const vKey = grp.vendorKey || normalizeVendorKey(name) || 'no_supplier';
      if (!name && vKey === 'no_supplier' && !vendorDrafts[vKey]?.name) continue;
      if (!map.has(vKey)) {
        const matched = grp.vendorId
          ? localVendors.find((v) => String(v.id) === String(grp.vendorId))
          : matchVendorName(name, localVendors);
        const draft = vendorDrafts[vKey] || {};
        map.set(vKey, {
          vendorKey: vKey,
          supplierName: cleanStr(draft.name) || name || matched?.name || '',
          supplierContactPerson: cleanStr(draft.contactPerson) || grp.supplierContactPerson || matched?.contactPerson || '',
          supplierPhone: cleanStr(draft.phone) || grp.supplierPhone || matched?.phone || '',
          supplierEmail: cleanStr(draft.email) || grp.supplierEmail || matched?.email || '',
          supplierAddress: cleanStr(draft.address) || grp.supplierAddress || matched?.address || '',
          supplierGstin: cleanStr(draft.gstin) || grp.supplierGstin || matched?.gstin || '',
          vendorId: grp.vendorId || (matched ? String(matched.id) : ''),
          matchedVendor: matched || null,
        });
      }
    }
    return Array.from(map.values());
  }, [poGroups, localVendors, vendorDrafts]);

  const missingSuppliers = useMemo(
    () => uniqueSuppliers.filter((s) => !s.vendorId),
    [uniqueSuppliers]
  );

  const summaryStats = useMemo(() => {
    const activeLines = lines.filter((l) => l.selected);
    const activeGroups = poGroups.filter((g) => selectedGroupKeys.has(g.groupKey));
    const newUniqueKeys = new Set(
      activeLines
        .filter((l) => !l.productId || l.productId === '__NEW__')
        .map((l) => normalizeKey(l.productName))
        .filter(Boolean)
    );
    return {
      groupCount: activeGroups.length,
      totalGroups: poGroups.length,
      lineCount: activeLines.length,
      newProductCount: newUniqueKeys.size,
      zeroCostCount: activeLines.filter((l) => l.warnings?.includes('ZERO_COST')).length,
      missingHsnCount: activeLines.filter((l) => l.warnings?.includes('MISSING_HSN')).length,
      mathMismatchCount: activeLines.filter((l) => l.warnings?.includes('MATH_MISMATCH')).length,
      grandTotal: roundDp(activeGroups.reduce((s, g) => s + g.grandTotal, 0), currencyDecimals),
    };
  }, [lines, poGroups, selectedGroupKeys, currencyDecimals]);

  const activeVendorOptions = useMemo(
    () => localVendors.filter(isVendorActive).map((v) => ({ value: String(v.id), label: v.name })),
    [localVendors]
  );

  const productSelectOptions = useMemo(() => [
    { value: '__NEW__', label: '+ Create New Product' },
    ...products.map((p) => ({
      value: String(p.id),
      label: `${p.name}${p.productCode ? ` (#${p.productCode})` : ''} [${isIngredientProduct(p) ? 'Raw' : 'Retail'}]`,
    })),
  ], [products]);

  const updateVendorDraft = (vKey, field, value) => {
    setVendorDrafts((prev) => ({
      ...prev,
      [vKey]: { ...(prev[vKey] || {}), [field]: value },
    }));
  };

  const toggleRowDetails = (rowNumber) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowNumber)) next.delete(rowNumber);
      else next.add(rowNumber);
      return next;
    });
  };

  const syncVendorRecords = async (targetGroups) => {
    const resolvedVendorMap = {};
    const activeOrg = orgId || (typeof window !== 'undefined' ? localStorage.getItem('pos_org_id') : null);
    let updatedList = [...localVendors];
    let changed = false;

    for (const grp of targetGroups) {
      const vKey = grp.vendorKey || normalizeVendorKey(grp.supplierName) || 'no_supplier';
      if (resolvedVendorMap[vKey]) continue;
      const draft = vendorDrafts[vKey] || {};
      const existing = grp.vendorId ? updatedList.find((v) => String(v.id) === String(grp.vendorId)) : null;
      const info = {
        name: cleanStr(draft.name) || cleanStr(grp.supplierName) || existing?.name || '',
        contactPerson: cleanStr(draft.contactPerson) || grp.supplierContactPerson || '',
        phone: cleanStr(draft.phone) || grp.supplierPhone || '',
        email: cleanStr(draft.email) || grp.supplierEmail || '',
        gstin: cleanStr(draft.gstin) || grp.supplierGstin || '',
        address: cleanStr(draft.address) || grp.supplierAddress || '',
      };

      if (existing) {
        const hasNewBlankFill =
          (info.contactPerson && !cleanStr(existing.contactPerson)) ||
          (info.phone && !cleanStr(existing.phone)) ||
          (info.email && !cleanStr(existing.email)) ||
          (info.gstin && !cleanStr(existing.gstin)) ||
          (info.address && !cleanStr(existing.address));
        const hasUserEdits = Object.keys(draft).length > 0;
        if (hasNewBlankFill || hasUserEdits) {
          const payload = clampVendorPayload(info, existing);
          const res = await api.put(`/api/v1/purchasing/vendors/${existing.id}`, payload);
          const saved = res.data?.data;
          if (saved?.id) {
            updatedList = updatedList.map((v) => (String(v.id) === String(saved.id) ? saved : v));
            changed = true;
          }
        }
        resolvedVendorMap[vKey] = String(existing.id);
      } else if (info.name) {
        const payload = { ...clampVendorPayload(info, null), orgId: activeOrg || null };
        const res = await api.post('/api/v1/purchasing/vendors', payload);
        const created = res.data?.data;
        if (created?.id) {
          updatedList.push(created);
          resolvedVendorMap[vKey] = String(created.id);
          changed = true;
        }
      }
    }

    if (changed) {
      const refreshed = onVendorsCreated ? await onVendorsCreated() : updatedList;
      setLocalVendors(Array.isArray(refreshed) ? refreshed : updatedList);
    }
    return resolvedVendorMap;
  };

  const ensureUomsExist = async (targetLines) => {
    const missingMap = new Map();
    for (const l of targetLines) {
      if (l.productId && l.productId !== '__NEW__') continue;
      const rawUnit = cleanStr(l.unitOfMeasure);
      if (!rawUnit) continue;
      const check = resolveBillUom(rawUnit, uoms);
      if (!check.matched) {
        const key = rawUnit.toUpperCase();
        if (!missingMap.has(key)) missingMap.set(key, { name: rawUnit, qtys: [] });
        missingMap.get(key).qtys.push(l.quantity);
      }
    }
    if (missingMap.size === 0 || !canProvisionCatalog) return uoms;

    let currentUoms = [...uoms];
    for (const entry of missingMap.values()) {
      const precision = inferUomPrecision(entry.qtys);
      setProgressText(`Creating unit "${entry.name}" (decimal places: ${precision})...`);
      try {
        const res = await api.post('/api/v1/products/uoms', {
          name: entry.name.slice(0, 50),
          shortName: entry.name.slice(0, 20),
          uomPrecision: precision,
          isActive: true,
        });
        if (res.data?.success && res.data.data?.id) {
          currentUoms.push(res.data.data);
        }
      } catch {
        // Non-blocking: bulk product create can still fall back to { name, shortName }
      }
    }
    setUoms(currentUoms);
    return currentUoms;
  };

  const handleCreateMissingSuppliers = async () => {
    if (missingSuppliers.length === 0) return;
    setCreatingVendors(true);
    setError(null);
    try {
      const activeOrg = orgId || (typeof window !== 'undefined' ? localStorage.getItem('pos_org_id') : null);
      const created = [];
      for (const s of missingSuppliers) {
        const payload = {
          ...clampVendorPayload({
            name: s.supplierName,
            contactPerson: s.supplierContactPerson,
            phone: s.supplierPhone,
            email: s.supplierEmail,
            gstin: s.supplierGstin,
            address: s.supplierAddress,
          }, null),
          orgId: activeOrg || null,
        };
        const res = await api.post('/api/v1/purchasing/vendors', payload);
        if (res.data?.success && res.data.data?.id) {
          created.push(res.data.data);
        }
      }
      const updatedVendors = onVendorsCreated
        ? await onVendorsCreated()
        : [...localVendors, ...created];
      setLocalVendors(Array.isArray(updatedVendors) ? updatedVendors : [...localVendors, ...created]);
      toast(`Created ${created.length} missing supplier(s)!`, 'success');
    } catch (err) {
      notify(safeErrorMsg(err, 'Failed to create missing suppliers.'));
    } finally {
      setCreatingVendors(false);
    }
  };

  const updateLineAt = (rowNumber, updater) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.rowNumber !== rowNumber) return l;
        return typeof updater === 'function' ? updater(l) : { ...l, ...updater };
      })
    );
  };

  const handleBindProduct = (rowNumber, selectedId) => {
    if (selectedId === '__NEW__') {
      updateLineAt(rowNumber, {
        productId: '__NEW__',
        matchedProductName: '',
        matchedTaxCode: '',
        matchConfidence: 'NEW',
        isIngredient: defaultIsIngredient,
      });
      return;
    }
    const found = products.find((p) => String(p.id) === String(selectedId));
    if (!found) return;
    updateLineAt(rowNumber, (line) =>
      recalculateImportedLine(
        {
          ...line,
          productId: String(found.id),
          productName: line.productName,
          matchedProductName: found.name,
          matchedTaxCode: found.taxCode || '',
          matchConfidence: 'MANUAL',
          isIngredient: isIngredientProduct(found),
        },
        'hsnCode',
        line.hsnCode || found.taxCode || '',
        currencyDecimals
      )
    );
  };

  const handleMarkupChange = (rawVal) => {
    const nextPct = Math.max(0, toNum(rawVal, 0));
    setMarkupPct(nextPct);
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== '__NEW__' || l.isIngredient) return l;
        // Only calculate selling price when user explicitly sets Markup % > 0 or uploaded file provided one.
        if (nextPct === 0) {
          return l.hasSellingPrice ? l : { ...l, sellingPrice: '' };
        }
        const base = toNum(l.rateIncl, 0) > 0
          ? toNum(l.rateIncl, 0)
          : roundDp(toNum(l.unitPrice, 0) * (1 + toNum(l.taxRate, 0) / 100), currencyDecimals);
        return { ...l, sellingPrice: roundDp(base * (1 + nextPct / 100), currencyDecimals) };
      })
    );
  };

  const ensureProductsProvisioned = async (targetLines, workingProducts, catalogUomsOverride = null) => {
    const existingList = workingProducts;
    const bulkSpec = buildBulkProductRequests(targetLines, {
      existingProducts: existingList,
      catalogUoms: catalogUomsOverride || uoms,
      markupPct: 0, // Selling Price cell already incorporates active markupPct when user sets one
    });

    const resolvedByKey = new Map();
    for (const p of existingList) {
      const k = normalizeKey(p?.name);
      if (k && !resolvedByKey.has(k)) resolvedByKey.set(k, p);
    }

    if (bulkSpec.payload.length > 0) {
      if (!canProvisionCatalog) {
        throw new Error(
          `${bulkSpec.payload.length} new product(s) need to be created in Catalog, which requires ADMIN or MANAGER permission. Map them to existing products or ask a Manager to import.`
        );
      }
      const CHUNK = 100;
      const allCreated = [];
      for (let i = 0; i < bulkSpec.payload.length; i += CHUNK) {
        const chunkPayload = bulkSpec.payload.slice(i, i + CHUNK);
        const chunkKeys = bulkSpec.keys.slice(i, i + CHUNK);
        setProgressText(`Provisioning catalog items ${i + 1}-${Math.min(i + CHUNK, bulkSpec.payload.length)} of ${bulkSpec.payload.length}...`);
        const res = await api.post('/api/v1/products/bulk', chunkPayload);
        if (!res.data?.success) {
          throw new Error(res.data?.message || 'Bulk catalog provisioning failed.');
        }
        const created = res.data.data || [];
        created.forEach((prod, idx) => {
          if (prod?.id) {
            allCreated.push(prod);
            if (chunkKeys[idx]) resolvedByKey.set(chunkKeys[idx], prod);
            const pk = normalizeKey(prod.name);
            if (pk) resolvedByKey.set(pk, prod);
          }
        });
      }
      if (onProductsCreated && allCreated.length > 0) {
        await onProductsCreated(allCreated);
      }
    }

    if (enrichBlankFields && canProvisionCatalog) {
      const candidateIds = new Map();
      for (const l of targetLines) {
        const pid = l.productId !== '__NEW__' ? l.productId : resolvedByKey.get(normalizeKey(l.productName))?.id;
        if (!pid || candidateIds.has(pid)) continue;
        const catalogProd = existingList.find((p) => String(p.id) === String(pid));
        if (!catalogProd) continue;
        const needsHsn = !cleanStr(catalogProd.taxCode) && cleanStr(l.hsnCode);
        const needsSku = !cleanStr(catalogProd.productCode) && cleanStr(l.productCode);
        const needsPurTax = (catalogProd.purchaseTaxRate === null || catalogProd.purchaseTaxRate === undefined) && toNum(l.taxRate, 0) > 0;
        if (needsHsn || needsSku || needsPurTax) {
          candidateIds.set(String(pid), l);
        }
      }

      if (candidateIds.size > 0) {
        setProgressText(`Updating missing HSN/SKU/tax on ${candidateIds.size} matched product(s)...`);
        for (const [pid, sampleLine] of candidateIds.entries()) {
          try {
            const detailRes = await api.get(`/api/v1/products/${pid}`);
            const d = detailRes.data?.data;
            if (!d || !d.category?.id) continue;
            const patchPayload = {
              id: d.id,
              name: d.name,
              description: d.description || '',
              imageUrl: d.imageUrl || '',
              barcode: d.barcode || '',
              productCode: cleanStr(d.productCode) || cleanStr(sampleLine.productCode) || '',
              taxCode: cleanStr(d.taxCode) || cleanStr(sampleLine.hsnCode) || '',
              kdsStation: d.kdsStation || '',
              productType: d.productType || 'GENERAL',
              isAvailable: d.isAvailable !== false,
              hiddenChannels: d.hiddenChannels || [],
              isDeliveryVisible: d.isDeliveryVisible !== false,
              isActive: d.isActive !== false,
              isVariant: Boolean(d.isVariant),
              isPackagedGood: d.isPackagedGood || Boolean(sampleLine.hsnCode),
              isIngredient: Boolean(d.isIngredient),
              isVariablePrice: Boolean(d.isVariablePrice),
              isClientWise: Boolean(d.isClientWise),
              orgId: d.isClientWise ? null : (d.orgId || null),
              price: Number(d.price || 0),
              costPrice: Number(d.costPrice || 0),
              mrp: Number(d.mrp || 0),
              taxRate: Number(d.taxRate ?? 0),
              purchaseTaxRate: d.purchaseTaxRate != null ? Number(d.purchaseTaxRate) : toNum(sampleLine.taxRate, 0),
              minStockLevel: Number(d.minStockLevel || 0),
              category: { id: d.category.id },
              uom: d.uom?.id ? { id: d.uom.id } : null,
              variantMappings: (d.variantMappings || []).filter((vm) => vm.variantGroup?.id).map((vm) => ({ ...vm, variantGroup: { id: vm.variantGroup.id } })),
              variantPricings: (d.variantPricings || []).filter((vp) => vp.variantOption?.id).map((vp) => ({ ...vp, variantOption: { id: vp.variantOption.id } })),
              upsells: (d.upsells || []).filter((u) => u.upsellProduct?.id).map((u) => ({ ...u, upsellProduct: { id: u.upsellProduct.id } })),
              recipeLines: (d.recipeLines || []).filter((r) => r.ingredientId).map((r) => ({
                id: r.id || null,
                ingredient: { id: r.ingredientId },
                variantOption: r.variantOptionId ? { id: r.variantOptionId } : null,
                quantity: parseFloat(r.quantity) || 1,
                isActive: r.isActive !== false,
              })),
            };
            await api.put(`/api/v1/products/${pid}`, patchPayload);
          } catch {
            // Non-blocking: duplicate SKU or product constraints never abort PO import
          }
        }
      }
    }

    return targetLines.map((line) => {
      if (line.productId && line.productId !== '__NEW__') return line;
      const found = resolvedByKey.get(normalizeKey(line.productName));
      return found ? { ...line, productId: String(found.id), matchedProductName: found.name } : line;
    });
  };

  const toPoOrderLines = (resolvedLines) =>
    resolvedLines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      productCode: l.productCode || '',
      categoryName: l.category || '',
      isIngredient: Boolean(l.isIngredient),
      quantity: toNum(l.quantity, 1),
      unitPrice: roundDp(toNum(l.unitPrice, 0), 4),
      unitOfMeasure: l.unitOfMeasure || 'PCS',
      taxRate: roundDp(toNum(l.taxRate, 0), 2),
      taxAmount: roundDp(toNum(l.taxAmount, 0), currencyDecimals),
      discountAmount: roundDp(toNum(l.discountAmount, 0), currencyDecimals),
      lineTotal: roundDp(toNum(l.lineTotal, 0), currencyDecimals),
      description: l.notes || undefined,
    }));

  const handleLoadGroupIntoForm = async (group) => {
    if (!group || !group.lines?.length) return;
    if (!selectedWarehouseId) {
      notify('Please select a Receiving Warehouse first.');
      return;
    }

    setStep('importing');
    setProgressText('Saving supplier, units & preparing Purchase Order...');
    setError(null);
    try {
      const vendorMap = await syncVendorRecords([group]);
      const latestUoms = await ensureUomsExist(group.lines);
      const resolved = await ensureProductsProvisioned(group.lines, products, latestUoms);
      const unresolved = resolved.find((l) => !l.productId || l.productId === '__NEW__');
      if (unresolved) {
        throw new Error(`Could not resolve product for "${unresolved.productName}".`);
      }

      const vKey = group.vendorKey || normalizeVendorKey(group.supplierName) || 'no_supplier';
      const resolvedVendorId = vendorMap[vKey] || group.vendorId || '';

      const poDateStr = group.invoiceDate
        ? toLocalInputValue(group.invoiceDate)
        : (timezone ? getLocalISOString(timezone) : toLocalInputValue(new Date()));

      onApplyToPo?.({
        vendorId: resolvedVendorId,
        warehouseId: selectedWarehouseId,
        orderDate: poDateStr,
        reference: group.invoiceNo || '',
        description: group.description || '',
        lines: toPoOrderLines(resolved),
        subtotal: group.totalAmount,
        totalDiscountAmount: group.totalDiscountAmount,
        taxTotal: group.totalTaxAmount,
        billRoundOff: group.billRoundOff || 0,
        grandTotal: group.grandTotal,
      });

      toast(`Loaded ${resolved.length} items into Purchase Order!`, 'success');
      resetModalState();
      onClose();
    } catch (err) {
      setError(safeErrorMsg(err, 'Failed to load items into Purchase Order.'));
      setStep('review');
    }
  };

  const handleBatchSubmit = async () => {
    const groupsToImport = poGroups.filter((g) => selectedGroupKeys.has(g.groupKey) && g.lines.length > 0);
    if (groupsToImport.length === 0) {
      notify('Select at least one invoice group with checked items to import.');
      return;
    }
    if (!selectedWarehouseId) {
      notify('Please select a Receiving Warehouse.');
      return;
    }

    const unnamedVendorGroup = groupsToImport.find((g) => {
      const vKey = g.vendorKey || normalizeVendorKey(g.supplierName) || 'no_supplier';
      return !g.vendorId && !cleanStr(vendorDrafts[vKey]?.name) && !cleanStr(g.supplierName);
    });
    if (unnamedVendorGroup) {
      notify('Please select or enter a Supplier Name before creating Purchase Orders.');
      return;
    }

    if (targetOrderStatus === 'COMPLETED' && !paymentMethod) {
      notify('Select a Payment Method to Complete & Receive stock.');
      return;
    }

    const flatLines = groupsToImport.flatMap((g) => g.lines);
    setStep('importing');
    setError(null);

    try {
      setProgressText('Saving supplier details & missing units...');
      const vendorMap = await syncVendorRecords(groupsToImport);
      const latestUoms = await ensureUomsExist(flatLines);
      const resolvedFlat = await ensureProductsProvisioned(flatLines, products, latestUoms);
      const byRowNum = new Map(resolvedFlat.map((l) => [l.rowNumber, l]));

      const results = [];
      const activeOrg = orgId || (typeof window !== 'undefined' ? localStorage.getItem('pos_org_id') : null);

      for (let idx = 0; idx < groupsToImport.length; idx++) {
        const grp = groupsToImport[idx];
        const vKey = grp.vendorKey || normalizeVendorKey(grp.supplierName) || 'no_supplier';
        const resolvedVendorId = vendorMap[vKey] || grp.vendorId || '';
        const grpLines = grp.lines.map((l) => byRowNum.get(l.rowNumber) || l);
        setProgressText(`Creating PO ${idx + 1} of ${groupsToImport.length}: ${grp.supplierName || 'Vendor'}${grp.invoiceNo ? ` (${grp.invoiceNo})` : ''}...`);

        if (!resolvedVendorId) {
          results.push({
            groupKey: grp.groupKey,
            supplierName: grp.supplierName || '—',
            invoiceNo: grp.invoiceNo || '—',
            itemCount: grpLines.length,
            grandTotal: grp.grandTotal,
            status: 'FAILED',
            orderNo: '—',
            message: 'Missing supplier — please map or enter supplier name',
          });
          continue;
        }

        const unresolved = grpLines.find((l) => !l.productId || l.productId === '__NEW__');
        if (unresolved) {
          results.push({
            groupKey: grp.groupKey,
            supplierName: grp.supplierName || '—',
            invoiceNo: grp.invoiceNo || '—',
            itemCount: grpLines.length,
            grandTotal: grp.grandTotal,
            status: 'FAILED',
            orderNo: '—',
            message: `Missing product ID for "${unresolved.productName}"`,
          });
          continue;
        }

        const localDateStr = grp.invoiceDate
          ? toLocalInputValue(grp.invoiceDate)
          : (timezone ? getLocalISOString(timezone) : toLocalInputValue(new Date()));
        const isoDate = businessTimeToUtc(localDateStr, timezone) || new Date().toISOString();
        const isCompleted = targetOrderStatus === 'COMPLETED';
        const idempotencyKey = `xlsx-${uploadSessionId}-${normalizeKey(grp.groupKey).slice(0, 20)}-${grpLines.length}`;

        const payload = {
          orderType: 'PURCHASE',
          orgId: activeOrg || null,
          orderStatus: targetOrderStatus,
          isReceived: isCompleted,
          paymentStatus: isCompleted && paymentMethod !== 'CREDIT' ? 'PAID' : 'PENDING',
          paymentMethod: isCompleted ? paymentMethod : (paymentMethod || null),
          vendorId: resolvedVendorId,
          warehouseId: selectedWarehouseId,
          orderDate: isoDate,
          expectedDate: isoDate,
          reference: grp.invoiceNo || null,
          description: grp.description || null,
          totalAmount: grp.totalAmount,
          totalDiscountAmount: grp.totalDiscountAmount,
          totalTaxAmount: grp.totalTaxAmount,
          billRoundOff: grp.billRoundOff || 0,
          grandTotal: grp.grandTotal,
          sourceLocalRef: idempotencyKey,
          lines: toPoOrderLines(grpLines),
        };

        try {
          const res = await api.post('/api/v1/purchase/orders', payload, {
            headers: { 'Idempotency-Key': idempotencyKey },
          });
          const createdOrder = res.data?.data;
          results.push({
            groupKey: grp.groupKey,
            supplierName: grp.supplierName || '—',
            invoiceNo: grp.invoiceNo || '—',
            itemCount: grpLines.length,
            grandTotal: createdOrder?.grandTotal ?? grp.grandTotal,
            status: 'CREATED',
            orderNo: createdOrder?.orderNo || 'Saved',
            message: isCompleted ? 'Received & Stock Updated' : 'Saved as Editable Draft',
          });
        } catch (err) {
          results.push({
            groupKey: grp.groupKey,
            supplierName: grp.supplierName || '—',
            invoiceNo: grp.invoiceNo || '—',
            itemCount: grpLines.length,
            grandTotal: grp.grandTotal,
            status: 'FAILED',
            orderNo: '—',
            message: safeErrorMsg(err, 'Failed to create Purchase Order'),
          });
        }
      }

      setImportResults(results);
      setStep('done');

      const createdCount = results.filter((r) => r.status === 'CREATED').length;
      if (createdCount > 0) {
        toast(`Imported ${createdCount} Purchase Order(s) successfully!`, 'success');
      }
      if (onBatchCompleted) {
        await onBatchCompleted({ createdCount, results });
      }
    } catch (err) {
      setError(safeErrorMsg(err, 'Batch import aborted before creating Purchase Orders.'));
      setStep('review');
    }
  };

  const handleDownloadResultReport = () => {
    const hdr = ['Supplier', 'Invoice No.', 'Items', 'Grand Total', 'Status', 'PO No.', 'Message'];
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [
      hdr.join(','),
      ...importResults.map((r) =>
        [r.supplierName, r.invoiceNo, r.itemCount, r.grandTotal, r.status, r.orderNo, r.message].map(escape).join(',')
      ),
    ].join('\r\n');
    triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'purchase_import_report.csv');
  };

  if (!isOpen) return null;

  return (
    <div className="po-excel-overlay" onClick={(e) => { if (e.target === e.currentTarget) handleCloseModal(); }}>
      <div className="po-excel-modal">
        <div className="modal-header">
          <div className="header-left">
            <span className="badge-excel"><FaFileExcel /> Excel / CSV</span>
            <div>
              <h2>Import Purchase Orders & Products</h2>
              <p>Multi-invoice spreadsheet ingestion • Auto SKU, HSN, Discount & GST reconciliation</p>
            </div>
          </div>
          <button type="button" className="close-btn" onClick={handleCloseModal} disabled={step === 'importing'} title="Close">
            <FaTimes />
          </button>
        </div>

        <div className="modal-body">
          {error && (
            <div className="alert-error">
              <FaExclamationTriangle /> <span>{error}</span>
            </div>
          )}

          {step === 'upload' && (
            <div className="upload-view">
              <div
                className="dropzone"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer?.files?.[0];
                  if (f) handleFileUpload(f);
                }}
              >
                <FaUpload className="drop-icon" />
                <h3>Drop Purchase Excel or CSV here, or Click to Browse</h3>
                <p>Supports multi-supplier invoices (.xlsx, .xls, .csv) with HSN, GST %, Excl/Incl rates & discounts</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.tsv,.ods"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="template-bar">
                <span>Need the standard format?</span>
                <button
                  type="button"
                  className="btn-template"
                  onClick={() => triggerBlobDownload(
                    new Blob([buildPurchaseTemplateWorkbook()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
                    'purchase_import_template.xlsx'
                  )}
                >
                  <FaDownload /> Sample Excel (.xlsx)
                </button>
                <button
                  type="button"
                  className="btn-template"
                  onClick={() => triggerBlobDownload(
                    new Blob([buildPurchaseTemplateCsv()], { type: 'text/csv;charset=utf-8;' }),
                    'purchase_import_template.csv'
                  )}
                >
                  <FaFileCsv /> Sample CSV (.csv)
                </button>
              </div>
            </div>
          )}

          {step === 'review' && (
            <div className="review-view">
              {/* Top Controls & Mapping */}
              <div className="toolbar-card">
                <div className="toolbar-row">
                  <div className="file-pill">
                    <FaFileExcel /> <strong>{fileName}</strong>
                    <button type="button" className="link-btn" onClick={resetModalState}>Change file</button>
                  </div>
                  {sheetNames.length > 1 && (
                    <select
                      className="ctrl-select"
                      value={selectedSheet}
                      onChange={(e) => {
                        setSelectedSheet(e.target.value);
                        applySheetParse(workbook, e.target.value);
                      }}
                    >
                      {sheetNames.map((s) => <option key={s} value={s}>Sheet: {s}</option>)}
                    </select>
                  )}
                  <select
                    className="ctrl-select"
                    value={groupingMode}
                    onChange={(e) => setGroupingMode(e.target.value)}
                    title="Choose how lines are grouped into Purchase Orders"
                  >
                    <option value="BY_INVOICE">Group by Supplier & Invoice ({poGroups.length} PO)</option>
                    <option value="SINGLE_PO">Combine All into 1 PO</option>
                  </select>
                  <button
                    type="button"
                    className={`ctrl-btn ${showMapper ? 'active' : ''}`}
                    onClick={() => setShowMapper((v) => !v)}
                  >
                    <FaSlidersH /> {showMapper ? 'Hide Column Mapper' : 'Map Columns'}
                  </button>
                </div>

                {showMapper && (
                  <div className="mapper-grid">
                    {PURCHASE_FIELD_DEFS.map((f) => (
                      <div key={f.key} className="mapper-item">
                        <label>{f.label}{f.required ? ' *' : ''}</label>
                        <select value={mapping[f.key] || ''} onChange={(e) => handleRemapField(f.key, e.target.value)}>
                          <option value="">— Ignore —</option>
                          {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                        </select>
                      </div>
                    ))}
                    <div className="mapper-item">
                      <label>Single Rate Column Meaning</label>
                      <select value={rateAssumption} onChange={(e) => handleRateAssumptionChange(e.target.value)}>
                        <option value="EXCLUSIVE">Tax-Exclusive (Base Rate)</option>
                        <option value="INCLUSIVE">Tax-Inclusive (MRP / Total Rate)</option>
                      </select>
                    </div>
                  </div>
                )}

                <div className="toolbar-row secondary">
                  <div className="ctrl-inline">
                    <FaStore className="muted-ic" />
                    <label>Warehouse *</label>
                    <select className="ctrl-select" value={selectedWarehouseId} onChange={(e) => setSelectedWarehouseId(e.target.value)}>
                      <option value="">Choose warehouse...</option>
                      {warehouses.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
                    </select>
                  </div>
                  <div className="ctrl-inline">
                    <FaBoxes className="muted-ic" />
                    <label>New Items Type</label>
                    <select
                      className="ctrl-select"
                      value={defaultIsIngredient ? 'INGREDIENT' : 'PACKAGED'}
                      onChange={(e) => handleDefaultItemTypeChange(e.target.value === 'INGREDIENT')}
                    >
                      <option value="PACKAGED">Retail / Packaged Goods (no auto sell price)</option>
                      <option value="INGREDIENT">Raw Material / Ingredient</option>
                    </select>
                  </div>
                  <div className="ctrl-inline" title="Optional markup % added on top of Cost + Tax when creating new Retail items. Leave 0 to keep Selling Price blank.">
                    <label htmlFor="xl-markup-pct">Optional Markup %</label>
                    <input
                      id="xl-markup-pct"
                      type="number"
                      className="ctrl-num"
                      min="0"
                      max="500"
                      value={markupPct}
                      onChange={(e) => handleMarkupChange(e.target.value)}
                    />
                  </div>
                  <label className="checkbox-opt" title="Safely fills only blank HSN, Part No., or Purchase Tax Rate on matched existing catalog items">
                    <input
                      type="checkbox"
                      checked={enrichBlankFields}
                      onChange={(e) => setEnrichBlankFields(e.target.checked)}
                    />
                    <span>Fill blank HSN / SKU / Purchase Tax on matched products</span>
                  </label>
                </div>
              </div>

              {/* KPI Banner */}
              <div className="kpi-strip">
                <div className="kpi-pill"><span>PO Groups</span><strong>{summaryStats.groupCount}/{summaryStats.totalGroups}</strong></div>
                <div className="kpi-pill"><span>Lines</span><strong>{summaryStats.lineCount}</strong></div>
                <div className="kpi-pill info"><span>New Catalog SKUs</span><strong>+{summaryStats.newProductCount}</strong></div>
                {summaryStats.zeroCostCount > 0 && (
                  <div className="kpi-pill warn"><span>Zero Cost Rows</span><strong>{summaryStats.zeroCostCount}</strong></div>
                )}
                {summaryStats.missingHsnCount > 0 && (
                  <div className="kpi-pill warn"><span>Blank HSN</span><strong>{summaryStats.missingHsnCount}</strong></div>
                )}
                {summaryStats.mathMismatchCount > 0 && (
                  <div className="kpi-pill warn"><span>Math Check</span><strong>{summaryStats.mathMismatchCount}</strong></div>
                )}
                <div className="kpi-pill grand"><span>Batch Total</span><strong>{currencySymbol}{summaryStats.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</strong></div>
              </div>

              {!canProvisionCatalog && summaryStats.newProductCount > 0 && (
                <div className="alert-warn">
                  <FaExclamationTriangle />
                  <span>{summaryStats.newProductCount} unmatched item(s) require ADMIN or MANAGER role to auto-create in Catalog. Map them to existing products below or ask a Manager to run this import.</span>
                </div>
              )}

              {/* Suppliers Resolution Panel (always accessible, pre-filled & editable) */}
              <div className="vendors-card">
                <div className="vendors-head">
                  <strong>Supplier / Vendor Details {uniqueSuppliers.length > 0 ? `(${uniqueSuppliers.length})` : ''}</strong>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {uniqueSuppliers.length === 0 && (
                      <button
                        type="button"
                        className="btn-template"
                        onClick={() => setExpandedVendorKey(expandedVendorKey === 'no_supplier' ? '' : 'no_supplier')}
                      >
                        <FaUserPlus /> <span>{expandedVendorKey === 'no_supplier' ? 'Hide Supplier Form' : 'Add / Edit Supplier'}</span>
                      </button>
                    )}
                    {missingSuppliers.length > 0 && (
                      <button
                        type="button"
                        className="btn-create-vendors"
                        onClick={handleCreateMissingSuppliers}
                        disabled={creatingVendors}
                      >
                        {creatingVendors ? <FaSpinner className="spin" /> : <FaUserPlus />}
                        <span>Save {missingSuppliers.length} New Supplier(s)</span>
                      </button>
                    )}
                  </div>
                </div>
                {uniqueSuppliers.length > 0 && (
                  <div className="vendors-list">
                    {uniqueSuppliers.map((s) => {
                      const isExp = expandedVendorKey === s.vendorKey;
                      return (
                        <div key={s.vendorKey} className={`vendor-block ${s.vendorId ? 'ok' : 'missing'}`}>
                          <div className="vendor-chip-row">
                            <span className="v-name">{s.supplierName || 'Unnamed Supplier'}</span>
                            <span className={s.vendorId ? 'tag-ok' : 'tag-warn'}>
                              {s.vendorId ? 'Matched — blank/edited fields save on confirm' : 'New — saves on confirm'}
                            </span>
                            <select
                              aria-label={`Map supplier ${s.supplierName}`}
                              value={s.vendorId}
                              onChange={(e) => setVendorOverrides((prev) => ({ ...prev, [s.vendorKey]: e.target.value }))}
                            >
                              <option value="">— Create New or Pick Existing —</option>
                              {activeVendorOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn-ing-toggle"
                              onClick={() => setExpandedVendorKey(isExp ? '' : s.vendorKey)}
                            >
                              {isExp ? <><FaChevronUp /> Hide Details</> : <><FaChevronDown /> Edit Details</>}
                            </button>
                          </div>
                          {isExp && (
                            <div className="vendor-edit-grid">
                              <div className="v-field">
                                <label>Company Name *</label>
                                <input value={vendorDrafts[s.vendorKey]?.name ?? s.supplierName} onChange={(e) => updateVendorDraft(s.vendorKey, 'name', e.target.value)} maxLength={200} placeholder="Supplier company name" />
                              </div>
                              <div className="v-field">
                                <label>Contact Person</label>
                                <input value={vendorDrafts[s.vendorKey]?.contactPerson ?? s.supplierContactPerson} onChange={(e) => updateVendorDraft(s.vendorKey, 'contactPerson', e.target.value)} maxLength={150} placeholder="Contact person" />
                              </div>
                              <div className="v-field">
                                <label>Phone</label>
                                <input value={vendorDrafts[s.vendorKey]?.phone ?? s.supplierPhone} onChange={(e) => updateVendorDraft(s.vendorKey, 'phone', e.target.value)} maxLength={50} placeholder="Phone number" />
                              </div>
                              <div className="v-field">
                                <label>Email</label>
                                <input type="email" value={vendorDrafts[s.vendorKey]?.email ?? s.supplierEmail} onChange={(e) => updateVendorDraft(s.vendorKey, 'email', e.target.value)} maxLength={255} placeholder="vendor@company.com" />
                              </div>
                              <div className="v-field">
                                <label>GSTIN / Tax ID</label>
                                <input value={vendorDrafts[s.vendorKey]?.gstin ?? s.supplierGstin} onChange={(e) => updateVendorDraft(s.vendorKey, 'gstin', e.target.value)} maxLength={50} placeholder="GSTIN" />
                              </div>
                              <div className="v-field v-span-2">
                                <label>Address</label>
                                <input value={vendorDrafts[s.vendorKey]?.address ?? s.supplierAddress} onChange={(e) => updateVendorDraft(s.vendorKey, 'address', e.target.value)} placeholder="Full address" />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {uniqueSuppliers.length === 0 && expandedVendorKey === 'no_supplier' && (
                  <div className="vendor-edit-grid">
                    <div className="v-field">
                      <label>Company Name *</label>
                      <input value={vendorDrafts.no_supplier?.name ?? ''} onChange={(e) => updateVendorDraft('no_supplier', 'name', e.target.value)} maxLength={200} placeholder="Supplier company name" />
                    </div>
                    <div className="v-field">
                      <label>Contact Person</label>
                      <input value={vendorDrafts.no_supplier?.contactPerson ?? ''} onChange={(e) => updateVendorDraft('no_supplier', 'contactPerson', e.target.value)} maxLength={150} placeholder="Contact person" />
                    </div>
                    <div className="v-field">
                      <label>Phone</label>
                      <input value={vendorDrafts.no_supplier?.phone ?? ''} onChange={(e) => updateVendorDraft('no_supplier', 'phone', e.target.value)} maxLength={50} placeholder="Phone number" />
                    </div>
                    <div className="v-field">
                      <label>Email</label>
                      <input type="email" value={vendorDrafts.no_supplier?.email ?? ''} onChange={(e) => updateVendorDraft('no_supplier', 'email', e.target.value)} maxLength={255} placeholder="vendor@company.com" />
                    </div>
                    <div className="v-field">
                      <label>GSTIN / Tax ID</label>
                      <input value={vendorDrafts.no_supplier?.gstin ?? ''} onChange={(e) => updateVendorDraft('no_supplier', 'gstin', e.target.value)} maxLength={50} placeholder="GSTIN" />
                    </div>
                    <div className="v-field v-span-2">
                      <label>Address</label>
                      <input value={vendorDrafts.no_supplier?.address ?? ''} onChange={(e) => updateVendorDraft('no_supplier', 'address', e.target.value)} placeholder="Full address" />
                    </div>
                  </div>
                )}
              </div>

              {/* Invoice Group Selector Cards */}
              <div className="groups-bar">
                {poGroups.length > 1 && (
                  <div
                    className={`group-tab all-tab ${focusedGroup?.groupKey === '__ALL__' ? 'active' : ''}`}
                    onClick={() => setActiveGroupKey('__ALL__')}
                  >
                    <div className="gt-top">
                      <input
                        type="checkbox"
                        checked={poGroups.every((g) => selectedGroupKeys.has(g.groupKey))}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          setSelectedGroupKeys(e.target.checked ? new Set(poGroups.map((g) => g.groupKey)) : new Set());
                        }}
                      />
                      <strong>All Items ({lines.length})</strong>
                    </div>
                    <div className="gt-meta">
                      <span>{poGroups.length} Invoices</span>
                      <span>{currencySymbol}{summaryStats.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</span>
                    </div>
                    <div className="gt-tags">
                      <span className="tag-ok">Full View</span>
                    </div>
                  </div>
                )}
                {poGroups.map((g) => {
                  const isChecked = selectedGroupKeys.has(g.groupKey);
                  const isActive = focusedGroup?.groupKey === g.groupKey;
                  return (
                    <div
                      key={g.groupKey}
                      className={`group-tab ${isActive ? 'active' : ''} ${!isChecked ? 'muted' : ''}`}
                      onClick={() => setActiveGroupKey(g.groupKey)}
                    >
                      <div className="gt-top">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            setSelectedGroupKeys((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(g.groupKey);
                              else next.delete(g.groupKey);
                              return next;
                            });
                          }}
                        />
                        <strong>{g.supplierName || 'No Supplier'}</strong>
                      </div>
                      <div className="gt-meta">
                        <span>{g.invoiceNo || 'No Invoice #'}</span>
                        <span>{g.lines.length} items</span>
                        <span>{currencySymbol}{g.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</span>
                      </div>
                      <div className="gt-tags">
                        {!g.vendorId && <span className="tag-err">Missing Supplier</span>}
                        {g.alreadyReceivedOrderNo && <span className="tag-err">Dup: {g.alreadyReceivedOrderNo}</span>}
                        {g.zeroCostCount > 0 && <span className="tag-warn">{g.zeroCostCount} Zero Cost</span>}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Focused Group Line Table */}
              {focusedGroup && (
                <div className="lines-card">
                  <div className="lines-head">
                    <div>
                      <strong>{focusedGroup.supplierName || 'Unspecified Supplier'}</strong>
                      {focusedGroup.invoiceNo && <span className="inv-badge">Invoice: {focusedGroup.invoiceNo}</span>}
                      {focusedGroup.description && <div className="group-notes">{focusedGroup.description}</div>}
                    </div>
                    <div className="lines-head-right">
                      <span className="grp-summary">
                        Sub: {currencySymbol}{focusedGroup.totalAmount.toFixed(currencyDecimals)}
                        {focusedGroup.totalDiscountAmount > 0 ? ` • Disc: -${currencySymbol}${focusedGroup.totalDiscountAmount.toFixed(currencyDecimals)}` : ''}
                        {` • Tax: ${currencySymbol}${focusedGroup.totalTaxAmount.toFixed(currencyDecimals)}`}
                        {` • Net: ${currencySymbol}${focusedGroup.grandTotal.toFixed(currencyDecimals)}`}
                      </span>
                      {onApplyToPo && focusedGroup.groupKey !== '__ALL__' && (
                        <button type="button" className="btn-load-one" onClick={() => handleLoadGroupIntoForm(focusedGroup)}>
                          <FaArrowRight /> Load This PO in Form
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Desktop Table — matches manual PurchaseForm Order Items layout */}
                  <div className="desktop-lines-wrap">
                    <table className="po-mirror-table">
                      <thead>
                        <tr>
                          <th className="tc-num">#</th>
                          <th>Product</th>
                          <th className="tc-qty">Quantity</th>
                          <th className="tc-price">Unit Price</th>
                          <th className="tc-tax">Tax %</th>
                          <th className="tc-total">Line Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(focusedGroup.allLines || focusedGroup.lines).map((line) => {
                          const isExpanded = expandedRows.has(line.rowNumber);
                          const uomInfo = resolveBillUom(line.unitOfMeasure, uoms);
                          const uomPrec = uomInfo.matched ? (uomInfo.uom?.uomPrecision ?? 0) : inferUomPrecision([line.quantity]);
                          const stepQty = (delta) => {
                            const next = Math.max(0.0001, roundDp(toNum(line.quantity, 0) + delta, uomPrec || 4));
                            updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'quantity', next, currencyDecimals));
                          };
                          return (
                            <tr key={line.rowNumber} className={`${line.warnings?.length ? 'has-warn' : ''} ${!line.selected ? 'row-unchecked' : ''}`}>
                              <td className="tc-num">
                                <label className="row-chk" aria-label={`Include row ${line.rowNumber}`}>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(line.selected)}
                                    onChange={(e) => updateLineAt(line.rowNumber, { selected: e.target.checked })}
                                  />
                                  <span>{line.rowNumber}</span>
                                </label>
                              </td>
                              <td className="tc-prod">
                                <input
                                  className="inp-text"
                                  aria-label={`Product name row ${line.rowNumber}`}
                                  value={line.productName}
                                  onChange={(e) => updateLineAt(line.rowNumber, { productName: e.target.value })}
                                />
                                <div className="prod-meta-row">
                                  <select
                                    className={`sel-match ${line.productId === '__NEW__' ? 'is-new' : 'is-matched'}`}
                                    aria-label={`Catalog mapping row ${line.rowNumber}`}
                                    value={line.productId}
                                    onChange={(e) => handleBindProduct(line.rowNumber, e.target.value)}
                                  >
                                    {productSelectOptions.map((opt) => (
                                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                  </select>
                                  {line.productId === '__NEW__' && (
                                    <button
                                      type="button"
                                      className="btn-ing-toggle"
                                      onClick={() => updateLineAt(line.rowNumber, {
                                        isIngredient: !line.isIngredient,
                                        sellingPrice: !line.isIngredient ? '' : line.sellingPrice,
                                      })}
                                      title="Switch between Retail product and Raw ingredient"
                                    >
                                      {line.isIngredient ? 'Raw' : 'Retail'}
                                    </button>
                                  )}
                                  <span className="meta-pill">{line.unitOfMeasure || 'PCS'}</span>
                                  {line.productId === '__NEW__' && !uomInfo.matched && cleanStr(line.unitOfMeasure) && canProvisionCatalog && (
                                    <span className="tag-info">Will create unit (dec: {uomPrec})</span>
                                  )}
                                  {focusedGroup.groupKey === '__ALL__' && line.supplierName && (
                                    <span className="meta-pill sup">{line.supplierName}{line.invoiceNo ? ` • ${line.invoiceNo}` : ''}</span>
                                  )}
                                  <button type="button" className="btn-more" onClick={() => toggleRowDetails(line.rowNumber)}>
                                    {isExpanded ? <><FaChevronUp /> Less</> : <><FaChevronDown /> More details</>}
                                  </button>
                                </div>
                                {line.warnings?.length > 0 && (
                                  <div className="warn-row">
                                    {line.warnings.includes('ZERO_COST') && <span className="tag-warn">Unit price is 0 — please check</span>}
                                    {line.warnings.includes('MISSING_HSN') && <span className="tag-warn">HSN blank</span>}
                                    {line.warnings.includes('MATH_MISMATCH') && <span className="tag-err">Difference vs file: {currencySymbol}{toNum(line.mathDelta).toFixed(currencyDecimals)}</span>}
                                    {line.warnings.includes('INVALID_QTY') && <span className="tag-err">Quantity must be above 0</span>}
                                  </div>
                                )}
                                {isExpanded && (
                                  <div className="extra-fields-grid">
                                    <div className="ef-item">
                                      <label>Unit (UOM)</label>
                                      <input value={line.unitOfMeasure} maxLength={20} onChange={(e) => updateLineAt(line.rowNumber, { unitOfMeasure: e.target.value })} />
                                    </div>
                                    <div className="ef-item">
                                      <label>Discount %</label>
                                      <input type="number" min="0" max="100" step="0.01" value={line.discountPct} onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'discountPct', e.target.value, currencyDecimals))} />
                                    </div>
                                    <div className="ef-item">
                                      <label>SKU / Part No.</label>
                                      <input value={line.productCode} placeholder="Optional" onChange={(e) => updateLineAt(line.rowNumber, { productCode: e.target.value })} />
                                    </div>
                                    <div className="ef-item">
                                      <label>HSN / SAC</label>
                                      <input value={line.hsnCode} placeholder="Optional" onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'hsnCode', e.target.value, currencyDecimals))} />
                                    </div>
                                    <div className="ef-item">
                                      <label>Category</label>
                                      <input value={line.category} onChange={(e) => updateLineAt(line.rowNumber, { category: e.target.value })} />
                                    </div>
                                    {line.productId === '__NEW__' && !line.isIngredient && (
                                      <div className="ef-item">
                                        <label>Selling Price (Optional)</label>
                                        <input type="number" min="0" step="0.01" placeholder="Leave blank" value={line.sellingPrice} onChange={(e) => updateLineAt(line.rowNumber, { sellingPrice: e.target.value, hasSellingPrice: e.target.value !== '' })} />
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="tc-qty">
                                <div className="qty-ctrl">
                                  <button type="button" className="qty-btn" aria-label="Decrease quantity" onClick={() => stepQty(-1)}><FaMinus /></button>
                                  <input
                                    type="number"
                                    className="qty-inp"
                                    aria-label={`Quantity row ${line.rowNumber}`}
                                    min="0.0001"
                                    step="any"
                                    value={line.quantity}
                                    onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'quantity', e.target.value, currencyDecimals))}
                                  />
                                  <button type="button" className="qty-btn" aria-label="Increase quantity" onClick={() => stepQty(1)}><FaPlus /></button>
                                </div>
                              </td>
                              <td className="tc-price">
                                <div className="price-wrap">
                                  <span className="currency-prefix">{currencySymbol || '₹'}</span>
                                  <input
                                    type="number"
                                    className="price-inp"
                                    aria-label={`Unit price row ${line.rowNumber}`}
                                    min="0"
                                    step="0.0001"
                                    value={line.unitPrice}
                                    onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'unitPrice', e.target.value, currencyDecimals))}
                                  />
                                </div>
                              </td>
                              <td className="tc-tax">
                                <div className="price-wrap">
                                  <input
                                    type="number"
                                    className="tax-inp"
                                    aria-label={`Tax percent row ${line.rowNumber}`}
                                    min="0"
                                    max="100"
                                    step="0.01"
                                    value={line.taxRate}
                                    onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'taxRate', e.target.value, currencyDecimals))}
                                  />
                                  <span className="currency-suffix">%</span>
                                </div>
                              </td>
                              <td className="tc-total">
                                <strong>{currencySymbol}{toNum(line.lineTotal).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</strong>
                                {toNum(line.taxAmount) > 0 && (
                                  <small>incl. {currencySymbol}{toNum(line.taxAmount).toFixed(currencyDecimals)} tax</small>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile & Tablet Cards — mirrors PurchaseForm .mobile-line-card with 100% field parity */}
                  <div className="mobile-cards-wrap">
                    {(focusedGroup.allLines || focusedGroup.lines).map((line) => {
                      const isExpanded = expandedRows.has(line.rowNumber);
                      const uomInfo = resolveBillUom(line.unitOfMeasure, uoms);
                      const uomPrec = uomInfo.matched ? (uomInfo.uom?.uomPrecision ?? 0) : inferUomPrecision([line.quantity]);
                      const stepQty = (delta) => {
                        const next = Math.max(0.0001, roundDp(toNum(line.quantity, 0) + delta, uomPrec || 4));
                        updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'quantity', next, currencyDecimals));
                      };
                      return (
                        <div key={line.rowNumber} className={`mobile-line-card ${line.warnings?.length ? 'has-warn' : ''} ${!line.selected ? 'row-unchecked' : ''}`}>
                          <div className="mlc-top">
                            <label className="row-chk">
                              <input
                                type="checkbox"
                                checked={Boolean(line.selected)}
                                onChange={(e) => updateLineAt(line.rowNumber, { selected: e.target.checked })}
                              />
                              <span>Item #{line.rowNumber}</span>
                            </label>
                            <div className="mlc-total">
                              <strong>{currencySymbol}{toNum(line.lineTotal).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals })}</strong>
                              {toNum(line.taxAmount) > 0 && <small>incl. {currencySymbol}{toNum(line.taxAmount).toFixed(currencyDecimals)} tax</small>}
                            </div>
                          </div>
                          <input
                            className="inp-text"
                            aria-label={`Product name item ${line.rowNumber}`}
                            value={line.productName}
                            onChange={(e) => updateLineAt(line.rowNumber, { productName: e.target.value })}
                          />
                          <div className="prod-meta-row">
                            <select
                              className={`sel-match ${line.productId === '__NEW__' ? 'is-new' : 'is-matched'}`}
                              aria-label={`Catalog mapping item ${line.rowNumber}`}
                              value={line.productId}
                              onChange={(e) => handleBindProduct(line.rowNumber, e.target.value)}
                            >
                              {productSelectOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                            {line.productId === '__NEW__' && (
                              <button
                                type="button"
                                className="btn-ing-toggle"
                                onClick={() => updateLineAt(line.rowNumber, {
                                  isIngredient: !line.isIngredient,
                                  sellingPrice: !line.isIngredient ? '' : line.sellingPrice,
                                })}
                              >
                                {line.isIngredient ? 'Raw' : 'Retail'}
                              </button>
                            )}
                            <span className="meta-pill">{line.unitOfMeasure || 'PCS'}</span>
                            {line.productId === '__NEW__' && !uomInfo.matched && cleanStr(line.unitOfMeasure) && canProvisionCatalog && (
                              <span className="tag-info">Will create unit (dec: {uomPrec})</span>
                            )}
                          </div>
                          <div className="mlc-controls">
                            <div className="mlc-field">
                              <label>Quantity</label>
                              <div className="qty-ctrl">
                                <button type="button" className="qty-btn" aria-label="Decrease quantity" onClick={() => stepQty(-1)}><FaMinus /></button>
                                <input
                                  type="number"
                                  className="qty-inp"
                                  min="0.0001"
                                  step="any"
                                  value={line.quantity}
                                  onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'quantity', e.target.value, currencyDecimals))}
                                />
                                <button type="button" className="qty-btn" aria-label="Increase quantity" onClick={() => stepQty(1)}><FaPlus /></button>
                              </div>
                            </div>
                            <div className="mlc-field">
                              <label>Unit Price</label>
                              <div className="price-wrap">
                                <span className="currency-prefix">{currencySymbol || '₹'}</span>
                                <input
                                  type="number"
                                  className="price-inp"
                                  min="0"
                                  step="0.0001"
                                  value={line.unitPrice}
                                  onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'unitPrice', e.target.value, currencyDecimals))}
                                />
                              </div>
                            </div>
                            <div className="mlc-field">
                              <label>Tax %</label>
                              <div className="price-wrap">
                                <input
                                  type="number"
                                  className="tax-inp"
                                  min="0"
                                  max="100"
                                  step="0.01"
                                  value={line.taxRate}
                                  onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'taxRate', e.target.value, currencyDecimals))}
                                />
                                <span className="currency-suffix">%</span>
                              </div>
                            </div>
                          </div>
                          {line.warnings?.length > 0 && (
                            <div className="warn-row">
                              {line.warnings.includes('ZERO_COST') && <span className="tag-warn">Unit price is 0 — please check</span>}
                              {line.warnings.includes('MISSING_HSN') && <span className="tag-warn">HSN blank</span>}
                              {line.warnings.includes('MATH_MISMATCH') && <span className="tag-err">Difference vs file: {currencySymbol}{toNum(line.mathDelta).toFixed(currencyDecimals)}</span>}
                              {line.warnings.includes('INVALID_QTY') && <span className="tag-err">Quantity must be above 0</span>}
                            </div>
                          )}
                          <button type="button" className="btn-more" onClick={() => toggleRowDetails(line.rowNumber)}>
                            {isExpanded ? <><FaChevronUp /> Hide extra details</> : <><FaChevronDown /> More details (Unit, Disc %, HSN, SKU, Sell Price)</>}
                          </button>
                          {isExpanded && (
                            <div className="extra-fields-grid">
                              <div className="ef-item">
                                <label>Unit (UOM)</label>
                                <input value={line.unitOfMeasure} maxLength={20} onChange={(e) => updateLineAt(line.rowNumber, { unitOfMeasure: e.target.value })} />
                              </div>
                              <div className="ef-item">
                                <label>Discount %</label>
                                <input type="number" min="0" max="100" step="0.01" value={line.discountPct} onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'discountPct', e.target.value, currencyDecimals))} />
                              </div>
                              <div className="ef-item">
                                <label>SKU / Part No.</label>
                                <input value={line.productCode} placeholder="Optional" onChange={(e) => updateLineAt(line.rowNumber, { productCode: e.target.value })} />
                              </div>
                              <div className="ef-item">
                                <label>HSN / SAC</label>
                                <input value={line.hsnCode} placeholder="Optional" onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'hsnCode', e.target.value, currencyDecimals))} />
                              </div>
                              <div className="ef-item">
                                <label>Category</label>
                                <input value={line.category} onChange={(e) => updateLineAt(line.rowNumber, { category: e.target.value })} />
                              </div>
                              {line.productId === '__NEW__' && !line.isIngredient && (
                                <div className="ef-item">
                                  <label>Selling Price (Optional)</label>
                                  <input type="number" min="0" step="0.01" placeholder="Leave blank" value={line.sellingPrice} onChange={(e) => updateLineAt(line.rowNumber, { sellingPrice: e.target.value, hasSellingPrice: e.target.value !== '' })} />
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'importing' && (
            <div className="importing-view">
              <FaSpinner className="spin big" />
              <h3>Processing Purchase Import...</h3>
              <p>{progressText}</p>
            </div>
          )}

          {step === 'done' && (
            <div className="done-view">
              <div className="done-banner">
                <FaCheckCircle />
                <div>
                  <h3>Import Completed</h3>
                  <p>
                    {importResults.filter((r) => r.status === 'CREATED').length} created •{' '}
                    {importResults.filter((r) => r.status === 'FAILED').length} failed
                  </p>
                </div>
                <button type="button" className="btn-template" onClick={handleDownloadResultReport}>
                  <FaDownload /> Download Report (.csv)
                </button>
              </div>
              <table className="lines-table">
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Invoice Ref</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>PO #</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {importResults.map((r, i) => (
                    <tr key={i}>
                      <td>{r.supplierName}</td>
                      <td>{r.invoiceNo}</td>
                      <td>{r.itemCount}</td>
                      <td>{currencySymbol}{toNum(r.grandTotal).toFixed(currencyDecimals)}</td>
                      <td><code>{r.orderNo}</code></td>
                      <td>
                        <span className={r.status === 'CREATED' ? 'tag-ok' : 'tag-err'}>{r.status}</span>
                      </td>
                      <td>{r.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {notice && (
          <div className="footer-notice" onClick={() => setNotice(null)}>
            <FaExclamationTriangle /> <span>{notice}</span>
          </div>
        )}

        <div className="modal-footer">
          {step === 'review' && (
            <>
              <button type="button" className="btn-secondary" onClick={resetModalState}>
                Re-upload File
              </button>
              <div className="footer-right">
                <div className="commit-mode">
                  <select value={targetOrderStatus} onChange={(e) => setTargetOrderStatus(e.target.value)}>
                    <option value="DRAFT">Save All as Draft POs (Editable)</option>
                    <option value="COMPLETED">Complete & Receive Stock (Locked)</option>
                  </select>
                  {targetOrderStatus === 'COMPLETED' && (
                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                      {payMethodOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  )}
                </div>
                <button type="button" className="btn-primary" onClick={handleBatchSubmit}>
                  <FaCheckCircle />
                  <span>
                    {targetOrderStatus === 'COMPLETED'
                      ? `Complete & Receive ${summaryStats.groupCount} PO(s)`
                      : `Create ${summaryStats.groupCount} Draft PO(s)`}
                  </span>
                </button>
              </div>
            </>
          )}
          {step === 'done' && (
            <>
              <div />
              <button type="button" className="btn-primary" onClick={handleCloseModal}>
                Done
              </button>
            </>
          )}
        </div>
      </div>

      <style jsx>{`
        .po-excel-overlay {
          position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 9999; background: rgba(15, 23, 42, 0.72);
          backdrop-filter: blur(5px); display: flex; align-items: center; justify-content: center; padding: 12px;
        }
        .po-excel-modal {
          background: #ffffff; color: #0f172a; width: 96vw; max-width: 1400px; width: min(1400px, 96vw); height: 92vh; max-height: 960px; height: min(92vh, 960px); height: min(92dvh, 960px); max-height: 92vh; max-height: 92dvh;
          border-radius: 20px; display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box;
          box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.35); border: 1px solid #e2e8f0;
          font-variant-numeric: tabular-nums;
        }
        .po-excel-modal *, .po-excel-modal *::before, .po-excel-modal *::after { box-sizing: border-box; }
        .po-excel-modal table td, .po-excel-modal table th, .po-excel-modal strong { color: #0f172a; }
        .po-excel-modal input, .po-excel-modal select {
          color: #0f172a; -webkit-text-fill-color: currentColor; background-color: #ffffff;
        }
        .po-excel-modal input:focus-visible, .po-excel-modal select:focus-visible, .po-excel-modal button:focus-visible {
          outline: 2px solid #ea580c; outline-offset: 1px;
        }
        .sel-match.is-new { border-color: #93c5fd; background: #eff6ff; color: #1e40af; }
        .kpi-pill.grand strong { color: #ffffff !important; }
        .modal-header {
          display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; gap: 12px;
          border-bottom: 1px solid #e2e8f0; background: #fff; flex-shrink: 0;
        }
        .header-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
        .badge-excel {
          display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 12px; flex-shrink: 0;
          background: linear-gradient(135deg, #059669 0%, #047857 100%); color: #fff; font-weight: 800; font-size: 13px;
        }
        .modal-header h2 { margin: 0; font-size: clamp(16px, 2vw, 19px); font-weight: 800; color: #0f172a; }
        .modal-header p { margin: 2px 0 0; font-size: 13px; color: #475569; }
        .close-btn {
          width: 44px; height: 44px; flex-shrink: 0; border-radius: 50%; border: 1px solid #cbd5e1; background: #f8fafc;
          color: #334155; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 16px;
        }
        .close-btn:hover { background: #fee2e2; color: #dc2626; }
        .modal-body {
          flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
          padding: 16px 20px; background: #f8fafc; display: flex; flex-direction: column; gap: 14px;
        }
        .alert-error, .alert-warn {
          display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: 12px; font-size: 13px; font-weight: 600;
        }
        .alert-error { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
        .alert-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
        .upload-view { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; }
        .dropzone {
          border: 2px dashed #94a3b8; border-radius: 20px; padding: 48px 24px; text-align: center;
          background: #fff; width: 100%; max-width: 680px; cursor: pointer; transition: 0.2s;
        }
        .dropzone:hover { border-color: #059669; background: #f0fdf4; }
        .drop-icon { font-size: 40px; color: #059669; margin-bottom: 10px; }
        .dropzone h3 { margin: 0 0 6px; font-size: 18px; font-weight: 800; color: #0f172a; }
        .dropzone p { margin: 0; font-size: 14px; color: #475569; }
        .template-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; font-weight: 700; color: #334155; }
        .btn-template {
          display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 8px 14px; border-radius: 10px;
          border: 1px solid #cbd5e1; background: #fff; color: #0f172a; font-weight: 700; font-size: 13px; cursor: pointer;
        }
        .btn-template:hover { border-color: #059669; color: #047857; }
        .toolbar-card, .vendors-card, .lines-card {
          background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;
        }
        .toolbar-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .toolbar-row.secondary { border-top: 1px solid #e2e8f0; padding-top: 12px; }
        .file-pill { display: inline-flex; align-items: center; gap: 8px; background: #f0fdf4; color: #047857; padding: 8px 12px; border-radius: 10px; font-size: 13px; max-width: 100%; overflow: hidden; }
        .file-pill strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #065f46; }
        .link-btn { background: none; border: none; color: #c2410c; font-weight: 700; cursor: pointer; text-decoration: underline; font-size: 13px; flex-shrink: 0; }
        .ctrl-select, .ctrl-num {
          min-height: 40px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px; font-size: 13px; font-weight: 600; color: #0f172a; background: #fff; max-width: 100%;
        }
        .ctrl-num { width: 78px; }
        .ctrl-btn {
          display: inline-flex; align-items: center; gap: 6px; min-height: 40px; border: 1px solid #cbd5e1; border-radius: 8px;
          padding: 8px 14px; font-size: 13px; font-weight: 700; background: #fff; color: #334155; cursor: pointer;
        }
        .ctrl-btn.active { background: #eff6ff; border-color: #3b82f6; color: #1d4ed8; }
        .ctrl-inline { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; color: #334155; flex-wrap: wrap; }
        .muted-ic { color: #64748b; }
        .checkbox-opt { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #334155; cursor: pointer; margin-left: auto; }
        .mapper-grid {
          display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px;
          padding: 12px; background: #f8fafc; border-radius: 10px; border: 1px solid #e2e8f0;
        }
        .mapper-item { display: flex; flex-direction: column; gap: 4px; }
        .mapper-item label { font-size: 12px; font-weight: 700; color: #334155; }
        .mapper-item select { min-height: 40px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 8px; font-size: 13px; background: #fff; color: #0f172a; }
        .kpi-strip { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .kpi-pill {
          background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 8px 12px;
          display: flex; align-items: center; gap: 8px; font-size: 13px; color: #334155;
        }
        .kpi-pill.info { background: #eff6ff; border-color: #93c5fd; color: #1e40af; }
        .kpi-pill.warn { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
        .kpi-pill.grand { margin-left: auto; background: #0f172a; border-color: #0f172a; color: #fff; font-size: 14px; }
        .vendors-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 14px; color: #0f172a; }
        .btn-create-vendors {
          display: inline-flex; align-items: center; gap: 6px; min-height: 40px; border: none; border-radius: 10px;
          padding: 8px 14px; font-size: 13px; font-weight: 700; cursor: pointer;
          background: linear-gradient(135deg, #f97316 0%, #ea580c 100%); color: #fff;
        }
        .vendors-list { display: flex; flex-direction: column; gap: 8px; }
        .vendor-block {
          border: 1px solid #e2e8f0; border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px;
        }
        .vendor-block.ok { background: #f0fdf4; border-color: #86efac; }
        .vendor-block.missing { background: #fff7ed; border-color: #fdba74; }
        .vendor-chip-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .vendor-chip-row .v-name { font-weight: 800; font-size: 14px; color: #0f172a; }
        .vendor-chip-row select {
          min-height: 38px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 8px; font-size: 13px; font-weight: 600;
          max-width: 240px; min-width: 160px; background: #fff; color: #0f172a !important;
        }
        .vendor-edit-grid {
          display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px;
          padding-top: 10px; border-top: 1px solid rgba(15, 23, 42, 0.08);
        }
        .v-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .v-field.v-span-2 { grid-column: span 2; }
        .v-field label { font-size: 12px; font-weight: 700; color: #334155; }
        .v-field input {
          width: 100%; min-height: 40px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px; font-size: 14px; color: #0f172a; background: #fff;
        }
        .groups-bar { display: flex; gap: 10px; overflow-x: auto; padding-bottom: 4px; }
        .group-tab {
          flex-shrink: 0; min-width: 210px; background: #fff; border: 1.5px solid #cbd5e1; border-radius: 12px; padding: 10px 12px;
          cursor: pointer; display: flex; flex-direction: column; gap: 4px; transition: 0.15s;
        }
        .group-tab.all-tab { min-width: 170px; background: #f8fafc; }
        .group-tab.active { border-color: #059669; background: #f0fdf4; }
        .group-tab.muted { opacity: 0.55; }
        .gt-top { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #0f172a; }
        .gt-meta { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 700; color: #475569; }
        .gt-tags { display: flex; gap: 4px; flex-wrap: wrap; }
        .tag-warn, .tag-err, .tag-ok, .tag-info {
          font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 6px; display: inline-block;
        }
        .tag-warn { background: #fef3c7; color: #92400e; }
        .tag-err { background: #fee2e2; color: #991b1b; }
        .tag-ok { background: #dcfce7; color: #166534; }
        .tag-info { background: #dbeafe; color: #1e40af; }
        .meta-pill { background: #f1f5f9; color: #334155; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 6px; }
        .meta-pill.sup { background: #fff7ed; color: #9a3412; }
        .lines-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
        .inv-badge { margin-left: 8px; background: #f1f5f9; padding: 3px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; color: #334155; }
        .group-notes { margin-top: 3px; font-size: 12px; color: #475569; }
        .lines-head-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .grp-summary { font-size: 13px; font-weight: 700; color: #0f172a; }
        .btn-load-one {
          display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 8px 14px; border-radius: 10px; border: 1px solid #0f172a;
          background: #0f172a; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer;
        }
        /* Desktop table mirroring PurchaseForm Order Items */
        .desktop-lines-wrap { display: block; overflow-x: auto; }
        .mobile-cards-wrap { display: none; flex-direction: column; gap: 12px; }
        .po-mirror-table { width: 100%; border-collapse: collapse; min-width: 820px; }
        .po-mirror-table th {
          text-align: left; padding: 10px 10px; border-bottom: 2px solid #e2e8f0;
          color: #475569; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.03em;
          white-space: nowrap; background: #f8fafc; position: sticky; top: 0; z-index: 2;
        }
        .po-mirror-table td { padding: 12px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
        .po-mirror-table tr.has-warn { background: #fffbeb; }
        .po-mirror-table tr.row-unchecked { opacity: 0.5; background: #f8fafc; }
        .tc-num { width: 64px; white-space: nowrap; }
        .tc-prod { min-width: 280px; }
        .tc-qty { width: 150px; }
        .tc-price { width: 148px; }
        .tc-tax { width: 112px; }
        .tc-total { width: 132px; text-align: right; white-space: nowrap; }
        .tc-total strong { display: block; font-size: 15px; font-weight: 800; color: #0f172a !important; }
        .tc-total small { display: block; font-size: 12px; color: #475569; margin-top: 2px; }
        .row-chk { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; font-weight: 700; color: #334155; min-height: 36px; }
        .row-chk input { width: 18px; height: 18px; accent-color: #ea580c; }
        .inp-text {
          width: 100%; min-height: 40px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px;
          font-size: 14px; font-weight: 700; color: #0f172a; background: #fff;
        }
        .prod-meta-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
        .sel-match {
          min-height: 34px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 4px 8px;
          font-size: 12px; font-weight: 600; max-width: 240px; min-width: 140px;
        }
        .btn-ing-toggle, .btn-more {
          display: inline-flex; align-items: center; gap: 4px; min-height: 34px; border: 1px solid #cbd5e1;
          border-radius: 8px; padding: 4px 10px; font-size: 12px; font-weight: 700; background: #fff; color: #334155; cursor: pointer;
        }
        .btn-more { color: #0369a1; border-color: #bae6fd; background: #f0f9ff; }
        .warn-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
        .extra-fields-grid {
          display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px;
          margin-top: 8px; padding: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px;
        }
        .ef-item { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
        .ef-item label { font-size: 11px; font-weight: 700; color: #475569; }
        .ef-item input {
          width: 100%; min-height: 38px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 8px; font-size: 13px; color: #0f172a; background: #fff;
        }
        /* Exact PurchaseForm flex controls (zero overlap) */
        .qty-ctrl {
          display: flex; align-items: center; border: 1.5px solid #cbd5e1; border-radius: 10px; background: #fff; overflow: hidden; height: 42px; width: 100%;
        }
        .qty-btn {
          width: 34px; height: 100%; flex-shrink: 0; border: none; background: #f1f5f9; color: #0f172a;
          cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 12px;
        }
        .qty-btn:hover { background: #e2e8f0; }
        .qty-inp {
          flex: 1; min-width: 44px; width: 100%; height: 100%; border: none; text-align: center;
          font-size: 14px; font-weight: 800; color: #0f172a; padding: 0 4px; -moz-appearance: textfield;
        }
        .qty-inp::-webkit-inner-spin-button, .qty-inp::-webkit-outer-spin-button,
        .price-inp::-webkit-inner-spin-button, .price-inp::-webkit-outer-spin-button,
        .tax-inp::-webkit-inner-spin-button, .tax-inp::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        .price-wrap {
          display: flex; align-items: center; border: 1.5px solid #cbd5e1; border-radius: 10px; background: #fff;
          overflow: hidden; height: 42px; width: 100%;
        }
        .currency-prefix, .currency-suffix {
          flex-shrink: 0; padding: 0 9px; height: 100%; display: flex; align-items: center;
          background: #f1f5f9; color: #334155; font-size: 13px; font-weight: 800; user-select: none;
        }
        .currency-prefix { border-right: 1px solid #cbd5e1; }
        .currency-suffix { border-left: 1px solid #cbd5e1; }
        .price-inp, .tax-inp {
          flex: 1; min-width: 0; width: 100%; height: 100%; border: none; padding: 0 8px;
          font-size: 14px; font-weight: 700; color: #0f172a; background: #fff; text-align: right; -moz-appearance: textfield;
        }
        /* Mobile/Tablet cards */
        .mobile-line-card {
          border: 1px solid #cbd5e1; border-radius: 14px; padding: 12px; background: #fff; display: flex; flex-direction: column; gap: 10px;
        }
        .mobile-line-card.has-warn { background: #fffbeb; border-color: #fcd34d; }
        .mobile-line-card.row-unchecked { opacity: 0.52; background: #f8fafc; }
        .mlc-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
        .mlc-total { text-align: right; }
        .mlc-total strong { display: block; font-size: 16px; font-weight: 800; color: #0f172a; }
        .mlc-total small { display: block; font-size: 12px; color: #475569; }
        .mlc-controls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
        .mlc-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .mlc-field:first-child { grid-column: span 2; }
        .mlc-field label { font-size: 12px; font-weight: 700; color: #334155; }
        .lines-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .lines-table th, .lines-table td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; }
        .importing-view { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #0f172a; text-align: center; }
        .spin { animation: poSpin 1s linear infinite; }
        .spin.big { font-size: 36px; color: #059669; }
        @keyframes poSpin { to { transform: rotate(360deg); } }
        .done-view { display: flex; flex-direction: column; gap: 14px; overflow-x: auto; }
        .done-banner {
          display: flex; align-items: center; gap: 12px; flex-wrap: wrap; background: #f0fdf4; border: 1px solid #86efac;
          padding: 14px 16px; border-radius: 14px; color: #166534;
        }
        .done-banner h3 { margin: 0; font-size: 16px; }
        .done-banner p { margin: 2px 0 0; font-size: 13px; }
        .done-banner .btn-template { margin-left: auto; }
        .footer-notice {
          display: flex; align-items: center; gap: 8px; padding: 10px 18px; background: #fef2f2;
          border-top: 1px solid #fecaca; color: #991b1b; font-size: 13px; font-weight: 700; cursor: pointer; flex-shrink: 0;
        }
        .modal-footer {
          display: flex; justify-content: space-between; align-items: center; padding: 12px 20px;
          padding-bottom: max(12px, env(safe-area-inset-bottom));
          border-top: 1px solid #e2e8f0; background: #fff; gap: 10px; flex-wrap: wrap; flex-shrink: 0;
        }
        .footer-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-left: auto; }
        .commit-mode { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .commit-mode select {
          min-height: 42px; border: 1px solid #cbd5e1; border-radius: 10px; padding: 8px 10px; font-size: 13px; font-weight: 700; color: #0f172a; background: #f8fafc;
        }
        .btn-secondary {
          min-height: 42px; border: 1px solid #cbd5e1; background: #fff; color: #334155; padding: 9px 16px; border-radius: 10px; font-weight: 700; font-size: 13px; cursor: pointer;
        }
        .btn-primary {
          display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; border: none; padding: 10px 18px; border-radius: 10px;
          background: linear-gradient(135deg, #059669 0%, #047857 100%); color: #fff; font-weight: 800; font-size: 14px; cursor: pointer;
        }
        @media (max-width: 1023px) {
          .desktop-lines-wrap { display: none; }
          .mobile-cards-wrap { display: flex; }
          .checkbox-opt { margin-left: 0; }
          .kpi-pill.grand { margin-left: 0; }
          .v-field.v-span-2 { grid-column: span 1; }
          .qty-ctrl, .price-wrap, .inp-text, .ef-item input, .v-field input, .btn-ing-toggle, .btn-more { min-height: 44px; }
          .qty-inp, .price-inp, .tax-inp, .inp-text { font-size: 16px; }
        }
        @media (max-width: 768px) {
          .po-excel-overlay { padding: 0; }
          .po-excel-modal {
            width: 100%; height: 100vh; height: 100dvh; max-height: 100vh; max-height: 100dvh; border-radius: 0; border: none;
            padding-top: env(safe-area-inset-top);
          }
          .modal-header { padding: 12px 14px; }
          .modal-body { padding: 12px; }
          .modal-footer { flex-direction: column; align-items: stretch; padding: 10px 12px; padding-bottom: max(12px, env(safe-area-inset-bottom)); }
          .footer-right { margin-left: 0; width: 100%; flex-direction: column; align-items: stretch; }
          .commit-mode { flex-direction: column; align-items: stretch; }
          .commit-mode select, .btn-secondary, .btn-primary { width: 100%; }
        }
        @media (max-width: 320px) {
          .mlc-controls { grid-template-columns: 1fr; }
          .mlc-field:first-child { grid-column: span 1; }
        }
        @media (max-height: 500px) and (orientation: landscape) {
          .modal-header { padding: 8px 14px; }
          .modal-header p { display: none; }
          .modal-footer { padding: 8px 14px; }
        }
      `}</style>
    </div>
  );
}
