import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  FaFileExcel, FaUpload, FaDownload, FaTimes, FaCheckCircle, FaExclamationTriangle,
  FaSpinner, FaUserPlus, FaSlidersH, FaArrowRight, FaFileCsv, FaBoxes, FaStore
} from 'react-icons/fa';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import { getLocalISOString, businessTimeToUtc } from '../../utils/timezoneUtils';
import { isVendorActive } from '../../hooks/usePurchaseOrders';
import { cleanStr, normalizeKey, isIngredientProduct, toLocalInputValue } from '../../utils/billScanMatching';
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

    const activeMap = customMap || autoMapColumns(hdrs);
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
          ? { ...l, isIngredient: isIng, sellingPrice: isIng ? 0 : l.rateIncl }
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
      if (!name) continue;
      const vKey = grp.vendorKey || normalizeVendorKey(name);
      if (!map.has(vKey)) {
        const matched = grp.vendorId
          ? localVendors.find((v) => String(v.id) === String(grp.vendorId))
          : matchVendorName(name, localVendors);
        map.set(vKey, {
          vendorKey: vKey,
          supplierName: name,
          supplierGstin: grp.supplierGstin || '',
          vendorId: grp.vendorId || (matched ? String(matched.id) : ''),
        });
      }
    }
    return Array.from(map.values());
  }, [poGroups, localVendors]);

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

  const handleCreateMissingSuppliers = async () => {
    if (missingSuppliers.length === 0) return;
    setCreatingVendors(true);
    setError(null);
    try {
      const created = [];
      for (const s of missingSuppliers) {
        const res = await api.post('/api/v1/purchasing/vendors', {
          name: s.supplierName,
          gstin: s.supplierGstin || null,
          isActive: 'Y',
          isactive: 'Y',
        });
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
        const base = toNum(l.rateIncl, 0) > 0
          ? toNum(l.rateIncl, 0)
          : roundDp(toNum(l.unitPrice, 0) * (1 + toNum(l.taxRate, 0) / 100), currencyDecimals);
        return { ...l, sellingPrice: roundDp(base * (1 + nextPct / 100), currencyDecimals) };
      })
    );
  };

  const ensureProductsProvisioned = async (targetLines, workingProducts) => {
    const existingList = workingProducts;
    const bulkSpec = buildBulkProductRequests(targetLines, {
      existingProducts: existingList,
      catalogUoms: uoms,
      markupPct: 0, // Selling Price cell already incorporates active markupPct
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
      unitPrice: roundDp(toNum(l.unitPrice, 0), currencyDecimals),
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
    setProgressText('Preparing items for Purchase Order form...');
    setError(null);
    try {
      const resolved = await ensureProductsProvisioned(group.lines, products);
      const unresolved = resolved.find((l) => !l.productId || l.productId === '__NEW__');
      if (unresolved) {
        throw new Error(`Could not resolve product for "${unresolved.productName}".`);
      }

      const poDateStr = group.invoiceDate
        ? toLocalInputValue(group.invoiceDate)
        : (timezone ? getLocalISOString(timezone) : toLocalInputValue(new Date()));

      onApplyToPo?.({
        vendorId: group.vendorId || '',
        warehouseId: selectedWarehouseId,
        orderDate: poDateStr,
        reference: group.invoiceNo || '',
        description: group.description || '',
        lines: toPoOrderLines(resolved),
        subtotal: group.totalAmount,
        totalDiscountAmount: group.totalDiscountAmount,
        taxTotal: group.totalTaxAmount,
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

    const missingVendorGroup = groupsToImport.find((g) => !g.vendorId);
    if (missingVendorGroup) {
      notify(`Supplier "${missingVendorGroup.supplierName || 'Unspecified'}" is not matched yet. Click "Create Missing Suppliers" or select a vendor.`);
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
      const resolvedFlat = await ensureProductsProvisioned(flatLines, products);
      const byRowNum = new Map(resolvedFlat.map((l) => [l.rowNumber, l]));

      const results = [];
      const activeOrg = orgId || (typeof window !== 'undefined' ? localStorage.getItem('pos_org_id') : null);

      for (let idx = 0; idx < groupsToImport.length; idx++) {
        const grp = groupsToImport[idx];
        const grpLines = grp.lines.map((l) => byRowNum.get(l.rowNumber) || l);
        setProgressText(`Creating PO ${idx + 1} of ${groupsToImport.length}: ${grp.supplierName || 'Vendor'}${grp.invoiceNo ? ` (${grp.invoiceNo})` : ''}...`);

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
          vendorId: grp.vendorId,
          warehouseId: selectedWarehouseId,
          orderDate: isoDate,
          expectedDate: isoDate,
          reference: grp.invoiceNo || null,
          description: grp.description || null,
          totalAmount: grp.totalAmount,
          totalDiscountAmount: grp.totalDiscountAmount,
          totalTaxAmount: grp.totalTaxAmount,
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
                      <option value="PACKAGED">Retail / Packaged Goods (Price = Incl. GST)</option>
                      <option value="INGREDIENT">Raw Material / Ingredient (Price = 0)</option>
                    </select>
                  </div>
                  <div className="ctrl-inline" title="Markup % added on top of Purchase Rate (Incl. GST) when auto-creating new Retail SKUs">
                    <label>New Item Markup %</label>
                    <input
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

              {/* Suppliers Resolution Panel */}
              {uniqueSuppliers.length > 0 && (
                <div className="vendors-card">
                  <div className="vendors-head">
                    <strong>Suppliers / Partners ({uniqueSuppliers.length})</strong>
                    {missingSuppliers.length > 0 && (
                      <button
                        type="button"
                        className="btn-create-vendors"
                        onClick={handleCreateMissingSuppliers}
                        disabled={creatingVendors}
                      >
                        {creatingVendors ? <FaSpinner className="spin" /> : <FaUserPlus />}
                        <span>Create {missingSuppliers.length} Missing Supplier(s)</span>
                      </button>
                    )}
                  </div>
                  <div className="vendors-list">
                    {uniqueSuppliers.map((s) => (
                      <div key={s.vendorKey} className={`vendor-chip ${s.vendorId ? 'ok' : 'missing'}`}>
                        <span className="v-name">{s.supplierName}</span>
                        <select
                          value={s.vendorId}
                          onChange={(e) => setVendorOverrides((prev) => ({ ...prev, [s.vendorKey]: e.target.value }))}
                        >
                          <option value="">— Map Existing Supplier —</option>
                          {activeVendorOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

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

                  <div className="table-scroll">
                    <table className="lines-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Product & Catalog Mapping</th>
                          {focusedGroup.groupKey === '__ALL__' && <th>Supplier / Invoice</th>}
                          <th>SKU / Part No.</th>
                          <th>HSN</th>
                          <th>Category</th>
                          <th>Unit</th>
                          <th>Qty</th>
                          <th>Rate (Excl)</th>
                          <th>Disc %</th>
                          <th>GST %</th>
                          <th>Sell Price</th>
                          <th>Line Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(focusedGroup.allLines || focusedGroup.lines).map((line) => (
                          <tr key={line.rowNumber} className={`${line.warnings?.length ? 'has-warn' : ''} ${!line.selected ? 'row-unchecked' : ''}`}>
                            <td>
                              <label className="row-chk">
                                <input
                                  type="checkbox"
                                  checked={Boolean(line.selected)}
                                  onChange={(e) => updateLineAt(line.rowNumber, { selected: e.target.checked })}
                                />
                                <span>{line.rowNumber}</span>
                              </label>
                            </td>
                            <td className="td-prod">
                              <input
                                className="inp-text"
                                value={line.productName}
                                onChange={(e) => updateLineAt(line.rowNumber, { productName: e.target.value })}
                              />
                              <div className="prod-sub-row">
                                <select
                                  className={`sel-match ${line.productId === '__NEW__' ? 'is-new' : 'is-matched'}`}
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
                                      sellingPrice: !line.isIngredient ? 0 : line.rateIncl,
                                    })}
                                    title="Switch between Packaged Retail SKU and Raw Ingredient"
                                  >
                                    {line.isIngredient ? 'Raw' : 'Retail'}
                                  </button>
                                )}
                              </div>
                              {line.warnings?.length > 0 && (
                                <div className="warn-row">
                                  {line.warnings.includes('ZERO_COST') && <span className="tag-warn">Zero Cost — Verify</span>}
                                  {line.warnings.includes('MISSING_HSN') && <span className="tag-warn">Blank HSN</span>}
                                  {line.warnings.includes('MATH_MISMATCH') && <span className="tag-err">Math Δ {currencySymbol}{line.mathDelta}</span>}
                                  {line.warnings.includes('INVALID_QTY') && <span className="tag-err">Qty ≤ 0</span>}
                                </div>
                              )}
                            </td>
                            {focusedGroup.groupKey === '__ALL__' && (
                              <td className="td-sup">
                                <span className="sup-name">{line.supplierName || '—'}</span>
                                {line.invoiceNo && <small className="sup-inv">{line.invoiceNo}</small>}
                              </td>
                            )}
                            <td>
                              <input
                                className="inp-sm"
                                value={line.productCode}
                                placeholder="—"
                                onChange={(e) => updateLineAt(line.rowNumber, { productCode: e.target.value })}
                              />
                            </td>
                            <td>
                              <input
                                className="inp-sm"
                                value={line.hsnCode}
                                placeholder="HSN"
                                onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'hsnCode', e.target.value, currencyDecimals))}
                              />
                            </td>
                            <td>
                              <input
                                className="inp-sm"
                                value={line.category}
                                onChange={(e) => updateLineAt(line.rowNumber, { category: e.target.value })}
                              />
                            </td>
                            <td>
                              <input
                                className="inp-xs"
                                value={line.unitOfMeasure}
                                maxLength={20}
                                onChange={(e) => updateLineAt(line.rowNumber, { unitOfMeasure: e.target.value })}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="inp-num"
                                min="0.01"
                                step="any"
                                value={line.quantity}
                                onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'quantity', e.target.value, currencyDecimals))}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="inp-num"
                                min="0"
                                step="0.01"
                                value={line.unitPrice}
                                onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'unitPrice', e.target.value, currencyDecimals))}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="inp-xs"
                                min="0"
                                max="100"
                                step="0.01"
                                value={line.discountPct}
                                onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'discountPct', e.target.value, currencyDecimals))}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="inp-xs"
                                min="0"
                                max="100"
                                step="0.01"
                                value={line.taxRate}
                                onChange={(e) => updateLineAt(line.rowNumber, (l) => recalculateImportedLine(l, 'taxRate', e.target.value, currencyDecimals))}
                              />
                            </td>
                            <td>
                              {line.productId === '__NEW__' && !line.isIngredient ? (
                                <input
                                  type="number"
                                  className="inp-num"
                                  min="0"
                                  step="0.01"
                                  value={line.sellingPrice}
                                  onChange={(e) => updateLineAt(line.rowNumber, { sellingPrice: e.target.value })}
                                />
                              ) : (
                                <span className="muted-cell">—</span>
                              )}
                            </td>
                            <td className="td-total">
                              <strong>{currencySymbol}{toNum(line.lineTotal).toFixed(currencyDecimals)}</strong>
                              <small>tax {currencySymbol}{toNum(line.taxAmount).toFixed(currencyDecimals)}</small>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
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
          position: fixed; inset: 0; z-index: 9999; background: rgba(15, 23, 42, 0.72);
          backdrop-filter: blur(5px); display: flex; align-items: center; justify-content: center; padding: 12px;
        }
        .po-excel-modal {
          background: #ffffff; color: #0f172a; width: 100%; max-width: 1220px; height: 92vh; max-height: 92vh;
          border-radius: 20px; display: flex; flex-direction: column; overflow: hidden;
          box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.35); border: 1px solid #e2e8f0;
        }
        .po-excel-modal table td, .po-excel-modal strong { color: #0f172a; }
        .po-excel-modal input, .po-excel-modal select {
          color: #0f172a; -webkit-text-fill-color: currentColor; background-color: #ffffff;
        }
        .sel-match.is-new { border-color: #93c5fd; background: #eff6ff; color: #1e40af; }
        .kpi-pill.grand strong { color: #ffffff !important; }
        .modal-header {
          display: flex; justify-content: space-between; align-items: center; padding: 14px 22px;
          border-bottom: 1px solid #f1f5f9; background: #fff;
        }
        .header-left { display: flex; align-items: center; gap: 12px; }
        .badge-excel {
          display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 12px;
          background: linear-gradient(135deg, #059669 0%, #047857 100%); color: #fff; font-weight: 800; font-size: 13px;
        }
        .modal-header h2 { margin: 0; font-size: 17px; font-weight: 800; color: #0f172a; }
        .modal-header p { margin: 2px 0 0; font-size: 12px; color: #64748b; }
        .close-btn {
          width: 34px; height: 34px; border-radius: 50%; border: 1px solid #e2e8f0; background: #f8fafc;
          color: #64748b; cursor: pointer; display: flex; align-items: center; justify-content: center;
        }
        .close-btn:hover { background: #fee2e2; color: #dc2626; }
        .modal-body { flex: 1; overflow-y: auto; padding: 16px 20px; background: #f8fafc; display: flex; flex-direction: column; gap: 12px; }
        .alert-error, .alert-warn {
          display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 10px; font-size: 13px; font-weight: 600;
        }
        .alert-error { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; }
        .alert-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
        .upload-view { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; }
        .dropzone {
          border: 2px dashed #cbd5e1; border-radius: 20px; padding: 48px 28px; text-align: center;
          background: #fff; width: 100%; max-width: 680px; cursor: pointer; transition: 0.2s;
        }
        .dropzone:hover { border-color: #059669; background: #f0fdf4; }
        .drop-icon { font-size: 40px; color: #059669; margin-bottom: 10px; }
        .dropzone h3 { margin: 0 0 6px; font-size: 17px; font-weight: 800; color: #0f172a; }
        .dropzone p { margin: 0; font-size: 13px; color: #64748b; }
        .template-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; font-weight: 700; color: #475569; }
        .btn-template {
          display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 10px;
          border: 1px solid #cbd5e1; background: #fff; color: #0f172a; font-weight: 700; font-size: 12px; cursor: pointer;
        }
        .btn-template:hover { border-color: #059669; color: #059669; }
        .toolbar-card, .vendors-card, .lines-card {
          background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px;
        }
        .toolbar-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .toolbar-row.secondary { border-top: 1px solid #f1f5f9; padding-top: 10px; }
        .file-pill { display: inline-flex; align-items: center; gap: 8px; background: #f0fdf4; color: #047857; padding: 6px 12px; border-radius: 10px; font-size: 12px; }
        .link-btn { background: none; border: none; color: #ea580c; font-weight: 700; cursor: pointer; text-decoration: underline; font-size: 12px; }
        .ctrl-select, .ctrl-num {
          border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 600; color: #0f172a; background: #fff;
        }
        .ctrl-num { width: 72px; }
        .ctrl-btn {
          display: inline-flex; align-items: center; gap: 6px; border: 1px solid #cbd5e1; border-radius: 8px;
          padding: 6px 12px; font-size: 12px; font-weight: 700; background: #fff; color: #334155; cursor: pointer;
        }
        .ctrl-btn.active { background: #eff6ff; border-color: #3b82f6; color: #1d4ed8; }
        .ctrl-inline { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: #475569; }
        .muted-ic { color: #64748b; }
        .checkbox-opt { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #334155; cursor: pointer; margin-left: auto; }
        .mapper-grid {
          display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px;
          padding: 10px; background: #f8fafc; border-radius: 10px; border: 1px solid #e2e8f0;
        }
        .mapper-item { display: flex; flex-direction: column; gap: 3px; }
        .mapper-item label { font-size: 11px; font-weight: 700; color: #475569; }
        .mapper-item select { border: 1px solid #cbd5e1; border-radius: 6px; padding: 5px 8px; font-size: 12px; background: #fff; color: #0f172a; }
        .kpi-strip { display: flex; gap: 8px; flex-wrap: wrap; }
        .kpi-pill {
          background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 7px 12px;
          display: flex; align-items: center; gap: 8px; font-size: 12px; color: #475569;
        }
        .kpi-pill.info { background: #eff6ff; border-color: #bfdbfe; color: #1e40af; }
        .kpi-pill.warn { background: #fffbeb; border-color: #fde68a; color: #92400e; }
        .kpi-pill.grand { margin-left: auto; background: #0f172a; border-color: #0f172a; color: #fff; }
        .vendors-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 13px; color: #0f172a; }
        .btn-create-vendors {
          display: inline-flex; align-items: center; gap: 6px; border: none; border-radius: 10px;
          padding: 7px 13px; font-size: 12px; font-weight: 700; cursor: pointer;
          background: linear-gradient(135deg, #f97316 0%, #ea580c 100%); color: #fff;
        }
        .vendors-list { display: flex; gap: 8px; flex-wrap: wrap; }
        .vendor-chip {
          display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 10px; font-size: 12px; border: 1px solid #e2e8f0;
        }
        .vendor-chip.ok { background: #f0fdf4; border-color: #bbf7d0; }
        .vendor-chip.missing { background: #fef2f2; border-color: #fecaca; }
        .vendor-chip .v-name { font-weight: 700; color: #0f172a; }
        .vendor-chip select {
          border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 600;
          max-width: 185px; min-width: 120px; background: #fff; color: #0f172a !important; -webkit-text-fill-color: #0f172a;
        }
        .groups-bar { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px; }
        .group-tab {
          flex-shrink: 0; min-width: 195px; background: #fff; border: 1.5px solid #e2e8f0; border-radius: 12px; padding: 9px 12px;
          cursor: pointer; display: flex; flex-direction: column; gap: 4px; transition: 0.15s;
        }
        .group-tab.all-tab { min-width: 165px; background: #f8fafc; }
        .group-tab.active { border-color: #059669; background: #f0fdf4; }
        .group-tab.muted { opacity: 0.55; }
        .gt-top { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #0f172a; }
        .gt-meta { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; font-weight: 700; color: #475569; }
        .gt-tags { display: flex; gap: 4px; flex-wrap: wrap; }
        .tag-warn, .tag-err, .tag-ok {
          font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 6px; display: inline-block;
        }
        .tag-warn { background: #fef3c7; color: #92400e; }
        .tag-err { background: #fee2e2; color: #b91c1c; }
        .tag-ok { background: #dcfce7; color: #166534; }
        .lines-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
        .inv-badge { margin-left: 8px; background: #f1f5f9; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; color: #334155; }
        .group-notes { margin-top: 3px; font-size: 11px; color: #64748b; }
        .lines-head-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .grp-summary { font-size: 12px; font-weight: 700; color: #334155; }
        .btn-load-one {
          display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 8px; border: 1px solid #0f172a;
          background: #0f172a; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer;
        }
        .table-scroll { overflow-x: auto; }
        .lines-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .lines-table th {
          text-align: left; padding: 8px 6px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 11px; font-weight: 800; white-space: nowrap;
        }
        .lines-table td { padding: 7px 6px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
        .lines-table tr.has-warn { background: #fffbeb; }
        .lines-table tr.row-unchecked { opacity: 0.48; background: #f8fafc; }
        .row-chk { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-weight: 700; color: #475569; }
        .td-prod { min-width: 220px; display: flex; flex-direction: column; gap: 4px; }
        .prod-sub-row { display: flex; gap: 4px; align-items: center; }
        .warn-row { display: flex; gap: 4px; flex-wrap: wrap; }
        .inp-text, .inp-sm, .inp-xs, .inp-num, .sel-match {
          border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 6px; font-size: 12px; color: #0f172a; background: #fff;
        }
        .inp-text { width: 100%; font-weight: 700; }
        .sel-match { flex: 1; max-width: 200px; font-size: 11px; }
        .sel-match.is-new { border-color: #93c5fd; background: #eff6ff; color: #1e40af; }
        .btn-ing-toggle {
          border: 1px solid #cbd5e1; border-radius: 6px; padding: 3px 6px; font-size: 10px; font-weight: 800; background: #f8fafc; color: #334155; cursor: pointer;
        }
        .td-sup { min-width: 135px; max-width: 170px; font-size: 11px; color: #0f172a; }
        .sup-name { display: block; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sup-inv { display: block; color: #64748b; font-size: 10px; font-weight: 600; }
        .inp-sm { width: 92px; }
        .inp-xs { width: 58px; }
        .inp-num { width: 76px; text-align: right; font-weight: 700; }
        .muted-cell { color: #94a3b8; }
        .td-total { text-align: right; white-space: nowrap; }
        .td-total strong { color: #0f172a !important; font-weight: 800; }
        .td-total small { display: block; color: #64748b; font-size: 10px; }
        .importing-view { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #0f172a; }
        .spin { animation: poSpin 1s linear infinite; }
        .spin.big { font-size: 36px; color: #059669; }
        @keyframes poSpin { to { transform: rotate(360deg); } }
        .done-view { display: flex; flex-direction: column; gap: 14px; }
        .done-banner {
          display: flex; align-items: center; gap: 12px; background: #f0fdf4; border: 1px solid #bbf7d0;
          padding: 14px 16px; border-radius: 14px; color: #166534;
        }
        .done-banner h3 { margin: 0; font-size: 16px; }
        .done-banner p { margin: 2px 0 0; font-size: 13px; }
        .done-banner .btn-template { margin-left: auto; }
        .footer-notice {
          display: flex; align-items: center; gap: 8px; padding: 9px 18px; background: #fef2f2;
          border-top: 1px solid #fecaca; color: #b91c1c; font-size: 12px; font-weight: 700; cursor: pointer;
        }
        .modal-footer {
          display: flex; justify-content: space-between; align-items: center; padding: 12px 20px;
          border-top: 1px solid #e2e8f0; background: #fff; gap: 10px; flex-wrap: wrap;
        }
        .footer-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-left: auto; }
        .commit-mode { display: flex; gap: 8px; align-items: center; }
        .commit-mode select { border: 1px solid #cbd5e1; border-radius: 10px; padding: 8px 10px; font-size: 12px; font-weight: 700; color: #0f172a; background: #f8fafc; }
        .btn-secondary {
          border: 1px solid #cbd5e1; background: #fff; color: #334155; padding: 9px 16px; border-radius: 10px; font-weight: 700; font-size: 13px; cursor: pointer;
        }
        .btn-primary {
          display: inline-flex; align-items: center; gap: 8px; border: none; padding: 10px 18px; border-radius: 10px;
          background: linear-gradient(135deg, #059669 0%, #047857 100%); color: #fff; font-weight: 800; font-size: 13px; cursor: pointer;
        }
        @media (max-width: 768px) {
          .po-excel-overlay { padding: 0; }
          .po-excel-modal { height: 100dvh; max-height: 100dvh; border-radius: 0; }
          .checkbox-opt { margin-left: 0; }
        }
      `}</style>
    </div>
  );
}
