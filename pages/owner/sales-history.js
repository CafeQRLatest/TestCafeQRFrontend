import { redeemedOn } from '../../utils/carriedLoyalty';
import { formatQty, uomPrecisionOf } from '../../components/CounterSale/domain/quantity';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useRouter } from 'next/router';
import { isKitchenModuleEnabled, getCachedConfig } from '../../utils/moduleVisibility';
import styled from 'styled-components';
import Cookies from 'js-cookie';
import api from '../../utils/api';
import { isStockWarningError, confirmStockWarning } from '../../utils/stockWarning';
import { useAuth } from '../../context/AuthContext';
import { useNotification } from '../../context/NotificationContext';
import DashboardLayout from '../../components/DashboardLayout';
import { PageContainer } from '../../components/PremiumPOSUI';
import {
  HistoryShell,
  HistoryToolbar,
  HistFilterWrap,
  HistSearchBox,
  HistTableWrap,
  HistTable,
  HistRow,
  HistOrderLink,
  HistRowDate,
  HistItemsPill,
  HistStatusBadge,
  HistActionGroup,
  HistActionBtn,
  HistPager,
  HistPagerBtn,
  EmptyState,
  ModalOverlay,
  ModalContent,
  ActionBtn,
  SegmentedWrapper,
  SegmentBtn,
  HeaderModeSwitch,
  ModeToggleBtn
} from '../../components/PremiumOrdersUI';
import PremiumDateTimePicker from '../../components/PremiumDateTimePicker';
import NiceSelect from '../../components/NiceSelect';
import { downloadInvoicePdf, generateInvoicePdfDoc } from '../../utils/invoicePdf';
import { sendWhatsAppBillWithPdf } from '../../utils/whatsappBill';
import { billRowLabel, groupsBillRows } from '../../utils/billMerge';
import MergedBillDetail from '../../components/MergedBillDetail';
import { toDisplayItems } from '../../utils/printUtils';
import { formatTzDate, getBusinessNow, businessTimeToUtc } from '../../utils/timezoneUtils';
import {
  isAndroidPrintStationEnabled,
  markCloudPrintJobPrinted,
  isPrintStationEnabled,
  enqueueCloudPrintJob,
  localPrintWillHandleKind,
} from '../../utils/cloudPrintStation';
import DocumentViewerPopup from '../../components/purchasing/DocumentViewerPopup';
import KotPrint from '../../components/KotPrint';
import EditOrderPanel from '../../components/EditOrderPanel';
import { completedOrderPaymentChanged, fetchLiveOrderState, isCompletedOrder, mergeLiveOrderState } from '../../utils/completedOrderRevision';
import PaymentDialog from '../../components/PaymentDialog';
import {
  FaSearch,
  FaReceipt,
  FaPrint,
  FaFileInvoice,
  FaEdit,
  FaTimesCircle,
  FaUtensils,
  FaShoppingBag,
  FaTruck,
  FaHistory,
  FaList,
  FaThLarge,
  FaClock,
  FaUser
} from 'react-icons/fa';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const money = (value, symbol = '', dp = 2) => `${symbol}${Number(value || 0).toFixed(dp)}`;

function calculateKotDeltaJs(oldOrder, newOrder) {
  const oldLines = oldOrder?.lines || oldOrder?.orderLines || oldOrder?.order_items || [];
  const newLines = newOrder?.lines || newOrder?.orderLines || newOrder?.order_items || [];

  const oldMap = new Map();
  oldLines.forEach(line => {
    const key = `${line.productId || line.product_id || ''}:${line.variantId || line.variant_id || ''}`;
    oldMap.set(key, (oldMap.get(key) || 0) + Number(line.quantity || line.qty || 0));
  });

  const newMap = new Map();
  newLines.forEach(line => {
    const key = `${line.productId || line.product_id || ''}:${line.variantId || line.variant_id || ''}`;
    newMap.set(key, (newMap.get(key) || 0) + Number(line.quantity || line.qty || 0));
  });

  const addedLines = [];
  const removedLines = [];

  newLines.forEach(line => {
    const key = `${line.productId || line.product_id || ''}:${line.variantId || line.variant_id || ''}`;
    const oldQty = oldMap.get(key) || 0;
    const newQty = Number(line.quantity || line.qty || 0);
    if (newQty > oldQty) {
      const catName = line.categoryName || line.category_name || (typeof line.category === 'string' ? line.category : line.category?.name) || line.product?.category_name || '';
      const catId = line.categoryId || line.category_id || line.category?.id || line.product?.category_id || '';
      addedLines.push({
        ...line,
        categoryName: catName,
        category_name: catName,
        categoryId: catId,
        category_id: catId,
        quantity: newQty - oldQty,
        qty: newQty - oldQty
      });
    }
  });

  oldLines.forEach(line => {
    const key = `${line.productId || line.product_id || ''}:${line.variantId || line.variant_id || ''}`;
    const oldQty = Number(line.quantity || line.qty || 0);
    const newQty = newMap.get(key) || 0;
    if (oldQty > newQty) {
      const catName = line.categoryName || line.category_name || (typeof line.category === 'string' ? line.category : line.category?.name) || line.product?.category_name || '';
      const catId = line.categoryId || line.category_id || line.category?.id || line.product?.category_id || '';
      removedLines.push({
        ...line,
        categoryName: catName,
        category_name: catName,
        categoryId: catId,
        category_id: catId,
        quantity: oldQty - newQty,
        qty: oldQty - newQty
      });
    }
  });

  return { addedLines, removedLines };
}

function histOrderTotal(order) {
  return Number(order?.grandTotal ?? order?.grand_total ?? order?.totalAmount ?? order?.total_amount ?? 0);
}

function histOrderIdentity(order) {
  if (!order) return '';
  if (order.id) return `id:${order.id}`;
  const no = order.orderNo || order.order_no;
  if (no) return `no:${no}`;
  return '';
}

function histOrderTime(order) {
  const raw = order?.orderDate || order?.order_date || order?.createdAt || order?.created_at || order?.transactionDate || order?.date;
  if (!raw) return new Date();
  if (raw instanceof Date) return raw;
  let strVal = String(raw);
  if (strVal.length >= 19 && strVal.includes('T') && !strVal.includes('Z') && !strVal.match(/[+-]\d{2}:\d{2}$/)) {
    strVal = strVal + 'Z';
  }
  const date = new Date(strVal);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function histStatusTone(order) {
  const status = String(order?.orderStatus || order?.order_status || '').toUpperCase();
  if (status === 'COMPLETED' || status === 'PAID') return 'green';
  if (status === 'CANCELLED' || status === 'VOID') return 'red';
  if (status === 'BILLED') return 'emerald';
  if (status === 'KITCHEN' || status === 'CONFIRMED' || status === 'IN_PROGRESS') return 'orange';
  if (status === 'READY') return 'teal';
  return 'default';
}

function histStatusText(order) {
  const status = String(order?.orderStatus || order?.order_status || 'COMPLETED').toUpperCase();
  if (status === 'COMPLETED' || status === 'PAID') return 'COMPLETED';
  if (status === 'CANCELLED' || status === 'VOID') return 'CANCELLED';
  if (status === 'KITCHEN') return 'ORDERED';
  return status.replace(/_/g, ' ');
}

function histStatusBadgeColors(tone) {
  switch (tone) {
    case 'green':
      return { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
    case 'red':
      return { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
    case 'emerald':
      return { bg: '#ecfdf5', color: '#047857', border: '#86efac' };
    case 'orange':
      return { bg: '#fff7ed', color: '#c2410c', border: '#fdba74' };
    case 'teal':
      return { bg: '#f0fdf4', color: '#15803d', border: '#86efac' };
    default:
      return { bg: '#f8fafc', color: '#475569', border: '#e2e8f0' };
  }
}

function histFulfillmentLabel(order) {
  if (order?.tableNumber || order?.table_number) return `Dine in (Table ${order.tableNumber || order.table_number})`;
  const ft = String(order?.fulfillmentType || order?.fulfillment_type || '').toUpperCase();
  if (ft === 'DELIVERY') return 'Delivery';
  if (ft === 'TAKEAWAY') return 'Takeaway';
  if (ft === 'DINE_IN') return 'Dine in';
  return ft || 'Dine in';
}

function histCustomerLabel(order) {
  const customers = Array.isArray(order?.customers) ? order.customers : [];
  if (customers.length) return customers.map(c => c.name || c.phone || '').filter(Boolean).join(', ');
  return order?.customerName || order?.creditCustomerName || order?.customerPhone || order?.creditCustomerPhone || '—';
}

function toDateTimeInputValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function defaultHistoryRange(timezone) {
  const tz = timezone || (typeof window !== 'undefined' ? Cookies.get('timezone') : null) || 'Asia/Kolkata';
  const now = getBusinessNow(tz);
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  const to = new Date(now);
  to.setHours(23, 59, 59, 999);
  return { from: toDateTimeInputValue(from), to: toDateTimeInputValue(to), q: '', status: '' };
}

function getStatusBorderColor(order) {
  const tone = histStatusTone(order);
  switch (tone) {
    case 'green':
    case 'emerald':
      return '#10b981';
    case 'red':
      return '#ef4444';
    case 'orange':
      return '#f97316';
    case 'teal':
      return '#0ea5e9';
    default:
      return '#94a3b8';
  }
}

const HistBoardGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  padding: 10px 0;
  width: 100%;
  box-sizing: border-box;

  @media (max-width: 600px) {
    grid-template-columns: 1fr;
    gap: 10px;
    padding: 6px 0;
  }
`;

const HistBoardCard = styled.div`
  background: #ffffff;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  border-left: 4px solid ${props => props.$statusColor || '#94a3b8'};
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
  display: flex;
  flex-direction: column;
  padding: 11px 12px 10px;
  gap: 6px;
  transition: all 0.15s ease-in-out;
  box-sizing: border-box;
  cursor: pointer;

  &:hover {
    box-shadow: 0 6px 16px rgba(15, 23, 42, 0.09);
    transform: translateY(-1px);
    border-color: #cbd5e1;
  }
`;



// ─── Main Component ───────────────────────────────────────────────────────────

export default function SalesHistoryPage() {
  const currencyDecimals = useCurrencyDecimals();
  const router = useRouter();
  const { notify, showConfirm } = useNotification();
  const { timezone, orgId, userRole, canCancelOrder, canPrintOrder } = useAuth();

  const isMountedRef = useRef(true);
  const pendingKotAfterBillRef = useRef(null);
  const historyAbortControllerRef = useRef(null);
  const debouncedSearchRef = useRef(null);

  const [config, setConfig] = useState(null);
  const [terminals, setTerminals] = useState([]);
  const [historyOrders, setHistoryOrders] = useState([]);
  const [historyPage, setHistoryPage] = useState({ number: 0, size: 20, totalPages: 0, totalElements: 0 });
  const [historyFilters, setHistoryFilters] = useState(() => defaultHistoryRange(timezone));
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySummary, setHistorySummary] = useState(null);
  const [branches, setBranches] = useState([]);

  // View Mode state: Table vs Board
  const [viewMode, setViewMode] = useState('board'); // 'table' | 'board' (board is the default)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('cafeqr_sales_history_view_mode');
      if (saved && (saved === 'table' || saved === 'board')) {
        setViewMode(saved);
      }
    }
  }, []);

  const handleToggleViewMode = (mode) => {
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cafeqr_sales_history_view_mode', mode);
    }
  };

  // Live Orders segmentation: Table, Takeaway, Delivery, Completed
  const [activeSegment, setActiveSegment] = useState('completed'); // 'table' | 'takeaway' | 'delivery' | 'completed'
  const [liveOrders, setLiveOrders] = useState([]);

  // Fetch live orders
  const fetchLiveOrders = useCallback(async () => {
    try {
      const res = await api.get('/api/v1/orders/sales/live');
      const list = res.data?.data || [];
      if (Array.isArray(list) && isMountedRef.current) {
        setLiveOrders(list);
      }
    } catch (e) {
      console.warn('Failed to fetch live orders in SalesHistory:', e);
    }
  }, []);

  useEffect(() => {
    fetchLiveOrders();
    const interval = setInterval(fetchLiveOrders, 10000);
    return () => clearInterval(interval);
  }, [fetchLiveOrders]);

  // Categorize live orders
  const { tableOrders, takeawayOrders, deliveryOrders } = useMemo(() => {
    const tables = [];
    const takeaway = [];
    const delivery = [];

    (liveOrders || []).forEach(order => {
      const status = String(order.orderStatus || order.order_status || '').toUpperCase();
      if (status === 'COMPLETED' || status === 'CANCELLED' || status === 'VOID' || status === 'CLOSED') {
        return;
      }
      const ft = String(order.fulfillmentType || order.fulfillment_type || '').toUpperCase();
      const hasTable = Boolean(order.tableNumber || order.table_number || order.tableId || order.table_id);

      if (ft === 'DELIVERY') {
        delivery.push(order);
      } else if (ft === 'TAKEAWAY' || ft === 'PARCEL' || (!hasTable && ft !== 'DINE_IN')) {
        takeaway.push(order);
      } else {
        tables.push(order);
      }
    });

    return { tableOrders: tables, takeawayOrders: takeaway, deliveryOrders: delivery };
  }, [liveOrders]);

  // Modals state
  const [viewingDoc, setViewingDoc] = useState(null);
  const [editingOrder, setEditingOrder] = useState(null);
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [creditCustomers, setCreditCustomers] = useState([]);
  const [cancelOrder, setCancelOrder] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [actionBusy, setActionBusy] = useState(null);
  const [printOrder, setPrintOrder] = useState(null);
  const [printKind, setPrintKind] = useState('bill');

  const sym = config?.currencySymbol || '';

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (historyAbortControllerRef.current) {
        historyAbortControllerRef.current.abort();
      }
      if (debouncedSearchRef.current) {
        clearTimeout(debouncedSearchRef.current);
      }
    };
  }, []);

  // Fetch configs, terminals, and credit customers
  useEffect(() => {
    api.get('/api/v1/configurations')
      .then(res => setConfig(res.data?.data || null))
      .catch(() => {});

    api.get('/api/v1/credit/customers', { params: { status: 'ACTIVE' } })
      .then(res => setCreditCustomers(res.data?.data || []))
      .catch(() => {});

    // Branch filter is super admin only; other roles stay on their own branch
    if (userRole === 'SUPER_ADMIN') {
      api.get('/api/v1/organizations')
        .then(res => setBranches(res.data?.data || []))
        .catch(() => {});
    }
  }, [orgId, userRole]);

  // Switching the header branch resets the screen's branch filter back to it
  useEffect(() => {
    setHistoryFilters(f => (f.branchId ? { ...f, branchId: undefined, terminalId: '' } : f));
  }, [orgId]);

  // Super admin with no header branch: default the filter to the first branch
  useEffect(() => {
    if (userRole === 'SUPER_ADMIN' && !orgId && !historyFilters.branchId && branches.length > 0) {
      const f = { ...historyFilters, branchId: branches[0].id };
      setHistoryFilters(f);
      fetchHistoryOrders(0, f);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches, orgId, userRole]);

  // Terminals follow the branch filter (defaults to the active branch)
  const filterBranchId = historyFilters.branchId || orgId || '';
  useEffect(() => {
    const termUrl = (filterBranchId && filterBranchId !== 'ALL') ? `/api/v1/terminals/org/${filterBranchId}` : '/api/v1/terminals';
    let active = true;
    api.get(termUrl)
      .then(res => { if (active) setTerminals(res.data?.data || []); })
      .catch(() => {});
    return () => { active = false; };
  }, [filterBranchId]);

  const [billDetailId, setBillDetailId] = useState(null);

  // Load full order details
  const loadFullOrder = async (orderId) => {
    try {
      const { data } = await api.get(`/api/v1/orders/${orderId}`);
      return data.data;
    } catch {
      return null;
    }
  };

  // Strictly Completed & Cancelled Orders Fetcher
  const fetchHistoryOrders = useCallback(async (page = 0, filters = historyFilters, targetStatus = null) => {
    if (historyAbortControllerRef.current) {
      historyAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    historyAbortControllerRef.current = controller;

    setHistoryLoading(true);
    try {
      const activeTz = timezone || Cookies.get('timezone') || 'Asia/Kolkata';

      const rawQ = filters.q?.trim() || '';
      const cleanQ = rawQ.replace(/^[#\s]+/, '');
      const queryToSend = cleanQ || rawQ;

      // Always send from/to so the date range applies together with search, terminal and status
      let fromUtc = filters.from ? businessTimeToUtc(filters.from, activeTz) : undefined;
      let toUtc = filters.to ? businessTimeToUtc(filters.to, activeTz) : undefined;
      if (!fromUtc || !toUtc) {
        const def = defaultHistoryRange(activeTz);
        if (!fromUtc) fromUtc = businessTimeToUtc(def.from, activeTz);
        if (!toUtc) toUtc = businessTimeToUtc(def.to, activeTz);
      }

      // Status param: explicit targetStatus or fallback to activeSegment
      const resolvedStatus = targetStatus || (activeSegment === 'cancelled' ? 'CANCELLED' : 'COMPLETED');

      const response = await api.post('/api/v2/sales/dashboard', {
        from: fromUtc,
        to: toUtc,
        q: queryToSend || undefined,
        status: resolvedStatus,
        groupBills: groupsBillRows(resolvedStatus),
        orgId: filters.branchId === 'ALL' ? undefined : (filters.branchId || orgId || undefined),
        terminalId: filters.terminalId || undefined,
        page,
        size: 20
      }, {
        signal: controller.signal,
        // Scope the request to the filtered branch (server requires it to match the active branch)
        headers: (filters.branchId || orgId) ? { 'X-Org-ID': filters.branchId === 'ALL' ? '0' : (filters.branchId || orgId) } : undefined
      });

      const { summary, orders } = response.data?.data || {};

      if (historyAbortControllerRef.current === controller && isMountedRef.current) {
        if (orders) {
          const allOrders = orders.content || [];

          setHistoryOrders(allOrders);
          setHistoryPage({
            number: orders.page ?? 0,
            size: orders.size ?? 20,
            totalPages: orders.totalPages ?? 0,
            totalElements: orders.totalElements ?? 0,
          });
        }

        if (summary) {
          setHistorySummary(summary);
        }
      }
    } catch (e) {
      if (e && e.name !== 'CanceledError' && e.name !== 'AbortError') {
        console.error('Failed to fetch sales history', e);
        if (historyAbortControllerRef.current === controller && isMountedRef.current) {
          setHistoryOrders([]);
          setHistoryPage({ number: 0, size: 20, totalPages: 0, totalElements: 0 });
          setHistorySummary(null);
          // Show the server's reason (e.g. range over 31 days) instead of a silent empty list
          notify('error', e.response?.data?.message || 'Failed to load sales history');
        }
      }
    } finally {
      if (historyAbortControllerRef.current === controller) {
        historyAbortControllerRef.current = null;
        if (isMountedRef.current) {
          setHistoryLoading(false);
        }
      }
    }
  }, [historyFilters, timezone, orgId, activeSegment, notify]);

  // Initial load: load completed orders (or tab specified in query)
  useEffect(() => {
    const queryTab = router.query?.tab ? String(router.query.tab).toLowerCase() : null;
    if (queryTab && ['table', 'takeaway', 'delivery', 'completed', 'cancelled'].includes(queryTab)) {
      setActiveSegment(queryTab);
      if (queryTab === 'cancelled') {
        fetchHistoryOrders(0, historyFilters, 'CANCELLED');
      } else {
        fetchHistoryOrders(0, historyFilters, 'COMPLETED');
      }
    } else {
      fetchHistoryOrders(0, historyFilters, 'COMPLETED');
    }
  }, [router.query?.tab]);

  const isHistoryTab = activeSegment === 'completed' || activeSegment === 'cancelled';

  // Segment Tab Change handler
  const handleSegmentChange = (seg) => {
    setActiveSegment(seg);
    if (seg === 'completed') {
      fetchHistoryOrders(0, historyFilters, 'COMPLETED');
    } else if (seg === 'cancelled') {
      fetchHistoryOrders(0, historyFilters, 'CANCELLED');
    }
  };

  // Debounced search
  const handleSearchChange = useCallback((newQ) => {
    const updated = { ...historyFilters, q: newQ };
    setHistoryFilters(updated);

    // Live tabs filter their own in-memory list; only history tabs query the server
    if (!isHistoryTab) return;

    if (debouncedSearchRef.current) clearTimeout(debouncedSearchRef.current);
    if (!newQ || !newQ.trim()) {
      fetchHistoryOrders(0, updated, activeSegment === 'cancelled' ? 'CANCELLED' : 'COMPLETED');
    } else {
      debouncedSearchRef.current = setTimeout(() => {
        fetchHistoryOrders(0, updated, activeSegment === 'cancelled' ? 'CANCELLED' : 'COMPLETED');
      }, 350);
    }
  }, [historyFilters, fetchHistoryOrders, activeSegment, isHistoryTab]);

  // Combined orders to display based on active segment tab (Table, Takeaway, Delivery, Completed, Cancelled).
  // History tabs show the server's result as-is: the backend search is the single source of truth,
  // so the page never hides rows the server matched (e.g. on invoice, reference or description).
  const displayedOrders = useMemo(() => {
    let list = [];
    if (activeSegment === 'table') {
      list = tableOrders;
    } else if (activeSegment === 'takeaway') {
      list = takeawayOrders;
    } else if (activeSegment === 'delivery') {
      list = deliveryOrders;
    } else {
      return historyOrders;
    }

    if (historyFilters.q?.trim()) {
      const rawQ = historyFilters.q.trim();
      const cleanQ = rawQ.toLowerCase().replace(/^[#\s]+/, '');
      const lowerRawQ = rawQ.toLowerCase();

      return list.filter(order => {
        const orderNo = String(order?.orderNo || order?.order_no || '').toLowerCase();
        const rawDailyBill = String(order?.dailyBillNo ?? order?.daily_bill_no ?? '');
        const dailyBillWithHash = `#${rawDailyBill}`.toLowerCase();
        const dailyBillPlain = rawDailyBill.toLowerCase();

        const customerNames = [
          order?.customerName,
          order?.customer_name,
          order?.creditCustomerName,
          order?.credit_customer_name,
          ...(Array.isArray(order?.customers) ? order.customers.map(c => c?.name) : [])
        ].filter(Boolean).join(' ').toLowerCase();

        const customerPhones = [
          order?.customerPhone,
          order?.customer_phone,
          order?.creditCustomerPhone,
          order?.credit_customer_phone,
          ...(Array.isArray(order?.customers) ? order.customers.map(c => c?.phone) : [])
        ].filter(Boolean).join(' ').toLowerCase();

        const invoiceNo = String(order?.invoiceNo || order?.invoice_no || '').toLowerCase();
        const tableNum = String(order?.tableNumber || order?.table_number || '').toLowerCase();
        const itemNames = (order?.lines || order?.orderLines || order?.items || [])
          .map(i => `${i.name || ''} ${i.productName || i.product_name || ''}`)
          .join(' ')
          .toLowerCase();

        const matches = (term) => {
          if (!term) return false;
          return (
            orderNo.includes(term) ||
            dailyBillPlain.includes(term) ||
            dailyBillWithHash.includes(term) ||
            customerNames.includes(term) ||
            customerPhones.includes(term) ||
            invoiceNo.includes(term) ||
            tableNum.includes(term) ||
            itemNames.includes(term)
          );
        };

        return matches(cleanQ) || matches(lowerRawQ);
      });
    }

    return list;
  }, [activeSegment, tableOrders, takeawayOrders, deliveryOrders, historyOrders, historyFilters.q]);

  // Print Bill Handler
  const handlePrintBill = async (order) => {
    let activeOrder = order;
    if (!localPrintWillHandleKind('bill')) {
      try {
        await enqueueCloudPrintJob(activeOrder, 'bill');
        notify('success', 'Bill print job enqueued to print station');
      } catch (e) {
        notify('error', 'Failed to queue print job: ' + (e.response?.data?.message || e.message));
      }
      return;
    }
    setPrintKind('bill');
    setPrintOrder({ ...activeOrder, _manualPrint: true });
    if (activeOrder?.id) {
      markCloudPrintJobPrinted(activeOrder, 'bill').catch((error) => {
        console.warn('Unable to mark cloud print job printed on bill print:', error?.message || error);
      });
    }
  };

  // Cancel Order Handler
  const triggerCancelOrder = async () => {
    if (!cancelOrder) return;
    setActionBusy(cancelOrder.id);
    // A merged bill is cancelled order by order, so a failure part way has to say how far it got.
    const members = cancelOrder.members || [cancelOrder];
    let done = 0;
    try {
      for (const member of members) {
        await api.post(`/api/v1/orders/${member.id}/cancel`, {
          reason: cancelReason || 'Order cancelled from Sales History'
        });
        done += 1;
      }
      setCancelOrder(null);
      notify('success', members.length > 1 ? `${members.length} orders cancelled` : 'Order cancelled successfully');
    } catch (e) {
      if (done > 0) setCancelOrder(null);
      const progress = members.length > 1 ? ` (${done} of ${members.length} orders were cancelled)` : '';
      notify('error', 'Failed to cancel order: ' + (e.response?.data?.message || e.message) + progress);
    } finally {
      if (done > 0) {
        fetchHistoryOrders(historyPage.number || 0);
        fetchLiveOrders();
      }
      setActionBusy(null);
    }
  };

  // Save Edited Order Handler
  const handleSaveEditedOrder = async (updatedOrderData, originalOrder) => {
    if (!editingOrder?.id) return;

    const isCompleted = ['COMPLETED', 'PAID'].includes(
      String(editingOrder?.orderStatus || editingOrder?.order_status || '').toUpperCase()
    );

    // If the order is completed, redirect to the Payment Dialog first!
    if (isCompleted) {
      const hasOrderEdits = (() => {
        const updatedLines = updatedOrderData?.lines || [];
        const originalLines = editingOrder?.lines || [];
        if (updatedLines.length !== originalLines.length) return true;
        const sig = (lines) =>
          lines
            .map(l => {
              const pId = l.productId || l.id || '';
              const vId = l.variantId || '';
              const qty = Number(l.quantity || l.qty || 0);
              return `${pId}|${vId}|${qty}`;
            })
            .sort()
            .join(',');
        if (sig(updatedLines) !== sig(originalLines)) return true;

        const originalCustomerId = editingOrder?.customerId || editingOrder?.customer_id || null;
        const updatedCustomerId = updatedOrderData?.customerId || null;
        if (originalCustomerId !== updatedCustomerId) return true;

        return false;
      })();

      // The history row does not carry how the order was paid (paymentMethod comes back null and
      // reference is absent), so the payment dialog defaulted to Cash and an untouched edit re-saved
      // ONLINE / credit orders as CASH. Load the full order to pass its payment details along.
      const fullOrder = await fetchLiveOrderState(api, editingOrder.id);
      const paidWith = fullOrder ? {
        paymentMethod: fullOrder.paymentMethod ?? editingOrder.paymentMethod,
        reference: fullOrder.reference ?? editingOrder.reference,
        isCredit: fullOrder.isCredit ?? editingOrder.isCredit,
        creditCustomerId: fullOrder.creditCustomerId ?? editingOrder.creditCustomerId,
        // Points already redeemed on this sale, so the payment screen keeps the discount.
        ...redeemedOn(fullOrder, editingOrder),
      } : {};

      setPaymentOrder({
        ...editingOrder,
        ...paidWith,
        lines: updatedOrderData.lines,
        totalAmount: updatedOrderData.totalAmount,
        totalTaxAmount: updatedOrderData.totalTaxAmount,
        totalDiscountAmount: updatedOrderData.totalDiscountAmount,
        grandTotal: updatedOrderData.grandTotal,
        roundOffAmount: updatedOrderData.roundOffAmount,
        grossAmount: updatedOrderData.grossAmount,
        orderDiscountType: updatedOrderData.orderDiscountType,
        orderDiscountValue: updatedOrderData.orderDiscountValue,
        isCompletedEdit: hasOrderEdits,
        _originalOrderBeforeEdit: originalOrder || editingOrder,
      });
      return;
    }

    setActionBusy(editingOrder.id);
    try {
      const localKotPrint = isKitchenModuleEnabled(config || getCachedConfig()) && (typeof localPrintWillHandleKind === 'function' ? localPrintWillHandleKind('kot') : true);
      const payloadWithSkip = {
        ...updatedOrderData,
        skipAutoPrintKinds: Array.from(new Set([
          ...(updatedOrderData?.skipAutoPrintKinds || []),
          ...(localKotPrint ? ['KOT'] : [])
        ]))
      };
      let res;
      try {
        res = await api.patch(`/api/v1/orders/${editingOrder.id}`, payloadWithSkip);
      } catch (stockErr) {
        if (!isStockWarningError(stockErr)) throw stockErr;
        const proceed = await confirmStockWarning(showConfirm, stockErr);
        if (!proceed) {
          notify('info', 'Order update cancelled.');
          return;
        }
        res = await api.patch(`/api/v1/orders/${editingOrder.id}`, { ...payloadWithSkip, confirmStockWarning: true });
      }
      const updateWarnings = res?.data?.warnings || res?.data?.data?.warnings || [];
      if (Array.isArray(updateWarnings) && updateWarnings.length > 0) {
        updateWarnings.forEach(warn => notify('warning', `⚠️ Stock Warning: ${warn}`));
      } else if (res?.data?.message && String(res.data.message).startsWith('Warning:')) {
        notify('warning', `⚠️ ${res.data.message}`);
      }
      notify('success', 'Order updated successfully');
      const savedOrder = res?.data?.data;
      if (localKotPrint && savedOrder?.id) {
        markCloudPrintJobPrinted({ id: savedOrder.id }, 'kot').catch(() => null);
      }
      if (localKotPrint && savedOrder) {
        const baseOrder = originalOrder || editingOrder;
        const { addedLines, removedLines } = calculateKotDeltaJs(baseOrder, savedOrder);
        if (addedLines.length > 0 || removedLines.length > 0) {
          setPrintOrder({
            ...savedOrder,
            lines: addedLines,
            removed_items: removedLines,
            removedItems: removedLines,
            is_edited: true,
            isEdited: true,
          });
          setPrintKind('kot');
        }
      }
      setEditingOrder(null);
      fetchHistoryOrders(historyPage.number || 0);
      fetchLiveOrders();
    } catch (e) {
      notify('error', 'Failed to update order: ' + (e.response?.data?.message || e.message));
    } finally {
      setActionBusy(null);
    }
  };

  // Confirm Payment from Payment Dialog (on edit of completed orders)
  const handleConfirmPayment = async (payload) => {
    if (!paymentOrder?.id) return;
    setActionBusy(paymentOrder.id);
    try {
      // KOT only when Send to Kitchen is ON; the bill always prints for a completed-order edit.
      const localKotPrint = isKitchenModuleEnabled(config || getCachedConfig()) && (typeof localPrintWillHandleKind === 'function' ? localPrintWillHandleKind('kot') : true);
      const localBillPrint = typeof localPrintWillHandleKind === 'function' ? localPrintWillHandleKind('bill') : true;

      const liveOrder = isCompletedOrder(paymentOrder) ? await fetchLiveOrderState(api, paymentOrder.id) : null;
      const linesChanged = Boolean(paymentOrder?.isCompletedEdit) || completedOrderPaymentChanged(mergeLiveOrderState(paymentOrder, liveOrder), payload);
      const isCreditCompletion = payload?.paymentMethod === 'CREDIT';

      // The edit is sent together with the payment (revise-and-settle) so both are saved in one
      // transaction: a failed payment no longer leaves the edited order COMPLETED but unpaid.
      const editPayload = payload?.updatedOrder && linesChanged ? {
        ...payload.updatedOrder,
        paymentStatus: 'PENDING',
        // The edit itself is stock-checked, so the Proceed confirmation must reach it too.
        ...(payload?.confirmStockWarning ? { confirmStockWarning: true } : {}),
        skipAutoPrintKinds: Array.from(new Set([
          ...(payload.updatedOrder?.skipAutoPrintKinds || []),
          ...(localBillPrint ? ['BILL'] : []),
          ...(localKotPrint ? ['KOT'] : []),
        ]))
      } : null;

      const endpoint = editPayload
        ? `/api/v1/orders/${paymentOrder.id}/revise-and-settle`
        : (isCreditCompletion
          ? `/api/v1/orders/${paymentOrder.id}/complete-credit`
          : `/api/v1/orders/${paymentOrder.id}/settle`);

      const effectiveOrder = {
        ...paymentOrder,
        ...(payload?.updatedOrder || {}),
        customerId: payload?.customerId || paymentOrder?.customerId,
        customerName: payload?.customerName || paymentOrder?.customerName,
        customerPhone: payload?.customerPhone || paymentOrder?.customerPhone,
        customers: (payload?.customerPhone || payload?.customerName)
          ? [{ id: payload?.customerId, name: payload?.customerName, phone: payload?.customerPhone, primary: true }]
          : paymentOrder?.customers,
        paymentMethod: payload?.paymentMethod || paymentOrder?.paymentMethod,
        orgId: paymentOrder?.orgId || config?.orgId || config?.branchId,
        clientId: paymentOrder?.clientId || config?.clientId,
        lines: payload?.updatedOrder?.lines || paymentOrder?.lines || [],
        totalDiscountAmount: payload?.discountAmount ?? paymentOrder?.totalDiscountAmount,
        roundOffAmount: payload?.roundOffAmount ?? paymentOrder?.roundOffAmount,
        grandTotal: payload?.amountPaid ?? paymentOrder?.grandTotal
      };

      const targetPhone = effectiveOrder.customerPhone || effectiveOrder.customers?.[0]?.phone;
      const { updatedOrder: _updatedOrder, ...settleFields } = payload || {};

      const requestPayload = isCreditCompletion
        ? {
          creditCustomerId: payload.creditCustomerId,
          confirmStockWarning: Boolean(payload.confirmStockWarning),
          discountAmount: payload.discountAmount,
          roundOffAmount: payload.roundOffAmount ?? 0,
          redeemPoints: payload.redeemPoints,
          loyaltyCustomerId: payload.loyaltyCustomerId,
          ...(effectiveOrder.customerId ? { customerId: effectiveOrder.customerId } : {}),
          ...(effectiveOrder.customerName ? { customerName: effectiveOrder.customerName } : {}),
          ...(effectiveOrder.customerPhone ? { customerPhone: effectiveOrder.customerPhone } : {}),
          ...(localBillPrint ? { skipAutoPrintKinds: ['BILL'] } : {}),
          deferWhatsAppDispatch: !!targetPhone,
        }
        : {
          ...settleFields,
          ...(effectiveOrder.customerId ? { customerId: effectiveOrder.customerId } : {}),
          ...(effectiveOrder.customerName ? { customerName: effectiveOrder.customerName } : {}),
          ...(effectiveOrder.customerPhone ? { customerPhone: effectiveOrder.customerPhone } : {}),
          ...(localBillPrint ? { skipAutoPrintKinds: ['BILL'] } : {}),
          deferWhatsAppDispatch: !!targetPhone,
        };

      const res = await api.post(endpoint, editPayload
        ? { order: editPayload, ...(isCreditCompletion ? { credit: requestPayload } : { settle: requestPayload }) }
        : requestPayload);
      const settledOrder = res?.data?.data || paymentOrder;

      if (settledOrder && targetPhone) {
        sendWhatsAppBillWithPdf({ order: settledOrder, orderId: settledOrder.id || paymentOrder?.id, phone: targetPhone, config, logTag: 'sales-history:settle' });
      } else {
        console.log('[sales-history:settle] Order settled without customer phone number, skipping WhatsApp bill dispatch.');
      }

      if (!payload?.confirmStockWarning) {
        const warnings = res?.data?.warnings || res?.data?.data?.warnings || [];
        if (Array.isArray(warnings) && warnings.length > 0) {
          warnings.forEach(warn => notify('warning', `⚠️ Stock Warning: ${warn}`));
        } else if (res?.data?.message && String(res.data.message).startsWith('Warning:')) {
          notify('warning', `⚠️ ${res.data.message}`);
        }
      }

      notify('success', payload?.paymentMethod === 'CREDIT' ? 'Order completed as credit' : 'Order payment settled successfully');

      if (localKotPrint && settledOrder?.id) {
        markCloudPrintJobPrinted({ id: settledOrder.id }, 'kot').catch(() => null);
      }
      if (localBillPrint && settledOrder?.id) {
        markCloudPrintJobPrinted({ id: settledOrder.id }, 'bill').catch(() => null);
      }

      const baseOrder = paymentOrder?._originalOrderBeforeEdit || editingOrder;
      let editedKotOrder = null;
      if (localKotPrint && settledOrder && baseOrder) {
        const { addedLines, removedLines } = calculateKotDeltaJs(baseOrder, settledOrder);
        if (addedLines.length > 0 || removedLines.length > 0) {
          editedKotOrder = {
            ...settledOrder,
            lines: addedLines,
            removed_items: removedLines,
            removedItems: removedLines,
            is_edited: true,
            isEdited: true,
          };
        }
      }
      // Bill always prints first; the edited KOT (if any) prints after it closes.
      if (localBillPrint && settledOrder) {
        pendingKotAfterBillRef.current = editedKotOrder;
        setPrintOrder({ ...settledOrder, _manualPrint: true });
        setPrintKind('bill');
      } else if (editedKotOrder) {
        setPrintOrder(editedKotOrder);
        setPrintKind('kot');
      }

      setPaymentOrder(null);
      setEditingOrder(null);
      fetchHistoryOrders(historyPage.number || 0);
      fetchLiveOrders();
    } catch (e) {
      // Only a real stock warning counts; other 409s must not show the stock popup.
      const isStockWarning =
        (e.response?.data?.message && String(e.response.data.message).startsWith('STOCK_WARNING:')) ||
        (Array.isArray(e.response?.data?.warnings) && e.response.data.warnings.length > 0);

      if (isStockWarning && typeof showConfirm === 'function') {
        const rawWarnings = e.response?.data?.warnings || [];
        let warningLines = rawWarnings;
        if (warningLines.length === 0) {
          const rawMsg = e.response?.data?.message || e.message || '';
          warningLines = rawMsg.replace('STOCK_WARNING:', '').split(';').map(s => s.trim()).filter(Boolean);
        }
        const formattedMsg = warningLines.map(w => `• ${w}`).join('\n');
        showConfirm({
          title: '⚠️ Stock Shortage Warning',
          message: `${formattedMsg || 'One or more items have insufficient stock.'}\n\nDo you want to continue and settle the payment anyway?`,
          onConfirm: () => {
            // Nothing was saved (edit and payment are one transaction), so simply resend with the confirmation.
            handleConfirmPayment({ ...payload, confirmStockWarning: true });
          },
          onCancel: () => {
            notify('info', 'Settlement cancelled.');
          },
          type: 'warning'
        });
        return;
      }
      notify('error', 'Failed to settle order: ' + (e.response?.data?.message || e.message));
    } finally {
      setActionBusy(null);
    }
  };

  return (
    <DashboardLayout title="Sales History" showBack={true} backUrl="/owner/main-menu">
      <PageContainer style={{ padding: '16px 20px' }}>
        <HistoryShell style={{ padding: 0 }}>

          {/* Top Header: Segmented Tabs (Centered) + Table/Board Switch (Right) */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 12
          }}>
            <div style={{ display: 'flex', flex: 1, justifyContent: 'center' }}>
              <SegmentedWrapper data-guide="orders-segments" style={{ margin: '0 auto' }}>
                {config?.tableManagementEnabled !== false && (
                  <SegmentBtn
                    type="button"
                    $active={activeSegment === 'table'}
                    $accent="#0f172a"
                    onClick={() => handleSegmentChange('table')}
                  >
                    <FaUtensils /> Table <span className="badge">{tableOrders.length}</span>
                  </SegmentBtn>
                )}

                <SegmentBtn
                  type="button"
                  $active={activeSegment === 'takeaway'}
                  $accent="#0f172a"
                  onClick={() => handleSegmentChange('takeaway')}
                >
                  <FaShoppingBag /> Takeaway <span className="badge">{takeawayOrders.length}</span>
                </SegmentBtn>

                {config?.onlineDeliveryEnabled && (
                  <SegmentBtn
                    type="button"
                    $active={activeSegment === 'delivery'}
                    $accent="#0f172a"
                    onClick={() => handleSegmentChange('delivery')}
                  >
                    <FaTruck /> Delivery <span className="badge">{deliveryOrders.length}</span>
                  </SegmentBtn>
                )}

                <SegmentBtn
                  type="button"
                  $active={activeSegment === 'completed'}
                  $accent="#0f172a"
                  onClick={() => handleSegmentChange('completed')}
                >
                  <FaHistory /> Completed
                </SegmentBtn>

                <SegmentBtn
                  type="button"
                  $active={activeSegment === 'cancelled'}
                  $accent="#dc2626"
                  onClick={() => handleSegmentChange('cancelled')}
                >
                  <FaTimesCircle style={{ color: activeSegment === 'cancelled' ? '#dc2626' : '#94a3b8' }} /> Cancelled
                </SegmentBtn>
              </SegmentedWrapper>
            </div>

            <HeaderModeSwitch data-guide="orders-view-toggle" style={{ flexShrink: 0 }}>
              <ModeToggleBtn
                type="button"
                $active={viewMode === 'table'}
                onClick={() => handleToggleViewMode('table')}
                title="Table View"
              >
                <FaList size={11} />
                <span>Table</span>
              </ModeToggleBtn>
              <ModeToggleBtn
                type="button"
                $active={viewMode === 'board'}
                onClick={() => handleToggleViewMode('board')}
                title="Board View"
              >
                <FaThLarge size={11} />
                <span>Board</span>
              </ModeToggleBtn>
            </HeaderModeSwitch>
          </div>

          {/* Filters Bar: When on Completed or Cancelled tab, shows date and terminal filters. On live tabs, shows search box */}
          <HistoryToolbar>
            <HistFilterWrap data-guide="orders-filters">
              {isHistoryTab && (
                <>
                  <div className="hist-dates">
                    <PremiumDateTimePicker
                      value={historyFilters.from}
                      onChange={(val) => {
                        setHistoryFilters(f => ({ ...f, from: val }));
                        fetchHistoryOrders(0, { ...historyFilters, from: val });
                      }}
                      themeColor="#f97316"
                    />
                    <span className="h-filter-sep">to</span>
                    <PremiumDateTimePicker
                      value={historyFilters.to}
                      onChange={(val) => {
                        setHistoryFilters(f => ({ ...f, to: val }));
                        fetchHistoryOrders(0, { ...historyFilters, to: val });
                      }}
                      themeColor="#f97316"
                    />
                  </div>

                  {userRole === 'SUPER_ADMIN' && branches.length > 0 && (
                    <NiceSelect
                      className="nice-select"
                      options={[{ value: 'ALL', label: 'All Branches' }, ...branches.map(b => ({ value: b.id, label: b.name || b.orgCode || 'Branch' }))]}
                      value={filterBranchId}
                      onChange={(val) => {
                        const f = { ...historyFilters, branchId: val, terminalId: '' };
                        setHistoryFilters(f);
                        fetchHistoryOrders(0, f);
                      }}
                    />
                  )}

                  {terminals.length > 0 && (
                    <NiceSelect
                      className="nice-select"
                      options={[
                        { value: '', label: 'All Terminals' },
                        ...terminals.map(t => ({ value: t.id, label: `${t.name || t.terminalCode || 'Terminal'}${filterBranchId === 'ALL' && t.organization?.name ? ` (${t.organization.name})` : ''}` }))
                      ]}
                      value={historyFilters.terminalId || ''}
                      onChange={(val) => {
                        const f = { ...historyFilters, terminalId: val };
                        setHistoryFilters(f);
                        fetchHistoryOrders(0, f);
                      }}
                    />
                  )}
                </>
              )}

              <HistSearchBox style={!isHistoryTab ? { width: '100%', maxWidth: 400 } : {}}>
                <FaSearch />
                <input
                  type="search"
                  value={historyFilters.q || ''}
                  placeholder={
                    activeSegment === 'completed'
                      ? "Search order #, invoice #, product, customer, phone..."
                      : activeSegment === 'cancelled'
                      ? "Search order #, invoice #, product, customer, phone..."
                      : `Search ${activeSegment} orders...`
                  }
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (debouncedSearchRef.current) clearTimeout(debouncedSearchRef.current);
                      if (isHistoryTab) {
                        fetchHistoryOrders(0, historyFilters);
                      }
                    }
                  }}
                />
              </HistSearchBox>
            </HistFilterWrap>
          </HistoryToolbar>

          {/* Orders Content: Table or Board View */}
          {displayedOrders.length === 0 ? (
            <EmptyState style={{ flex: 'none', padding: '48px 32px' }}>
              {activeSegment === 'table' && <FaUtensils />}
              {activeSegment === 'takeaway' && <FaShoppingBag />}
              {activeSegment === 'delivery' && <FaTruck />}
              {activeSegment === 'completed' && <FaReceipt />}
              {activeSegment === 'cancelled' && <FaTimesCircle style={{ color: '#ef4444', fontSize: 32 }} />}
              <strong>
                {historyFilters.q?.trim()
                  ? 'No matching orders'
                  : activeSegment === 'completed'
                  ? 'No completed orders found'
                  : activeSegment === 'cancelled'
                  ? 'No cancelled orders found'
                  : `No active ${activeSegment === 'table' ? 'Table' : activeSegment === 'takeaway' ? 'Takeaway' : 'Delivery'} orders`}
              </strong>
              <span>
                {historyFilters.q?.trim()
                  ? 'Try a different search query.'
                  : activeSegment === 'completed'
                  ? 'Completed orders will appear here.'
                  : activeSegment === 'cancelled'
                  ? 'Cancelled and void orders will appear here.'
                  : `Active ${activeSegment} orders will appear here in real time.`}
              </span>
            </EmptyState>
          ) : viewMode === 'board' ? (
            <HistBoardGrid>
              {displayedOrders.map(order => {
                const date = histOrderTime(order);
                const items = toDisplayItems(order);
                const renderKey = histOrderIdentity(order) || `order:${date.getTime()}`;
                const merged = billRowLabel(order);
                const tone = histStatusTone(order);
                const colors = histStatusBadgeColors(tone);
                const statusBorderColor = getStatusBorderColor(order);
                const isCancelled = String(order?.orderStatus || order?.order_status || '').toUpperCase() === 'CANCELLED' || String(order?.orderStatus || order?.order_status || '').toUpperCase() === 'VOID';

                return (
                  <HistBoardCard
                    key={renderKey}
                    $statusColor={statusBorderColor}
                    onClick={async () => {
                      if (merged) {
                        setBillDetailId(order.billGroupId);
                        return;
                      }
                      try {
                        const full = await loadFullOrder(order.id);
                        setViewingDoc({ order: full || order, type: 'order' });
                      } catch {
                        setViewingDoc({ order, type: 'order' });
                      }
                    }}
                  >
                    {/* Row 1: Order # / Daily Bill # and Status Badge */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, overflow: 'hidden' }}>
                        <span style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: '#ea580c',
                          fontFamily: "'SF Mono', 'Consolas', monospace",
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}>
                          {merged ? merged.title : (order.orderNo || order.order_no || `#${String(order.id).slice(0, 8)}`)}
                        </span>
                        {Boolean(!merged && order.dailyBillNo && (order.orderNo || order.order_no) && String(order.dailyBillNo) !== String(order.orderNo || order.order_no)) && (
                          <span style={{
                            fontSize: 9,
                            fontWeight: 700,
                            color: '#64748b',
                            background: '#f1f5f9',
                            border: '1px solid #e2e8f0',
                            padding: '0 4px',
                            borderRadius: 3,
                            letterSpacing: '0.02em',
                            flexShrink: 0
                          }} title="Daily Bill / Token Sequence">
                            #{order.dailyBillNo}
                          </span>
                        )}
                      </div>
                      <span style={{
                        fontSize: 8.5,
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                        padding: '1px 6px',
                        borderRadius: 4,
                        background: colors.bg,
                        color: colors.color,
                        border: `1px solid ${colors.border}`,
                        whiteSpace: 'nowrap',
                        flexShrink: 0
                      }}>
                        {histStatusText(order)}
                      </span>
                    </div>

                    {/* Row 2: Date/Time & Fulfillment Type */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 9.5, color: '#64748b' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <FaClock size={8.5} style={{ color: '#94a3b8' }} />
                        {formatTzDate(date, timezone || 'Asia/Kolkata', { format: 'time' })}
                        <span style={{ color: '#cbd5e1' }}>•</span>
                        <span>{formatTzDate(date, timezone || 'Asia/Kolkata', { format: 'date', year: undefined })}</span>
                      </span>
                      <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        fontWeight: 600,
                        color: '#475569',
                        fontSize: 9.5
                      }}>
                        {histFulfillmentLabel(order)}
                      </span>
                    </div>

                    {/* Row 3: Customer (if available and not empty) */}
                    {(() => {
                      const cust = histCustomerLabel(order);
                      if (!cust || cust === '—' || cust === 'Walk-in') return null;
                      return (
                        <div style={{
                          fontSize: 10,
                          color: '#475569',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}>
                          <FaUser size={8} style={{ color: '#94a3b8', flexShrink: 0 }} />
                          <span style={{ fontWeight: 600, color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {cust}
                          </span>
                        </div>
                      );
                    })()}

                    {/* Row 4: Compact Items List */}
                    {merged?.warning && <div style={{ fontSize: 10.5, color: '#b91c1c', fontWeight: 600 }}>{merged.warning}</div>}
                    {!merged && items.length > 0 && (
                      <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        background: '#f8fafc',
                        border: '1px solid #f1f5f9',
                        borderRadius: 6,
                        padding: '5px 7px',
                        maxHeight: 62,
                        overflowY: 'auto'
                      }}>
                        {items.map((item, idx) => (
                          <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, color: '#334155' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '80%' }}>
                              {item.name || item.productName || item.product_name || 'Item'}
                            </span>
                            <span style={{ fontWeight: 700, fontSize: 10, color: '#64748b' }}>
                              x{formatQty(item.quantity || item.qty || 1, uomPrecisionOf(item))}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Row 5: Total Amount */}
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginTop: 'auto',
                      paddingTop: 6,
                      borderTop: '1px solid #f1f5f9',
                    }}>
                      <span style={{ fontSize: 9.5, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Total Amount
                      </span>
                      <span style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a' }}>
                        {money(merged ? merged.total : histOrderTotal(order), sym, currencyDecimals)}
                      </span>
                    </div>

                    {/* Row 6: Action Buttons Bar */}
                    {merged && (
                      <HistActionBtn type="button" onClick={(e) => { e.stopPropagation(); setBillDetailId(order.billGroupId); }}>
                        View bill
                      </HistActionBtn>
                    )}
                    {!merged && !isCancelled && (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: `repeat(${(canPrintOrder !== false ? 1 : 0) + 2 + (canCancelOrder ? 1 : 0)}, 1fr)`,
                          gap: 4,
                          marginTop: 2
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canPrintOrder !== false && (
                          <button
                            type="button"
                            onClick={() => handlePrintBill(order)}
                            title="Print Bill"
                            style={{
                              padding: '5px 4px',
                              borderRadius: 5,
                              border: '1px solid #fed7aa',
                              background: '#fff7ed',
                              color: '#ea580c',
                              fontSize: 10,
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 3,
                              whiteSpace: 'nowrap'
                            }}
                          >
                            <FaPrint size={9} /> Print
                          </button>
                        )}

                        <button
                          type="button"
                          title="Download PDF Invoice"
                          onClick={async () => {
                            try {
                              const full = await loadFullOrder(order.id);
                              await downloadInvoicePdf(full || order);
                            } catch (err) {
                              notify('error', 'Failed to generate invoice: ' + (err.message || 'Unknown error'));
                            }
                          }}
                          style={{
                            padding: '5px 4px',
                            borderRadius: 5,
                            border: '1px solid #e2e8f0',
                            background: '#f8fafc',
                            color: '#334155',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 3,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <FaFileInvoice size={9} /> Invoice
                        </button>

                        <button
                          type="button"
                          onClick={() => setEditingOrder(order)}
                          title="Edit Order"
                          style={{
                            padding: '5px 4px',
                            borderRadius: 5,
                            border: '1px solid #e2e8f0',
                            background: '#f8fafc',
                            color: '#334155',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 3,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <FaEdit size={9} /> Edit
                        </button>

                        {canCancelOrder && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCancelReason('');
                              setCancelOrder(order);
                            }}
                            title="Cancel Order"
                            style={{
                              padding: '5px 4px',
                              borderRadius: 5,
                              border: '1px solid #fecaca',
                              background: '#fef2f2',
                              color: '#dc2626',
                              fontSize: 10,
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 3,
                              whiteSpace: 'nowrap'
                            }}
                          >
                            <FaTimesCircle size={9} /> Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </HistBoardCard>
                );
              })}
            </HistBoardGrid>
          ) : (
            <HistTableWrap data-guide="orders-table">
              <HistTable>
                <thead>
                  <tr>
                    <th>Order#</th>
                    <th>Order Date</th>
                    {config?.customersEnabled && <th>Customer</th>}
                    <th>Type</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedOrders.map(order => {
                    const date = histOrderTime(order);
                    const items = toDisplayItems(order);
                    const renderKey = histOrderIdentity(order) || `order:${date.getTime()}`;
                    const merged = billRowLabel(order);
                    const tone = histStatusTone(order);
                    const colors = histStatusBadgeColors(tone);
                    const isCancelled = String(order?.orderStatus || order?.order_status || '').toUpperCase() === 'CANCELLED' || String(order?.orderStatus || order?.order_status || '').toUpperCase() === 'VOID';

                    return (
                      <HistRow key={renderKey}>
                        <td>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <HistOrderLink onClick={async () => {
                              if (merged) {
                                setBillDetailId(order.billGroupId);
                                return;
                              }
                              try {
                                const full = await loadFullOrder(order.id);
                                setViewingDoc({ order: full || order, type: 'order' });
                              } catch {
                                setViewingDoc({ order, type: 'order' });
                              }
                            }}>
                              {merged ? merged.title : (order.orderNo || order.order_no || `#${String(order.id).slice(0, 8)}`)}
                            </HistOrderLink>
                            {Boolean(!merged && order.dailyBillNo && (order.orderNo || order.order_no) && String(order.dailyBillNo) !== String(order.orderNo || order.order_no)) && (
                              <span style={{
                                fontSize: 10,
                                fontWeight: 600,
                                color: '#64748b',
                                background: '#f1f5f9',
                                border: '1px solid #e2e8f0',
                                padding: '1px 5px',
                                borderRadius: 4,
                                letterSpacing: '0.02em',
                              }} title="Daily Bill / Token Sequence">
                                #{order.dailyBillNo}
                              </span>
                            )}
                          </div>
                          {merged?.warning && <div style={{ fontSize: 11, color: '#b91c1c', marginTop: 2 }}>{merged.warning}</div>}
                        </td>
                        <td>
                          <HistRowDate>
                            <span className="rd-d">{formatTzDate(date, timezone || 'Asia/Kolkata', { format: 'date', year: undefined })}</span>
                            <span className="rd-t">{formatTzDate(date, timezone || 'Asia/Kolkata', { format: 'time' })}</span>
                          </HistRowDate>
                        </td>
                        {config?.customersEnabled && (
                          <td><strong>{histCustomerLabel(order)}</strong></td>
                        )}
                        <td><span style={{ fontWeight: 600, color: '#475569' }}>{histFulfillmentLabel(order)}</span></td>
                        <td><HistItemsPill>{merged ? merged.items : (items || []).length}</HistItemsPill></td>
                        <td><strong>{money(merged ? merged.total : histOrderTotal(order), sym, currencyDecimals)}</strong></td>
                        <td>
                          <HistStatusBadge style={{ background: colors.bg, color: colors.color, borderColor: colors.border }}>
                            {histStatusText(order)}
                          </HistStatusBadge>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <HistActionGroup>
                            {merged && (
                              <HistActionBtn type="button" onClick={() => setBillDetailId(order.billGroupId)}>View bill</HistActionBtn>
                            )}
                            {!merged && !isCancelled && (
                              <>
                                {canPrintOrder !== false && (
                                  <HistActionBtn type="button" data-guide="orders-print" onClick={() => handlePrintBill(order)} title="Print Bill">
                                    <FaPrint style={{ fontSize: 10, color: '#f97316' }} /> Print
                                  </HistActionBtn>
                                )}

                                <HistActionBtn
                                  type="button"
                                  $tone="orange"
                                  title="Download PDF Invoice"
                                  onClick={async () => {
                                    try {
                                      const full = await loadFullOrder(order.id);
                                      await downloadInvoicePdf(full || order);
                                    } catch (err) {
                                      notify('error', 'Failed to generate invoice: ' + (err.message || 'Unknown error'));
                                    }
                                  }}
                                >
                                  <FaFileInvoice style={{ fontSize: 10 }} /> Invoice
                                </HistActionBtn>

                                <HistActionBtn type="button" onClick={() => setEditingOrder(order)} title="Edit Order">
                                  <FaEdit style={{ fontSize: 10, color: '#475569' }} /> Edit
                                </HistActionBtn>

                                {canCancelOrder && (
                                  <HistActionBtn
                                    type="button"
                                    $tone="red"
                                    data-guide="orders-cancel"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCancelReason('');
                                      setCancelOrder(order);
                                    }}
                                    title="Cancel Order"
                                  >
                                    <FaTimesCircle style={{ fontSize: 10 }} /> Cancel
                                  </HistActionBtn>
                                )}
                              </>
                            )}
                          </HistActionGroup>
                        </td>
                      </HistRow>
                    );
                  })}
                </tbody>
              </HistTable>
            </HistTableWrap>
          )}

          {/* Proper Pagination of 20 orders at a time (Completed & Cancelled history tabs) */}
          {isHistoryTab && historyPage.totalElements > 0 && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '14px 20px',
              borderTop: '1px solid #f1f5f9',
              background: '#ffffff',
              flexWrap: 'wrap',
              gap: 12,
            }}>
              <span style={{ fontSize: 12, color: '#64748b', fontWeight: 500 }}>
                Showing <strong>{historyPage.number * 20 + 1}</strong>–<strong>{Math.min((historyPage.number + 1) * 20, historyPage.totalElements)}</strong> of <strong>{historyPage.totalElements}</strong> orders
              </span>

              <HistPager style={{ margin: 0 }}>
                <HistPagerBtn
                  disabled={historyLoading || historyPage.number <= 0}
                  onClick={() => fetchHistoryOrders(Math.max(0, historyPage.number - 1))}
                  title="Previous page (20 orders)"
                >
                  Previous
                </HistPagerBtn>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#334155', padding: '0 4px' }}>
                  Page {historyPage.totalPages ? historyPage.number + 1 : 0} of {historyPage.totalPages}
                </span>
                <HistPagerBtn
                  disabled={historyLoading || !historyPage.totalPages || historyPage.number >= historyPage.totalPages - 1}
                  onClick={() => fetchHistoryOrders(historyPage.number + 1)}
                  title="Next page (20 orders)"
                >
                  Next
                </HistPagerBtn>
              </HistPager>
            </div>
          )}

        </HistoryShell>

        {billDetailId && (
          <MergedBillDetail
            billGroupId={billDetailId}
            money={(value) => money(value, sym, currencyDecimals)}
            onClose={() => setBillDetailId(null)}
            config={config}
            onView={(member, type) => setViewingDoc({ order: member, type })}
            onEdit={(member) => { setBillDetailId(null); setEditingOrder(member); }}
            onCancel={canCancelOrder ? (members) => { setBillDetailId(null); setCancelReason(''); setCancelOrder({ id: members[0].id, members }); } : undefined}
          />
        )}

        {/* Document Viewer Popup */}
        {viewingDoc && (
          <DocumentViewerPopup
            order={viewingDoc.order}
            docType={viewingDoc.type}
            vendors={[]}
            warehouses={[]}
            timezone={timezone || config?.timezone || 'Asia/Kolkata'}
            currencySymbol={sym}
            formatTzDate={formatTzDate}
            onClose={() => setViewingDoc(null)}
            onViewLinked={(order, type) => setViewingDoc({ order, type })}
            STATUS_CFG={{
              DRAFT:     { label: 'Draft',     color: '#64748b', bg: '#f1f5f9', dot: '#94a3b8', border: '#cbd5e1' },
              BILLED:    { label: 'Billed',    color: '#b45309', bg: '#fffbeb', dot: '#f59e0b', border: '#fde68a' },
              COMPLETED: { label: 'Completed', color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
              PAID:      { label: 'Paid',      color: '#059669', bg: '#ecfdf5', dot: '#10b981', border: '#6ee7b7' },
              CANCELLED: { label: 'Cancelled', color: '#dc2626', bg: '#fef2f2', dot: '#ef4444', border: '#fca5a5' },
            }}
            config={config}
            onOrderUpdated={() => {
              fetchHistoryOrders(historyPage.number || 0);
            }}
          />
        )}

        {/* Cancellation Confirmation Modal */}
        {cancelOrder && (
          <ModalOverlay onClick={() => setCancelOrder(null)}>
            <ModalContent onClick={e => e.stopPropagation()}>
              <p>Are you sure you want to cancel {cancelOrder.members ? `all ${cancelOrder.members.length} orders on this merged bill` : 'this order'}? This action will void any pending invoices and return ingredients to stock.</p>
              <textarea
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                placeholder="Enter reason for cancellation..."
                rows={3}
              />
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '4px' }}>
                <ActionBtn $variant="secondary" onClick={() => setCancelOrder(null)}>
                  Discard
                </ActionBtn>
                <ActionBtn
                  $variant="danger"
                  onClick={triggerCancelOrder}
                  disabled={!cancelReason.trim() || actionBusy === cancelOrder.id}
                >
                  Confirm Cancel
                </ActionBtn>
              </div>
            </ModalContent>
          </ModalOverlay>
        )}

        {/* Reusable Edit Order Panel */}
        {editingOrder && (
          <EditOrderPanel
            order={editingOrder}
            onClose={() => setEditingOrder(null)}
            onSave={handleSaveEditedOrder}
            saving={!!actionBusy && actionBusy === editingOrder?.id}
          />
        )}

        {/* Payment Settlement Dialog */}
        {paymentOrder && (
          <PaymentDialog
            order={paymentOrder}
            loading={actionBusy === paymentOrder.id}
            config={config}
            creditCustomers={creditCustomers}
            onClose={() => setPaymentOrder(null)}
            onConfirm={handleConfirmPayment}
            onCreditCustomerCreated={(newCust) => setCreditCustomers(prev => [...prev, newCust])}
            themeColor="orange"
          />
        )}

        {/* Kot / Bill Thermal Print */}
        {printOrder && (
          <KotPrint
            order={printOrder}
            kind={printKind}
            autoPrint={true}
            onClose={() => setPrintOrder(null)}
            onPrint={() => {
              // autoPrint never calls onClose, so chain the queued edited KOT here (after the bill prints).
              const queuedKot = pendingKotAfterBillRef.current;
              if (!queuedKot) return;
              pendingKotAfterBillRef.current = null;
              setPrintOrder(null);
              setTimeout(() => {
                setPrintOrder(queuedKot);
                setPrintKind('kot');
              }, 300);
            }}
          />
        )}

      </PageContainer>
    </DashboardLayout>
  );
}
