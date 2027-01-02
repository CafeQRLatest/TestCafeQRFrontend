import React from 'react';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import CafeQRPopup from '../CafeQRPopup';
import api from '../../utils/api';
import { calculateOrderTotals } from '../../utils/orderCalculations';
import { computePurchaseOrderTotals, isPurchaseDocument } from '../../utils/purchaseOrderTotals';
import { enteredDiscountRatio, enteredGrossFromLines } from '../../utils/enteredAmounts';
import { FaUser, FaPhoneAlt, FaEnvelope, FaMapMarkerAlt, FaStickyNote, FaTruck, FaDownload, FaExclamationCircle } from 'react-icons/fa';
import { downloadInvoicePdf } from '../../utils/invoicePdf';
import { useAuth } from '../../context/AuthContext';
import { formatTzDate as formatTzDateUtil } from '../../utils/timezoneUtils';
import { formatQty, uomPrecisionOf } from '../CounterSale/domain/quantity';
import { mergeRemarksAndDescription } from '../../utils/orderComments';
import { isInvoiceVoid, isPaymentVoid } from '../../utils/documentStatus';

function parseCancelReason(order) {
  if (!order) return '';
  if (order.cancelReason) return String(order.cancelReason).trim();
  if (order.cancel_reason) return String(order.cancel_reason).trim();
  const sources = [order.remarks, order.description];
  for (const src of sources) {
    if (!src) continue;
    const match = src.match(/Cancel(?:lation)? reason:\s*([^\n\r|]+)/i);
    if (match && match[1]?.trim()) {
      return match[1].trim();
    }
  }
  return '';
}

function parseDeliveryDetails(description) {
  if (!description) return null;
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

const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const toCartItems = (lines) => {
  return (lines || []).map((line, index) => {
    const price = toNumber(line.unitPrice ?? line.unit_price ?? line.price ?? 0);
    const qty = toNumber(line.quantity ?? line.qty ?? 1) || 1;
    const key = line.cartKey || line.id || `${line.productId || 'line'}-${line.variantId || 'base'}-${index}`;

    const hasManualFields = 
      line.manualDiscountPercent !== undefined || 
      line.manual_discount_percent !== undefined || 
      line.manualDiscountAmount !== undefined || 
      line.manual_discount_amount !== undefined;

    let discPercent = 0;
    let discAmount = 0;

    if (hasManualFields) {
      discPercent = toNumber(line.manualDiscountPercent ?? line.manual_discount_percent ?? 0);
      discAmount = toNumber(line.manualDiscountAmount ?? line.manual_discount_amount ?? 0);
    } else {
      discPercent = toNumber(line.discountPercent ?? line.discount_percent ?? 0);
      discAmount = toNumber(line.discountAmount ?? line.discount_amount ?? 0);
    }

    let initialType = 'amount';
    let initialVal = 0;
    if (discPercent > 0) {
      initialType = 'percent';
      initialVal = discPercent;
    } else if (discAmount > 0) {
      initialVal = discAmount;
    } else if (line.discount) {
      initialType = line.discount.type || 'amount';
      initialVal = line.discount.value || 0;
    }

    return {
      ...line,
      cartKey: key,
      displayName: (() => {
        const prod = line.productName || line.product_name || line.name || 'Item';
        const ln = line.lineName || line.line_name;
        const base = ln ? `${ln} · ${prod}` : prod;
        const variant = line.variantName || line.variant_name || '';
        return variant ? `${base} (${variant})` : base;
      })(),
      price,
      qty,
      discount_percent: initialType === 'percent' ? initialVal : 0,
      discount_amount: initialType === 'amount' ? initialVal : 0,
      discount: { type: initialType, value: initialVal },
    };
  });
};

const DEFAULT_STATUS_CFG = {
  DRAFT:       { label: 'Draft',       color: '#64748b', bg: '#f1f5f9', dot: '#94a3b8', border: '#cbd5e1' },
  KITCHEN:     { label: 'Kitchen',     color: '#ea580c', bg: '#fff7ed', dot: '#f97316', border: '#fdba74' },
  CONFIRMED:   { label: 'Confirmed',   color: '#0284c7', bg: '#f0f9ff', dot: '#0ea5e9', border: '#bae6fd' },
  IN_PROGRESS: { label: 'In Progress', color: '#0284c7', bg: '#f0f9ff', dot: '#0ea5e9', border: '#bae6fd' },
  READY:       { label: 'Ready',       color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
  BILLED:      { label: 'Billed',      color: '#b45309', bg: '#fffbeb', dot: '#f59e0b', border: '#fde68a' },
  COMPLETED:   { label: 'Completed',   color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
  PAID:        { label: 'Paid',        color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
  CANCELLED:   { label: 'Cancelled',   color: '#dc2626', bg: '#fef2f2', dot: '#ef4444', border: '#fca5a5' },
  VOID:        { label: 'Void',        color: '#dc2626', bg: '#fef2f2', dot: '#ef4444', border: '#fca5a5' },
  ORDERED:     { label: 'Ordered',     color: '#0284c7', bg: '#f0f9ff', dot: '#0ea5e9', border: '#bae6fd' },
  RECEIVED:    { label: 'Received',    color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
};

export default function DocumentViewerPopup({
  order,
  vendors = [],
  warehouses = [],
  timezone,
  currencySymbol,
  formatTzDate: formatTzDateProp,
  onClose,
  STATUS_CFG = {
    DRAFT:     { label: 'Draft',     color: '#64748b', bg: '#f1f5f9', dot: '#94a3b8', border: '#cbd5e1' },
    BILLED:    { label: 'Billed',    color: '#b45309', bg: '#fffbeb', dot: '#f59e0b', border: '#fde68a' },
    COMPLETED: { label: 'Completed', color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
    PAID:      { label: 'Paid',      color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
    CANCELLED: { label: 'Cancelled', color: '#dc2626', bg: '#fef2f2', dot: '#ef4444', border: '#fca5a5' },
    VOID:      { label: 'Void',      color: '#dc2626', bg: '#fef2f2', dot: '#ef4444', border: '#fca5a5' },
    KITCHEN:   { label: 'Kitchen',   color: '#c2410c', bg: '#fff7ed', dot: '#f97316', border: '#fdba74' },
    CONFIRMED: { label: 'Confirmed', color: '#c2410c', bg: '#fff7ed', dot: '#f97316', border: '#fdba74' },
    IN_PROGRESS:{ label: 'In Progress', color: '#c2410c', bg: '#fff7ed', dot: '#f97316', border: '#fdba74' },
    READY:     { label: 'Ready',     color: '#0e7490', bg: '#ecfeff', dot: '#06b6d4', border: '#67e8f9' },
  },
  docType: propDocType = 'order',
  type: propType,
  products = [],
  onViewLinked,
  onInvoiceOrder,
  config = null,
  onOrderUpdated = null,
}) {
  const currencyDecimals = useCurrencyDecimals();
  const auth = useAuth() || {};
  const { posType, timezone: authTimezone, userId: authUserId, firstName, lastName, email: authEmail, userRole } = auth;
  const currentLoggedInName = [firstName, lastName].filter(Boolean).join(" ") || authEmail || (userRole ? `${userRole} Staff` : "Staff User");
  const [usersList, setUsersList] = React.useState([]);
  const [productList, setProductList] = React.useState(products || []);

  React.useEffect(() => {
    if (products && products.length > 0) {
      setProductList(products);
    } else {
      api.get('/api/v1/products')
        .then(res => {
          const pList = res.data?.data || res.data || [];
          if (Array.isArray(pList)) setProductList(pList);
        })
        .catch(() => {});
    }
  }, [products]);

  const resolveLinePrecision = (l) => {
    return uomPrecisionOf(l) || uomPrecisionOf(productList.find(p => String(p.id) === String(l?.productId || l?.product_id || l?.id))) || 0;
  };

  React.useEffect(() => {
    api.get('/api/v1/users')
      .then(res => {
        const uList = res.data?.data || res.data || [];
        if (Array.isArray(uList)) setUsersList(uList);
      })
      .catch(() => {});
  }, []);

  const isUuid = React.useCallback((str) => {
    return typeof str === 'string' && /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(str.trim());
  }, []);

  const resolveUserName = React.useCallback((rawVal) => {
    if (!rawVal) return currentLoggedInName;
    const str = String(rawVal).trim();
    if (!str || str.toLowerCase() === 'system') return 'SYSTEM';

    if (!isUuid(str)) {
      return str;
    }

    if (authUserId && String(authUserId).toLowerCase() === str.toLowerCase()) {
      return currentLoggedInName;
    }

    if (usersList && usersList.length > 0) {
      const found = usersList.find(u => u && u.id && String(u.id).toLowerCase() === str.toLowerCase());
      if (found) {
        const nameStr = [found.firstName, found.lastName].filter(Boolean).join(' ');
        if (nameStr) return nameStr;
        if (found.name) return found.name;
        if (found.email) return found.email;
        if (found.username) return found.username;
      }
    }

    return currentLoggedInName;
  }, [authUserId, currentLoggedInName, isUuid, usersList]);

  const docType = propDocType || propType || 'order';
  const effectiveTz = timezone || authTimezone || config?.timezone || currentOrder?.timezone || 'Asia/Kolkata';
  const formatDateFn = typeof formatTzDateProp === 'function'
    ? (val, tz, opts) => formatTzDateProp(val, tz || effectiveTz, opts)
    : (val, tz, opts) => formatTzDateUtil(val, tz || effectiveTz, opts);
  const taxEnabled = config ? !!config.taxEnabled : true;
  const taxLabel = config?.pricesIncludeTax ? 'Tax (Incl.)' : 'Tax (Excl.)';
  const isInclusiveTax = !!config?.pricesIncludeTax;

  const [showHistory, setShowHistory] = React.useState(false);
  const [revisions, setRevisions] = React.useState([]);
  const [expandedRev, setExpandedRev] = React.useState(null);
  const [splitAnchor, setSplitAnchor] = React.useState(null);
  const [historyLoading, setHistoryLoading] = React.useState(false);

  const [currentOrder, setCurrentOrder] = React.useState(order);
  const [loadingOrder, setLoadingOrder] = React.useState(false);
  React.useEffect(() => { setCurrentOrder(order); setRevisions([]); setShowHistory(false); setLoadingOrder(false); }, [order]);

  // Payment revision history (sales / purchase / expense / credit settlement payments).
  // Loaded up front so the link only shows when the payment has actually been revised.
  const [payRevisions, setPayRevisions] = React.useState([]);
  const [showPayHistory, setShowPayHistory] = React.useState(false);
  const paymentDocId = docType === 'payment' ? (currentOrder?.paymentId || currentOrder?.id || null) : null;
  React.useEffect(() => {
    setPayRevisions([]);
    setShowPayHistory(false);
    if (!paymentDocId) return;
    let alive = true;
    api.get(`/api/v1/payments/${paymentDocId}/revisions`)
      .then((res) => { if (alive) setPayRevisions(res.data?.data || []); })
      .catch(() => { /* not a payment id / no access: simply no history link */ });
    return () => { alive = false; };
  }, [paymentDocId]);

  // Callers like Reports & Billing don't pass vendors/warehouses lists, so load the
  // supplier and warehouse of a purchase document by id when the props can't resolve them.
  const [fetchedVendor, setFetchedVendor] = React.useState(null);
  const [fetchedWarehouse, setFetchedWarehouse] = React.useState(null);
  const docVendorId = currentOrder?.vendorId || currentOrder?.vendor_id || null;
  const docWarehouseId = currentOrder?.warehouseId || currentOrder?.warehouse_id || null;
  // Booleans (not the arrays) as deps: the default `[]` props are new on every render.
  const vendorInProps = (vendors || []).some(v => String(v.id) === String(docVendorId));
  const warehouseInProps = (warehouses || []).some(w => String(w.id) === String(docWarehouseId));
  React.useEffect(() => {
    setFetchedVendor(null);
    if (!docVendorId || vendorInProps) return;
    let alive = true;
    api.get(`/api/v1/purchasing/vendors/${docVendorId}`)
      .then(res => { if (alive && res.data?.data) setFetchedVendor(res.data.data); })
      .catch(() => {});
    return () => { alive = false; };
  }, [docVendorId, vendorInProps]);
  React.useEffect(() => {
    setFetchedWarehouse(null);
    if (!docWarehouseId || warehouseInProps) return;
    let alive = true;
    api.get(`/api/v1/warehouses/${docWarehouseId}`)
      .then(res => { if (alive && res.data?.data) setFetchedWarehouse(res.data.data); })
      .catch(() => {});
    return () => { alive = false; };
  }, [docWarehouseId, warehouseInProps]);

  const [downloading, setDownloading] = React.useState(false);
  const handleDownload = async () => {
    setDownloading(true);
    try {
      const mergedOrder = {
        ...currentOrder,
        ...(invoiceData ? {
          invoiceNo: invoiceData.invoiceNo || invoiceData.invoice_no || currentOrder?.invoiceNo,
          invoiceDate: invoiceData.invoiceDate || invoiceData.invoice_date || currentOrder?.invoiceDate,
          taxableAmount: invoiceData.taxableAmount ?? invoiceData.taxable_amount,
          totalTaxAmount: invoiceData.totalTaxAmount ?? invoiceData.total_tax_amount,
          roundOffAmount: invoiceData.roundOffAmount ?? invoiceData.round_off_amount,
          grossAmount: invoiceData.grossAmount ?? invoiceData.gross_amount,
          totalAmount: invoiceData.totalAmount ?? invoiceData.total_amount
        } : {})
      };
      await downloadInvoicePdf(mergedOrder, config);
    } catch (err) {
      console.error('Failed to download invoice PDF:', err);
    } finally {
      setDownloading(false);
    }
  };

  const [payments, setPayments] = React.useState([]);
  const [loadingPayments, setLoadingPayments] = React.useState(false);
  const [showMixedSplitsToggle, setShowMixedSplitsToggle] = React.useState(false);
  const [fetchedTerminal, setFetchedTerminal] = React.useState(null);

  React.useEffect(() => {
    setShowMixedSplitsToggle(false);
  }, [currentOrder?.id, currentOrder?.orderId]);

  React.useEffect(() => {
    const tId = currentOrder?.terminalId || currentOrder?.terminal_id;
    if (tId && !currentOrder?.terminalCode && !currentOrder?.terminalName && !currentOrder?.terminal_code) {
      api.get(`/api/v1/terminals/${tId}`)
        .then(res => {
          const t = res.data?.data;
          if (t) {
            setFetchedTerminal(t.terminalCode || t.name || t.terminal_code);
          }
        })
        .catch(() => {});
    } else {
      setFetchedTerminal(null);
    }
  }, [currentOrder?.terminalId, currentOrder?.terminal_id]);

  const effectivePayments = React.useMemo(() => {
    if (payments && payments.length > 0) return payments;
    const splits = currentOrder?.paymentSplits || currentOrder?.payment_splits;
    if (Array.isArray(splits) && splits.length > 0) {
      return splits.map(s => ({
        paymentMethod: s.paymentMethod || s.payment_method || 'CASH',
        amountPaid: parseFloat(s.amount || s.amountPaid || 0)
      }));
    }
    return [];
  }, [payments, currentOrder?.paymentSplits, currentOrder?.payment_splits]);

  React.useEffect(() => {
    if (docType !== 'payment') {
      const orderId = currentOrder?.orderId || currentOrder?.id;
      if (orderId) {
        setLoadingPayments(true);
        api.get(`/api/v1/orders/${orderId}/payments`)
          .then(res => {
            const fetched = res.data?.data || [];
            if (fetched && fetched.length > 0) {
              setPayments(fetched);
            } else if (currentOrder?.payments && Array.isArray(currentOrder.payments) && currentOrder.payments.length > 0) {
              setPayments(currentOrder.payments);
            } else if (currentOrder?.referenceNo || currentOrder?.paymentNo || currentOrder?.receiptNo) {
              const refStr = currentOrder.referenceNo || currentOrder.paymentNo || currentOrder.receiptNo;
              if (refStr && refStr !== '—' && !refStr.startsWith('PO-') && !refStr.startsWith('SO-') && !refStr.startsWith('BILL-')) {
                setPayments([{
                  id: currentOrder.id,
                  referenceNo: refStr,
                  receiptNo: refStr,
                  // The server lists only active payments, so on a voided order this one was voided.
                  docStatus: isInvoiceVoid(currentOrder) ? 'VOIDED' : undefined,
                  amount: currentOrder.amountPaid || currentOrder.totalAmount || currentOrder.grandTotal || 0,
                }]);
              } else {
                setPayments([]);
              }
            } else {
              setPayments([]);
            }
          })
          .catch(() => {
            if (currentOrder?.payments && Array.isArray(currentOrder.payments) && currentOrder.payments.length > 0) {
              setPayments(currentOrder.payments);
            } else if (currentOrder?.referenceNo || currentOrder?.paymentNo || currentOrder?.receiptNo) {
              const refStr = currentOrder.referenceNo || currentOrder.paymentNo || currentOrder.receiptNo;
              if (refStr && refStr !== '—' && !refStr.startsWith('PO-') && !refStr.startsWith('SO-') && !refStr.startsWith('BILL-')) {
                setPayments([{
                  id: currentOrder.id,
                  referenceNo: refStr,
                  receiptNo: refStr,
                  amount: currentOrder.amountPaid || currentOrder.totalAmount || currentOrder.grandTotal || 0,
                }]);
              } else {
                setPayments([]);
              }
            } else {
              setPayments(currentOrder?.payments || []);
            }
          })
          .finally(() => setLoadingPayments(false));
        return;
      }

      // Check localStorage vendor payment history fallback for purchase orders
      if (typeof window !== 'undefined') {
        try {
          const saved = localStorage.getItem('vendor_payments_history');
          if (saved) {
            const histMap = JSON.parse(saved);
            const poNum = currentOrder?.poNumber || currentOrder?.orderNo || currentOrder?.order_no;
            const oId = currentOrder?.id || currentOrder?.orderId;
            let matched = [];
            Object.values(histMap).forEach((pList) => {
              if (Array.isArray(pList)) {
                const found = pList.filter((p) => {
                  if (!p) return false;
                  if (poNum && (p.orderNo === poNum || p.poNumber === poNum || (typeof p.orderNo === 'string' && p.orderNo.includes(poNum)))) return true;
                  if (oId && (p.orderId === oId || p.id === oId)) return true;
                  if (Array.isArray(p.orderList) && p.orderList.some(item => item && (item.orderNo === poNum || item.poNumber === poNum || item.orderId === oId))) return true;
                  return false;
                });
                if (found.length > 0) matched.push(...found);
              }
            });
            if (matched.length > 0) {
              const uniqueMatched = matched.filter((item, idx, self) => 
                idx === self.findIndex(t => (t.id === item.id || t.referenceNo === item.referenceNo))
              );
              setPayments(uniqueMatched);
              return;
            }
          }
        } catch {}
      }

      if (currentOrder?.referenceNo || currentOrder?.paymentNo || currentOrder?.receiptNo) {
        const refStr = currentOrder.referenceNo || currentOrder.paymentNo || currentOrder.receiptNo;
        if (refStr && refStr !== '—' && !refStr.startsWith('PO-') && !refStr.startsWith('SO-') && !refStr.startsWith('BILL-')) {
          setPayments([{
            id: currentOrder.id,
            referenceNo: refStr,
            receiptNo: refStr,
            amount: currentOrder.amountPaid || currentOrder.totalAmount || currentOrder.grandTotal || 0,
          }]);
          return;
        }
      }
      setPayments(currentOrder?.payments || []);
    } else {
      setPayments([]);
    }
  }, [currentOrder?.id, currentOrder?.orderId, docType]);

  const [invoiceData, setInvoiceData] = React.useState(null);
  React.useEffect(() => {
    if (docType === 'invoice' && currentOrder?.id) {
      setInvoiceData(null);
      api.get(`/api/v1/invoices/order/${currentOrder.id}`)
        .then(res => {
          if (res.data?.data) {
            setInvoiceData(res.data.data);
          }
        })
        .catch(err => {
          console.error('Failed to fetch invoice for order:', err);
        });
    } else {
      setInvoiceData(null);
    }
  }, [docType, currentOrder?.id]);
  
  React.useEffect(() => {
    const orderId = currentOrder?.orderId || currentOrder?.id;
    if (docType !== 'payment' && orderId) {
      setLoadingOrder(true);
      const isPo = (currentOrder.poNumber || currentOrder.vendorId || currentOrder.vendor_id || String(currentOrder.orderNo || '').startsWith('PO-') || currentOrder.orderType === 'PURCHASE' || currentOrder.order_type === 'PURCHASE');
      const endpoint = isPo ? `/api/v1/purchase/orders/${orderId}` : `/api/v1/orders/${orderId}`;
      api.get(endpoint)
        .then(res => {
          if (res.data?.data) {
            const fetched = res.data.data;
            setCurrentOrder(prev => ({ ...prev, ...fetched }));
            if (!isPo && !fetched.invoiceNo) {
              api.get(`/api/v1/invoices/order/${orderId}`)
                .then(invRes => {
                  const inv = invRes.data?.data;
                  if (inv?.invoiceNo || inv?.invoice_no) {
                    setCurrentOrder(prev => ({ ...prev, invoiceNo: inv.invoiceNo || inv.invoice_no, invoiceId: inv.id }));
                  }
                })
                .catch(() => {});
            }
          }
        })
        .catch(err => {
          console.warn('Failed to fetch full order details in popup:', err);
        })
        .finally(() => setLoadingOrder(false));
    }
  }, [currentOrder?.id, currentOrder?.orderId, docType]);

  const activeLines = React.useMemo(() => {
    if (docType === 'invoice' && invoiceData) {
      return invoiceData.lines || [];
    }
    return currentOrder?.lines || [];
  }, [docType, invoiceData, currentOrder?.lines]);

  const calculated = React.useMemo(() => {
    if (!currentOrder) return { subtotal: 0, tax: 0, discount: 0, grandTotal: 0 };

    if (docType === 'invoice' && invoiceData) {
      const hasGstTotals = invoiceData.taxableAmount !== null && invoiceData.taxableAmount !== undefined && 
                           invoiceData.totalTaxAmount !== null && invoiceData.totalTaxAmount !== undefined;
      
      if (hasGstTotals) {
        return {
          subtotal: parseFloat(invoiceData.taxableAmount || invoiceData.taxable_amount || 0),
          tax: parseFloat(invoiceData.totalTaxAmount || invoiceData.total_tax_amount || 0),
          discount: parseFloat(invoiceData.totalDiscountAmount || invoiceData.total_discount_amount || 0),
          grandTotal: parseFloat(invoiceData.totalAmount || invoiceData.total_amount || 0),
          gross: parseFloat(invoiceData.grossAmount || invoiceData.gross_amount || 0),
          roundOff: parseFloat(invoiceData.roundOffAmount || invoiceData.round_off_amount || 0)
        };
      }
    }

    // Purchase orders store totalAmount as the pre-tax gross, so the sales-oriented
    // derivation below (roundOff = grandTotal − totalAmount) would report the tax as round off.
    if (docType !== 'invoice' && docType !== 'payment' && isPurchaseDocument(currentOrder)) {
      return computePurchaseOrderTotals(currentOrder, activeLines, currencyDecimals);
    }

    const activeDoc = (docType === 'invoice' && invoiceData) ? invoiceData : currentOrder;
    let subtotal = 0, taxTotal = 0, grandTotal = 0;
    const discountTotal = parseFloat(activeDoc.totalDiscountAmount || activeDoc.total_discount_amount || 0);
    const dbGrandTotal  = parseFloat(activeDoc.grandTotal  || activeDoc.grand_total  || activeDoc.amountPaid || activeDoc.amount_paid || activeDoc.amount || 0);
    const dbTotalTax    = parseFloat(activeDoc.taxAmount || activeDoc.tax_amount || activeDoc.totalTaxAmount || activeDoc.total_tax_amount || 0);
    const dbGrossAmount = parseFloat(activeDoc.grossAmount  || activeDoc.gross_amount  || 0);
    const docTotalBeforeRound = parseFloat(activeDoc.totalAmount  || activeDoc.total_amount  || 0);
    let dbRoundOff = parseFloat((activeDoc.roundOffAmount !== undefined && activeDoc.roundOffAmount !== null) ? activeDoc.roundOffAmount : (activeDoc.round_off_amount || 0));

    // Derive roundOff before settlement if not explicitly present
    if (Math.abs(dbRoundOff) < 0.001) {
      if (dbGrandTotal > 0 && docTotalBeforeRound > 0 && Math.abs(dbGrandTotal - docTotalBeforeRound) > 0.001) {
        dbRoundOff = parseFloat((dbGrandTotal - docTotalBeforeRound).toFixed(currencyDecimals));
      }
    }

    let hasTaxableAmount = false;

    const lines = activeLines;
    if (lines.length > 0) {
      lines.forEach(l => {
        const qty = parseFloat(l.quantity || 0);
        const uPrice = parseFloat(l.unitPrice || l.price || 0);
        const lTaxAmount = parseFloat(l.taxAmount || l.tax_amount || 0);
        const lLineTotal = parseFloat(l.lineTotal || l.line_total || (uPrice * qty));
        // Prefer taxableAmount (authoritative post-discount base) when available.
        // This avoids the face-discount vs base-discount inflation issue for exclusive GST products.
        const lTaxableAmount = parseFloat(l.taxableAmount || l.taxable_amount || 0);
        if (lTaxableAmount > 0) {
          // Exclusive product: taxableAmount is the base after ALL discounts; lineTotal = taxable + tax
          // Inclusive product: taxableAmount is the base, lineTotal = lineTotal (face)
          hasTaxableAmount = true;
          subtotal += lTaxableAmount;
          taxTotal += lTaxAmount;
        } else {
          // Fallback for old records without taxableAmount
          const lDiscAmount = parseFloat(l.discountAmount || l.discount_amount || 0);
          const expectedInclTotal = (uPrice * qty) - lDiscAmount;
          const expectedExclTotal = expectedInclTotal + lTaxAmount;
          const isInclusive = Math.abs(lLineTotal - expectedInclTotal) < Math.abs(lLineTotal - expectedExclTotal);
          if (isInclusive) { subtotal += (lLineTotal - lTaxAmount); taxTotal += lTaxAmount; }
          else { subtotal += (uPrice * qty - lDiscAmount); taxTotal += lTaxAmount; }
        }
      });
      if (hasTaxableAmount) {
        grandTotal = subtotal + taxTotal + dbRoundOff;
      } else {
        grandTotal = subtotal + taxTotal - discountTotal + dbRoundOff;
      }
    } else {
      const effTax = dbTotalTax > 0 ? dbTotalTax : 0;
      const baseTotal = docTotalBeforeRound > 0 ? docTotalBeforeRound : dbGrandTotal;
      if (activeDoc.taxableAmount !== undefined && activeDoc.taxableAmount !== null && activeDoc.taxableAmount !== '') {
        subtotal = parseFloat(activeDoc.taxableAmount);
        hasTaxableAmount = true;
      } else if (activeDoc.taxable_amount !== undefined && activeDoc.taxable_amount !== null && activeDoc.taxable_amount !== '') {
        subtotal = parseFloat(activeDoc.taxable_amount);
        hasTaxableAmount = true;
      } else if (baseTotal > 0 && effTax > 0) {
        subtotal = docTotalBeforeRound > 0 ? (docTotalBeforeRound - effTax) : (dbGrandTotal - effTax - dbRoundOff);
        hasTaxableAmount = true;
      } else {
        subtotal = parseFloat(activeDoc.subtotal || baseTotal || activeDoc.amount || 0);
      }
      taxTotal = effTax;
      grandTotal = dbGrandTotal > 0 ? dbGrandTotal : (subtotal + taxTotal + dbRoundOff);
    }

    if (Math.abs(dbRoundOff) < 0.001 && dbGrandTotal > 0 && subtotal > 0 && (dbTotalTax > 0 || taxTotal > 0)) {
      const effTax = dbTotalTax > 0 ? dbTotalTax : taxTotal;
      const diff = dbGrandTotal - (subtotal + effTax);
      if (Math.abs(diff) > 0.001 && Math.abs(diff) < 1.0) {
        dbRoundOff = parseFloat(diff.toFixed(currencyDecimals));
      }
    }

    const effTax = dbTotalTax > 0 ? dbTotalTax : taxTotal;
    const dbRawSubtotal = (hasTaxableAmount && subtotal > 0)
      ? subtotal
      : (docTotalBeforeRound > 0 && effTax > 0
          ? (docTotalBeforeRound - effTax)
          : parseFloat(activeDoc.subtotal || activeDoc.taxableAmount || activeDoc.taxable_amount || docTotalBeforeRound || activeDoc.amount || 0));

    if (docType === 'payment' || dbGrandTotal > 0) {
      let displaySubtotal = dbRawSubtotal;
      let displayGrandTotal = dbGrandTotal > 0 ? dbGrandTotal : (dbRawSubtotal + effTax + dbRoundOff);

      if (effTax > 0 || dbRoundOff !== 0) {
        if (Math.abs((dbRawSubtotal + effTax + dbRoundOff) - displayGrandTotal) < 0.05) {
          // Exactly matches: subtotal (34.94) + tax (1.75) + roundoff (0.31) = grandTotal (37.00)
          displaySubtotal = dbRawSubtotal;
        } else if (dbRawSubtotal > 0 && Math.abs((dbRawSubtotal + effTax + dbRoundOff) - displayGrandTotal) > 0.01 && docType === 'payment') {
          // For payments: derive displayGrandTotal if dbGrandTotal was pre-roundoff
          displaySubtotal = dbRawSubtotal;
          displayGrandTotal = dbRawSubtotal + effTax + dbRoundOff;
        } else if (displayGrandTotal > 0) {
          displaySubtotal = displayGrandTotal - effTax - dbRoundOff;
        }
      }
      return { 
        subtotal: displaySubtotal, 
        tax: effTax, 
        discount: discountTotal, 
        grandTotal: displayGrandTotal, 
        gross: dbGrossAmount, 
        roundOff: dbRoundOff 
      };
    }

    return { subtotal, tax: effTax, discount: discountTotal, grandTotal: Math.max(0, grandTotal), gross: dbGrossAmount, roundOff: dbRoundOff };
  }, [currentOrder, docType, invoiceData, activeLines, currencyDecimals]);

  // Sales documents: show Gross and Discount as entered (EXCLUSIVE lines pre-tax, MRP lines in MRP).
  // Saved totals are unchanged; purchase documents are left exactly as they were.
  const isSalesDocDisplay = !!currentOrder && !isPurchaseDocument(currentOrder);
  const grossDisplay = isSalesDocDisplay
    ? (enteredGrossFromLines(activeLines) ?? calculated.gross)
    : calculated.gross;
  const discountDisplay = isSalesDocDisplay
    ? Number(calculated.discount || 0) * enteredDiscountRatio(activeLines)
    : calculated.discount;

  const primaryCustomer = React.useMemo(() => {
    if (!currentOrder) return null;
    if (currentOrder.customer) return currentOrder.customer;
    if (Array.isArray(currentOrder.customers) && currentOrder.customers.length > 0) {
      return currentOrder.customers.find(c => c.primary) || currentOrder.customers[0];
    }
    if (currentOrder.customerName || currentOrder.customer_name || currentOrder.customerPhone || currentOrder.customer_phone) {
      return { 
        name: currentOrder.customerName || currentOrder.customer_name, 
        phone: currentOrder.customerPhone || currentOrder.customer_phone 
      };
    }
    if (currentOrder.creditCustomerName || currentOrder.credit_customer_name || currentOrder.creditCustomer) {
      return {
        name: currentOrder.creditCustomerName || currentOrder.credit_customer_name || currentOrder.creditCustomer?.name,
        phone: currentOrder.creditCustomerPhone || currentOrder.credit_customer_phone || currentOrder.creditCustomer?.phone
      };
    }
    return null;
  }, [currentOrder]);

  if (!currentOrder) return null;

  const rawOrderType = String(currentOrder.orderType || currentOrder.order_type || '').toUpperCase();
  const rawOrderNo = String(currentOrder.orderNo || currentOrder.order_no || '').toUpperCase();
  const rawPaymentType = String(currentOrder.paymentType || currentOrder.payment_type || currentOrder.type || '').toUpperCase();

  const isSale = rawOrderType === 'SALE' 
    || rawOrderNo.startsWith('SO-') 
    || rawPaymentType === 'INBOUND' 
    || (docType === 'payment' && !currentOrder.vendorId && !currentOrder.vendor_id && !currentOrder.vendorName)
    || (!rawOrderType.includes('PURCHASE') && !rawOrderNo.startsWith('PO-') && !rawPaymentType.includes('OUTBOUND') && !currentOrder.vendorId && !currentOrder.vendor_id && !currentOrder.vendorName);

  const isVendorPayment = !isSale;
  const isMixed = (
    currentOrder?.paymentMethod === 'MIXED' ||
    currentOrder?.payment_method === 'MIXED' ||
    (effectivePayments && effectivePayments.length > 1) ||
    (currentOrder?.paymentSplits && currentOrder.paymentSplits.length > 1) ||
    (currentOrder?.payment_splits && currentOrder.payment_splits.length > 1)
  );
  const vendor = (!isSale || isVendorPayment)
    ? ((vendors || []).find(v => String(v.id) === String(docVendorId))
        || fetchedVendor
        || ((currentOrder.vendorName || currentOrder.vendor_name) ? { name: currentOrder.vendorName || currentOrder.vendor_name } : null))
    : null;
  const warehouse = (!isSale || isVendorPayment)
    ? ((warehouses || []).find(w => String(w.id) === String(docWarehouseId))
        || fetchedWarehouse
        || ((currentOrder.warehouseName || currentOrder.warehouse_name) ? { name: currentOrder.warehouseName || currentOrder.warehouse_name } : null))
    : null;
  const voidBadge = { label: 'Void', bg: '#fef2f2', color: '#dc2626' };
  const cfg = (() => {
    if (docType === 'payment') {
      if (isPaymentVoid(currentOrder)) return voidBadge;
      return { label: 'Paid', bg: '#dcfce7', color: '#15803d' };
    }
    if (docType === 'invoice') {
      if (isInvoiceVoid(currentOrder, invoiceData)) return voidBadge;
      const isPaidInv = (currentOrder.paymentStatus || currentOrder.payment_status) === 'PAID' || currentOrder.isPaid || currentOrder.is_paid || (currentOrder.status === 'PAID');
      return isPaidInv 
        ? { label: 'Paid', bg: '#dcfce7', color: '#15803d' }
        : { label: 'Unpaid', bg: '#fef3c7', color: '#b45309' };
    }
    const st = String(currentOrder.orderStatus || currentOrder.status || 'DRAFT').toUpperCase();
    const statusMap = (STATUS_CFG && typeof STATUS_CFG === 'object') ? { ...DEFAULT_STATUS_CFG, ...STATUS_CFG } : DEFAULT_STATUS_CFG;
    return statusMap[st] || statusMap.DRAFT || { label: st, bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' };
  })();
  const isPaid = (currentOrder.paymentStatus || currentOrder.payment_status) === 'PAID' || docType === 'payment';
  const fmt = n => parseFloat(n || 0).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals, maximumFractionDigits: currencyDecimals });

  const isOrderDoc = docType === 'order' || docType === 'SO' || docType === 'PO' || docType === 'sale' || docType === 'purchase';

  const HEADER = {
    order:   { subtitle: isSale ? 'Sale Order' : 'Purchase Order', title: currentOrder.orderNo || currentOrder.order_no || '—' },
    SO:      { subtitle: 'Sale Order', title: currentOrder.orderNo || currentOrder.order_no || '—' },
    PO:      { subtitle: 'Purchase Order', title: currentOrder.poNumber || currentOrder.orderNo || currentOrder.order_no || '—' },
    invoice: { subtitle: 'Invoice', title: currentOrder.invoiceNo || currentOrder.invoice_no || invoiceData?.invoiceNo || invoiceData?.invoice_no || currentOrder.orderNo || currentOrder.order_no || '—' },
    payment: { subtitle: 'Payment', title: currentOrder.paymentNo || currentOrder.referenceNo || currentOrder.orderNo || currentOrder.order_no || '—' },
  };
  const hdr = HEADER[docType] || HEADER.order;

  const handleLinked = (type) => { onClose(); onViewLinked?.(currentOrder, type); };

  const handleLinkedPayment = (p) => {
    onClose();
    const isSalePayment = !p.vendorId && !p.vendor_id && !p.vendorName && (p.paymentType === 'INBOUND' || p.type === 'INBOUND' || isSale);
    const parentGrandTotal = parseFloat(currentOrder.grandTotal || currentOrder.grand_total || currentOrder.totalAmount || currentOrder.total_amount || 0);
    const parentTax = parseFloat(currentOrder.totalTaxAmount || currentOrder.total_tax_amount || currentOrder.taxAmount || currentOrder.tax_amount || 0);
    const parentRoundOff = parseFloat((currentOrder.roundOffAmount !== undefined && currentOrder.roundOffAmount !== null) ? currentOrder.roundOffAmount : (currentOrder.round_off_amount || 0));
    const derivedSubtotal = (parentGrandTotal > 0 && parentTax > 0) ? (parentGrandTotal - parentTax - parentRoundOff) : (currentOrder.taxableAmount || currentOrder.taxable_amount || currentOrder.totalAmount || currentOrder.total_amount);

    onViewLinked?.({
      ...p,
      id: p.id || p.paymentId,
      paymentNo: p.referenceNo || p.receiptNo,
      referenceNo: p.referenceNo || p.receiptNo,
      paymentType: p.paymentType || (isSalePayment ? 'INBOUND' : 'OUTBOUND'),
      paymentTypeLabel: p.paymentTypeLabel || p.payment_type_label || (isSalePayment ? 'Customer Settlement' : 'Vendor Settlement'),
      paymentMethod: p.paymentMethod || p.payment_method || currentOrder.paymentMethod || currentOrder.payment_method || currentOrder.reference || 'Cash',
      amount: p.amount || p.amountPaid || p.amount_paid || parentGrandTotal,
      amountPaid: p.amountPaid || p.amount_paid || p.amount || parentGrandTotal,
      grandTotal: p.amount || p.amountPaid || p.amount_paid || parentGrandTotal,
      subtotal: p.subtotal || derivedSubtotal,
      taxAmount: p.taxAmount || p.tax_amount || parentTax,
      roundOffAmount: (p.roundOffAmount !== undefined && p.roundOffAmount !== null) ? p.roundOffAmount : parentRoundOff,
      orderId: currentOrder.orderId || currentOrder.id,
      orderNo: currentOrder.orderNo || p.orderNo,
      poNumber: (!isSalePayment) ? (currentOrder.poNumber || p.poNumber) : null,
      invoiceId: currentOrder.invoiceId,
      invoiceNo: currentOrder.invoiceNo || currentOrder.billNo || p.invoiceNo,
      vendorName: isSalePayment ? null : (currentOrder.vendorName || vendor?.name || p.vendorName),
      customerName: isSalePayment ? (currentOrder.customerName || primaryCustomer?.name || p.customerName) : null,
      customerPhone: isSalePayment ? (currentOrder.customerPhone || primaryCustomer?.phone) : null,
      createdBy: p.createdBy || p.created_by || currentOrder.createdBy || currentOrder.created_by,
      createdAt: p.createdAt || p.created_at || p.paymentDate || p.payment_date || currentOrder.createdAt || currentOrder.created_at,
      updatedBy: p.updatedBy || p.updated_by || p.createdBy || p.created_by || currentOrder.updatedBy || currentOrder.updated_by || currentOrder.createdBy,
      updatedAt: p.updatedAt || p.updated_at || p.paymentDate || p.payment_date || currentOrder.updatedAt || currentOrder.updated_at || currentOrder.createdAt,
      terminalName: p.terminalName || p.terminal_name || currentOrder.terminalName || currentOrder.terminal_name || fetchedTerminal,
      terminalId: p.terminalId || p.terminal_id || currentOrder.terminalId || currentOrder.terminal_id,
      terminalCode: p.terminalCode || p.terminal_code || currentOrder.terminalCode || currentOrder.terminal_code,
      paymentDate: p.paymentDate || p.payment_date || p.createdAt || currentOrder.paymentDate || currentOrder.paidAt || currentOrder.updatedAt || currentOrder.createdAt,
    }, 'payment');
  };



  const hasRevisions = Number(currentOrder.revisionNumber ?? currentOrder.revision_number ?? 0) > 0
    || Boolean(currentOrder.originalOrderId || currentOrder.original_order_id);

  const openHistory = async () => {
    if (revisions.length > 0) { setShowHistory(true); return; }
    setHistoryLoading(true);
    setShowHistory(true);
    try {
      const res = await api.get(`/api/v1/orders/${currentOrder.id}/revisions`);
      setRevisions(res.data?.data || []);
    } catch (e) {
      console.error('Failed to load order history', e);
    } finally {
      setHistoryLoading(false);
    }
  };

  const rawOrderStatus = String(currentOrder.orderStatus || currentOrder.order_status || currentOrder.status || '').toUpperCase();
  const isOrderCancelled = rawOrderStatus === 'CANCELLED';
  const orderCancelReason = parseCancelReason(currentOrder);

  return (
    <CafeQRPopup
      title={hdr.title}
      subtitle={hdr.subtitle}
      badge={cfg}
      onClose={onClose}
      maxWidth="720px"
      hideFooter
    >
      <div className="dv">

        {/* ── supplier/customer · warehouse/table · method/terminal ── */}
        <div className="dv-row3">
          {(!isSale || config?.customersEnabled || Boolean(primaryCustomer || currentOrder?.isCredit || currentOrder?.is_credit || currentOrder?.creditCustomerId || currentOrder?.credit_customer_id)) && (
            <div className="dv-cell">
              <span className="dv-lbl">{isSale ? 'Customer' : 'Supplier'}</span>
              <span className="dv-val">{isSale ? (primaryCustomer?.name || primaryCustomer?.phone || '—') : (vendor?.name || '—')}</span>
              {!isSale && vendor?.phone && <span className="dv-sub">{vendor.phone}</span>}
              {!isSale && vendor?.email && <span className="dv-sub">{vendor.email}</span>}
              {isSale && primaryCustomer?.name && primaryCustomer?.phone && <span className="dv-sub">{primaryCustomer.phone}</span>}
            </div>
          )}
          {(!isSale || !posType || String(posType).trim().toUpperCase() !== 'OTHERS') && (
            <div className="dv-cell">
              <span className="dv-lbl">{docType === 'payment' ? 'Payment Type' : (isSale ? 'Order Type' : 'Warehouse')}</span>
              <span className="dv-val">
                {docType === 'payment'
                  ? (currentOrder.paymentTypeLabel || currentOrder.payment_type_label || (isSale ? 'Customer Settlement' : 'Vendor Settlement'))
                  : (isSale
                      ? (currentOrder.tableNumber || currentOrder.table_number
                          ? `Dine in (Table ${currentOrder.tableNumber || currentOrder.table_number})`
                          : (String(currentOrder.fulfillmentType || currentOrder.fulfillment_type || '').toUpperCase() === 'TAKEAWAY'
                              ? 'Takeaway'
                              : String(currentOrder.fulfillmentType || currentOrder.fulfillment_type || '').toUpperCase() === 'DELIVERY'
                                ? 'Delivery' : 'Dine in'))
                      : (warehouse?.name || '—'))}
              </span>
            </div>
          )}
          <div className="dv-cell" style={{ position: 'relative' }}>
            <span className="dv-lbl">{(docType === 'payment' || !isSale) ? 'Payment Method' : 'Terminal'}</span>
            {(docType === 'payment' || !isSale) ? (
              isMixed ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <button
                    type="button"
                    onClick={() => setShowMixedSplitsToggle(prev => !prev)}
                    title="Click to view split details"
                    style={{
                      color: '#ea580c',
                      borderBottom: '1px dashed #ea580c',
                      paddingBottom: '1px',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '14px',
                      fontWeight: '700',
                      padding: 0,
                      textAlign: 'left',
                      width: 'fit-content'
                    }}
                  >
                    Mixed
                  </button>
                  {showMixedSplitsToggle && (
                    <div style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      marginTop: '6px',
                      padding: '10px 14px',
                      background: '#ffffff',
                      border: '1px solid #ffedd5',
                      borderLeft: '3.5px solid #ea580c',
                      borderRadius: '8px',
                      fontSize: '11px',
                      color: '#475569',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      boxShadow: '0 10px 25px -5px rgba(234, 88, 12, 0.2), 0 8px 10px -6px rgba(234, 88, 12, 0.15)',
                      zIndex: 99,
                      whiteSpace: 'nowrap',
                      minWidth: '180px'
                    }}>
                      <div style={{ 
                        fontSize: '9px', 
                        fontWeight: '800', 
                        color: '#ea580c', 
                        textTransform: 'uppercase', 
                        letterSpacing: '0.05em',
                        borderBottom: '1px solid #ffedd5',
                        paddingBottom: '4px',
                        marginBottom: '2px'
                      }}>
                        Split Payment Details
                      </div>
                      {effectivePayments && effectivePayments.length > 0 ? (
                        effectivePayments.map((p, idx) => {
                          const pm = String(p.paymentMethod || p.payment_method || '').toUpperCase();
                          const fmtPm = pm === 'CASH' ? 'Cash' : (pm === 'CARD' ? 'Card' : (pm === 'UPI' || pm === 'QR CODE' ? 'UPI/QR' : pm));
                          const amt = p.amountPaid ?? p.amount ?? p.allocatedAmount;
                          return (
                            <div key={idx} style={{ display: 'flex', gap: '16px', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ 
                                fontWeight: '600', 
                                fontSize: '10px',
                                background: pm === 'CASH' ? '#fff7ed' : '#f0f9ff',
                                color: pm === 'CASH' ? '#c2410c' : '#0369a1',
                                padding: '1px 6px',
                                borderRadius: '4px'
                              }}>
                                {fmtPm}
                              </span>
                              <span style={{ fontWeight: '700', color: '#0f172a' }}>
                                {amt != null && !isNaN(Number(amt)) ? `${currencySymbol}${Number(amt).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals, maximumFractionDigits: currencyDecimals })}` : '—'}
                              </span>
                            </div>
                          );
                        })
                      ) : (
                        <span style={{ fontSize: '10px', color: '#94a3b8' }}>No split details available</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <span className="dv-val" style={{ fontWeight: '600' }}>
                  {(() => {
                    const rawPm = String(currentOrder.paymentMethod || currentOrder.payment_method || currentOrder.reference || 'Cash').toUpperCase();
                    if (rawPm === 'QR CODE' || rawPm === 'UPI / QR CODE') return 'UPI / QR Code';
                    if (rawPm === 'CASH') return 'Cash';
                    if (rawPm === 'CARD') return 'Card';
                    return rawPm.charAt(0) + rawPm.slice(1).toLowerCase();
                  })()}
                </span>
              )
            ) : (
              <span className="dv-val">
                {currentOrder.terminalCode || currentOrder.terminalName || currentOrder.terminal_code || fetchedTerminal || '-'}
              </span>
            )}
          </div>
        </div>

        <div className="dv-rule" />

        {/* ── reference · cross-ref · payment ── */}
        {docType === 'payment' ? (
          <div className="dv-row2">
            <div className="dv-cell">
              <span className="dv-lbl">Order No</span>
              {(currentOrder.orderNo || currentOrder.poNumber || currentOrder.order_no) ? (
                <button 
                  className="dv-link" 
                  onClick={() => {
                    const oNo = currentOrder.orderNo || currentOrder.order_no || currentOrder.poNumber;
                    onViewLinked?.({ 
                      ...currentOrder, 
                      id: currentOrder.orderId || currentOrder.id, 
                      orderNo: oNo, 
                      orderType: 'SALE'
                    }, 'order');
                  }}
                >
                  {currentOrder.orderNo || currentOrder.poNumber || currentOrder.order_no}
                </button>
              ) : (
                <span className="dv-nil">—</span>
              )}
            </div>
            <div className="dv-cell">
              <span className="dv-lbl">Invoice No</span>
              {(currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo) ? (
                <button 
                  className="dv-link" 
                  onClick={() => {
                    const iNo = currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo;
                    onViewLinked?.({ ...currentOrder, id: currentOrder.orderId || currentOrder.id, invoiceNo: iNo, billNo: iNo }, 'invoice');
                  }}
                >
                  {currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo}
                </button>
              ) : (
                <span className="dv-nil">—</span>
              )}
            </div>
          </div>
        ) : !isSale ? (
          <>
            {/* Line 1: Note & Supplier Invoice (hidden on payment popup) */}
            {docType !== 'payment' && (
              <>
                <div className="dv-row2">
                  <div className="dv-cell" style={{ position: 'relative' }}>
                    <span className="dv-lbl">Note</span>
                    <span className="dv-val dv-mono">
                      {currentOrder.description || currentOrder.comments || '—'}
                    </span>
                  </div>
                  <div className="dv-cell">
                    <span className="dv-lbl">Supplier Invoice</span>
                    {(currentOrder.reference || currentOrder.referenceNo) ? (
                      <span className="dv-val dv-mono" style={{ color: '#0f172a', fontWeight: '600' }}>
                        {currentOrder.reference || currentOrder.referenceNo}
                      </span>
                    ) : (
                      <span className="dv-nil">Not provided</span>
                    )}
                  </div>
                </div>

                <div className="dv-rule" />
              </>
            )}

            {/* Line 2: Dynamic cross-reference cells depending on docType */}
            <div className="dv-row2">
              {docType === 'invoice' || docType === 'payment' ? (
                <div className="dv-cell">
                  <span className="dv-lbl">Order No</span>
                  {(currentOrder.orderNo || currentOrder.poNumber || currentOrder.order_no) ? (
                    <button 
                      className="dv-link" 
                      onClick={() => {
                        const oNo = currentOrder.orderNo || currentOrder.order_no || currentOrder.poNumber;
                        onViewLinked?.({ 
                          ...currentOrder, 
                          id: currentOrder.orderId || currentOrder.id, 
                          orderNo: oNo, 
                          orderType: 'PURCHASE'
                        }, 'order');
                      }}
                    >
                      {currentOrder.orderNo || currentOrder.poNumber || currentOrder.order_no}
                    </button>
                  ) : (
                    <span className="dv-nil">—</span>
                  )}
                </div>
              ) : (
                <div className="dv-cell">
                  <span className="dv-lbl">Invoice No</span>
                  {currentOrder.invoiceNo ? (
                    <button className="dv-link" onClick={() => handleLinked('invoice')}>{currentOrder.invoiceNo}</button>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      <span className="dv-nil">Not generated</span>
                      {currentOrder.orderStatus !== 'DRAFT' && currentOrder.orderStatus !== 'CANCELLED' && (
                        <button className="dv-invoice-btn" onClick={() => onInvoiceOrder?.(currentOrder)}>
                          Receive & Generate Bill
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {docType === 'payment' ? (
                <div className="dv-cell">
                  <span className="dv-lbl">Invoice No</span>
                  {(currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo) ? (
                    <button 
                      className="dv-link" 
                      onClick={() => {
                        const iNo = currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo;
                        onViewLinked?.({ ...currentOrder, id: currentOrder.orderId || currentOrder.id, invoiceNo: iNo, billNo: iNo }, 'invoice');
                      }}
                    >
                      {currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo}
                    </button>
                  ) : (
                    <span className="dv-nil">—</span>
                  )}
                </div>
              ) : (
                <div className="dv-cell" style={{ position: 'relative' }}>
                  <span className="dv-lbl">Payment</span>
                  {payments && payments.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' }}>
                      {payments.map((p, idx) => {
                        const pm = String(p.paymentMethod || p.payment_method || currentOrder.paymentMethod || currentOrder.payment_method || '').toUpperCase();
                        const pmColors = { CASH: { bg: '#fff7ed', color: '#c2410c' }, UPI: { bg: '#f0f9ff', color: '#0369a1' }, 'QR CODE': { bg: '#f0f9ff', color: '#0369a1' }, CARD: { bg: '#f5f3ff', color: '#7c3aed' }, MIXED: { bg: '#fef3c7', color: '#b45309' } };
                        const pmStyle = pmColors[pm] || { bg: '#f1f5f9', color: '#475569' };
                        return (
                          <span key={p.id || p.paymentId || idx} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <button className="dv-link" onClick={() => handleLinkedPayment(p)}>
                              {p.referenceNo || p.receiptNo || p.paymentNo || p.id || 'Payment'}
                            </button>
                            {pm && (
                              <span style={{ fontSize: '9px', fontWeight: '700', textTransform: 'uppercase', background: pmStyle.bg, color: pmStyle.color, padding: '1px 5px', borderRadius: '4px', letterSpacing: '0.04em' }}>
                                {pm === 'QR CODE' ? 'UPI/QR' : pm}
                              </span>
                            )}
                            {idx < payments.length - 1 && <span style={{ color: '#94a3b8', marginRight: '2px' }}>,</span>}
                          </span>
                        );
                      })}
                    </div>
                  ) : isInvoiceVoid(currentOrder) ? (
                    <span style={{ color: '#dc2626', fontWeight: '700', fontSize: '12px' }}>Void</span>
                  ) : isPaid ? (
                    <span style={{ color: '#16a34a', fontWeight: '700', fontSize: '12px' }}>Paid</span>
                  ) : (String(currentOrder.paymentStatus || currentOrder.payment_status || '').toUpperCase() === 'PARTIAL' || String(currentOrder.paymentStatus || currentOrder.payment_status || '').toUpperCase() === 'PARTIALLY_PAID') ? (
                    <span style={{ color: '#b45309', fontWeight: '700', fontSize: '12px' }}>Partially Paid</span>
                  ) : (
                    <span className="dv-muted">Pending</span>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          // Sale order or invoice popup
          <div className="dv-row3">
            {/* Cell 1: Payment Type — only for invoice; order skips to keep it simple */}
            <div className="dv-cell" style={{ position: 'relative' }}>
              <span className="dv-lbl">Payment Type</span>
              {isMixed ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <button
                    type="button"
                    onClick={() => setShowMixedSplitsToggle(prev => !prev)}
                    title="Click to view split details"
                    style={{
                      color: '#ea580c',
                      borderBottom: '1px dashed #ea580c',
                      paddingBottom: '1px',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '14px',
                      fontWeight: '700',
                      padding: 0,
                      textAlign: 'left',
                      width: 'fit-content'
                    }}
                  >
                    Mixed
                  </button>
                  {showMixedSplitsToggle && (
                    <div style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      marginTop: '6px',
                      padding: '10px 14px',
                      background: '#ffffff',
                      border: '1px solid #ffedd5',
                      borderLeft: '3.5px solid #ea580c',
                      borderRadius: '8px',
                      fontSize: '11px',
                      color: '#475569',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      boxShadow: '0 10px 25px -5px rgba(234, 88, 12, 0.2), 0 8px 10px -6px rgba(234, 88, 12, 0.15)',
                      zIndex: 99,
                      whiteSpace: 'nowrap',
                      minWidth: '180px'
                    }}>
                      <div style={{ 
                        fontSize: '9px', 
                        fontWeight: '800', 
                        color: '#ea580c', 
                        textTransform: 'uppercase', 
                        letterSpacing: '0.05em',
                        borderBottom: '1px solid #ffedd5',
                        paddingBottom: '4px',
                        marginBottom: '2px'
                      }}>
                        Split Payment Details
                      </div>
                      {effectivePayments && effectivePayments.length > 0 ? (
                        effectivePayments.map((p, idx) => {
                          const pm = String(p.paymentMethod || p.payment_method || '').toUpperCase();
                          const fmtPm = pm === 'CASH' ? 'Cash' : (pm === 'CARD' ? 'Card' : (pm === 'UPI' || pm === 'QR CODE' ? 'UPI/QR' : pm));
                          const amt = p.amountPaid ?? p.amount ?? p.allocatedAmount;
                          return (
                            <div key={idx} style={{ display: 'flex', gap: '16px', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ 
                                fontWeight: '600', 
                                fontSize: '10px',
                                background: pm === 'CASH' ? '#fff7ed' : '#f0f9ff',
                                color: pm === 'CASH' ? '#c2410c' : '#0369a1',
                                padding: '1px 6px',
                                borderRadius: '4px'
                              }}>
                                {fmtPm}
                              </span>
                              <span style={{ fontWeight: '700', color: '#0f172a' }}>
                                {amt != null && !isNaN(Number(amt)) ? `${currencySymbol}${Number(amt).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals, maximumFractionDigits: currencyDecimals })}` : '—'}
                              </span>
                            </div>
                          );
                        })
                      ) : (
                        <span style={{ fontSize: '10px', color: '#94a3b8' }}>No split details available</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <span className="dv-val" style={{ fontWeight: '600' }}>
                  {(() => {
                    const rawPm = String((payments && payments[0]?.paymentMethod) || currentOrder.paymentMethod || currentOrder.payment_method || currentOrder.referenceNo || currentOrder.reference || '').toUpperCase();
                    if (!rawPm || rawPm === 'MIXED') return payments && payments.length > 0 ? 'Mixed' : 'Cash';
                    if (rawPm === 'QR CODE' || rawPm === 'UPI / QR CODE' || rawPm === 'UPI') return 'UPI / QR Code';
                    if (rawPm === 'CASH') return 'Cash';
                    if (rawPm === 'CARD') return 'Card';
                    return rawPm.charAt(0) + rawPm.slice(1).toLowerCase();
                  })()}
                </span>
              )}
            </div>
            {/* Cell 2: Invoice No (order) or Order No (invoice) */}
            <div className="dv-cell">
              {isOrderDoc ? (
                <>
                  <span className="dv-lbl">Invoice No</span>
                  {(currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo || currentOrder.dailyBillNo) ? (
                    <button className="dv-link" onClick={() => handleLinked('invoice')}>
                      {currentOrder.invoiceNo || currentOrder.invoice_no || currentOrder.billNo || currentOrder.dailyBillNo}
                    </button>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      <span className="dv-nil">Not generated</span>
                      {currentOrder.orderStatus !== 'DRAFT' && currentOrder.orderStatus !== 'CANCELLED' && (
                        <button className="dv-invoice-btn" onClick={() => onInvoiceOrder?.(currentOrder)}>Invoke Order</button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <span className="dv-lbl">Order No</span>
                  {(currentOrder.orderNo || currentOrder.poNumber || currentOrder.order_no) ? (
                    <button
                      className="dv-link"
                      onClick={() => {
                        const oNo = currentOrder.orderNo || currentOrder.order_no || currentOrder.poNumber;
                        onViewLinked?.({ ...currentOrder, id: currentOrder.orderId || currentOrder.id, orderNo: oNo, orderType: 'SALE' }, 'order');
                      }}
                    >
                      {currentOrder.orderNo || currentOrder.poNumber || currentOrder.order_no}
                    </button>
                  ) : (
                    <span className="dv-nil">—</span>
                  )}
                </>
              )}
            </div>
            {/* Cell 3: Payment links */}
            <div className="dv-cell">
              <span className="dv-lbl">Payment</span>
              {payments && payments.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' }}>
                  {payments.map((p, idx) => (
                    <span key={p.id || p.paymentId || idx}>
                      <button className="dv-link" onClick={() => handleLinkedPayment(p)}>
                        {p.referenceNo || p.receiptNo || p.paymentNo || p.id || 'Payment'}
                      </button>
                      {idx < payments.length - 1 && <span style={{ color: '#94a3b8', marginRight: '4px' }}>,</span>}
                    </span>
                  ))}
                </div>
              ) : isInvoiceVoid(currentOrder) ? (
                <span style={{ color: '#dc2626', fontWeight: '700', fontSize: '12px' }}>Void</span>
              ) : isPaid ? (
                <span style={{ color: '#16a34a', fontWeight: '700', fontSize: '12px' }}>Paid</span>
              ) : (String(currentOrder.paymentStatus || currentOrder.payment_status || '').toUpperCase() === 'PARTIAL' || String(currentOrder.paymentStatus || currentOrder.payment_status || '').toUpperCase() === 'PARTIALLY_PAID') ? (
                <span style={{ color: '#b45309', fontWeight: '700', fontSize: '12px' }}>Partially Paid</span>
              ) : (
                <span className="dv-muted">Pending</span>
              )}
            </div>
          </div>
        )}

        {/* ── Created/Updated auditing info with date & time ── */}
        {(() => {
          const orderDateVal = currentOrder.orderDate || currentOrder.order_date || currentOrder.createdAt || currentOrder.created_at;
          const invoiceDateVal = invoiceData?.invoiceDate || invoiceData?.invoice_date || currentOrder.invoiceDate || currentOrder.invoice_date || invoiceData?.createdAt;
          const paymentDateVal = currentOrder.paymentDate || currentOrder.payment_date || currentOrder.paidAt || currentOrder.paid_at;

          const isInvoice = docType === 'invoice';
          const isPayment = docType === 'payment';

          // When viewing an invoice document, only show Invoice Date (no Order Date).
          // For orders/bills, show Order Date. For payments, show Payment Date.
          const showOrderDate = !isInvoice && !isPayment && !!orderDateVal;
          const showInvoiceDate = isInvoice && !!(invoiceDateVal || orderDateVal);
          const showPaymentDate = isPayment && !!(paymentDateVal || orderDateVal);

          const dateCellCount = (showOrderDate ? 1 : 0) + (showInvoiceDate ? 1 : 0) + (showPaymentDate ? 1 : 0);
          if (!currentOrder.createdBy && !currentOrder.updatedBy && !currentOrder.createdAt && !currentOrder.created_at && dateCellCount === 0) {
            return null;
          }

          const totalCols = dateCellCount + 2; // + Created By + Last Updated By
          const rowClass = totalCols >= 4 ? "dv-row4" : (totalCols === 3 ? "dv-row3" : "dv-row2");

          return (
            <>
              <div className="dv-rule" />
              <div className={rowClass}>
                {showOrderDate && (
                  <div className="dv-cell">
                    <span className="dv-lbl">Order Date</span>
                    <span className="dv-val" style={{ fontSize: '13px' }}>
                      {formatDateFn(
                        orderDateVal,
                        effectiveTz,
                        { format: 'datetime' }
                      )}
                    </span>
                  </div>
                )}
                {showInvoiceDate && (
                  <div className="dv-cell">
                    <span className="dv-lbl">Invoice Date</span>
                    <span className="dv-val" style={{ fontSize: '13px' }}>
                      {formatDateFn(
                        invoiceDateVal || orderDateVal,
                        effectiveTz,
                        { format: 'datetime' }
                      )}
                    </span>
                  </div>
                )}
                {showPaymentDate && (
                  <div className="dv-cell">
                    <span className="dv-lbl">Payment Date</span>
                    <span className="dv-val" style={{ fontSize: '13px' }}>
                      {formatDateFn(
                        paymentDateVal || orderDateVal,
                        effectiveTz,
                        { format: 'datetime' }
                      )}
                    </span>
                  </div>
                )}
                <div className="dv-cell">
                  <span className="dv-lbl">Created By</span>
                  <span className="dv-val" style={{ fontSize: '13px' }}>
                    {resolveUserName(currentOrder.createdBy || currentOrder.created_by || currentOrder.staffName || currentOrder.cashierName)}
                  </span>
                  <span className="dv-sub" style={{ marginTop: '2px', color: '#64748b', fontSize: '11px', fontWeight: '500' }}>
                    {formatDateFn(
                      currentOrder.createdAt || currentOrder.created_at || paymentDateVal || orderDateVal,
                      effectiveTz,
                      { format: 'datetime' }
                    )}
                  </span>
                </div>
                <div className="dv-cell">
                  <span className="dv-lbl">Last Updated By</span>
                  <span className="dv-val" style={{ fontSize: '13px' }}>
                    {resolveUserName(currentOrder.updatedBy || currentOrder.updated_by || currentOrder.createdBy || currentOrder.created_by || currentOrder.staffName || currentOrder.cashierName)}
                  </span>
                  <span className="dv-sub" style={{ marginTop: '2px', color: '#64748b', fontSize: '11px', fontWeight: '500' }}>
                    {formatDateFn(
                      currentOrder.updatedAt || currentOrder.updated_at || currentOrder.createdAt || currentOrder.created_at || paymentDateVal || orderDateVal,
                      effectiveTz,
                      { format: 'datetime' }
                    )}
                  </span>
                </div>
              </div>
            </>
          );
        })()}

        {/* ── Order History link (shown when order has been edited/revised) ── */}
        {docType === 'order' && hasRevisions && (
          <>
            <div className="dv-rule" />
            <div className="dv-cell" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <span className="dv-lbl" style={{ marginBottom: 0 }}>Order History</span>
              <button
                className="dv-history-btn"
                onClick={openHistory}
              >
                📋 View {Number(currentOrder.revisionNumber ?? 0)} revision{Number(currentOrder.revisionNumber ?? 0) !== 1 ? 's' : ''}
              </button>
            </div>
          </>
        )}

        {/* ── Payment revision history link (shown when the payment has been edited/revised) ── */}
        {docType === 'payment' && payRevisions.length > 1 && (
          <>
            <div className="dv-rule" />
            <div className="dv-cell" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <span className="dv-lbl" style={{ marginBottom: 0 }}>Payment History</span>
              <button className="dv-history-btn" onClick={() => setShowPayHistory(true)}>
                📋 View {payRevisions.length - 1} revision{payRevisions.length - 1 !== 1 ? 's' : ''}
              </button>
            </div>
          </>
        )}

        {/* ── comments & delivery ── */}
        {(() => {
          const deliveryDetails = currentOrder.description ? parseDeliveryDetails(currentOrder.description) : null;
          let remarksText = currentOrder.remarks
            ? currentOrder.remarks.trim()
            : (!deliveryDetails && currentOrder.description && !currentOrder.description.startsWith('Purchase Payment for PO') && !currentOrder.description.startsWith('Payment for')
                ? currentOrder.description.trim()
                : '');
          
          if (currentOrder.remarks && currentOrder.description && !deliveryDetails) {
            remarksText = mergeRemarksAndDescription(currentOrder.remarks, currentOrder.description);
          }

          if (isOrderCancelled && orderCancelReason && !remarksText.toLowerCase().includes('cancel reason:')) {
            remarksText = remarksText ? `${remarksText}\nCancel reason: ${orderCancelReason}` : `Cancel reason: ${orderCancelReason}`;
          }
          
          return (
            <>
              {deliveryDetails && (
                <>
                  <div className="dv-rule" />
                  <div className="dv-cell">
                    <span className="dv-lbl" style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#0284c7' }}>
                      <FaTruck /> Delivery Details
                    </span>
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                      gap: '12px',
                      background: '#f0f9ff',
                      border: '1px solid #bae6fd',
                      borderRadius: '8px',
                      padding: '12px',
                      marginTop: '6px'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#0c4a6e' }}>
                        <FaUser style={{ color: '#0284c7' }} />
                        <span><strong>Name:</strong> {deliveryDetails.name || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#0c4a6e' }}>
                        <FaPhoneAlt style={{ color: '#0284c7' }} />
                        <span><strong>Phone:</strong> {deliveryDetails.phone || 'N/A'}</span>
                      </div>
                      {deliveryDetails.email && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#0c4a6e' }}>
                          <FaEnvelope style={{ color: '#0284c7' }} />
                          <span><strong>Email:</strong> {deliveryDetails.email}</span>
                        </div>
                      )}
                      {deliveryDetails.address && (
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '13px', color: '#0c4a6e', gridColumn: '1 / -1' }}>
                          <FaMapMarkerAlt style={{ color: '#0284c7', marginTop: '2px' }} />
                          <span><strong>Address:</strong> {deliveryDetails.address}</span>
                        </div>
                      )}
                      {deliveryDetails.note && (
                        <div style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '8px',
                          fontSize: '12px',
                          color: '#78350f',
                          background: '#fffbeb',
                          border: '1px solid #fde68a',
                          borderRadius: '6px',
                          padding: '8px 10px',
                          gridColumn: '1 / -1',
                          marginTop: '4px'
                        }}>
                          <FaStickyNote style={{ color: '#d97706', marginTop: '2px' }} />
                          <span><strong>Note:</strong> {deliveryDetails.note}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}

              {remarksText && docType !== 'payment' && (
                <>
                  <div className="dv-rule" />
                  <div className="dv-cell">
                    <span className="dv-lbl">Comments / Instructions</span>
                    <span className="dv-val" style={{ fontSize: '13px', fontWeight: '500', color: '#334155', whiteSpace: 'pre-wrap', lineHeight: '1.5', marginTop: '2px' }}>
                      {remarksText}
                    </span>
                  </div>
                </>
              )}
            </>
          );
        })()}

        {/* ── Payment History Modal ── */}
        {showPayHistory && (
          <div className="dv-history-overlay" onClick={() => setShowPayHistory(false)}>
            <div className="dv-history-modal" onClick={e => e.stopPropagation()}>
              <div className="dv-history-header">
                <span>📋 Payment History — {payRevisions[payRevisions.length - 1]?.referenceNo || currentOrder.referenceNo}</span>
                <button className="dv-history-close" onClick={() => setShowPayHistory(false)}>✕</button>
              </div>
              <div className="dv-history-list">
                {payRevisions.map((rev) => {
                  const isVoid = rev.status === 'VOID';
                  const when = rev.paymentDate || rev.createdAt;
                  return (
                    <div key={rev.id} className={`dv-history-card ${isVoid ? 'dv-history-void' : 'dv-history-current'}`}>
                      <div className="dv-history-card-head">
                        <span className="dv-history-rev">
                          {rev.current ? '✅ Current' : `🔁 Rev ${rev.revisionNumber}`}
                        </span>
                        <span className={`dv-history-badge ${isVoid ? 'void' : 'active'}`}>
                          {isVoid ? 'VOIDED' : 'ACTIVE'}
                        </span>
                        <span className="dv-history-date">
                          {when ? formatDateFn(when, effectiveTz, { format: 'datetime' }) : '—'}
                        </span>
                      </div>
                      <div className="dv-history-card-ref" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <span className="dv-history-mono">{rev.referenceNo}</span>
                        {(rev.createdBy || rev.updatedBy) && (
                          <span className="dv-history-meta" style={{ fontSize: '11px', color: '#64748b' }}>
                            {rev.createdBy && <span>Created by: <strong>{resolveUserName(rev.createdBy)}</strong></span>}
                            {rev.updatedBy && rev.updatedBy !== rev.createdBy && <span style={{ marginLeft: 8 }}>• Updated by: <strong>{resolveUserName(rev.updatedBy)}</strong></span>}
                          </span>
                        )}
                      </div>
                      <div className="dv-history-total" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '4px 14px' }}>
                        <span>Method: <strong>{rev.paymentMethod || '—'}</strong></span>
                        <span>Amount: <strong>{currencySymbol}{parseFloat(rev.amount || 0).toFixed(currencyDecimals)}</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ── Order History Modal ── */}
        {showHistory && (
          <div className="dv-history-overlay" onClick={() => setShowHistory(false)}>
            <div className="dv-history-modal" onClick={e => e.stopPropagation()}>
              <div className="dv-history-header">
                <span>📋 Order History — {currentOrder.orderNo}</span>
                <button className="dv-history-close" onClick={() => setShowHistory(false)}>✕</button>
              </div>
              {historyLoading ? (
                <div className="dv-history-loading">Loading history...</div>
              ) : revisions.length === 0 ? (
                <div className="dv-history-loading">No history found.</div>
              ) : (
                <div className="dv-history-list">
                  {revisions.map((rev, idx) => {
                    const isVoid = String(rev.orderStatus || '').toUpperCase() === 'VOID';
                    const isCurrent = !isVoid;
                    const revNo = rev.revisionNumber ?? idx;
                    const revDate = rev.updatedAt || rev.updated_at || rev.createdAt || rev.created_at || rev.orderDate;
                    const fmtDate = revDate ? formatDateFn(revDate, effectiveTz, { format: 'datetime' }) : '—';
                    return (
                      <div key={rev.id} className={`dv-history-card ${isVoid ? 'dv-history-void' : 'dv-history-current'}`}>
                        <div className="dv-history-card-head">
                          <span className="dv-history-rev">
                            {isCurrent ? '✅ Current' : `🔁 Rev ${revNo}`}
                          </span>
                          <span className={`dv-history-badge ${isVoid ? 'void' : 'active'}`}>
                            {isVoid ? 'VOIDED' : (rev.orderStatus || 'ACTIVE')}
                          </span>
                          <span className="dv-history-date">{fmtDate}</span>
                        </div>
                        <div className="dv-history-card-ref" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <span className="dv-history-mono">{rev.orderNo}</span>
                          {(rev.createdBy || rev.updatedBy) && (
                            <span className="dv-history-meta" style={{ fontSize: '11px', color: '#64748b' }}>
                              {rev.createdBy && <span>Created by: <strong>{resolveUserName(rev.createdBy)}</strong></span>}
                              {rev.updatedBy && rev.updatedBy !== rev.createdBy && <span style={{ marginLeft: 8 }}>• Updated by: <strong>{resolveUserName(rev.updatedBy)}</strong></span>}
                            </span>
                          )}
                        </div>
                        {Array.isArray(rev.lines) && rev.lines.length > 0 && (
                          <table className="dv-history-tbl">
                            <thead>
                              <tr>
                                <th>Item</th>
                                <th>Qty</th>
                                <th>Price</th>
                                <th>Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rev.lines.map((l, li) => {
                                const baseProd = l.productName || l.name || '—';
                                const baseName = (l.lineName || l.line_name) ? `${l.lineName || l.line_name} · ${baseProd}` : baseProd;
                                const variantName = l.variantName || l.variant_name || '';
                                const displayName = variantName ? `${baseName} (${variantName})` : baseName;
                                return (
                                <tr key={l.id || li}>
                                  <td>{displayName}</td>
                                  <td>{formatQty(parseFloat(l.quantity || 0), resolveLinePrecision(l))}</td>
                                  <td>{currencySymbol}{parseFloat(l.unitPrice || 0).toFixed(currencyDecimals)}</td>
                                  <td>{currencySymbol}{parseFloat(l.lineTotal || 0).toFixed(currencyDecimals)}</td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                        {(() => {
                          const gross = parseFloat(rev.grossAmount ?? rev.gross_amount ?? 0);
                          const discount = parseFloat(rev.totalDiscountAmount ?? rev.total_discount_amount ?? 0);
                          const roundOff = parseFloat(rev.roundOffAmount ?? rev.round_off_amount ?? 0);
                          const fmt = (n) => `${currencySymbol}${Math.abs(n).toFixed(currencyDecimals)}`;
                          const pmRaw = String(rev.paymentMethod || rev.payment_method || '');
                          const splitRows = rev.revisionPaymentSplits || rev.revision_payment_splits || [];
                          const distinctMethods = new Set(splitRows.map(s => String(s.paymentMethod || '').toUpperCase()).filter(Boolean));
                          const isMixedRev = pmRaw.toUpperCase() === 'MIXED' || pmRaw.includes(',') || distinctMethods.size > 1;
                          const splitsOpen = expandedRev === rev.id;
                          return (
                            <>
                              <div className="dv-history-total" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '4px 14px', whiteSpace: 'nowrap' }}>
                                <span style={{ position: 'relative' }}>Payment: {isMixedRev ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        if (splitsOpen) { setExpandedRev(null); return; }
                                        const r = e.currentTarget.getBoundingClientRect();
                                        setSplitAnchor({ top: r.top, bottom: r.bottom, left: r.left });
                                        setExpandedRev(rev.id);
                                      }}
                                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#ea580c', fontWeight: 700, fontSize: 13, textDecoration: 'underline' }}
                                    >
                                      MIXED
                                    </button>
                                    {splitsOpen && (
                                      <>
                                        <div
                                          onClick={(e) => { e.stopPropagation(); setExpandedRev(null); }}
                                          style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1299 }}
                                        />
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          style={(() => {
                                            const vw = typeof window !== 'undefined' ? window.innerWidth : 360;
                                            const width = Math.min(240, vw - 16);
                                            const left = Math.min(Math.max(8, splitAnchor?.left ?? 8), vw - width - 8);
                                            const placeAbove = (splitAnchor?.top ?? 200) > 180;
                                            return {
                                              position: 'fixed',
                                              left,
                                              width,
                                              ...(placeAbove
                                                ? { top: (splitAnchor?.top ?? 0) - 8, transform: 'translateY(-100%)' }
                                                : { top: (splitAnchor?.bottom ?? 0) + 8 }),
                                              zIndex: 1300, background: '#fff', borderRadius: 10, borderLeft: '3px solid #f97316', boxShadow: '0 14px 32px -8px rgba(15, 23, 42, 0.3)', padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 6, textAlign: 'left', whiteSpace: 'normal', boxSizing: 'border-box',
                                            };
                                          })()}
                                        >
                                          <div style={{ fontSize: 10, fontWeight: 800, color: '#ea580c', textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid #ffedd5', paddingBottom: 5 }}>
                                            Split Payment Details
                                          </div>
                                          {splitRows.length > 0 ? splitRows.map((s, si) => {
                                            const pm = String(s.paymentMethod || '').toUpperCase();
                                            const isCash = pm === 'CASH';
                                            const fmtPm = pm === 'CASH' ? 'Cash' : (pm === 'CARD' ? 'Card' : (pm === 'UPI' || pm === 'QR CODE' ? 'UPI/QR' : (pm === 'ONLINE' ? 'ONLINE' : pm)));
                                            return (
                                              <div key={si} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                                                <span style={{
                                                  fontWeight: 600,
                                                  fontSize: 11,
                                                  background: isCash ? '#fff7ed' : '#eff6ff',
                                                  color: isCash ? '#c2410c' : '#0369a1',
                                                  padding: '2px 8px',
                                                  borderRadius: 5,
                                                }}>{fmtPm}</span>
                                                <strong style={{ color: '#0f172a', fontSize: 12 }}>{currencySymbol}{Number(s.amount || 0).toFixed(currencyDecimals)}</strong>
                                              </div>
                                            );
                                          }) : <span style={{ color: '#94a3b8', fontSize: 11 }}>No split details available</span>}
                                        </div>
                                      </>
                                    )}
                                  </>
                                ) : <strong>{pmRaw || '—'}</strong>}</span>
                                {gross > 0 && discount > 0 && <span>Gross: <strong>{fmt(gross)}</strong></span>}
                                {discount > 0 && <span>Discount: <strong>-{fmt(discount)}</strong></span>}
                                {roundOff !== 0 && <span>Round off: <strong>{roundOff > 0 ? '+' : '-'}{fmt(roundOff)}</strong></span>}
                                <span>Grand Total: <strong>{currencySymbol}{parseFloat(rev.grandTotal ?? rev.grand_total ?? 0).toFixed(currencyDecimals)}</strong></span>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {docType !== 'payment' && (
          <>
            <div className="dv-rule" />
            <div className="dv-items-head">
              <span className="dv-lbl">{docType === 'invoice' ? 'Invoice Items' : 'Order Items'}</span>
              <span className="dv-count">{loadingOrder ? '...' : activeLines.length}</span>
            </div>
            <div className="dv-tbl-wrap">
              {loadingOrder ? (
                <div className="dv-empty" style={{ padding: '32px 16px', textAlign: 'center', color: '#94a3b8' }}>Loading document details...</div>
              ) : (
                <table className="dv-tbl">
                  <thead>
                    <tr>
                      <th className="col-product">Product</th>
                      <th className="col-qty">Qty</th>
                      <th className="col-price">Unit Price</th>
                      {taxEnabled && <th className="col-gst">GST</th>}
                      <th className="col-disc">Discount</th>
                      <th className="col-total">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeLines.map((l, i) => {
                      const qty = parseFloat(l.quantity || 0);
                      const uPrice = parseFloat(l.unitPrice || l.price || 0);
                      const grossLine = parseFloat(l.grossLineAmount || l.gross_line_amount || 0) || (uPrice * qty);
                      const taxRate = parseFloat(l.taxRate || l.tax_rate || 0);
                      const isPackaged = l.isPackagedGood || l.is_packaged_good || l.isPackaged || l.is_packaged;
                      const gstEnabled = taxEnabled && taxRate > 0;
                      
                      // Resolve taxType
                      const taxType = l.taxType || l.tax_type || (isPackaged ? 'INCLUSIVE' : (config?.pricesIncludeTax ? 'INCLUSIVE' : 'EXCLUSIVE'));
                      const isInclusive = gstEnabled && taxType === 'INCLUSIVE';
                      const isExclusive = gstEnabled && taxType === 'EXCLUSIVE';

                      // Ex-tax discount base = face discount / (1 + taxRate)
                      const faceDisc = parseFloat(l.discountAmount || l.discount_amount || 0);
                      const displayDisc = taxRate > 0 ? faceDisc / (1 + taxRate / 100) : faceDisc;
                      // Sales documents show an EXCLUSIVE line's discount as entered (pre-tax), matching the totals below.
                      const shownDisc = (isSalesDocDisplay && isExclusive) ? displayDisc : faceDisc;

                      const rawTaxable = l.taxableAmount ?? l.taxable_amount;
                      const calculatedTaxable = isInclusive 
                        ? (taxRate > 0 ? (grossLine - faceDisc) / (1 + taxRate / 100) : (grossLine - faceDisc))
                        : (grossLine - displayDisc);
                      const taxableAmt = (rawTaxable !== undefined && rawTaxable !== null && !isNaN(parseFloat(rawTaxable)) && parseFloat(rawTaxable) !== 0)
                        ? parseFloat(rawTaxable)
                        : calculatedTaxable;

                      const rawTax = l.taxAmount ?? l.tax_amount;
                      const calculatedTax = isExclusive 
                        ? taxableAmt * (taxRate / 100) 
                        : (grossLine - faceDisc) - taxableAmt;
                      const taxAmt = (rawTax !== undefined && rawTax !== null && !isNaN(parseFloat(rawTax)) && parseFloat(rawTax) !== 0)
                        ? parseFloat(rawTax)
                        : (gstEnabled ? calculatedTax : 0);

                      const lineTotalVal = parseFloat(l.lineTotal || l.line_total || (uPrice * qty));

                      return (
                        <tr key={l.id || i}>
                          <td className="col-product">
                            <span className="dv-pname">
                              {(() => {
                                const baseProd = l.productName || l.name || '—';
                                const base = (l.lineName || l.line_name) ? `${l.lineName || l.line_name} · ${baseProd}` : baseProd;
                                const variant = l.variantName || l.variant_name || '';
                                return variant ? `${base} (${variant})` : base;
                              })()}
                            </span>
                            {(l.productCode || l.product_code) && <span className="dv-pcode">{l.productCode || l.product_code}</span>}
                            {(() => {
                              const rawHsn = l.taxCode || l.tax_code || l.hsnCode || l.hsn_code;
                              if (!rawHsn || String(rawHsn).startsWith('GST_') || String(rawHsn).startsWith('TAX_')) return null;
                              return (
                                <span style={{
                                  display: 'inline-block',
                                  fontSize: '10px',
                                  fontWeight: '700',
                                  color: '#475569',
                                  background: '#f1f5f9',
                                  border: '1px solid #cbd5e1',
                                  borderRadius: '4px',
                                  padding: '1px 5px',
                                  marginLeft: '6px',
                                  letterSpacing: '0.3px',
                                  verticalAlign: 'middle'
                                }}>
                                  HSN: {rawHsn}
                                </span>
                              );
                            })()}
                            
                            {/* Item-level Kitchen Note / Line Description */}
                            {(() => {
                              const note = String(l.description || l.notes || l.lineNotes || l.line_notes || l.itemNotes || '').trim();
                              if (!note) return null;
                              return (
                                <div style={{
                                  fontSize: '11px',
                                  fontWeight: '600',
                                  color: '#b45309',
                                  background: '#fffbeb',
                                  border: '1px solid #fde68a',
                                  borderRadius: '4px',
                                  padding: '2px 6px',
                                  marginTop: '4px',
                                  display: 'inline-block',
                                  maxWidth: '100%',
                                  lineHeight: '1.4'
                                }}>
                                  Note: {note}
                                </div>
                              );
                            })()}

                            {/* Exclusive tax detailed breakdown */}
                            {taxEnabled && isExclusive && (
                              <div className="dv-exclusive-breakdown" style={{ 
                                fontSize: '11px', 
                                color: '#64748b', 
                                marginTop: '4px',
                                lineHeight: '1.4'
                              }}>
                                <span>Taxable Amt: <strong style={{ color: '#334155' }}>{currencySymbol}{fmt(taxableAmt)}</strong></span>
                              </div>
                            )}
                          </td>
                          <td className="col-qty">{formatQty(qty, resolveLinePrecision(l))}{l.unitOfMeasure && <span className="dv-uom"> {l.unitOfMeasure}</span>}</td>
                          <td className="col-price">
                            {currencySymbol}{fmt(uPrice)}
                            {taxEnabled && isInclusive && (l.unitPriceExTax || l.unit_price_ex_tax) && taxRate > 0 && (
                              <span className="dv-ex-tax"> (ex: {currencySymbol}{fmt(l.unitPriceExTax || l.unit_price_ex_tax)})</span>
                            )}
                          </td>
                          {taxEnabled && (
                            <td className="col-gst">
                              <div style={{ fontWeight: '600' }}>
                                {(() => {
                                  const name = l.taxName || l.tax_name;
                                  if (taxRate > 0) {
                                    const match = name ? name.match(/(\d+(?:\.\d+)?)\s*%/) : null;
                                    if (match && Math.abs(parseFloat(match[1]) - taxRate) > 0.01) {
                                      return `GST ${taxRate}%`;
                                    }
                                    return name || `GST ${taxRate}%`;
                                  }
                                  return name || '0%';
                                })()}
                                {isExclusive && <span style={{ fontSize: '9px', color: '#16a34a', marginLeft: '4px', verticalAlign: 'middle' }}>(excl)</span>}
                              </div>
                              {taxAmt > 0 && (
                                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px', fontWeight: '500' }}>
                                  {currencySymbol}{fmt(taxAmt)}
                                </div>
                              )}
                            </td>
                          )}
                          <td className="col-disc">
                            {shownDisc > 0.005 ? (
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                <span className="dv-disc">−{currencySymbol}{fmt(shownDisc)}</span>
                                {!isSalesDocDisplay && isExclusive && Math.abs(displayDisc - faceDisc) > 0.005 && (
                                  <span style={{ fontSize: '10px', color: '#94a3b8' }}>(ex-tax: −{currencySymbol}{fmt(displayDisc)})</span>
                                )}
                              </div>
                            ) : '—'}
                          </td>
                          <td className="col-total">
                            {currencySymbol}{fmt(lineTotalVal)}
                          </td>
                        </tr>
                      );
                    })}
                    {activeLines.length === 0 && (
                      <tr><td colSpan={taxEnabled ? 6 : 5} className="dv-empty">No items in this document</td></tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        <div className="dv-rule" />

        {/* ── totals + inline discount panel ── */}
        <div className="dv-bottom">

          {docType === 'invoice' && (
            <div className="dv-actions" style={{ flex: 1, display: 'flex', alignItems: 'flex-end', minHeight: '60px' }}>
              <button 
                onClick={handleDownload} 
                disabled={downloading}
                className="dv-download-btn"
              >
                <FaDownload style={{ marginRight: '8px' }} />
                {downloading ? 'Preparing PDF...' : 'Download Invoice PDF'}
              </button>
            </div>
          )}

          {/* Totals column */}
          <div className="dv-totals">

            {parseFloat(grossDisplay || 0) > 0 && (
              <div className="dv-trow dv-trow-muted"><span>Gross Total</span><span>{currencySymbol}{fmt(grossDisplay)}</span></div>
            )}
            {parseFloat(calculated.discount || 0) > 0 && (
              <div className="dv-trow dv-trow-disc">
                <span>Discount</span>
                <span>−{currencySymbol}{fmt(discountDisplay)}</span>
              </div>
            )}
            <div className="dv-trow"><span>Subtotal</span><span>{currencySymbol}{fmt(calculated.subtotal)}</span></div>
            {taxEnabled && (
              <div className="dv-trow"><span>Tax Amount</span><span>{currencySymbol}{fmt(calculated.tax)}</span></div>
            )}
            {parseFloat(calculated.roundOff || 0) !== 0 && (
              <div className="dv-trow dv-trow-muted">
                <span>Round Off</span>
                <span>{parseFloat(calculated.roundOff) > 0 ? '+' : ''}{currencySymbol}{fmt(calculated.roundOff)}</span>
              </div>
            )}
            {(currentOrder.redeemPoints > 0 || currentOrder.redeem_points > 0 || currentOrder.loyaltyPointsRedeemed > 0 || currentOrder.loyaltyAmount > 0 || currentOrder.loyalty_amount > 0) && (
              <div className="dv-trow" style={{ color: '#ea580c', fontWeight: '600' }}>
                <span>Loyalty Redeemed</span>
                <span>
                  {currentOrder.redeemPoints || currentOrder.redeem_points || currentOrder.loyaltyPointsRedeemed} pts
                  {(currentOrder.loyaltyAmount || currentOrder.loyalty_amount) > 0 && ` (−${currencySymbol}${fmt(currentOrder.loyaltyAmount || currentOrder.loyalty_amount)})`}
                </span>
              </div>
            )}
            <div className="dv-trow dv-trow-grand">
              <span>{docType === 'payment' ? 'Amount Paid' : 'Grand Total'}</span>
              <span>{currencySymbol}{fmt(calculated.grandTotal)}</span>
            </div>
          </div>


        </div>

      </div>

      <style jsx>{`
        .dv { display:flex; flex-direction:column; gap:16px; padding-bottom:24px; }
        .dv-rule { height:1px; background:#f1f5f9; }
        .dv-row4 { display:grid; grid-template-columns:repeat(4,1fr); gap:16px; }
        .dv-row3 { display:grid; grid-template-columns:repeat(3,1fr); gap:16px; }
        .dv-row2 { display:grid; grid-template-columns:repeat(2,1fr); gap:16px; }
        .dv-cell { display:flex; flex-direction:column; gap:3px; }
        .dv-lbl  { font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#94a3b8; }
        .dv-val  { font-size:14px;font-weight:600;color:#0f172a; }
        .dv-sub  { font-size:12px;color:#94a3b8; }
        .dv-mono { font-family:'SF Mono','Fira Mono',monospace;font-size:13px; }
        .dv-nil  { font-size:13px;color:#cbd5e1;font-style:italic; }
        .dv-muted{ font-size:13px;color:#94a3b8; }
        .dv-link { background:none;border:none;padding:0;cursor:pointer;text-align:left;font-size:13px;font-weight:700;color:#FF7A00;font-family:'SF Mono','Fira Mono',monospace;text-decoration:underline;text-underline-offset:2px;text-decoration-color:rgba(255,122,0,.3);transition:all .15s; }
        .dv-link:hover { color:#ea580c; }
        .dv-invoice-btn { background:#fff;border:1px solid #FF7A00;color:#FF7A00;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;transition:all 0.2s; }
        .dv-invoice-btn:hover { background:#FF7A00;color:#fff; }
        .dv-history-btn { background:none;border:none;padding:0;color:#FF7A00;font-size:12px;font-weight:700;cursor:pointer;text-decoration:underline;text-underline-offset:2px;text-decoration-color:rgba(255,122,0,.3);transition:all 0.15s;display:inline-flex;align-items:center;gap:4px; }
        .dv-history-btn:hover { color:#ea580c;text-decoration-color:#ea580c; }
        .dv-history-overlay { position:fixed;top: 0; right: 0; bottom: 0; left: 0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px; }
        .dv-history-modal { background:#fff;border-radius:16px;width:100%;max-width:640px;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.2); }
        .dv-history-header { display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid #f1f5f9;font-size:14px;font-weight:700;color:#0f172a; }
        .dv-history-close { background:none;border:none;font-size:18px;cursor:pointer;color:#94a3b8;line-height:1;padding:0; }
        .dv-history-close:hover { color:#0f172a; }
        .dv-history-loading { padding:32px;text-align:center;color:#94a3b8;font-size:13px; }
        .dv-history-list { overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px; }
        .dv-history-card { border-radius:10px;padding:14px;border:1px solid #e2e8f0; }
        .dv-history-void { background:#fafafa;opacity:.85; }
        .dv-history-current { background:#f0fdf4;border-color:#86efac; }
        .dv-history-card-head { display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap; }
        .dv-history-rev { font-size:12px;font-weight:700;color:#0f172a; }
        .dv-history-badge { font-size:10px;font-weight:700;padding:2px 7px;border-radius:100px;text-transform:uppercase; }
        .dv-history-badge.void { background:#fee2e2;color:#dc2626; }
        .dv-history-badge.active { background:#dcfce7;color:#16a34a; }
        .dv-history-date { font-size:11px;color:#94a3b8;margin-left:auto; }
        .dv-history-card-ref { margin-bottom:8px; }
        .dv-history-mono { font-family:'SF Mono','Fira Mono',monospace;font-size:11px;color:#94a3b8; }
        .dv-history-tbl { width:100%;border-collapse:collapse;font-size:12px;margin-bottom:8px; }
        .dv-history-tbl th { padding:4px 8px 4px 0;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;color:#94a3b8;border-bottom:1px solid #f1f5f9; }
        .dv-history-tbl th:not(:first-child) { text-align:right; }
        .dv-history-tbl td { padding:5px 8px 5px 0;color:#475569;border-bottom:1px solid #f8fafc; }
        .dv-history-tbl td:not(:first-child) { text-align:right; }
        .dv-history-tbl tbody tr:last-child td { border-bottom:none; }
        .dv-history-total { font-size:12px;color:#475569;text-align:right;padding-top:6px;border-top:1px solid #f1f5f9; }
        .dv-history-total strong { color:#0f172a;font-size:13px; }
        .dv-comment { font-size:13.5px;color:#334155;line-height:1.65; }
        .dv-items-head { display:flex;align-items:center;gap:8px; }
        .dv-count { background:#f1f5f9;color:#64748b;padding:1px 8px;border-radius:100px;font-size:11px;font-weight:700; }
        .dv-tbl-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .dv-tbl { width:100%; border-collapse:collapse; font-size:13px; min-width:600px; }
        .dv-tbl th { padding:0 12px 10px 0; border-bottom:1px solid #f1f5f9; color:#94a3b8; font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.9px; }
        .dv-tbl td { padding:12px 12px 12px 0; border-bottom:1px solid #f8fafc; color:#475569; vertical-align:top; }
        .dv-tbl tbody tr:last-child td { border-bottom:none; }
        
        .col-product { text-align: left; }
        .col-qty { text-align: right; white-space: nowrap; }
        .col-price { text-align: right; white-space: nowrap; }
        .col-gst { text-align: right; white-space: nowrap; }
        .col-disc { text-align: right; white-space: nowrap; }
        .col-total { text-align: right; white-space: nowrap; font-weight: 700; color: #0f172a; }
        .dv-pname { display:block;font-weight:600;color:#0f172a; }
        .dv-pcode { display:block;font-size:11px;color:#94a3b8;font-family:monospace;margin-top:1px; }
        .dv-uom   { font-size:11px;color:#94a3b8; }
        .dv-disc  { color:#ef4444;font-weight:600; }
        .dv-line-tot { font-weight:700;color:#0f172a; }
        .dv-empty { text-align:center!important;padding:24px 0!important;color:#cbd5e1;font-style:italic; }

        /* GST enrichment badges */
        .dv-tax-badge {
          display:inline-block;margin-top:2px;padding:1px 5px;
          background:#f0fdf4;border:1px solid #86efac;color:#16a34a;
          border-radius:4px;font-size:10px;font-weight:700;font-family:monospace;
        }
        .dv-ex-tax { font-size:10px;color:#94a3b8;display:block;margin-top:1px; }
        .dv-alloc-disc { font-size:10px;color:#f97316;display:block;margin-top:1px; }
        .dv-source-badge {
          display:inline-block;margin-left:6px;padding:1px 6px;
          background:#fef3c7;border:1px solid #fcd34d;color:#92400e;
          border-radius:4px;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;vertical-align:middle;
        }
        .dv-trow-muted { color:#94a3b8 !important; font-size:12px !important; }


        /* ── bottom area: totals + discount panel side by side ── */
        .dv-bottom {
          display: flex;
          gap: 16px;
          align-items: flex-start;
          flex-wrap: wrap;
        }
        .dv-totals {
          display: flex;
          flex-direction: column;
          min-width: 200px;
          flex: 0 0 auto;
          margin-left: auto;
        }
        .dv-trow { display:flex;justify-content:space-between;padding:8px 0;font-size:13px;color:#64748b;border-bottom:1px solid #f1f5f9; }
        .dv-trow:last-child { border-bottom:none; }
        .dv-trow-disc  { color:#ef4444; }
        .dv-trow-grand { font-size:15px;font-weight:800;color:#0f172a;padding-top:12px;border-top:2px solid #0f172a;border-bottom:none;margin-top:2px; }

         .dv-download-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background: linear-gradient(135deg, #FF7A00, #ea580c);
          color: white;
          border: none;
          padding: 10px 18px;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s;
          box-shadow: 0 4px 12px rgba(255, 122, 0, 0.15);
        }
        .dv-download-btn:hover {
          opacity: 0.9;
          transform: translateY(-1px);
        }
        .dv-download-btn:disabled {
          background: #cbd5e1;
          box-shadow: none;
          cursor: not-allowed;
          transform: none;
        }

        .dv-disc-btn {
          display:inline-flex;align-items:center;justify-content:center;gap:6px;
          background:#fff7ed;border:1px solid #FF7A00;color:#ea580c;
          padding:6px 12px;border-radius:8px;font-size:11px;font-weight:700;
          cursor:pointer;transition:all 0.2s;margin-bottom:8px;width:100%;
        }
        .dv-disc-btn:hover, .dv-disc-btn.active { background:#FF7A00;color:#fff; }

        /* ── inline discount panel ── */
        .disc-panel {
          flex: 1;
          min-width: 240px;
          max-width: 320px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 14px;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          animation: slideIn 0.2s ease;
        }
        @keyframes slideIn {
          from { opacity:0; transform:translateX(12px); }
          to   { opacity:1; transform:translateX(0); }
        }

        .disc-tabs {
          display: flex;
          background: #f1f5f9;
          border-bottom: 1px solid #e2e8f0;
        }
        .disc-tab {
          flex: 1;
          padding: 9px 6px;
          border: none;
          background: transparent;
          color: #64748b;
          font-weight: 700;
          font-size: 11px;
          cursor: pointer;
          position: relative;
          transition: all 0.2s;
        }
        .disc-tab.active { color: #f97316; background: white; }
        .disc-tab.active::after {
          content: '';
          position: absolute;
          bottom: 0; left: 20%; right: 20%;
          height: 2px;
          background: #f97316;
          border-radius: 99px;
        }

        .disc-content {
          padding: 10px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          max-height: 220px;
          overflow-y: auto;
        }

        .disc-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          background: white;
          padding: 8px 10px;
          border-radius: 10px;
          border: 1px solid #e2e8f0;
        }
        .disc-item-name {
          flex: 1;
          min-width: 0;
        }
        .disc-item-name span {
          display: block;
          font-size: 11px;
          font-weight: 700;
          color: #1e293b;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .disc-item-name small {
          font-size: 10px;
          color: #94a3b8;
          font-weight: 600;
        }
        .disc-item-ctrl {
          display: flex;
          align-items: center;
          gap: 5px;
          flex-shrink: 0;
        }
        .disc-inp-wrap {
          background: white;
          border: 1.5px solid #cbd5e1;
          border-radius: 7px;
          padding: 2px 4px;
          height: 26px;
          display: flex;
          align-items: center;
          width: 52px;
          transition: border-color 0.2s;
        }
        .disc-inp-wrap:focus-within { border-color: #f97316; }
        .disc-inp {
          border: none;
          outline: none;
          width: 100%;
          font-size: 12px;
          font-weight: 700;
          text-align: right;
          color: #0f172a;
          background: transparent;
        }
        .disc-toggle {
          display: flex;
          background: #f1f5f9;
          border-radius: 6px;
          padding: 2px;
          gap: 1px;
        }
        .disc-tgl {
          border: none;
          background: transparent;
          color: #64748b;
          width: 22px;
          height: 22px;
          border-radius: 4px;
          font-weight: 800;
          font-size: 11px;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: all 0.15s;
        }
        .disc-tgl.active { background: #f97316; color: white; }

        .disc-actions {
          display: flex;
          gap: 6px;
          padding: 10px;
          border-top: 1px solid #e2e8f0;
          background: #f8fafc;
        }
        .disc-clear {
          flex: 1;
          height: 32px;
          border-radius: 8px;
          border: 1px solid #cbd5e1;
          background: white;
          font-weight: 700;
          font-size: 11px;
          color: #64748b;
          cursor: pointer;
          transition: all 0.2s;
        }
        .disc-clear:hover { background: #f1f5f9; }
        .disc-apply {
          flex: 1.5;
          height: 32px;
          border-radius: 8px;
          border: none;
          background: linear-gradient(135deg,#f97316,#ea580c);
          color: white;
          font-weight: 700;
          font-size: 11px;
          cursor: pointer;
          transition: all 0.2s;
        }
        .disc-apply:hover { opacity: 0.9; }
        .disc-apply:disabled { opacity: 0.6; cursor: not-allowed; }

        @media(max-width:768px){
          .dv { gap:12px; padding-bottom:16px; }
          .dv-lbl { font-size: 9px; }
          .dv-val { font-size: 12.5px; }
          .dv-sub { font-size: 11px; }
          .dv-mono { font-size: 12px; }
          .dv-nil { font-size: 12px; }
          .dv-muted { font-size: 12px; }
          .dv-tbl { font-size: 11.5px; min-width: 480px; }
          .dv-tbl th { padding-bottom: 8px; font-size: 9px; }
          .dv-tbl td { padding: 10px 10px 10px 0; }
          .dv-row4 { grid-template-columns:1fr 1fr; gap:12px; }
          .dv-row3 { grid-template-columns:1fr 1fr; gap:12px; }
          .dv-row2 { grid-template-columns:1fr 1fr; gap:12px; }
          .dv-bottom { flex-direction:column-reverse; gap:16px; }
          .dv-totals { margin-left:0; width:100%; min-width:unset; }
          .disc-panel { max-width:100%; min-width:unset; width:100%; }
        }
        @media(max-width:480px){
          .dv-row4, .dv-row3, .dv-row2 { grid-template-columns:1fr; gap:12px; }
          .dv-tbl-wrap { margin-left: -12px; margin-right: -12px; padding-left: 12px; padding-right: 12px; }
          .dv-actions { justify-content: stretch; width: 100%; }
          .dv-download-btn { width: 100%; }
        }
      `}</style>
    </CafeQRPopup>
  );
}
