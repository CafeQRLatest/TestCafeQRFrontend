import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useAuth } from '../../context/AuthContext';
import { useNotification } from '../../context/NotificationContext';
import DashboardLayout from '../../components/DashboardLayout';
import RoleGate from '../../components/RoleGate';
import ModuleGate from '../../components/ModuleGate';
import BranchRequiredGate from '../../components/BranchRequiredGate';
import NiceSelect from '../../components/NiceSelect';
import VariantSelector from '../../components/VariantSelector';
import {formatQty, parseQty, uomPrecisionOf, withinPrecision } from '../../components/CounterSale/domain/quantity';

// Smallest allowed transfer quantity for a UOM precision (whole units when precision is 0).
const minQtyFor = (precision) => (precision > 0 ? 10 ** -precision : 1);

const qtyDisplay = (value, precision) =>
  (value === '' || value === null || value === undefined ? '' : formatQty(value, precision));

// Text input for product quantities. Keeps typed text while focused, reformats on blur.
function PrecisionQtyInput({ value, precision, onCommit, onBlur, ...rest }) {
  const [text, setText] = useState(() => qtyDisplay(value, precision));
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setText(qtyDisplay(value, precision));
  }, [value, precision]);
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={text}
      onFocus={(e) => { focusedRef.current = true; e.target.select(); }}
      onChange={(e) => {
        const raw = e.target.value.replace(',', '.');
        const pattern = /^\d*\.?\d*$/;
        if (!pattern.test(raw)) return;
        if (!withinPrecision(raw, precision)) return;
        setText(raw);
        onCommit(raw);
      }}
      onBlur={(e) => {
        focusedRef.current = false;
        setText(qtyDisplay(value, precision));
        if (onBlur) onBlur(e);
      }}
    />
  );
}

import api from '../../utils/api';
import { formatTzDate } from '../../utils/timezoneUtils';
import { 
  FaExchangeAlt, FaTrash, FaSearch, FaSave,
  FaWarehouse, FaMapMarkerAlt, FaPlus, FaMinus,
  FaFolderOpen, FaBoxOpen, FaHistory, FaTimes, FaTimesCircle, FaExclamationTriangle, FaBuilding
} from 'react-icons/fa';

export default function StockTransfersPage() {
  return (
    <RoleGate allowedRoles={['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'STAFF']} requiredMenu="Stock">
      <ModuleGate>
        <BranchRequiredGate>
          <TransferContent />
        </BranchRequiredGate>
      </ModuleGate>
    </RoleGate>
  );
}

const isOrgIdZeroOrNull = (orgId) => {
  if (orgId === null || orgId === undefined || orgId === '' || orgId === 0 || orgId === '0') return true;
  const str = String(orgId).trim().toLowerCase();
  return (
    str === '' ||
    str === '0' ||
    str === 'null' ||
    str === 'undefined' ||
    str === '00000000-0000-0000-0000-000000000000'
  );
};

const hasRecipeIngredients = (p) => {
  if (!p) return false;
  if (p.hasIngredients === true || p.hasIngredients === 'true' || p.hasIngredients === 'Y' ||
      p.has_ingredients === true || p.has_ingredients === 'true' || p.has_ingredients === 'Y') {
    return true;
  }
  if ((Array.isArray(p.recipeLines) && p.recipeLines.length > 0) ||
      (Array.isArray(p.recipe_lines) && p.recipe_lines.length > 0)) {
    return true;
  }
  return false;
};

function TransferContent() {
  const { timezone, userRole, clientId, orgId } = useAuth();
  const { notify, showConfirm } = useNotification();
  const currentOrgId = orgId || (typeof window !== 'undefined' ? (require('js-cookie').default.get('orgId') || '') : '');
  const [warehouses, setWarehouses] = useState([]);
  const [organizations, setOrganizations] = useState([]);
  const [sourceBranchId, setSourceBranchId] = useState('');
  const [destBranchId, setDestBranchId] = useState('');
  const [products, setProducts] = useState([]);
  const [sourceStock, setSourceStock] = useState({});
  const [nonStockTransferPolicy, setNonStockTransferPolicy] = useState('NONE');
  
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoTransfer, setAutoTransfer] = useState(false);
  const [fetchingStock, setFetchingStock] = useState(false);
  
  const [productSearch, setProductSearch] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeVariantProduct, setActiveVariantProduct] = useState(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const searchWrapRef = useRef(null);

  const [transfer, setTransfer] = useState({
    transferNumber: '',
    transferDate: new Date().toISOString(),
    sourceWarehouseId: '',
    destWarehouseId: '',
    status: 'DRAFT',
    lines: []
  });

  const [message, setMessage] = useState(null);
  const [msgType, setMsgType] = useState('success');

  const showToast = (msg, type = 'success') => {
    notify(type, msg);
  };

  const [drafts, setDrafts] = useState([]);
  const [showDraftModal, setShowDraftModal] = useState(false);

  useEffect(() => {
    fetchInitialData();
    fetchDrafts();
    const handleClickOutside = (event) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(event.target)) setShowSuggestions(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (transfer.sourceWarehouseId) {
      fetchSourceStock(transfer.sourceWarehouseId);
    } else {
      setSourceStock({});
    }
  }, [transfer.sourceWarehouseId]);

  const orgMap = useMemo(() => {
    return Object.fromEntries(organizations.map(o => [String(o.id), o.name]));
  }, [organizations]);

  const branchOptions = useMemo(() => {
    return organizations.map(o => ({
      value: o.id,
      label: o.code ? `${o.name} (${o.code})` : o.name
    }));
  }, [organizations]);

  const sourceWarehouseList = useMemo(() => {
    if (!sourceBranchId) return warehouses;
    return warehouses.filter(w => {
      const wOrg = String(w.orgId || w.org_id || w.organizationId || '');
      return !wOrg || wOrg === String(sourceBranchId);
    });
  }, [warehouses, sourceBranchId]);

  const sourceWarehouseOptions = useMemo(() => {
    return sourceWarehouseList.map(w => ({
      value: w.id,
      label: w.isDefault ? `${w.name} (Default)` : w.name
    }));
  }, [sourceWarehouseList]);

  const destWarehouseList = useMemo(() => {
    if (!destBranchId) return warehouses;
    return warehouses.filter(w => {
      const wOrg = String(w.orgId || w.org_id || w.organizationId || '');
      return !wOrg || wOrg === String(destBranchId);
    });
  }, [warehouses, destBranchId]);

  const destWarehouseOptions = useMemo(() => {
    return destWarehouseList.map(w => ({
      value: w.id,
      label: w.isDefault ? `${w.name} (Default)` : w.name
    }));
  }, [destWarehouseList]);

  // Client-wise products (orgId null/0) can always be transferred.
  // Branch-specific products can only be transferred when source and destination are the same branch
  // and the product belongs to that branch.
  const isProductTransferable = (p) => {
    if (!p) return false;
    if (isOrgIdZeroOrNull(p.orgId)) return true;
    if (!sourceBranchId || !destBranchId) return false;
    if (String(sourceBranchId) !== String(destBranchId)) return false;
    return String(p.orgId) === String(sourceBranchId);
  };

  const handleSourceBranchChange = (branchId) => {
    setSourceBranchId(branchId);
    const branchWhs = warehouses.filter(w => {
      const wOrg = String(w.orgId || w.org_id || w.organizationId || '');
      return !wOrg || wOrg === String(branchId);
    });
    const def = branchWhs.find(w => w.isDefault) || branchWhs[0];
    setTransfer(prev => ({
      ...prev,
      sourceWarehouseId: def ? def.id : ''
    }));
  };

  const handleDestBranchChange = (branchId) => {
    setDestBranchId(branchId);
    const branchWhs = warehouses.filter(w => {
      const wOrg = String(w.orgId || w.org_id || w.organizationId || '');
      return !wOrg || wOrg === String(branchId);
    });
    const def = branchWhs.find(w => w.isDefault) || branchWhs[0];
    setTransfer(prev => ({
      ...prev,
      destWarehouseId: def ? def.id : ''
    }));
  };

  const fetchInitialData = async () => {
    try {
      const [cResp, wResp, pResp, orgResp] = await Promise.all([
        api.get('/api/v1/configurations').catch(() => null),
        api.get('/api/v1/warehouses?all=true'),
        api.get('/api/v1/products'),
        api.get('/api/v1/organizations')
      ]);

      if (cResp?.data?.data) {
        const cfg = cResp.data.data;
        const isInvOn = cfg.inventoryEnabled !== false && cfg.pm_inventory !== false;
        if (isInvOn) {
          setNonStockTransferPolicy(cfg.nonStockTransferPolicy || cfg.non_stock_transfer_policy || 'NONE');
        } else {
          setNonStockTransferPolicy('NONE');
        }
      }

      let fetchedOrgs = [];
      if (orgResp?.data?.success) {
        fetchedOrgs = orgResp.data.data || [];
        setOrganizations(fetchedOrgs);
      }

      if (wResp?.data?.success) {
        const allWh = wResp.data.data || [];
        setWarehouses(allWh);

        // Determine default source branch & warehouse
        let initialSourceBranch = currentOrgId;
        if (!initialSourceBranch && fetchedOrgs.length > 0) {
          initialSourceBranch = fetchedOrgs[0].id;
        }
        setSourceBranchId(initialSourceBranch || '');

        const srcWhs = allWh.filter(w => {
          const wOrg = String(w.orgId || w.org_id || w.organizationId || '');
          return !wOrg || wOrg === String(initialSourceBranch);
        });
        const defSrcWh = srcWhs.find(w => w.isDefault) || srcWhs[0];

        // Determine default target branch & warehouse
        const otherOrgs = fetchedOrgs.filter(o => String(o.id) !== String(initialSourceBranch));
        const initialDestBranch = otherOrgs.length > 0 ? otherOrgs[0].id : '';
        setDestBranchId(initialDestBranch || '');

        const dstWhs = allWh.filter(w => {
          const wOrg = String(w.orgId || w.org_id || w.organizationId || '');
          return !wOrg || wOrg === String(initialDestBranch);
        });
        const defDstWh = dstWhs.find(w => w.isDefault) || dstWhs[0];

        setTransfer(prev => ({
          ...prev,
          sourceWarehouseId: prev.sourceWarehouseId || (defSrcWh ? defSrcWh.id : ''),
          destWarehouseId: prev.destWarehouseId || (defDstWh ? defDstWh.id : '')
        }));
      }

      if (pResp?.data?.success) {
        const rawProducts = pResp.data.data || [];
        const eligible = rawProducts.filter(p => {
          if (p.isActive === false || p.isactive === 'N') return false;
          // Branch eligibility (client-wise vs same-branch) is applied at use time via isProductTransferable
          // Exclude manufactured/recipe products that have ingredients
          if (hasRecipeIngredients(p)) return false;
          return true;
        });
        setProducts(eligible);
      }
    } catch (err) {
      console.error("Failed to load generics:", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchDrafts = async () => {
    try {
      const resp = await api.get('/api/v1/inventory/transfers?status=DRAFT');
      if (resp.data.success) {
        const raw = resp.data.data;
        const list = Array.isArray(raw) ? raw : (raw?.content || []);
        const draftList = list.filter(d => d.status === 'DRAFT');
        setDrafts(draftList);
      }
    } catch (err) {
      console.warn("Failed to load drafts");
    }
  };

  const loadDraft = (d) => {
    setTransfer({
      id: d.id,
      transferNumber: d.transferNumber,
      transferDate: d.transferDate,
      sourceWarehouseId: d.sourceWarehouseId,
      destWarehouseId: d.destWarehouseId,
      status: d.status,
      lines: d.lines || []
    });
    const sWh = warehouses.find(w => w.id === d.sourceWarehouseId);
    if (sWh?.orgId) setSourceBranchId(sWh.orgId);
    const dWh = warehouses.find(w => w.id === d.destWarehouseId);
    if (dWh?.orgId) setDestBranchId(dWh.orgId);

    if (d.sourceWarehouseId) fetchSourceStock(d.sourceWarehouseId);
    setShowDraftModal(false);
    showToast(`Loaded ${d.transferNumber}`, "success");
  };

  const fetchSourceStock = async (whId) => {
    if (!whId) return;
    setFetchingStock(true);
    try {
      const resp = await api.get(`/api/v1/inventory/stock-overview/${whId}`);
      if (resp.data.success) {
        const stockMap = {};
        const variantSums = {};
        const hasVariantMap = {};
        const rawItems = resp.data.data || [];

        // Pass 1: Process variant entries first
        rawItems.forEach(item => {
          const rawPId = String(item.productId || '');
          const rawVId = item.variantId ? String(item.variantId) : '';
          const qty = Number(item.currentQuantity) || 0;
          const entry = { ...item, currentStock: qty };

          if (rawVId) {
            const pLower = rawPId.toLowerCase();
            const vLower = rawVId.toLowerCase();
            
            stockMap[`${rawPId}_${rawVId}`] = entry;
            stockMap[`${pLower}_${vLower}`] = entry;

            hasVariantMap[rawPId] = true;
            hasVariantMap[pLower] = true;

            variantSums[pLower] = (variantSums[pLower] || 0) + qty;
          }
        });

        // Pass 2: Process non-variant entries only if product has no variants
        rawItems.forEach(item => {
          const rawPId = String(item.productId || '');
          const rawVId = item.variantId ? String(item.variantId) : '';
          const qty = Number(item.currentQuantity) || 0;
          const entry = { ...item, currentStock: qty };

          if (!rawVId) {
            const pLower = rawPId.toLowerCase();
            if (!hasVariantMap[rawPId] && !hasVariantMap[pLower]) {
              const prev = stockMap[pLower] ? (Number(stockMap[pLower].currentStock) || 0) : 0;
              const combined = { ...entry, currentStock: prev + qty, currentQuantity: prev + qty };
              stockMap[rawPId] = combined;
              stockMap[pLower] = combined;
            }
          }
        });

        // Pass 3: Map calculated variant sums to parent product IDs
        Object.keys(variantSums).forEach(pLower => {
          const totalVariantQty = variantSums[pLower];
          const sumObj = {
            currentStock: totalVariantQty,
            currentQuantity: totalVariantQty
          };
          stockMap[pLower] = sumObj;
        });

        setSourceStock(stockMap);
      }
    } catch (err) {
      console.warn("Could not fetch stock overview:", err);
    } finally {
      setFetchingStock(false);
    }
  };

  const handleSave = async (targetStatus = 'DRAFT', confirmedStockWarning = false) => {
    const finalStatus = targetStatus === 'SUBMIT'
      ? (autoTransfer ? 'COMPLETED' : 'IN_TRANSIT')
      : targetStatus;

    if (!transfer.sourceWarehouseId) return showToast("Please select a Source Warehouse", "error");
    if (!transfer.destWarehouseId) return showToast("Please select a Target Warehouse", "error");
    if (transfer.sourceWarehouseId === transfer.destWarehouseId) return showToast("Source and Target Warehouses must be different", "error");
    if (!transfer.lines || transfer.lines.length === 0) return showToast("Please add at least one product item to your transfer cart", "error");
    
    const invalidQtyLine = transfer.lines.find(l => !l.transferQuantity || Number(l.transferQuantity) <= 0);
    if (invalidQtyLine) return showToast("Transfer quantity for all items must be at least 1", "error");

    const nonGlobalItem = transfer.lines.find(l => {
      const p = products.find(prod => String(prod.id) === String(l.productId));
      return p && !isProductTransferable(p);
    });
    if (nonGlobalItem) {
      return showToast(`Item "${nonGlobalItem.productName || 'product'}" cannot be transferred between different branches because it is not a client-wise (All Branches) product.`, "error");
    }

    if (nonStockTransferPolicy === 'BLOCK' && finalStatus !== 'DRAFT') {
      const zeroStockItem = transfer.lines.find(l => {
        const stockKey = l.variantId ? `${l.productId}_${l.variantId}` : l.productId;
        const current = (sourceStock[stockKey] || sourceStock[l.productId])?.currentStock || 0;
        return current <= 0;
      });

      if (zeroStockItem) {
        return showToast(`Cannot transfer non-stock item "${zeroStockItem.productName || 'product'}". Source stock is 0.`, "error");
      }

      const overdraftItem = transfer.lines.find(l => {
        const stockKey = l.variantId ? `${l.productId}_${l.variantId}` : l.productId;
        const current = (sourceStock[stockKey] || sourceStock[l.productId])?.currentStock || 0;
        return (Number(l.transferQuantity) || 0) > current;
      });

      if (overdraftItem) {
        return showToast(`Transfer quantity for "${overdraftItem.productName || 'product'}" exceeds available stock.`, "error");
      }
    } else if (nonStockTransferPolicy === 'WARNING' && finalStatus !== 'DRAFT' && !confirmedStockWarning) {
      const warningItems = [];
      transfer.lines.forEach(l => {
        const stockKey = l.variantId ? `${l.productId}_${l.variantId}` : l.productId;
        const current = (sourceStock[stockKey] || sourceStock[l.productId])?.currentStock || 0;
        const qty = Number(l.transferQuantity) || 0;
        if (current <= 0) {
          warningItems.push(`'${l.productName || 'product'}' is out of stock (Available: 0, Transfer: ${qty})`);
        } else if (qty > current) {
          warningItems.push(`Transfer quantity (${qty}) for '${l.productName || 'product'}' exceeds available stock (${current})`);
        }
      });
      if (warningItems.length > 0 && typeof showConfirm === 'function') {
        showConfirm({
          title: '⚠️ Stock Transfer Warning',
          message: `${warningItems.map(w => `• ${w}`).join('\n')}\n\nDo you want to continue and execute this transfer anyway?`,
          onConfirm: () => {
            handleSave(targetStatus, true);
          },
          onCancel: () => {
            showToast("Transfer cancelled. You can adjust items.", "info");
          },
          type: 'warning'
        });
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        ...transfer,
        confirmStockWarning: Boolean(confirmedStockWarning),
        transferNumber: (transfer.transferNumber === 'Auto Generated' || !transfer.transferNumber) ? null : transfer.transferNumber,
        orgId: transfer.orgId || currentOrgId,
        status: finalStatus,
        lines: transfer.lines.map(l => ({
          ...l,
          transferQuantity: Number(l.transferQuantity) || 1
        }))
      };
      const method = transfer.id ? 'put' : 'post';
      const url = transfer.id 
        ? `/api/v1/inventory/transfers/${transfer.id}` 
        : '/api/v1/inventory/transfers';
      
      const resp = await api[method](url, payload);
      
      if (resp.data.success) {
        const toastMsg = finalStatus === 'COMPLETED'
          ? 'Stock Transfer Executed Successfully!'
          : finalStatus === 'IN_TRANSIT'
          ? 'Transfer Sent for Destination Confirmation.'
          : 'Draft Saved.';
        showToast(toastMsg, "success");
        if (!confirmedStockWarning) {
          if (Array.isArray(resp.data.warnings) && resp.data.warnings.length > 0) {
            resp.data.warnings.forEach(w => showToast(w, "warning"));
          } else if (Array.isArray(resp.data.data?.warnings) && resp.data.data.warnings.length > 0) {
            resp.data.data.warnings.forEach(w => showToast(w, "warning"));
          }
        }
        setTransfer({
          transferNumber: '',
          transferDate: new Date().toISOString(),
          sourceWarehouseId: sourceWarehouseOptions[0]?.value || '',
          destWarehouseId: '',
          status: 'DRAFT',
          lines: []
        });
        setSourceStock({});
        setProductSearch("");
        fetchDrafts();
      } else {
        showToast(resp.data.message || "Failed to execute transfer", "error");
      }
    } catch (err) {
      // Only a real stock warning counts; other 409s must not show the stock popup.
      const isStockWarning =
        (err.response?.data?.message && String(err.response.data.message).startsWith('STOCK_WARNING:')) ||
        (Array.isArray(err.response?.data?.warnings) && err.response.data.warnings.length > 0);

      if (isStockWarning && typeof showConfirm === 'function') {
        const rawWarnings = err.response?.data?.warnings || [];
        let warningLines = rawWarnings;
        if (warningLines.length === 0) {
          const rawMsg = err.response?.data?.message || err.message || '';
          warningLines = rawMsg.replace('STOCK_WARNING:', '').split(';').map(s => s.trim()).filter(Boolean);
        }
        const formattedMsg = warningLines.map(w => `• ${w}`).join('\n');
        showConfirm({
          title: '⚠️ Stock Shortage Warning',
          message: `${formattedMsg || 'One or more items have insufficient stock.'}\n\nDo you want to continue and execute this transfer anyway?`,
          onConfirm: () => {
            handleSave(targetStatus, true);
          },
          onCancel: () => {
            showToast("Transfer cancelled. You can adjust items.", "info");
          },
          type: 'warning'
        });
        return;
      }
      showToast(err.response?.data?.message || err.message || "Failed to execute transfer", "error");
    } finally {
      setSaving(false);
    }
  };
  const handleClearDraft = () => {
    setTransfer({
      transferNumber: '',
      transferDate: new Date().toISOString(),
      sourceWarehouseId: sourceWarehouseOptions[0]?.value || '',
      destWarehouseId: '',
      status: 'DRAFT',
      lines: []
    });
    setSourceStock({});
    setProductSearch("");
    showToast("Cleared all", "success");
  };

  const handleCancelDraft = async () => {
    if (!transfer.id) return;
    setSaving(true);
    try {
      const payload = {
        ...transfer,
        status: "CANCELLED"
      };
      await api.put(`/api/v1/inventory/transfers/${transfer.id}`, payload);
      showToast(`Draft ${transfer.transferNumber || ''} cancelled successfully!`, "success");
      setShowCancelConfirm(false);
      handleClearDraft();
      fetchDrafts();
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to cancel draft", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAddProduct = async (product) => {
    if (!transfer.sourceWarehouseId) {
      showToast("Please select a Source Warehouse first", "error");
      setProductSearch("");
      setShowSuggestions(false);
      return;
    }

    if (!isProductTransferable(product)) {
      showToast(`Cannot transfer "${product.name}" between different branches. Only client-wise (All Branches) products are allowed.`, "error");
      setShowSuggestions(false);
      return;
    }

    if (hasRecipeIngredients(product)) {
      showToast(`Cannot transfer "${product.name}". Products with ingredients cannot be transferred.`, "error");
      setShowSuggestions(false);
      return;
    }

    const stockObj = sourceStock[product.id] || sourceStock[String(product.id).toLowerCase()];
    const currentStock = stockObj ? (Number(stockObj.currentStock) || 0) : 0;

    if (nonStockTransferPolicy === 'BLOCK' && currentStock <= 0) {
      showToast(`"${product.name}" is out of stock in the selected warehouse.`, "error");
      setShowSuggestions(false);
      return;
    }

    if (nonStockTransferPolicy === 'WARNING' && currentStock <= 0) {
      showToast(`Warning: "${product.name}" is out of stock in source warehouse.`, "error");
    }

    const hasVars = Boolean(
      product.hasVariants ||
      product.has_variants ||
      product.isVariant ||
      product.is_variant ||
      Number(product.variantCount || product.variant_count || 0) > 0 ||
      (Array.isArray(product.variantMappings) && product.variantMappings.length > 0) ||
      (Array.isArray(product.variantPricings) && product.variantPricings.length > 0)
    );

    if (hasVars) {
      setShowSuggestions(false);
      let fullProduct = product;
      try {
        const res = await api.get(`/api/v1/products/${product.id}`);
        if (res.data?.success && res.data?.data) {
          fullProduct = res.data.data;
        }
      } catch (e) {
        console.warn('Failed to fetch full product details for variant selector:', e);
      }
      setActiveVariantProduct(fullProduct);
    } else {
      addProductToTransferLine(product, null);
    }
  };

  const addProductToTransferLine = (product, selectedVariant = null) => {
    if (!transfer.sourceWarehouseId) {
      showToast("Please select a Source Warehouse first", "error");
      setProductSearch("");
      setShowSuggestions(false);
      return;
    }

    if (!isProductTransferable(product)) {
      showToast(`Cannot transfer "${product.name}" between different branches. Only client-wise (All Branches) products are allowed.`, "error");
      setProductSearch("");
      setShowSuggestions(false);
      return;
    }

    if (hasRecipeIngredients(product)) {
      showToast(`Cannot transfer "${product.name}". Products with ingredients cannot be transferred.`, "error");
      setShowSuggestions(false);
      return;
    }

    const variantId = selectedVariant ? selectedVariant.id : null;
    const variantLabel = selectedVariant ? selectedVariant.label : null;

    const displayName = variantLabel ? `${product.name} (${variantLabel})` : product.name;

    let available = 0;
    if (variantId) {
      const vKey = `${product.id}_${variantId}`;
      const vObj = sourceStock[vKey];
      available = vObj ? (Number(vObj.currentStock ?? vObj.currentQuantity) || 0) : 0;
    } else {
      const pObj = sourceStock[product.id];
      available = pObj ? (Number(pObj.currentStock ?? pObj.currentQuantity) || 0) : 0;
    }

    if (nonStockTransferPolicy === 'BLOCK' && available <= 0) {
      showToast(`Cannot add "${displayName}". 0 stock available in source warehouse.`, "error");
      setProductSearch("");
      setShowSuggestions(false);
      return;
    }

    if (nonStockTransferPolicy === 'WARNING' && available <= 0) {
      showToast(`Warning: "${displayName}" is out of stock in source warehouse.`, "error");
    }

    const existingIdx = transfer.lines.findIndex(l => 
      String(l.productId) === String(product.id) &&
      (variantId ? String(l.variantId) === String(variantId) : !l.variantId)
    );

    if (existingIdx >= 0) {
      const currentQty = Number(transfer.lines[existingIdx].transferQuantity) || 0;
      if (nonStockTransferPolicy === 'BLOCK' && currentQty + 1 > available) {
        showToast(`Cannot add more "${displayName}". Maximum available stock is ${available} units.`, "error");
        setProductSearch("");
        setShowSuggestions(false);
        return;
      }
      if (nonStockTransferPolicy === 'WARNING' && currentQty + 1 > available) {
        showToast(`Warning: Transfer quantity (${currentQty + 1}) for "${displayName}" exceeds available stock (${available} units).`, "warning");
      }
      const newLines = [...transfer.lines];
      newLines[existingIdx].transferQuantity = currentQty + 1;
      setTransfer({ ...transfer, lines: newLines });
    } else {
      setTransfer({ 
        ...transfer, 
        lines: [
          ...transfer.lines, 
          { 
            productId: product.id, 
            variantId: variantId, 
            productName: displayName, 
            transferQuantity: 1 
          }
        ] 
      });
    }
    setProductSearch("");
    setShowSuggestions(false);
  };

  const updateLineQty = (index, value, maxStock = Infinity) => {
    if (value === '' || value === null || value === undefined) {
      const newLines = [...transfer.lines];
      newLines[index].transferQuantity = '';
      setTransfer({ ...transfer, lines: newLines });
      return;
    }

    const linePrecision = uomPrecisionOf(products.find(prod => prod.id === transfer.lines[index]?.productId) || transfer.lines[index]);
    const minQty = minQtyFor(linePrecision);
    const rawNum = parseQty(value, linePrecision);
    if (isNaN(rawNum) || rawNum < minQty) {
      const newLines = [...transfer.lines];
      newLines[index].transferQuantity = minQty;
      setTransfer({ ...transfer, lines: newLines });
      return;
    }

    let qty = rawNum;
    if (nonStockTransferPolicy === 'BLOCK' && transfer.sourceWarehouseId && maxStock < Infinity && qty > maxStock) {
      qty = Math.max(minQty, maxStock);
      showToast(`Quantity capped at available stock (${maxStock} units)`, "error");
    } else if (nonStockTransferPolicy === 'WARNING' && transfer.sourceWarehouseId && maxStock < Infinity && qty > maxStock) {
      showToast(`Warning: Transfer quantity (${qty}) exceeds available stock (${maxStock} units).`, "warning");
    }

    const newLines = [...transfer.lines];
    newLines[index].transferQuantity = qty;
    setTransfer({ ...transfer, lines: newLines });
  };

  const removeLine = (index) => {
    const newLines = transfer.lines.filter((_, i) => i !== index);
    setTransfer({ ...transfer, lines: newLines });
  };

  if (loading) return <div className="loading-state">Loading Module...</div>;

  const totalItems = transfer.lines.length;
  const totalUnits = transfer.lines.reduce((sum, line) => sum + (Number(line.transferQuantity) || 0), 0);
  const maxQtyPrecision = Math.max(0, ...transfer.lines.map(l => uomPrecisionOf(products.find(prod => prod.id === l.productId) || l)));

  const swapRouting = () => {
    const nextSourceBranch = destBranchId;
    const nextDestBranch = sourceBranchId;
    const nextSourceWh = transfer.destWarehouseId;
    const nextDestWh = transfer.sourceWarehouseId;

    setSourceBranchId(nextSourceBranch);
    setDestBranchId(nextDestBranch);
    setTransfer(prev => ({
      ...prev,
      sourceWarehouseId: nextSourceWh,
      destWarehouseId: nextDestWh
    }));
  };

  const getBranchName = (bId) => organizations.find(o => String(o.id) === String(bId))?.name || '';

  const getSourceWhName = () => {
    const w = warehouses.find(wh => wh.id === transfer.sourceWarehouseId);
    if (!w) return 'Origin';
    const bName = getBranchName(w.orgId || sourceBranchId);
    return bName ? `${w.name} (${bName})` : w.name;
  };

  const getDestWhName = () => {
    const w = warehouses.find(wh => wh.id === transfer.destWarehouseId);
    if (!w) return 'Target';
    const bName = getBranchName(w.orgId || destBranchId);
    return bName ? `${w.name} (${bName})` : w.name;
  };

  const transferableProducts = products.filter(isProductTransferable);

  const filteredSuggestions = productSearch.trim() === ""
    ? transferableProducts.slice(0, 15)
    : transferableProducts.filter(p =>
        (p.name || "").toLowerCase().includes(productSearch.toLowerCase()) || 
        (p.productCode || "").toLowerCase().includes(productSearch.toLowerCase())
      ).slice(0, 15);

  return (
    <DashboardLayout title="" showBack={true}>
      <div className="premium-fluid-wrapper">
        <div className="fluid-grid">
          <div className="fluid-main">
            
            <div className="premium-card routing-hub-card">
              <div className="hub-content">
                {/* SOURCE BRANCH & WAREHOUSE */}
                <div className="hub-branch-group source">
                  <div className="hub-inputs-row">
                    <div className="wh-field">
                      <div className="wh-label-row">
                        <FaBuilding className="wh-icon src" />
                        <span className="wh-label">Source Branch <span style={{ color: '#ef4444' }}>*</span></span>
                      </div>
                      <NiceSelect 
                        placeholder="Select Source Branch..."
                        options={branchOptions}
                        value={sourceBranchId}
                        onChange={handleSourceBranchChange}
                      />
                    </div>

                    <div className="wh-field">
                      <div className="wh-label-row">
                        <FaWarehouse className="wh-icon src" />
                        <span className="wh-label">Source Warehouse <span style={{ color: '#ef4444' }}>*</span></span>
                      </div>
                      <NiceSelect 
                        placeholder="Select Source Warehouse..."
                        options={sourceWarehouseOptions}
                        value={transfer.sourceWarehouseId}
                        onChange={(val) => setTransfer({...transfer, sourceWarehouseId: val})}
                        disabled={sourceWarehouseOptions.length === 0}
                      />
                    </div>
                  </div>
                </div>

                {/* SWAP BUTTON */}
                <button className="hub-interchange" onClick={swapRouting} title="Swap Source & Target">
                  <FaExchangeAlt />
                </button>

                {/* TARGET BRANCH & WAREHOUSE */}
                <div className="hub-branch-group target">
                  <div className="hub-inputs-row">
                    <div className="wh-field">
                      <div className="wh-label-row">
                        <FaBuilding className="wh-icon dst" />
                        <span className="wh-label">Target Branch <span style={{ color: '#ef4444' }}>*</span></span>
                      </div>
                      <NiceSelect 
                        placeholder="Select Target Branch..."
                        options={branchOptions}
                        value={destBranchId}
                        onChange={handleDestBranchChange}
                      />
                    </div>

                    <div className="wh-field">
                      <div className="wh-label-row">
                        <FaWarehouse className="wh-icon dst" />
                        <span className="wh-label">Target Warehouse <span style={{ color: '#ef4444' }}>*</span></span>
                      </div>
                      <NiceSelect 
                        placeholder="Select Target Warehouse..."
                        options={destWarehouseOptions}
                        value={transfer.destWarehouseId}
                        onChange={(val) => setTransfer({...transfer, destWarehouseId: val})}
                        disabled={destWarehouseOptions.length === 0}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {transfer.sourceWarehouseId && transfer.sourceWarehouseId === transfer.destWarehouseId && (
              <div className="premium-alert error" style={{marginBottom: '24px', marginTop: '-12px'}}>Source and destination cannot be identical.</div>
            )}

            <div className="search-wrap catalog-search-wrap" ref={searchWrapRef}>
              <div className="search-bar product">
                <FaSearch className="search-icon" />
                <input 
                  type="text" 
                  placeholder="Search products..."
                  value={productSearch}
                  onChange={(e) => {
                    setProductSearch(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                />
                {productSearch && (
                  <button className="clear-search" onClick={() => setProductSearch("")}>&times;</button>
                )}
              </div>
                 
                 {showSuggestions && (
                   <div className="suggestions-popover">
                     {filteredSuggestions.length === 0 ? (
                      <div className="no-sug">Catalog item not found.</div>
                    ) : (
                      filteredSuggestions.map(p => {
                        const stockObj = sourceStock[p.id] || sourceStock[String(p.id).toLowerCase()];
                        const currentStock = stockObj ? stockObj.currentStock : 0;
                        const hasSource = !!transfer.sourceWarehouseId;
                        return (
                          <div 
                            key={p.id} 
                            className="sug-item" 
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleAddProduct(p);
                            }}
                          >
                             <div className="sug-left">
                               <div className="sug-name">{p.name} {p.productCode ? `(#${p.productCode})` : ''}</div>
                               <div className="sug-cat">{p.categoryName || 'General'}</div>
                             </div>
                             {hasSource && (
                               <div className={`sug-stock ${currentStock > 0 ? 'instock' : 'outofstock'}`}>
                                 <span style={{ fontSize: '9px', lineHeight: 1 }}>●</span> {formatQty(currentStock, uomPrecisionOf(p))} Available
                               </div>
                             )}
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="premium-card cart-card" style={{marginTop: '0'}}>
                <div className="cart-table-wrapper">
                {transfer.lines.length === 0 ? (
                    <div className="empty-cart-classic">
                      <div className="empty-cart-icon-box"><FaBoxOpen /></div>
                      <p className="empty-primary">Your transfer cart is empty</p>
                      <span className="empty-secondary">Add products from our catalog to begin document preparation.</span>
                    </div>
                ) : (
                    <>
                    <table className="classic-cart-table">
                      <thead>
                        <tr>
                          <th className="col-idx">#</th>
                          <th className="col-product">Product</th>
                          <th className="col-qty">Transfer Qty</th>
                          <th className="col-status">Source Stock</th>
                          <th className="col-action"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {transfer.lines.map((line, idx) => {
                          const p = products.find(prod => prod.id === line.productId);
                          if (!p) return null;

                          const stockKey = line.variantId ? `${line.productId}_${line.variantId}` : line.productId;
                          const stockObj = sourceStock[stockKey];
                          const currentStock = stockObj ? (Number(stockObj.currentStock) || 0) : 0;
                          const overdraft = !!transfer.sourceWarehouseId && line.transferQuantity > currentStock;

                          return (
                            <tr key={idx} className={overdraft ? 'row-overstocked' : ''}>
                              <td className="col-idx">{idx + 1}</td>
                              <td className="col-product">
                                <div className="p-name">{line.productName || p.name}</div>
                                <div className="p-meta">
                                   {p.productCode && <span className="p-sku">#{p.productCode}</span>}
                                   <span className="p-category">{p.categoryName}</span>
                                </div>
                              </td>
                              <td className="col-qty">
                                <div className="classic-qty-group">
                                   <button 
                                     type="button"
                                     className="qty-btn" 
                                     onClick={() => updateLineQty(idx, (Number(line.transferQuantity) || 1) - 1, currentStock)}
                                     disabled={(Number(line.transferQuantity) || 1) <= 1}
                                   >
                                     <FaMinus />
                                   </button>
                                   <PrecisionQtyInput
                                     className="qty-input"
                                     value={line.transferQuantity}
                                     precision={uomPrecisionOf(p)}
                                     onCommit={(raw) => updateLineQty(idx, raw, currentStock)}
                                     onBlur={() => {
                                       if (!line.transferQuantity || Number(line.transferQuantity) < minQtyFor(uomPrecisionOf(p))) {
                                         updateLineQty(idx, minQtyFor(uomPrecisionOf(p)), currentStock);
                                       }
                                     }}
                                   />
                                   <button 
                                     type="button"
                                     className="qty-btn" 
                                     onClick={() => updateLineQty(idx, (Number(line.transferQuantity) || 1) + 1, currentStock)}
                                     disabled={nonStockTransferPolicy === 'BLOCK' && transfer.sourceWarehouseId && (Number(line.transferQuantity) || 1) >= currentStock}
                                   >
                                     <FaPlus />
                                   </button>
                                </div>
                              </td>
                               <td className="col-status">
                                 {transfer.sourceWarehouseId ? (
                                   <div className={`classic-pill ${overdraft ? 'danger' : 'success'}`}>
                                      {formatQty(currentStock, uomPrecisionOf(p))} Available
                                   </div>
                                 ) : (
                                   <div className="classic-pill neutral">--</div>
                                 )}
                               </td>
                              <td className="col-action">
                                <button className="classic-trash" onClick={() => removeLine(idx)}><FaTrash/></button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>

                    <div className="mobile-cart-list">
                      {transfer.lines.map((line, idx) => {
                        const p = products.find(prod => prod.id === line.productId);
                        if (!p) return null;
                        const stockKey = line.variantId ? `${line.productId}_${line.variantId}` : line.productId;
                        const stockObj = sourceStock[stockKey];
                        const currentStock = stockObj ? (Number(stockObj.currentStock) || 0) : 0;
                        const overdraft = !!transfer.sourceWarehouseId && line.transferQuantity > currentStock;

                        return (
                          <div key={idx} className={`mobile-cart-item ${overdraft ? 'overstocked' : ''}`}>
                            <div className="m-item-head">
                              <div className="m-item-info">
                                <span className="m-item-name">{line.productName || p.name}</span>
                                <span className="m-item-meta">{p.productCode && `#${p.productCode} • `}{p.categoryName}</span>
                              </div>
                              <button className="m-item-remove" onClick={() => removeLine(idx)}><FaTrash /></button>
                            </div>
                            <div className="m-item-controls">
                               <div className="stock-info">
                                 {transfer.sourceWarehouseId ? (
                                   <span className={`stock-pill ${overdraft ? 'danger' : 'success'}`}>
                                     Stock: {formatQty(currentStock, uomPrecisionOf(p))}
                                   </span>
                                 ) : <span className="stock-pill">No Source</span>}
                               </div>
                               <div className="classic-qty-group small">
                                 <button 
                                   type="button"
                                   className="qty-btn" 
                                   onClick={() => updateLineQty(idx, (Number(line.transferQuantity) || 1) - 1, currentStock)}
                                   disabled={(Number(line.transferQuantity) || 1) <= 1}
                                 >
                                   <FaMinus />
                                 </button>
                                 <PrecisionQtyInput
                                     className="qty-input"
                                     value={line.transferQuantity}
                                     precision={uomPrecisionOf(p)}
                                     onCommit={(raw) => updateLineQty(idx, raw, currentStock)}
                                     onBlur={() => {
                                       if (!line.transferQuantity || Number(line.transferQuantity) < minQtyFor(uomPrecisionOf(p))) {
                                         updateLineQty(idx, minQtyFor(uomPrecisionOf(p)), currentStock);
                                       }
                                     }}
                                   />
                                 <button 
                                   type="button"
                                   className="qty-btn" 
                                   onClick={() => updateLineQty(idx, (Number(line.transferQuantity) || 1) + 1, currentStock)}
                                   disabled={nonStockTransferPolicy === 'BLOCK' && transfer.sourceWarehouseId && (Number(line.transferQuantity) || 1) >= currentStock}
                                 >
                                   <FaPlus />
                                 </button>
                               </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    </>
                )}
                </div>
            </div>
          </div>

          <div className="fluid-sidebar">
             <div className="premium-card summary-card">
                <div className="summary-card-header">
                  <h3 className="comp-summary-title">Process Summary</h3>
                  <div className="header-actions">
                    {Array.isArray(drafts) && drafts.length > 0 && (
                      <button 
                        type="button"
                        className="drafts-header-btn" 
                        onClick={() => setShowDraftModal(true)} 
                        title="Load Pending Drafts"
                      >
                        <FaFolderOpen /> Drafts ({drafts.length})
                      </button>
                    )}
                    <Link href="/owner/stock-transfer-reports" className="history-header-btn" title="View Transfer History">
                      <FaHistory /> History
                    </Link>
                  </div>
                </div>
                
                <div className="summary-list">
                  {Boolean(transfer.transferNumber) && (
                    <div className="sm-item">
                      <span className="sm-label">Document:</span>
                      <span className="sm-value">{transfer.transferNumber}</span>
                    </div>
                  )}
                  <div className="sm-item">
                    <span className="sm-label">Origin:</span>
                    <span className="sm-value">{getSourceWhName()}</span>
                  </div>
                  <div className="sm-item">
                    <span className="sm-label">Target:</span>
                    <span className="sm-value">{getDestWhName()}</span>
                  </div>
                </div>

                <div className="comp-stats-box">
                  <div className="cs-row">
                    <span>No. of Products</span>
                    <span className="cs-val">{totalItems}</span>
                  </div>
                  <div className="cs-row accent">
                    <span>Total Transfer Units</span>
                    <span className="cs-val">{formatQty(totalUnits, maxQtyPrecision)}</span>
                  </div>
                </div>

                {/* Transfer Notes / Remarks */}
                <div className="notes-box-wrap" style={{ marginTop: '16px', marginBottom: '16px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '6px' }}>
                    Transfer Notes / Remarks
                  </label>
                  <textarea 
                    className="premium-textarea" 
                    placeholder="Add transfer notes or remarks here..."
                    rows={2}
                    value={transfer.notes || ''}
                    onChange={(e) => setTransfer({...transfer, notes: e.target.value})}
                    style={{ width: '100%', borderRadius: '8px', border: '1px solid #cbd5e1', padding: '8px 10px', fontSize: '12px', resize: 'vertical' }}
                  />
                </div>

                {/* Auto Transfer Toggle */}
                <div className="auto-transfer-toggle">
                  <button
                    className={`att-btn ${autoTransfer ? 'att-on' : 'att-off'}`}
                    onClick={() => setAutoTransfer(!autoTransfer)}
                    type="button"
                  >
                    <div className="att-track">
                      <div className="att-thumb" />
                    </div>
                    <div className="att-text">
                      <span className="att-label">Auto Transfer</span>
                      <span className="att-desc">
                        {autoTransfer
                          ? 'Stock moves immediately on submit'
                          : 'Requires confirmation from target warehouse'}
                      </span>
                    </div>
                  </button>
                </div>

                <div className="comp-action-stack">
                   <button 
                     className={`action-prime ${autoTransfer ? 'prime-green' : ''}`}
                     onClick={() => handleSave('SUBMIT')}
                     disabled={saving}
                   >
                     {saving ? '...' : autoTransfer ? 'Transfer Now' : 'Send for Confirmation'}
                   </button>
                   
                   <button 
                     className="action-sec"
                     onClick={() => handleSave('DRAFT')}
                     disabled={saving}
                   >
                     <FaSave /> Save as Draft
                   </button>

                   <button 
                     type="button"
                     className="action-sec clear-all-btn"
                     onClick={handleClearDraft}
                     disabled={saving}
                     style={{ background: '#f8fafc', color: '#475569', borderColor: '#cbd5e1' }}
                   >
                     <FaTimesCircle /> Clear All
                   </button>

                   <Link href="/owner/stock-transfer-reports" className="action-history">
                     <FaHistory /> Transfer History
                   </Link>
                </div>
             </div>
          </div>
        </div>

        {/* Sticky Mobile Action Bar */}
        {transfer.lines.length > 0 && (
          <div className="mobile-action-bar">
            <div className="ma-info">
              <span className="ma-qty">{formatQty(totalUnits, maxQtyPrecision)} Units</span>
              <span className="ma-count">{totalItems} Products</span>
            </div>
            <button className={`ma-btn ${autoTransfer ? 'ma-btn-green' : ''}`} onClick={() => handleSave('SUBMIT')}>
              {autoTransfer ? 'Transfer Now' : 'Send for Confirm'}
            </button>
          </div>
        )}

        {showDraftModal && (
          <div className="draft-modal-overlay" onClick={() => setShowDraftModal(false)}>
            <div className="draft-modal" onClick={e => e.stopPropagation()}>
              <div className="modal-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>Draft Orders ({drafts.length})</h3>
                <button 
                  type="button" 
                  onClick={() => setShowDraftModal(false)}
                  style={{ background: '#f1f5f9', border: 'none', width: '28px', height: '28px', borderRadius: '6px', cursor: 'pointer', fontSize: '16px', fontWeight: 800, color: '#475569', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  title="Close"
                >
                  <FaTimes />
                </button>
              </div>
              <div className="modal-body">
                {(!Array.isArray(drafts) || drafts.length === 0) ? (
                  <div className="no-drafts">No pending drafts found.</div>
                ) : (
                  <div className="draft-grid">
                    {drafts.map(d => {
                      const itemCount = (d.lines || d.items || []).length;
                      return (
                        <div key={d.id} className="draft-tile" onClick={() => loadDraft(d)}>
                          <div className="tile-main">
                            <span className="tile-id">{d.transferNumber}</span>
                            <span className="tile-date">{formatTzDate(d.transferDate, timezone, { format: 'date' })}</span>
                          </div>
                          <div className="tile-route">
                            {warehouses.find(w => w.id === d.sourceWarehouseId)?.name || 'N/A'} &rarr; {warehouses.find(w => w.id === d.destWarehouseId)?.name || 'N/A'}
                          </div>
                          <div className="tile-foot" style={{ marginTop: '6px', fontSize: '12px', color: '#64748b', fontWeight: 600 }}>
                            <span>{itemCount} item{itemCount !== 1 ? 's' : ''}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Cancel Draft Confirmation Modal */}
        {showCancelConfirm && (
          <div className="draft-modal-overlay" onClick={() => setShowCancelConfirm(false)}>
            <div className="draft-modal" style={{ maxWidth: '420px', borderTop: '3px solid #ef4444' }} onClick={e => e.stopPropagation()}>
              <div className="modal-head">
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#dc2626' }}>
                  <FaExclamationTriangle /> Cancel Draft Transfer?
                </h3>
                <button className="invoke-btn" onClick={() => setShowCancelConfirm(false)}>&times;</button>
              </div>
              <div className="modal-body" style={{ padding: '20px' }}>
                <p style={{ margin: '0 0 20px', fontSize: '14px', color: '#334155' }}>
                  Are you sure you want to cancel draft <strong>{transfer.transferNumber || 'document'}</strong>? This action will mark the draft as CANCELLED and clear the form.
                </p>
                <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                  <button 
                    type="button"
                    className="action-sec" 
                    style={{ width: 'auto', padding: '10px 18px' }}
                    onClick={() => setShowCancelConfirm(false)}
                  >
                    Keep Draft
                  </button>
                  <button 
                    type="button"
                    className="action-prime" 
                    style={{ width: 'auto', padding: '10px 18px', background: '#dc2626' }}
                    disabled={saving}
                    onClick={handleCancelDraft}
                  >
                    {saving ? 'Cancelling...' : 'Yes, Cancel Draft'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Variant Selector Modal */}
        {activeVariantProduct && (
          <VariantSelector
            product={activeVariantProduct}
            isPurchaseMode={true}
            stockMap={sourceStock}
            onClose={() => setActiveVariantProduct(null)}
            onSelect={(selectedVariant) => {
              addProductToTransferLine(activeVariantProduct, selectedVariant);
              setActiveVariantProduct(null);
            }}
            themeColor="#ea580c"
            themeSoftColor="#fff7ed"
            themeDarkColor="#c2410c"
          />
        )}
      </div>

      <style jsx>{`
        /* Re-Stabilized Professional Layout */
        .premium-fluid-wrapper { width: 100%; padding: 16px; background: #f8fafc; min-height: 100vh; font-family: 'Inter', sans-serif; }
        .fluid-grid { display: flex; gap: 16px; align-items: flex-start; max-width: 1500px; margin: 0 auto; width: 100%; }
        .fluid-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
        .fluid-sidebar { width: 320px; flex-shrink: 0; position: sticky; top: 16px; }

        .premium-card { background: white; border-radius: 8px; padding: 16px; border: 1px solid #e2e8f0; }
        .premium-alert.error { background: #fef2f2; border: 1px solid #fee2e2; color: #b91c1c; padding: 12px 16px; border-radius: 10px; font-size: 13px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
        .mobile-action-bar { display: none; }
        
        /* Routing Hub Branch & Warehouse Selectors */
        .routing-hub-card { border-top: 3px solid #f97316; padding: 16px; }
        .hub-content { display: flex; align-items: center; gap: 14px; width: 100%; }
        .hub-branch-group { 
          flex: 1; 
          background: #f8fafc; 
          border: 1px solid #e2e8f0; 
          border-radius: 12px; 
          padding: 12px 14px; 
        }
        .hub-branch-group.source { border-left: 3.5px solid #f97316; }
        .hub-branch-group.target { border-left: 3.5px solid #3b82f6; }
        .hub-inputs-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .wh-field { flex: 1; min-width: 0; }
        .wh-label-row { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
        .wh-icon { font-size: 12px; }
        .wh-icon.src { color: #f97316; }
        .wh-icon.dst { color: #3b82f6; }
        .wh-label { font-size: 10px; font-weight: 800; color: #475569; text-transform: uppercase; letter-spacing: 0.04em; }
        .hub-interchange { 
          width: 36px; 
          height: 36px; 
          border-radius: 50%; 
          border: 1.5px solid #e2e8f0; 
          background: white; 
          color: #f97316; 
          display: flex; 
          align-items: center; 
          justify-content: center; 
          cursor: pointer; 
          transition: all 0.2s; 
          flex-shrink: 0; 
          box-shadow: 0 2px 6px rgba(0,0,0,0.06); 
        }
        .hub-interchange:hover { 
          background: #f97316; 
          color: white; 
          border-color: #f97316; 
          transform: rotate(180deg) scale(1.05); 
        }

        @media (max-width: 900px) {
          .hub-content { flex-direction: column; align-items: stretch; gap: 10px; }
          .hub-inputs-row { grid-template-columns: 1fr; }
          .hub-interchange { align-self: center; margin: 2px 0; }
        }

        /* Search Bar Brand Overhaul */
        .search-wrap { position: relative; width: 100%; }
        .search-bar.product { display: flex; align-items: center; border: 2px solid #e2e8f0; border-radius: 12px; height: 56px; padding: 0 20px; background: #fff; transition: 0.3s; }
        .search-bar.product:focus-within { border-color: #f97316; box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.1); }
        .search-icon { color: #f97316; font-size: 18px; }
        .search-bar.product input { flex: 1; border: none; outline: none; padding-left: 15px; font-size: 16px; font-weight: 600; color: #0f172a; }
        .search-bar.product input::placeholder { color: #94a3b8; }
        .clear-search { background: none; border: none; font-size: 20px; color: #94a3b8; cursor: pointer; }

        .suggestions-popover { position: absolute; top: calc(100% + 8px); left: 0; right: 0; background: white; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.1); z-index: 1000; max-height: 400px; overflow-y: auto; }
        .sug-item { padding: 12px 20px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; border-bottom: 1px solid #f1f5f9; }
        .sug-item:hover { background: #fff7ed; }
        .sug-name { font-size: 14px; font-weight: 700; color: #0f172a; }
        .sug-cat { font-size: 11px; color: #f97316; font-weight: 700; text-transform: uppercase; }
        .sug-stock { font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 20px; display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; }
        .sug-stock.instock { background: #dcfce7 !important; color: #15803d !important; border: 1px solid #86efac !important; }
        .sug-stock.outofstock { background: #fef2f2 !important; color: #dc2626 !important; border: 1px solid #fca5a5 !important; }
        .no-sug { padding: 20px; text-align: center; color: #64748b; font-size: 13px; font-weight: 600; }

        /* Manifest Table Overhaul */
        .cart-table-wrapper { margin-top: 0; width: 100%; overflow-x: auto; }
        .classic-cart-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        .classic-cart-table th { padding: 12px 16px; font-size: 10px; font-weight: 800; color: #64748b; text-transform: uppercase; border-bottom: 2px solid #f1f5f9; text-align: left; background: #fcfcfd; }
        .classic-cart-table td { padding: 14px 16px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
        
        .col-idx { width: 40px; }
        .col-product { width: auto; }
        .col-qty { width: 260px; min-width: 240px; padding: 12px 16px; white-space: nowrap; }
        .col-status { width: 180px; min-width: 150px; padding: 12px 16px; white-space: nowrap; text-align: left; }
        @media (max-width: 768px) {
          .col-qty { width: auto; min-width: 200px; padding: 10px 8px; }
          .col-status { min-width: 120px; padding: 10px 8px; }
          .classic-qty-group { gap: 4px; }
          :global(.qty-input) { width: 64px; min-width: 64px; }
        }
        .col-status .classic-pill { display: inline-block; }
        .col-action { width: 60px; text-align: right; }

        .p-name { font-size: 14px; font-weight: 800; color: #0f172a; margin-bottom: 1px; }
        .p-meta { display: flex; align-items: center; gap: 8px; font-size: 10px; font-weight: 700; }
        .p-sku { color: #94a3b8; }
        .p-category { color: #f97316; text-transform: uppercase; }

        /* Tactical Qty Control */
        .classic-qty-group { display: flex; align-items: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px; width: fit-content; gap: 2px; position: relative; z-index: 2; flex-shrink: 0; }
        .qty-btn { width: 28px; height: 28px; border-radius: 7px; border: none; background: white; cursor: pointer; color: #0f172a; display: flex; align-items: center; justify-content: center; font-size: 11px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); transition: 0.2s; }
        .qty-btn:hover:not(:disabled) { background: #f97316; color: white; transform: translateY(-1px); }
        .qty-btn:disabled { opacity: 0.35; cursor: not-allowed; }
        :global(.qty-input) { width: 76px; min-width: 76px; height: 28px; padding: 0 4px; border: 1px solid #cbd5e1; border-radius: 6px; text-align: center; font-size: 14px; font-weight: 800; color: #000000; outline: none; background: #ffffff; opacity: 1; transition: 0.2s; -moz-appearance: textfield; }
        :global(.qty-input)::-webkit-outer-spin-button, :global(.qty-input)::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        :global(.qty-input):focus { border-color: #f97316; box-shadow: 0 0 0 2px rgba(249, 115, 22, 0.2); }

        .classic-pill { font-size: 10px; font-weight: 800; }
        .classic-pill.success { color: #166534; }
        .classic-pill.danger { color: #991b1b; }

        .classic-trash { background: none; border: none; color: #ef4444; width: 32px; height: 32px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 16px; opacity: 0.7; }

        .premium-textarea { width: 100%; min-height: 80px; border: 1px solid #cbd5e1; border-radius: 12px; padding: 12px; font-family: inherit; font-size: 14px; font-weight: 600; color: #0f172a !important; background: #ffffff !important; resize: vertical; margin-top: 8px; outline: none; }
        .premium-textarea:focus { border-color: #f97316; box-shadow: 0 0 0 3px rgba(249, 115, 22, 0.15); }

        /* Compact Summary Sidebar Re-Polished */
        .summary-card-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #f1f5f9; }
        .comp-summary-title { font-size: 15px; font-weight: 800; color: #0f172a; margin: 0; }
        .header-actions { display: flex; align-items: center; gap: 10px; }

        .drafts-header-btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; background: #fff7ed; color: #ea580c; border: 1.5px solid #fed7aa; border-radius: 8px; font-size: 12px; font-weight: 700; cursor: pointer; transition: all 0.2s ease; box-shadow: 0 1px 2px rgba(234, 88, 12, 0.05); }
        .drafts-header-btn:hover { background: #ea580c; color: #ffffff; border-color: #ea580c; box-shadow: 0 4px 10px rgba(234, 88, 12, 0.25); transform: translateY(-1px); }

        .history-header-btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; background: #f8fafc; color: #475569; border: 1.5px solid #e2e8f0; border-radius: 8px; font-size: 12px; font-weight: 700; text-decoration: none; transition: all 0.2s ease; }
        .history-header-btn:hover { background: #0f172a; color: #ffffff; border-color: #0f172a; box-shadow: 0 4px 10px rgba(15, 23, 42, 0.15); transform: translateY(-1px); }

        .action-history { display: flex; align-items: center; justify-content: center; gap: 8px; background: #f8fafc; color: #475569; border: 1px solid #cbd5e1; padding: 12px; border-radius: 12px; font-size: 13px; font-weight: 700; text-decoration: none; transition: all 0.2s; margin-top: 4px; }
        .action-history:hover { background: #0f172a; color: white; border-color: #0f172a; }
        .summary-list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 20px; }
        .sm-item { display: flex; justify-content: space-between; font-size: 12px; color: #1e293b; }
        .sm-label { font-weight: 600; color: #64748b; }
        .sm-value { font-weight: 700; color: #0f172a; text-align: right; }

        .comp-stats-box { background: #f1f5f9; border-radius: 8px; padding: 14px; margin-bottom: 20px; }
        .cs-row { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 600; color: #475569; margin-bottom: 6px; }
        .cs-row.accent { padding-top: 8px; border-top: 1px dashed #cbd5e1; margin-top: 8px; color: #0f172a; }
        .cs-val { font-size: 14px; font-weight: 800; color: #0f172a; }
        .comp-action-stack { display: flex; flex-direction: column; gap: 12px; width: 100%; }
        .action-prime { background: #f97316; color: white; border: none; padding: 16px; border-radius: 12px; font-size: 14px; font-weight: 800; cursor: pointer; width: 100%; box-shadow: 0 4px 12px rgba(249, 115, 22, 0.2); transition: all 0.2s; }
        .action-prime.prime-green { background: linear-gradient(135deg, #10b981, #059669); box-shadow: 0 4px 12px rgba(16, 185, 129, 0.3); }
        .action-prime:hover:not(:disabled) { transform: translateY(-1px); opacity: 0.92; }
        .action-prime:disabled { opacity: 0.5; cursor: not-allowed; }
        .action-sec { background: #fff; color: #0f172a; border: 2px solid #e2e8f0; padding: 12px; border-radius: 12px; font-size: 13px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; cursor: pointer; }

        /* Auto Transfer Toggle */
        .auto-transfer-toggle { margin-bottom: 16px; }
        .att-btn { width: 100%; background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 14px; padding: 14px 16px; display: flex; align-items: center; gap: 14px; cursor: pointer; transition: all 0.2s; text-align: left; }
        .att-btn.att-on { background: #ecfdf5; border-color: #6ee7b7; }
        .att-btn.att-off { background: #f8fafc; border-color: #e2e8f0; }
        .att-btn:hover { border-color: #f97316; }
        .att-track { width: 40px; height: 22px; border-radius: 11px; background: #cbd5e1; flex-shrink: 0; position: relative; transition: background 0.2s; }
        .att-on .att-track { background: #10b981; }
        .att-thumb { width: 18px; height: 18px; border-radius: 50%; background: white; position: absolute; top: 2px; left: 2px; transition: left 0.2s; box-shadow: 0 1px 4px rgba(0,0,0,0.2); }
        .att-on .att-thumb { left: 20px; }
        .att-text { flex: 1; min-width: 0; }
        .att-label { display: block; font-size: 13px; font-weight: 800; color: #0f172a; margin-bottom: 2px; }
        .att-on .att-label { color: #065f46; }
        .att-desc { display: block; font-size: 11px; font-weight: 500; color: #64748b; line-height: 1.4; }
        .att-on .att-desc { color: #047857; }
        .ma-btn-green { background: #10b981 !important; }

        /* Draft Modal */
        .draft-modal-overlay { position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(15, 23, 42, 0.4); backdrop-filter: blur(4px); z-index: 2000; display: flex; align-items: center; justify-content: center; padding: 20px; }
        .draft-modal { background: white; width: 100%; max-width: 500px; border-radius: 12px; box-shadow: 0 20px 40px rgba(0,0,0,0.2); overflow: hidden; border: 1px solid #e2e8f0; border-top: 3px solid #f97316; }
        .modal-head { padding: 16px 20px; border-bottom: 1px solid #f1f5f9; display: flex; justify-content: space-between; align-items: center; }
        .modal-head h3 { font-size: 16px; font-weight: 800; color: #0f172a; margin: 0; }
        .modal-body { padding: 12px; max-height: 400px; overflow-y: auto; }
        .draft-tile { padding: 12px; border: 1px solid #f1f5f9; border-radius: 8px; margin-bottom: 8px; cursor: pointer; transition: 0.2s; }
        .draft-tile:hover { border-color: #f97316; background: #fff7ed; }
        .tile-main { display: flex; justify-content: space-between; margin-bottom: 4px; }
        .tile-id { font-size: 13px; font-weight: 700; color: #0f172a; }
        .tile-date { font-size: 11px; color: #64748b; }
        .tile-route { font-size: 11px; font-weight: 600; color: #334155; }
        .no-drafts { padding: 40px; text-align: center; color: #64748b; font-size: 14px; }
        
        .invoke-btn { background: #f1f5f9; border: none; width: 24px; height: 24px; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #f97316; cursor: pointer; transition: 0.2s; }
        .invoke-btn:hover { background: #f97316; color: white; }

        @media (max-width: 1200px) {
            .fluid-grid { flex-direction: column; width: 100%; }
            .fluid-sidebar { width: 100%; position: static; margin-top: 16px; }
        }

        @media (max-width: 768px) {
            .mobile-action-bar {
              position: fixed; bottom: 0; left: 0; right: 0;
              background: #0f172a; color: white;
              padding: 16px 20px; display: flex; align-items: center; justify-content: space-between;
              z-index: 1000; box-shadow: 0 -8px 24px rgba(0,0,0,0.15);
              border-top: 1px solid rgba(255,255,255,0.1);
            }
            .ma-info { display: flex; flex-direction: column; }
            .ma-qty { font-size: 16px; font-weight: 800; color: #f97316; }
            .ma-count { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; }
            .ma-btn { background: #f97316; color: white; border: none; padding: 10px 24px; border-radius: 10px; font-weight: 800; font-size: 14px; }
            
            .premium-fluid-wrapper { padding-bottom: 80px; } /* Space for navbar */
            .hub-content { flex-direction: column; align-items: stretch; }
        }

        @media (max-width: 767px) {
            .hub-content { flex-direction: column; align-items: stretch; gap: 8px; }
            .hub-interchange { margin-top: 0; align-self: center; }
            .classic-cart-table { display: none; }
            .mobile-cart-list { display: flex; flex-direction: column; gap: 10px; padding: 10px 0; }
            .mobile-cart-item { background: white; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; }
            .mobile-cart-item.overstocked { border-left: 4px solid #ef4444; background: #fef2f2; }
            .m-item-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
            .m-item-info { display: flex; flex-direction: column; gap: 2px; }
            .m-item-name { font-size: 14px; font-weight: 800; color: #0f172a; }
            .m-item-meta { font-size: 10px; font-weight: 700; color: #94a3b8; text-transform: uppercase; }
            .m-item-remove { background: none; border: none; color: #ef4444; font-size: 14px; padding: 4px; }
            .m-item-controls { display: flex; justify-content: space-between; align-items: center; }
            .stock-pill { font-size: 11px; font-weight: 800; color: #64748b; }
            .stock-pill.success { color: #166534; }
            .stock-pill.danger { color: #b91c1c; }
            .classic-qty-group.small { padding: 2px; }
            .classic-qty-group.small .qty-btn { width: 24px; height: 24px; font-size: 9px; }
            .classic-qty-group.small .qty-num { min-width: 28px; font-size: 12px; }

            .search-bar.product { height: 48px; padding: 0 12px; }
            .search-bar.product input { font-size: 14px; padding-left: 10px; }
        }

        @media (min-width: 768px) {
            .mobile-cart-list { display: none; }
        }
      `}</style>
    </DashboardLayout>
  );
}
