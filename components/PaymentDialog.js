import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { useCurrencyDecimals } from '../hooks/useCurrencyConfig';
import { useAuth } from '../context/AuthContext';
import { formatQty, uomPrecisionOf } from './CounterSale/domain/quantity';
import { FaBook, FaPlus, FaTimes, FaWallet, FaMoneyBillWave, FaQrcode, FaCreditCard, FaLayerGroup, FaStore, FaCrown, FaStar, FaCoins, FaSyncAlt, FaTag, FaUser, FaPhoneAlt, FaSearch } from 'react-icons/fa';
import api from '../utils/api';
import { calculateOrderTotals } from '../utils/orderCalculations';
import { isDiscountModuleEnabled, isLoyaltyModuleEnabled, isCustomersModuleEnabled } from '../utils/moduleVisibility';
import NiceSelect from './NiceSelect';
import CreditCustomerQuickCreateModal from './CreditCustomerQuickCreateModal';
import { fetchSalesPaymentTypes } from '../services/paymentApi';
import { carriedLoyalty } from '../utils/carriedLoyalty';
import { fetchCustomerLoyalty, fetchLoyaltyPrograms, invalidateCustomerLoyalty } from '../services/loyaltyApi';
import { cartKeyFor } from './CounterSale/domain/cart';
import { UpiQrCodeSvg, buildUpiUri } from '../utils/upiQrGenerator';
import { autoRoundOff } from '../utils/billMerge';
import { useBillQuote } from '../utils/billApi';
import {
  THEMES,
  Overlay, Card, DialogBody, DialogColumn,
  Header, CloseButton,
  TotalBanner, Breakdown, Row, TaxBadge, GrandTotalRow,
  FieldGrid, Field, RoundOffBox,
  SplitPanel, SplitRow, IconButton, SplitFooter,
  CreditPanel, CreditLabel, CreditPickerRow, NewCreditButton,
  MethodGrid, MethodButton,
  Actions, Button, ErrorText, DiscountBtn,
  ModalBackdrop, DiscountModalContent, DiscountModalHeader,
  DiscountTabHeader, DiscountTabButton,
  DiscountModalBody, DiscountModalFooter,
  DiscountRow, DiscountRowInfo, DiscountInputWrapper, DiscUnitToggle,
} from './PaymentDialog.styles';



const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const getMethodIcon = (val, ptType) => {
  const v = String(val || '').toUpperCase();
  if (v === 'CASH') return <FaMoneyBillWave style={{ fontSize: '14px', color: '#16a34a' }} />;
  if (v === 'UPI' || v === 'QR CODE') return <FaQrcode style={{ fontSize: '14px', color: '#0284c7' }} />;
  if (v === 'CARD') return <FaCreditCard style={{ fontSize: '14px', color: '#6366f1' }} />;
  if (v === 'ONLINE') return <FaQrcode style={{ fontSize: '14px', color: '#0284c7' }} />;
  if (v.includes('SWIGGY') || v.includes('ZOMATO')) return <FaStore style={{ fontSize: '14px', color: '#ea580c' }} />;
  if (v.includes('ETF') || v.includes('BANK')) return <FaCreditCard style={{ fontSize: '14px', color: '#0891b2' }} />;
  if (ptType === 'CREDIT' || v.includes('CREDIT')) return <FaBook style={{ fontSize: '14px', color: '#d97706' }} />;
  if (v === 'MIXED') return <FaLayerGroup style={{ fontSize: '14px', color: '#ea580c' }} />;
  return <FaStore style={{ fontSize: '14px', color: '#64748b' }} />;
};

// Stable empty array: a fresh `[]` default each render would re-trigger effects
// that depend on it (e.g. the customer search, whose timer then never fires).
const EMPTY_LIST = [];

export default function PaymentDialog({
  order,
  customer = null,
  allCustomers = EMPTY_LIST,
  loading = false, 
  config = null, 
  creditCustomers = [], 
  onClose, 
  onConfirm, 
  onCreditCustomerCreated,
  themeColor = 'orange',
  disableEditDiscount = false,
  allowCustomerSelection = false,
  orgId = null,
  // Merged bill: the lines are shown but cannot change, and the payable comes from billTotal.
  lockItems = false,
  billTotal = null,
  // Merged bill: resolves to the server's payable for a bill discount.
  quoteBill = null
}) {
  const [billDiscountInput, setBillDiscountInput] = useState('');
  const currencyDecimals = useCurrencyDecimals();
  const { orgId: authOrgId } = useAuth();
  const effectiveOrgId = useMemo(() => {
    return (
      orgId ||
      order?.orgId ||
      order?.org_id ||
      order?.organizationId ||
      config?.orgId ||
      config?.organizationId ||
      authOrgId ||
      null
    );
  }, [orgId, order, config, authOrgId]);

  const dp = Number(config?.currencyDecimalPlaces ?? 2);
  const sym = config?.currencySymbol || '';
  const money = useCallback((value) => `${sym}${Number(value || 0).toFixed(dp)}`, [dp, sym]);

  const createInitialSplits = () => {
    return [
      { paymentMethod: 'CASH', amount: '', referenceNo: '' },
      { paymentMethod: 'ONLINE', amount: '', referenceNo: '' },
    ];
  };

  const theme = THEMES[themeColor] || THEMES.orange;
  const [paymentTypes, setPaymentTypes] = useState([]);
  const creditEnabled = Boolean(
    config?.creditEnabled ||
    (creditCustomers && creditCustomers.length > 0) ||
    paymentTypes.some(pt => pt.paymentType === 'CREDIT' && (pt.isActive ?? pt.isactive ?? 'Y') === 'Y')
  );
  const roundOffEnabled = Boolean(config?.roundOffEnabled);
  const roundOffMode = String(config?.roundOffMode || 'automatic').toLowerCase();
  const roundOffAutoFactor = Number(config?.roundOffAutoFactor ?? 1);
  const roundOffManualLimit = Number(config?.roundOffManualLimit ?? 10);
  const discountsEnabled = isDiscountModuleEnabled(config);
  const customersEnabled = isCustomersModuleEnabled(config);

  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [paymentSplits, setPaymentSplits] = useState([]);
  const [creditCustomerId, setCreditCustomerId] = useState(order?.creditCustomerId || order?.credit_customer_id || '');
  const [showNewCreditCustomer, setShowNewCreditCustomer] = useState(false);
  const [localCreditCustomers, setLocalCreditCustomers] = useState(() => (Array.isArray(creditCustomers) ? creditCustomers : []));
  const [resolvedCustomerId, setResolvedCustomerId] = useState(null);
  const [onlineRefNo, setOnlineRefNo] = useState('');
  const isOnlineOrUpi = paymentMethod === 'ONLINE' || paymentMethod === 'UPI' || String(paymentMethod).toUpperCase().includes('UPI');
  const hasConfigUpiId = config != null && Object.prototype.hasOwnProperty.call(config, 'upiId');
  const hasConfigUpiPayee = config != null && Object.prototype.hasOwnProperty.call(config, 'upiPayeeName');
  const effectiveUpiId = (hasConfigUpiId ? config.upiId : (typeof window !== 'undefined' ? localStorage.getItem('PRINT_UPI_ID') : '')) || '';
  const effectiveUpiPayeeName = (hasConfigUpiPayee ? config.upiPayeeName : (typeof window !== 'undefined' ? localStorage.getItem('PRINT_UPI_PAYEE_NAME') : '')) || config?.restaurantName || 'Cafe QR';

  // ─── Customer Selection State (New Sales only) ─────────────────────────────
  const [localCustomer, setLocalCustomer] = useState(null); // { id, name, phone } picked in dialog
  const [customerRemoved, setCustomerRemoved] = useState(false); // user explicitly removed the customer in this dialog
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchTimerRef = useRef(null);
  const customerDropdownRef = useRef(null);

  // ─── Loyalty Points State & Fetching ──────────────────────────────────────
  const loyaltyEnabled = !lockItems && config?.loyaltyEnabled !== false && config?.pm_loyalty !== false;
  const [customerLoyalty, setCustomerLoyalty] = useState(null);
  const [loyaltyProgram, setLoyaltyProgram] = useState(null);
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltyFetchError, setLoyaltyFetchError] = useState(null);

  // Extract selected customer info from order or customer prop (handles POS & Kitchen/Table orders)
  // localCustomer (from in-dialog selection) takes precedence if set
  const customerInfo = useMemo(() => {
    if (localCustomer) {
      return {
        id: localCustomer.id || null,
        phone: localCustomer.phone || null,
        name: localCustomer.name || null,
        loyaltyPoints: null, // will be fetched live
      };
    }

    const id =
      order?.customerId ||
      order?.customer_id ||
      order?.customer?.id ||
      order?.customers?.[0]?.id ||
      customer?.selectedCustomerId ||
      customer?.selectedCustomer?.id ||
      customer?.selectedCustomers?.[0]?.id ||
      customer?.id ||
      creditCustomerId ||
      null;

    const phone =
      order?.customerPhone ||
      order?.customer_phone ||
      order?.customer?.phone ||
      order?.customers?.[0]?.phone ||
      customer?.customerPhone ||
      customer?.phone ||
      customer?.selectedCustomers?.[0]?.phone ||
      null;

    const name =
      order?.customerName ||
      order?.customer_name ||
      order?.customer?.name ||
      order?.customers?.[0]?.name ||
      customer?.customerName ||
      customer?.name ||
      customer?.selectedCustomers?.[0]?.name ||
      null;

    const loyaltyPoints =
      order?.customerLoyaltyPoints ??
      order?.customer_loyalty_points ??
      order?.loyaltyPoints ??
      order?.loyalty_points ??
      order?.customer?.loyaltyPoints ??
      order?.customer?.loyalty_points ??
      customer?.selectedCustomer?.loyaltyPoints ??
      customer?.selectedCustomer?.loyalty_points ??
      customer?.selectedCustomers?.[0]?.loyaltyPoints ??
      customer?.selectedCustomers?.[0]?.loyalty_points ??
      null;

    return { id, phone, name, loyaltyPoints };
  }, [order, customer, creditCustomerId, localCustomer]);

  const hasAttachedCustomer = useMemo(() => {
    return Boolean(customerInfo.id || customerInfo.phone || customerInfo.name);
  }, [customerInfo]);

  // Lookup existing DB customer by phone/name (checks in-memory first for 0ms lookup)
  useEffect(() => {
    const { id, phone, name } = customerInfo;
    if (id && !String(id).startsWith('temp-')) {
      setResolvedCustomerId(id);
      return;
    }

    const inMemList = (Array.isArray(allCustomers) && allCustomers.length > 0)
      ? allCustomers
      : (Array.isArray(customer?.allCustomers) && customer.allCustomers.length > 0 ? customer.allCustomers : []);

    if (inMemList.length > 0 && (phone || name)) {
      let found = null;
      if (phone) {
        found = inMemList.find(c => c.phone && String(c.phone).trim() === String(phone).trim());
      }
      if (!found && name) {
        found = inMemList.find(c => c.name && c.name.toLowerCase().trim() === name.toLowerCase().trim());
      }
      if (found?.id) {
        setResolvedCustomerId(found.id);
        return;
      }
    }

    if (phone || name) {
      let active = true;
      api.get('/api/v1/purchasing/customers')
        .then(res => {
          if (!active) return;
          const list = res.data?.data || res.data || [];
          const arr = Array.isArray(list) ? list : [];
          let found = null;
          if (phone) {
            found = arr.find(c => c.phone && String(c.phone).trim() === String(phone).trim());
          }
          if (!found && name) {
            found = arr.find(c => c.name && c.name.toLowerCase().trim() === name.toLowerCase().trim());
          }
          if (found?.id) {
            setResolvedCustomerId(found.id);
          }
        })
        .catch(err => console.error(err));
      return () => { active = false; };
    }
  }, [customerInfo, allCustomers, customer, localCustomer]);

  const activeCustomerId = useMemo(() => {
    if (localCustomer?.id && !String(localCustomer.id).startsWith('temp-')) return localCustomer.id;
    if (resolvedCustomerId) return resolvedCustomerId;
    if (customerInfo.id && !String(customerInfo.id).startsWith('temp-')) return customerInfo.id;
    return null;
  }, [resolvedCustomerId, customerInfo, localCustomer]);

  const [loyaltySecondaryMethod, setLoyaltySecondaryMethod] = useState('CASH');

  const fetchLoyaltyData = useCallback(async (forceFresh = false) => {
    if (!loyaltyEnabled || !activeCustomerId) {
      setCustomerLoyalty(null);
      setLoyaltyProgram(null);
      setRedeemPoints(0);
      setLoyaltyFetchError(null);
      return;
    }

    setLoyaltyLoading(true);
    setLoyaltyFetchError(null);

    try {
      const [custLoyalty, programs] = await Promise.all([
        fetchCustomerLoyalty(activeCustomerId, forceFresh),
        fetchLoyaltyPrograms(forceFresh)
      ]);
      setCustomerLoyalty(custLoyalty);
      // Strict resolution: only use the active default program (branch-level precedence over client-wide)
      if (Array.isArray(programs)) {
        const branchDefaultProg = programs.find(p =>
          !p.isClientWide && (p.isDefault || p.default) && (p.isActive ?? p.active ?? true) !== false
        );
        const clientDefaultProg = programs.find(p =>
          p.isClientWide && (p.isDefault || p.default) && (p.isActive ?? p.active ?? true) !== false
        );
        const activeDefaultProg = branchDefaultProg || clientDefaultProg || null;
        setLoyaltyProgram(activeDefaultProg);
      }
    } catch (err) {
      console.warn('[PaymentDialog] Loyalty fetch error:', err);
      setLoyaltyFetchError('Server busy. Click refresh to retry.');
    } finally {
      setLoyaltyLoading(false);
    }
  }, [loyaltyEnabled, activeCustomerId]);

  useEffect(() => {
    fetchLoyaltyData(false);
  }, [fetchLoyaltyData]);

  // ─── Customer Search (debounced, for allowCustomerSelection mode) ──────────
  useEffect(() => {
    if (!allowCustomerSelection || hasAttachedCustomer || localCustomer) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    const cleanPhone = String(customerPhone || '').trim();
    const cleanName = String(customerName || '').trim();
    const q = cleanPhone || cleanName;
    if (!q || q.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setSearchLoading(true);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(async () => {
      try {
        // Server-side search only (same as the POS cart) — no in-memory list.
        const res = await api.get('/api/v1/pos/sale/customers/search', {
          params: { q, limit: 15 },
          signal: controller.signal,
        });
        if (cancelled) return;
        const results = res.data?.data || [];
        setSearchResults(results);
        // Auto-select if exact 10-digit phone match found
        if (cleanPhone.length >= 10 && results.length === 1 && String(results[0].phone).trim() === cleanPhone) {
          handleSelectCustomer(results[0]);
        }
      } catch (err) {
        if (cancelled) return;
        console.warn('[PaymentDialog] Customer search error:', err);
        setSearchResults([]);
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      controller.abort();
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      setSearchLoading(false);
    };
  }, [customerName, customerPhone, allowCustomerSelection, hasAttachedCustomer, localCustomer]);

  // Click outside to dismiss customer dropdown
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(e.target)) {
        setShowCustomerDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectCustomer = useCallback((c) => {
    setLocalCustomer({ id: c.id, name: c.name, phone: c.phone });
    setCustomerRemoved(false);
    setCustomerName(c.name || '');
    setCustomerPhone(c.phone || '');
    setSearchResults([]);
    setShowCustomerDropdown(false);
    setResolvedCustomerId(c.id);
    // Reset loyalty state so it refetches for the new customer
    setAppliedLoyaltyPoints(0);
    setInputPoints('');
  }, []);

  const handleRemoveLocalCustomer = useCallback(() => {
    setLocalCustomer(null);
    setCustomerRemoved(true);
    setResolvedCustomerId(null);
    setCustomerName('');
    setCustomerPhone('');
    setSearchResults([]);
    setShowCustomerDropdown(false);
    setAppliedLoyaltyPoints(0);
    setInputPoints('');
    setCustomerLoyalty(null);
    setLoyaltyProgram(null);
  }, []);

  const redemptionRules = useMemo(() => {
    if (!loyaltyProgram) return null;
    const rule = loyaltyProgram.redemptionRule || loyaltyProgram.redemptionRules?.[0];
    if (!rule) return null;
    return {
      pointsRequired: rule.pointsRequired || 100,
      discountAmount: rule.discountAmount || 10,
      minPoints: rule.minPoints || 0,
      maxPointsPerOrder: rule.maxPointsPerOrder || null,
      allowPartial: rule.allowPartial !== false,
    };
  }, [loyaltyProgram]);

  const currentPoints = useMemo(() => {
    if (customerLoyalty?.currentPoints !== undefined && customerLoyalty?.currentPoints !== null) {
      return customerLoyalty.currentPoints;
    }
    if (customerInfo?.loyaltyPoints !== undefined && customerInfo?.loyaltyPoints !== null) {
      return Number(customerInfo.loyaltyPoints) || 0;
    }
    return 0;
  }, [customerLoyalty, customerInfo]);

  const maxRedeemablePoints = useMemo(() => {
    const pts = currentPoints || 0;
    if (!redemptionRules || pts <= 0) return 0;
    if (pts < redemptionRules.minPoints) return 0;

    let maxPts = pts;
    if (redemptionRules.maxPointsPerOrder && maxPts > redemptionRules.maxPointsPerOrder) {
      maxPts = redemptionRules.maxPointsPerOrder;
    }
    return maxPts;
  }, [currentPoints, redemptionRules]);

  const [inputPoints, setInputPoints] = useState('');
  const [appliedLoyaltyPoints, setAppliedLoyaltyPoints] = useState(0);

  const loyaltyDiscount = useMemo(() => {
    if (!redemptionRules || !appliedLoyaltyPoints || appliedLoyaltyPoints <= 0) return 0;
    const pts = Math.min(appliedLoyaltyPoints, maxRedeemablePoints);
    const pointsRequired = redemptionRules.pointsRequired || 1;
    // Must match LoyaltyCommandService.redeemPoints: proportional when partial redemption is
    // allowed, otherwise whole blocks only (the server rejects non-multiples).
    if (!redemptionRules.allowPartial) {
      const blocks = Math.floor(pts / pointsRequired);
      return Number((blocks * (redemptionRules.discountAmount || 0)).toFixed(dp));
    }
    const ratio = (redemptionRules.discountAmount || 0) / pointsRequired;
    return Number((pts * ratio).toFixed(dp));
  }, [redemptionRules, appliedLoyaltyPoints, maxRedeemablePoints, dp]);

  useEffect(() => {
    if (paymentMethod === 'CREDIT') {
      setAppliedLoyaltyPoints(0);
      setInputPoints('');
    }
  }, [paymentMethod]);

  useEffect(() => {
    let active = true;
    fetchSalesPaymentTypes(effectiveOrgId)
      .then(data => {
        if (active) setPaymentTypes(Array.isArray(data) ? data : []);
      })
      .catch(err => {
        console.error('Failed to load active sales payment types:', err);
      });
    return () => { active = false; };
  }, [effectiveOrgId]);

  const selectOptions = useMemo(() => {
    const list = paymentTypes.length > 0 ? paymentTypes : [
      { displayName: 'Cash', paymentType: 'OTHERS', sales: 'Y', isactive: 'Y' },
      { displayName: 'Online', paymentType: 'OTHERS', sales: 'Y', isactive: 'Y' },
      { displayName: 'Credit', paymentType: 'CREDIT', sales: 'Y', isactive: 'Y' }
    ];

    const filtered = list.filter(pt => {
      const act = pt.isActive ?? pt.isactive ?? 'Y';
      if (act !== 'Y') return false;
      if (pt.sales !== 'Y') return false;
      if (pt.paymentType === 'CREDIT' && !creditEnabled) return false;
      if (pt.displayName?.toUpperCase() === 'MIXED') return false;
      if (effectiveOrgId && pt.orgId && String(pt.orgId).toLowerCase() !== String(effectiveOrgId).toLowerCase()) {
        return false;
      }
      return true;
    });

    const mapped = filtered.map(pt => ({
      value: pt.displayName.toUpperCase(),
      label: pt.displayName + (pt.paymentType === 'CREDIT' ? ' (Credit Ledger)' : ''),
      paymentType: pt.paymentType
    }));

    mapped.push({ value: 'MIXED', label: 'Mixed / Split Payment', paymentType: 'OTHERS' });
    return mapped;
  }, [paymentTypes, creditEnabled, effectiveOrgId]);

  const secondaryPaymentOptions = useMemo(() => {
    return selectOptions.filter(opt => opt.value !== 'LOYALTY' && opt.value !== 'MIXED');
  }, [selectOptions]);


  useEffect(() => {
    if (selectOptions.length > 0) {
      const hasCurrent = selectOptions.some(o => o.value === paymentMethod);
      if (!hasCurrent) {
        setPaymentMethod(selectOptions[0].value);
      }
    }
  }, [selectOptions, paymentMethod]);

  // When an already-paid or credit order is edited, start from the method it was paid with
  // instead of always defaulting to Cash (an untouched edit otherwise re-saved ONLINE/credit as CASH).
  // Applied once per order when the payment types have loaded; MIXED is left alone (no split amounts).
  const prefilledOrderIdRef = useRef(null);
  useEffect(() => {
    const orderKey = order?.id || order?.orderNo || null;
    if (!orderKey || prefilledOrderIdRef.current === orderKey || paymentTypes.length === 0) return;
    prefilledOrderIdRef.current = orderKey;
    const isCreditOrder = Boolean(order?.isCredit ?? order?.is_credit);
    // reference holds the settled method on full order objects; list summaries only carry paymentMethod
    // (the latest payment row's method).
    const previous = String(order?.reference || order?.paymentMethod || order?.payment_method || '').trim().toUpperCase();
    const match = isCreditOrder
      ? selectOptions.find(o => o.paymentType === 'CREDIT')
      : (previous && previous !== 'MIXED' ? selectOptions.find(o => o.value === previous) : null);
    if (match) setPaymentMethod(match.value);
    // Keep the credit customer too; the initial state can be set before this order arrived.
    const existingCreditCustomerId = order?.creditCustomerId || order?.credit_customer_id;
    if (isCreditOrder && existingCreditCustomerId) setCreditCustomerId(existingCreditCustomerId);
  }, [order?.id, order?.orderNo, order?.isCredit, order?.is_credit, order?.reference, order?.paymentMethod, order?.payment_method, order?.creditCustomerId, order?.credit_customer_id, paymentTypes.length, selectOptions]);

  const DISCOUNT_UNIT_STORAGE_KEY = 'pos_discount_unit_pref';

  const getSavedDiscountUnit = () => {
    if (typeof window === 'undefined') return 'amount';
    try {
      const saved = localStorage.getItem(DISCOUNT_UNIT_STORAGE_KEY);
      return saved === 'percentage' || saved === 'percent' || saved === 'amount' ? (saved === 'percent' ? 'percentage' : saved) : 'amount';
    } catch (e) {
      return 'amount';
    }
  };

  const saveDiscountUnit = (type) => {
    if (typeof window === 'undefined') return;
    try {
      const normalized = (type === 'percentage' || type === 'percent') ? 'percentage' : 'amount';
      localStorage.setItem(DISCOUNT_UNIT_STORAGE_KEY, normalized);
    } catch (e) {}
  };

  // Discount Modal States
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [localDiscounts, setLocalDiscounts] = useState({});
  const [localOrderDiscountType, setLocalOrderDiscountTypeState] = useState(() => getSavedDiscountUnit());
  const [localOrderDiscountValue, setLocalOrderDiscountValue] = useState(0);
  const [discountModalTab, setDiscountModalTab] = useState('total'); // 'total' | 'line'

  const setLocalOrderDiscountType = (type) => {
    setLocalOrderDiscountTypeState(type);
    saveDiscountUnit(type);
  };

  const [cartItems, setCartItems] = useState([]);
  const [discountType, setDiscountType] = useState(() => getSavedDiscountUnit());
  const [discountValue, setDiscountValue] = useState(0);


  const toCartItems = (lines) => {
    return (lines || []).map((line, index) => {
      const price = toNumber(line.unitPrice ?? line.unit_price ?? line.price ?? 0);
      const qty = toNumber(line.quantity ?? line.qty ?? 1) || 1;
      const key = line.cartKey || line.id || `${line.productId || 'line'}-${line.variantId || 'base'}-${index}`;
      
      const manualPercent =
        line.manualDiscountPercent ??
        line.manual_discount_percent;

      const manualAmount =
        line.manualDiscountAmount ??
        line.manual_discount_amount;

      let initialType = 'amount';
      let initialVal = 0;

      if (manualPercent != null && Number(manualPercent) > 0) {
        initialType = 'percent';
        initialVal = toNumber(manualPercent);
      } else if (manualAmount != null && Number(manualAmount) > 0) {
        initialType = 'amount';
        initialVal = toNumber(manualAmount);
      } else if (line.discount?.value != null) {
        initialType =
          line.discount.type === 'percent' ||
          line.discount.type === 'percentage'
            ? 'percent'
            : 'amount';

        initialVal = toNumber(line.discount.value);
      }

      return {
        ...line,
        cartKey: key,
        displayName: line.productName || line.product_name || line.name || 'Item',
        price,
        qty,
        discount_percent: initialType === 'percent' ? initialVal : 0,
        discount_amount: initialType === 'amount' ? initialVal : 0,
        discount: { type: initialType, value: initialVal },
      };
    });
  };

  // Seed the cart and discounts on startup
  useEffect(() => {
    if (order) {
      const items = toCartItems(order.lines || []);
      setCartItems(items);

      const ordDiscType =
        order.orderDiscountType ??
        order.order_discount_type ??
        order.orderDiscount?.type ??
        'AMOUNT';

      const ordDiscVal =
        order.orderDiscountValue ??
        order.order_discount_value ??
        order.orderDiscount?.value ??
        0;

      const isPercent =
        String(ordDiscType).toUpperCase() === 'PERCENT' ||
        String(ordDiscType).toUpperCase() === 'PERCENTAGE';

      setDiscountType(
        isPercent
          ? 'percent'
          : 'amount'
      );

      setDiscountValue(Number(ordDiscVal || 0));
    }
  }, [order]);

  // Sync state with local states when discount modal opens
  useEffect(() => {
    if (showDiscountModal && cartItems.length > 0) {
      const initial = {};
      cartItems.forEach(item => {
        const key = cartKeyFor(item);
        if (item.discount_percent > 0) {
          initial[key] = { type: 'percentage', value: item.discount_percent };
        } else if (item.discount_amount > 0) {
          initial[key] = { type: 'amount', value: item.discount_amount };
        } else if (item.discount) {
          initial[key] = { type: item.discount.type || 'amount', value: item.discount.value || 0 };
        } else {
          initial[key] = { type: 'amount', value: 0 };
        }
      });
      setLocalDiscounts(initial);
      const preferredUnit = getSavedDiscountUnit();
      const effectiveType = (discountValue > 0 && discountType) ? (discountType === 'percent' ? 'percentage' : discountType) : preferredUnit;
      setLocalOrderDiscountTypeState(effectiveType);
      setLocalOrderDiscountValue(discountValue || 0);
      setDiscountModalTab('total');
    }
  }, [showDiscountModal, cartItems, discountType, discountValue]);

  const baseTotal = Number(order?.grandTotal ?? order?.grand_total ?? order?.totalAmount ?? order?.total_amount ?? 0);

  // Compute reactive totals
  const totals = useMemo(() => {
    // A merged bill is never recalculated here: each order keeps its own tax and discounts.
    if (billTotal != null || cartItems.length === 0) return null;

    const isCreditPayment = paymentMethod === 'CREDIT';

    const configProfile = {
      tax_enabled: config?.taxEnabled,
      default_tax_rate: (() => {
        if (!config?.taxEnabled) return 0;
        const rates = config?.taxRates || [];
        const def = rates.find(r => r.id === config?.taxDefaultId);
        return def ? parseFloat(def.value) || 0 : (rates[0] ? parseFloat(rates[0].value) || 0 : 0);
      })(),
      prices_include_tax: config?.pricesIncludeTax,
      currencyDecimalPlaces: dp,
      isCredit: isCreditPayment,
      round_off_config: {
        round_off_enabled: isCreditPayment ? false : roundOffEnabled,
        round_off_mode: roundOffMode,
        round_off_auto_factor: roundOffAutoFactor,
      }
    };

    const calculated = calculateOrderTotals(
      cartItems.map((line) => ({
        clientLineId: line.clientLineId ?? line.id ?? line.cartKey,
        id: line.cartKey,
        productId: line.productId,
        name: line.displayName,
        price: line.price,
        quantity: line.qty,
        tax_rate: (line.taxRate !== undefined && line.taxRate !== null && line.taxRate !== '') ? Number(line.taxRate) : ((line.tax_rate !== undefined && line.tax_rate !== null && line.tax_rate !== '') ? Number(line.tax_rate) : null),
        is_packaged_good: line.isPackagedGood,
        is_packaged: line.isPackagedGood,
        discount_percent: line.discount_percent,
        discount_amount: line.discount_amount,
        discount: line.discount,
        tax_type:
          line.taxType ??
          line.tax_type ??
          line.taxTypeResolved ??
          line.tax_type_resolved ??
          null,
        tax_code: line.taxCode ?? line.tax_code ?? null,
        tax_name: line.taxName ?? line.tax_name ?? null,
      })),
      { type: discountType, value: discountValue },
      configProfile
    );

    const originalByClientLineId = new Map(
      cartItems.map(item => [item.clientLineId ?? item.id ?? item.cartKey, item])
    );

    const processedLines = (calculated.processed_items || []).map((processed) => {
      const original = originalByClientLineId.get(processed.clientLineId);
      if (!original) {
        throw new Error("Line mapping integrity error: clientLineId mismatch in PaymentDialog calculations.");
      }
      const hasLineDiscount = original?.discount && original.discount.value > 0;
      const isPercentLineDisc = hasLineDiscount && (original.discount.type === 'percent' || original.discount.type === 'percentage');
      const manualDiscountAmount = hasLineDiscount && !isPercentLineDisc ? Number(original.discount.value) : null;
      const manualDiscountPercent = hasLineDiscount && isPercentLineDisc ? Number(original.discount.value) : null;

      return {
        ...original,
        clientLineId: processed.clientLineId,
        quantity: processed.quantity,
        unitPrice: processed.unit_price,
        taxRate: processed.tax_rate,
        taxAmount: processed.tax_amount,
        discountAmount: processed.discount_amount,
        lineTotal: processed.line_total,
        grossLineAmount: processed.gross_line_amount,
        unitPriceExTax: processed.unit_price_ex_tax,
        taxableAmount: processed.taxable_amount,
        taxType: processed.tax_type_resolved,
        taxSnapshotRate: processed.tax_snapshot_rate,
        taxCode: processed.tax_code,
        taxName: processed.tax_name,
        manualDiscountAmount,
        manualDiscountPercent,
        allocatedOrderDiscount: processed.order_discount_base_share,
        allocatedOrderDiscountFace: processed.order_discount_face_share,
      };
    });

    return {
      grossTotal: calculated.gross_face_total,
      discount: calculated.discount_amount,
      // Display-only, as entered (pre-tax for EXCLUSIVE lines, MRP for INCLUSIVE lines)
      grossEntered: calculated.gross_entered_amount,
      discountEntered: calculated.discount_entered_amount,
      taxable: calculated.taxable_amount,
      tax: calculated.total_tax,
      basePayable: calculated.total_inc_tax,
      autoRoundOff: calculated.round_off_amount || 0,
      processedLines,
    };
  }, [billTotal, cartItems, discountType, discountValue, config, roundOffEnabled, roundOffMode, roundOffAutoFactor, dp]);

  // Derived values from calculated totals
  const billMode = billTotal != null;
  const billDiscount = billMode
    ? Math.min(Math.max(0, Number(toNumber(billDiscountInput).toFixed(dp))), Number(billTotal))
    : 0;
  const billQuote = useBillQuote(billTotal, billDiscount, quoteBill);
  const activeBasePayable = billMode
    ? Number(Number(billQuote.total).toFixed(dp))
    : (totals ? totals.basePayable : baseTotal);
  const gross = billMode ? Number(billTotal) : (totals ? totals.grossTotal : baseTotal);
  const disc = billMode ? billDiscount : (totals ? totals.discount : Number(order?.totalDiscountAmount ?? 0));
  const grossDisplay = totals?.grossEntered ?? gross;
  // What the discount actually takes off, so the lines shown still add up to the payable.
  const discDisplay = billMode
    ? Number((Number(billTotal) - activeBasePayable).toFixed(dp))
    : (totals?.discountEntered ?? disc);
  const tax = totals ? totals.tax : Number(order?.totalTaxAmount ?? 0);
  const taxableSubtotal = totals ? totals.taxable : Math.max(0, gross - disc - tax);
  const taxLabel = config?.pricesIncludeTax ? 'Tax (Incl.)' : 'Tax (Excl.)';
  const subtotal = Math.max(0, gross - disc);

  const [manualFinalAmount, setManualFinalAmount] = useState('');

  // Sync manual final amount with activeBasePayable when it changes
  useEffect(() => {
    if (roundOffMode === 'manual') {
      setManualFinalAmount(activeBasePayable.toFixed(dp));
    }
  }, [activeBasePayable, roundOffMode, dp]);

  const isCreditPayment = paymentMethod === 'CREDIT';

  const roundOff = useMemo(() => {
    if (!roundOffEnabled || isCreditPayment) return 0;
    if (roundOffMode === 'automatic') {
      if (billMode) return autoRoundOff(activeBasePayable, roundOffAutoFactor, dp);
      return totals ? totals.autoRoundOff : 0;
    } else { // manual
      if (!manualFinalAmount || isNaN(Number(manualFinalAmount))) {
        return 0;
      }
      return Number((Number(manualFinalAmount) - activeBasePayable).toFixed(dp));
    }
  }, [roundOffEnabled, isCreditPayment, roundOffMode, totals, manualFinalAmount, activeBasePayable, dp, billMode, roundOffAutoFactor]);

  // Payable = clean base + round-off (whatever mode) minus loyalty discount
  const grossPayable = (roundOffEnabled && !isCreditPayment)
    ? (roundOffMode === 'manual' && manualFinalAmount !== '' && !isNaN(Number(manualFinalAmount))
        ? Number(Number(manualFinalAmount).toFixed(dp))
        : Number((activeBasePayable + roundOff).toFixed(dp)))
    : Number(activeBasePayable.toFixed(dp));

  const carried = carriedLoyalty(order, { customerId: activeCustomerId, customerRemoved, isCredit: isCreditPayment });
  const loyaltyShown = carried ? Math.min(carried.amount, grossPayable) : loyaltyDiscount;

  const payable = Math.max(0, Number((grossPayable - loyaltyShown).toFixed(dp)));

  // ─── Loyalty redemption validation (mirrors LoyaltyCommandService.redeemPoints) ───
  const pointsValue = (pts) => {
    if (!redemptionRules || !pts || pts <= 0) return 0;
    const step = redemptionRules.pointsRequired || 1;
    const rate = redemptionRules.discountAmount || 0;
    if (!redemptionRules.allowPartial) {
      return Number((Math.floor(pts / step) * rate).toFixed(dp));
    }
    return Number((pts * (rate / step)).toFixed(dp));
  };

  // Most points the bill can absorb: the discount may not exceed the amount payable.
  const billMaxPoints = useMemo(() => {
    if (!redemptionRules || !(redemptionRules.discountAmount > 0)) return 0;
    const step = redemptionRules.pointsRequired || 1;
    const rate = redemptionRules.discountAmount;
    if (!redemptionRules.allowPartial) {
      return Math.floor(grossPayable / rate) * step;
    }
    return Math.floor((grossPayable * step) / rate + 1e-9);
  }, [redemptionRules, grossPayable]);

  const usablePoints = Math.max(0, Math.min(maxRedeemablePoints, billMaxPoints));

  const validateRedeemPoints = (raw) => {
    if (!redemptionRules) return 'No active loyalty programme.';
    const text = String(raw ?? '').trim();
    if (text === '') return 'Enter the points to redeem.';
    if (!/^\d+$/.test(text)) return 'Enter a whole number of points.';
    const pts = parseInt(text, 10);
    const step = redemptionRules.pointsRequired || 1;
    if (pts <= 0) return 'Points must be greater than 0.';
    if (currentPoints < (redemptionRules.minPoints || 0)) {
      return `Minimum ${redemptionRules.minPoints} points needed to redeem. Available: ${currentPoints}.`;
    }
    if (pts > currentPoints) return `Only ${currentPoints} points available.`;
    if (redemptionRules.maxPointsPerOrder && pts > redemptionRules.maxPointsPerOrder) {
      return `Maximum ${redemptionRules.maxPointsPerOrder} points per order.`;
    }
    if (!redemptionRules.allowPartial && pts % step !== 0) {
      return `Points must be in multiples of ${step}.`;
    }
    const value = pointsValue(pts);
    if (value <= 0) return `Too few points for a discount (${step} pts = ${sym}${redemptionRules.discountAmount}).`;
    if (value > grossPayable + 1e-9) {
      return `${pts} pts = ${sym}${value.toFixed(dp)}, more than the bill (${sym}${grossPayable.toFixed(dp)}). Use at most ${usablePoints} pts.`;
    }
    return null;
  };

  const redeemInputError = inputPoints === '' ? null : validateRedeemPoints(inputPoints);
  // Re-check what is already applied: the bill, method or balance may have changed since.
  const appliedLoyaltyError = appliedLoyaltyPoints > 0 ? validateRedeemPoints(String(appliedLoyaltyPoints)) : null;
  const loyaltyInvalid = !!appliedLoyaltyError;

  const isRoundOffValid = useMemo(() => {
    if (!roundOffEnabled) return true;
    if (roundOffMode === 'manual') {
      return Math.abs(roundOff) <= roundOffManualLimit;
    }
    return true;
  }, [roundOffEnabled, roundOffMode, roundOff, roundOffManualLimit]);

  const isDiscountValid = true; // Fully managed inside the discount modal!

  const isCreditSelected = useMemo(() => {
    const currentOpt = selectOptions.find(o => o.value === paymentMethod);
    return currentOpt?.paymentType === 'CREDIT';
  }, [paymentMethod, selectOptions]);

  const mixedTotal = paymentSplits.reduce((sum, split) => sum + toNumber(split.amount), 0);
  const selectedSplitMethods = paymentSplits.map((split) => split.paymentMethod).filter(Boolean);
  const hasDuplicateSplitMethod = new Set(selectedSplitMethods).size !== selectedSplitMethods.length;
  const hasInvalidSplitRow = paymentSplits.some((split) => !split.paymentMethod || toNumber(split.amount) < 0);
  const activeSplitsCount = paymentSplits.filter(split => toNumber(split.amount) > 0).length;
  const isMixedNotSplit = paymentMethod === 'MIXED' && activeSplitsCount < 2;
  const mixedInvalid = paymentMethod === 'MIXED'
    && (paymentSplits.length === 0 || hasDuplicateSplitMethod || hasInvalidSplitRow || Math.abs(mixedTotal - payable) > 0.01 || isMixedNotSplit);

  // ─── Cash Tendered / Refund (UI only — not sent to backend) ───────────────
  // payment_types.payment_type is only CREDIT / OTHERS, so Cash is identified by its display name.
  const [cashReceived, setCashReceived] = useState('');
  const isCashMethod = useMemo(() => {
    const currentOpt = selectOptions.find(o => o.value === paymentMethod);
    return Boolean(currentOpt) && currentOpt.value === 'CASH' && currentOpt.paymentType !== 'CREDIT';
  }, [paymentMethod, selectOptions]);
  const cashDue = isCashMethod ? payable : 0;
  const showCashTender = isCashMethod && cashDue > 0;
  const cashReceivedNum = Number(toNumber(cashReceived).toFixed(dp));
  const cashDiff = Number((cashReceivedNum - cashDue).toFixed(dp));
  const refundAmount = cashReceived !== '' && cashDiff > 0 ? cashDiff : 0;
  const cashShortBy = cashReceived !== '' && cashDiff < 0 ? Math.abs(cashDiff) : 0;

  useEffect(() => {
    setCashReceived('');
  }, [paymentMethod]);
  useEffect(() => {
    if (Array.isArray(creditCustomers) && creditCustomers.length > 0) {
      setLocalCreditCustomers(creditCustomers);
    }
  }, [creditCustomers]);

  useEffect(() => {
    if ((creditEnabled || isCreditSelected) && (!localCreditCustomers || localCreditCustomers.length === 0)) {
      api.get('/api/v1/credit/customers', { params: { status: 'ACTIVE' } })
        .then(res => {
          const list = res.data?.data || [];
          if (Array.isArray(list) && list.length > 0) {
            setLocalCreditCustomers(list);
          }
        })
        .catch(() => {});
    }
  }, [creditEnabled, isCreditSelected, localCreditCustomers?.length]);

  const effectiveCreditCustomers = (Array.isArray(localCreditCustomers) && localCreditCustomers.length > 0)
    ? localCreditCustomers
    : (Array.isArray(creditCustomers) ? creditCustomers : []);

  const creditInvalid = isCreditSelected && !creditCustomerId;
  const creditCustomerOptions = useMemo(
    () => effectiveCreditCustomers.map((customer) => ({
      value: customer.id,
      label: `${customer.name || 'Credit Customer'}${customer.phone ? ` (${customer.phone})` : ''} - ${money(customer.balance)}`,
    })),
    [effectiveCreditCustomers, money]
  );

  const creditLimitWarning = useMemo(() => {
    if (!isCreditSelected || !creditCustomerId) return '';
    const customer = effectiveCreditCustomers.find(c => String(c.id) === String(creditCustomerId));
    if (!customer) return '';
    const limit = Number(customer.creditLimit || 0);
    if (limit <= 0) return '';
    const currentBalance = Number(customer.balance || 0);
    const orderTotal = Number(payable || 0);
    const projected = currentBalance + orderTotal;
    if (projected > limit) {
      return `Credit limit warning: projected balance ${sym}${projected.toFixed(dp)} exceeds ${sym}${limit.toFixed(dp)}.`;
    }
    return '';
  }, [isCreditSelected, creditCustomerId, effectiveCreditCustomers, payable, sym, dp]);

  const handleCreditCustomerCreated = (customer) => {
    if (!customer?.id) return;
    setLocalCreditCustomers(prev => [customer, ...(prev || []).filter(c => String(c.id) !== String(customer.id))]);
    setCreditCustomerId(customer.id);
    onCreditCustomerCreated?.(customer);
  };

  const chooseMethod = (method) => {
    setPaymentMethod(method);
    if (method === 'MIXED') {
      setPaymentSplits((current) => current.length > 0 ? current : createInitialSplits());
    } else if (method !== 'MIXED') {
      setPaymentSplits([]);
    }
  };

  const updateSplit = (index, field, value) => {
    if (field === 'amount') {
      const typed = toNumber(value);
      const remaining = Number(Math.max(0, payable - typed).toFixed(dp));
      setPaymentSplits((current) =>
        current.map((split, currentIndex) => {
          if (currentIndex === index) return { ...split, amount: value };
          if (current.length === 2) {
            return { ...split, amount: String(remaining) };
          }
          return split;
        })
      );
    } else {
      setPaymentSplits((current) => current.map((split, currentIndex) => (
        currentIndex === index ? { ...split, [field]: value } : split
      )));
    }
  };

  const handleApplyDiscounts = () => {
    if (!discountsEnabled) return;

    setCartItems(prev => prev.map(item => {
      const key = cartKeyFor(item);
      const disc = localDiscounts[key];
      if (disc) {
        if (disc.type === 'percentage') {
          return {
            ...item,
            discount_percent: disc.value,
            discount_amount: 0,
            discount: { type: 'percent', value: disc.value }
          };
        } else {
          return {
            ...item,
            discount_percent: 0,
            discount_amount: disc.value,
            discount: { type: 'amount', value: disc.value }
          };
        }
      }
      return item;
    }));
    const normalizedType = localOrderDiscountType === 'percentage' || localOrderDiscountType === 'percent' ? 'percent' : 'amount';
    setDiscountType(normalizedType);
    saveDiscountUnit(localOrderDiscountType === 'percentage' || localOrderDiscountType === 'percent' ? 'percentage' : 'amount');
    setDiscountValue(localOrderDiscountValue);
    setShowDiscountModal(false);
  };

  const handleClearAllDiscounts = () => {
    if (!discountsEnabled) return;

    setLocalDiscounts(prev => {
      const next = {};
      Object.keys(prev).forEach(key => {
        next[key] = { type: 'amount', value: 0 };
      });
      return next;
    });
    const preferredUnit = getSavedDiscountUnit();
    setLocalOrderDiscountTypeState(preferredUnit);
    setLocalOrderDiscountValue(0);
  };

  const submit = () => {
    if (billQuote.pending || mixedInvalid || creditInvalid || !isRoundOffValid || loyaltyInvalid) return;
    const finalRoundOff = roundOffEnabled ? roundOff : 0;
    const finalOrder = totals ? {
      ...order,
      // Tell the server when a sale with redeemed points moves to another customer, so it returns them.
      ...(order?.redeemPoints > 0 && activeCustomerId ? { customerId: activeCustomerId } : {}),
      lines: totals.processedLines.map(line => ({
        id: line.id,
        clientLineId: line.clientLineId || line.id || null,
        kitchenKey: line.kitchenKey || null,
        productId: line.productId || line.id,
        variantId: line.variantId || null,
        productName: line.displayName || line.productName || line.name || 'Item',
        unitPrice: line.price,
        quantity: line.quantity ?? line.qty,
        taxRate: (line.taxRate !== undefined && line.taxRate !== null && line.taxRate !== '') ? Number(line.taxRate) : null,
        discount: line.discount,
        unitOfMeasure: line.unitOfMeasure || null,
        description: line.description || null,
        isPackagedGood: line.isPackagedGood === true || line.is_packaged_good === true,
        // Enriched line-level tax/discount fields (intent/snapshots only)
        taxType: line.taxType,
        taxSnapshotRate: line.taxSnapshotRate,
        taxCode: line.taxCode,
        taxName: line.taxName,
        manualDiscountAmount: line.manualDiscountAmount,
        manualDiscountPercent: line.manualDiscountPercent,
      })),
      orderDiscount: discountsEnabled ? { type: discountType, value: discountValue } : { type: 'amount', value: 0 },
      // Enriched order-level tax/discount fields (intent/snapshots only)
      orderDiscountType: discountType === 'percentage' || discountType === 'percent' ? 'PERCENT' : 'AMOUNT',
      orderDiscountValue: Number(discountValue || 0),
      discountSource: 'MANUAL',
      requestedRoundOff:
        roundOffEnabled && roundOffMode === 'manual'
          ? Number(finalRoundOff.toFixed(dp))
          : null,
      roundOffMode:
        roundOffEnabled
          ? roundOffMode.toUpperCase()
          : 'DISABLED',
    } : null;

    const effectiveCustomer = localCustomer || (
      (customerName?.trim() || customerPhone?.trim())
        ? { id: null, name: customerName?.trim() || null, phone: customerPhone?.trim() || null }
        : null
    );
    // If the user explicitly removed the customer in this dialog, say so — otherwise the host
    // can't tell "cleared" from "unchanged" and would reuse the order's previous customer.
    const customerPayloadFields = effectiveCustomer
      ? { customerId: effectiveCustomer.id, customerName: effectiveCustomer.name, customerPhone: effectiveCustomer.phone }
      : (customerRemoved ? { customerCleared: true } : {});

    if (paymentMethod === 'LOYALTY') {
      // `payable` already has the loyalty discount taken off — don't subtract it twice.
      const netPayable = payable;
      const finalMethod = netPayable > 0 ? loyaltySecondaryMethod : 'LOYALTY';
      if (activeCustomerId) {
        invalidateCustomerLoyalty(activeCustomerId);
      }
      onConfirm?.({
        paymentMethod: finalMethod,
        amountPaid: Number(netPayable.toFixed(dp)),
        discountAmount: Number(disc.toFixed(dp)),
        roundOffAmount: Number(finalRoundOff.toFixed(dp)),
        redeemPoints: redeemPoints > 0 ? redeemPoints : null,
        loyaltyAmount: loyaltyDiscount > 0 ? Number(loyaltyDiscount.toFixed(dp)) : null,
        creditCustomerId: finalMethod === 'CREDIT' ? (activeCustomerId || creditCustomerId) : null,
        updatedOrder: finalOrder,
        ...customerPayloadFields,
      });
      return;
    }

    if (isCreditSelected) {
      if (activeCustomerId) {
        invalidateCustomerLoyalty(activeCustomerId);
      }
      onConfirm?.({
        // Credit options are named per client ("Credit", "Credit Ledger", …) but hosts and the backend
        // route on the literal 'CREDIT' (→ /complete-credit). Any other name went to /settle with 0 paid.
        paymentMethod: 'CREDIT',
        creditCustomerId,
        amountPaid: 0,
        discountAmount: Number(disc.toFixed(dp)),
        roundOffAmount: Number(finalRoundOff.toFixed(dp)),
        redeemPoints: appliedLoyaltyPoints > 0 ? appliedLoyaltyPoints : null,
        loyaltyAmount: loyaltyDiscount > 0 ? Number(loyaltyDiscount.toFixed(dp)) : null,
        updatedOrder: finalOrder, // Send modified lines & totals back to host first!
        ...customerPayloadFields,
      });
      return;
    }
    const normalizedSplits = paymentMethod === 'MIXED'
      ? paymentSplits.map((split) => ({
          paymentMethod: split.paymentMethod,
          amount: Number(toNumber(split.amount).toFixed(dp)),
          referenceNo: split.referenceNo?.trim() || null,
        }))
      : [];
    const cashAmount = normalizedSplits
      .filter((split) => split.paymentMethod === 'CASH')
      .reduce((sum, split) => sum + split.amount, 0);
    const nonCashAmount = normalizedSplits
      .filter((split) => split.paymentMethod !== 'CASH')
      .reduce((sum, split) => sum + split.amount, 0);
    if (activeCustomerId) {
      invalidateCustomerLoyalty(activeCustomerId);
    }
    onConfirm?.({
      paymentMethod,
      amountPaid: Number(payable.toFixed(dp)),
      cashAmount: paymentMethod === 'MIXED' ? Number(cashAmount.toFixed(dp)) : null,
      onlineAmount: paymentMethod === 'MIXED' ? Number(nonCashAmount.toFixed(dp)) : null,
      paymentSplits: normalizedSplits,
      referenceNo: isOnlineOrUpi ? (onlineRefNo?.trim() || null) : null,
      discountAmount: Number(disc.toFixed(dp)),
      roundOffAmount: Number(finalRoundOff.toFixed(dp)),
      redeemPoints: appliedLoyaltyPoints > 0 ? appliedLoyaltyPoints : null,
      loyaltyAmount: loyaltyDiscount > 0 ? Number(loyaltyDiscount.toFixed(dp)) : null,
      updatedOrder: finalOrder, // Send modified lines & totals back to host first!
      ...customerPayloadFields,
    });
  };

  if (!order) return null;

  return (
    <Overlay onMouseDown={onClose}>
      <Card onMouseDown={(event) => event.stopPropagation()}>
        <Header>
          <div>
            <h2>Payment Collection</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
              <span style={{
                background: '#f8fafc',
                color: '#64748b',
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 5,
                border: '1px solid #e2e8f0'
              }}>
                {lockItems ? 'Merged bill' : `Order #${order.orderNo || order.order_no || String(order.id || '').slice(0, 8)}`}
              </span>
              <span style={{
                background: '#f0fdf4',
                color: '#059669',
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 5,
                border: '1px solid #dcfce7'
              }}>
                {lockItems
                  ? `Tables ${order.tableNumber}`
                  : order.tableNumber || order.table_number ? `Table ${String(order.tableNumber || order.table_number).replace(/^t/i, '')}` : (order.fulfillmentType || 'Takeaway')}
              </span>
            </div>
          </div>
          <CloseButton type="button" onClick={onClose} aria-label="Close payment dialog">
            <FaTimes size={13} />
          </CloseButton>
        </Header>

        <DialogBody>
          {/* Left Column: Totals, Breakdown, Discounts, Loyalty */}
          <DialogColumn>
            <TotalBanner $theme={theme}>
              <span>Total</span>
              <strong>{money(payable)}</strong>
            </TotalBanner>

            <Breakdown>
              {/* If discount exists, show Gross Total and Discount */}
              {disc > 0 && (
                <>
                  <Row>
                    <span>Gross Total</span>
                    <strong>{money(grossDisplay)}</strong>
                  </Row>
                  <Row style={{ color: '#dc2626' }}>
                    <span style={{ color: '#dc2626', fontWeight: 600 }}>Discount</span>
                    <strong style={{ color: '#dc2626', fontWeight: 700 }}>-{money(discDisplay)}</strong>
                  </Row>
                </>
              )}

              {/* Subtotal & Tax breakdown */}
              {config?.taxEnabled && !lockItems ? (
                <>
                  <Row>
                    <span>{config?.pricesIncludeTax ? 'Taxable Amount' : 'Subtotal'}</span>
                    <strong>{money(taxableSubtotal)}</strong>
                  </Row>
                  <Row>
                    <span>
                      Tax Amount
                      {config?.pricesIncludeTax && <TaxBadge>Incl.</TaxBadge>}
                    </span>
                    <strong>{money(tax)}</strong>
                  </Row>
                </>
              ) : (
                disc === 0 && (
                  <Row>
                    <span>Subtotal</span>
                    <strong>{money(gross)}</strong>
                  </Row>
                )
              )}

              {/* Round Off */}
              {roundOffEnabled && !isCreditPayment && roundOff !== 0 && (
                <Row style={{ color: roundOff >= 0 ? '#16a34a' : '#dc2626' }}>
                  <span>Round Off{roundOffMode === 'manual' ? ' (Manual)' : ''}</span>
                  <strong style={{ color: roundOff >= 0 ? '#16a34a' : '#dc2626' }}>
                    {roundOff > 0 ? '+' : ''}{money(roundOff)}
                  </strong>
                </Row>
              )}

              {/* Grand Total */}
              <GrandTotalRow>
                <span>Grand Total</span>
                <strong>{money(grossPayable)}</strong>
              </GrandTotalRow>

              {/* Loyalty Discount */}
              {loyaltyShown > 0 && (
                <>
                  <Row style={{ color: '#ea580c', fontWeight: 600 }}>
                    <span>Loyalty Discount{carried ? ` (${carried.points} pts)` : ''}</span>
                    <strong style={{ color: '#ea580c' }}>-{money(loyaltyShown)}</strong>
                  </Row>
                  <GrandTotalRow style={{ borderTop: '1px solid #bbf7d0', color: '#059669', paddingTop: '8px' }}>
                    <span style={{ color: '#059669' }}>Net Payable</span>
                    <strong style={{ color: '#059669' }}>{money(payable)}</strong>
                  </GrandTotalRow>
                </>
              )}
            </Breakdown>

            {discountsEnabled && !disableEditDiscount && lockItems && (
              <RoundOffBox>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: '#64748b' }}>
                    Bill discount
                  </span>
                  <input
                    type="number"
                    min="0"
                    inputMode="decimal"
                    value={billDiscountInput}
                    onChange={(e) => setBillDiscountInput(e.target.value)}
                    placeholder="0"
                    style={{ width: 110, padding: '6px 8px', borderRadius: 8, border: '1px solid #e2e8f0', textAlign: 'right', fontFamily: 'inherit', fontWeight: 700, color: '#0f172a', background: '#ffffff' }}
                  />
                </label>
                {billQuote.pending && (
                  <div style={{ fontSize: 11, marginTop: 4, color: billQuote.error ? '#dc2626' : '#64748b' }}>
                    {billQuote.error || 'Working out the discounted total...'}
                  </div>
                )}
              </RoundOffBox>
            )}

            {discountsEnabled && !disableEditDiscount && !lockItems && (
              <DiscountBtn
                type="button"
                $theme={theme}
                $applied={disc > 0}
                onClick={() => setShowDiscountModal(true)}
              >
                <FaTag size={11} style={{ color: disc > 0 ? (theme.name === 'green' ? '#059669' : '#ea580c') : '#94a3b8' }} />
                <span>{disc > 0 ? `Discount Applied: -${money(discDisplay)} (Edit)` : 'Apply Discount'}</span>
              </DiscountBtn>
            )}

            {!isCreditPayment && roundOffEnabled && roundOffMode === 'manual' && (
              <RoundOffBox>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: '#64748b' }}>
                    Desired Final Amount
                  </span>
                  <span style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 500 }}>
                    (±{sym}{roundOffManualLimit.toFixed(dp)})
                  </span>
                </div>
                <div style={{ position: 'relative' }}>
                  <span style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#64748b',
                    fontWeight: 700,
                    fontSize: 13,
                    pointerEvents: 'none'
                  }}>
                    {sym}
                  </span>
                  <input
                    type="number"
                    step="any"
                    value={manualFinalAmount}
                    onChange={(event) => setManualFinalAmount(event.target.value)}
                    placeholder="0.00"
                    style={{
                      width: '100%',
                      padding: '7px 10px 7px 24px',
                      borderRadius: 8,
                      border: '1px solid #cbd5e1',
                      fontSize: 13,
                      fontWeight: 700,
                      color: '#0f172a',
                      outline: 'none',
                      background: '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </RoundOffBox>
            )}
            {!isCreditPayment && roundOffEnabled && roundOffMode === 'automatic' && roundOff !== 0 && (
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                padding: '8px 12px'
              }}>
                <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b' }}>
                  Round Off (Auto)
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
                  {roundOff > 0 ? '+' : ''}{money(roundOff)}
                </span>
              </div>
            )}

            {/* ── Customer Selection (New Sales: no customer attached yet) ── */}
            {customersEnabled && allowCustomerSelection && !hasAttachedCustomer && !isCreditPayment && !localCustomer && (
              <div
                ref={customerDropdownRef}
                style={{
                  marginTop: '6px',
                  padding: '10px 12px',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                  boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
                  position: 'relative'
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: '700', color: '#1e293b', marginBottom: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaUser size={11} style={{ color: (theme.main && theme.main !== '#ffffff') ? theme.main : '#0284c7' }} /> Add Customer
                  </div>
                  {(customerName || customerPhone) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerName('');
                        setCustomerPhone('');
                        setSearchResults([]);
                        setShowCustomerDropdown(false);
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#94a3b8',
                        fontSize: '11px',
                        cursor: 'pointer',
                        padding: '0 4px'
                      }}
                      title="Clear customer fields"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '0 8px',
                  gap: '6px',
                  height: '36px',
                  transition: 'border-color 0.2s, box-shadow 0.2s'
                }}>
                  <div style={{ flex: 1.1, display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                    <FaUser size={10} style={{ color: '#94a3b8', flexShrink: 0 }} />
                    <input
                      type="text"
                      placeholder="Customer Name"
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        setShowCustomerDropdown(true);
                      }}
                      onFocus={() => setShowCustomerDropdown(true)}
                      style={{
                        width: '100%',
                        border: 'none',
                        background: 'transparent',
                        fontSize: '11.5px',
                        fontWeight: 500,
                        color: '#0f172a',
                        outline: 'none',
                        padding: 0
                      }}
                    />
                  </div>
                  <div style={{ width: '1px', height: '18px', background: '#cbd5e1', flexShrink: 0 }} />
                  <div style={{ flex: 0.9, display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                    <FaPhoneAlt size={9.5} style={{ color: '#94a3b8', flexShrink: 0 }} />
                    <input
                      type="text"
                      placeholder="Phone"
                      value={customerPhone}
                      onChange={(e) => {
                        setCustomerPhone(e.target.value);
                        setShowCustomerDropdown(true);
                      }}
                      onFocus={() => setShowCustomerDropdown(true)}
                      style={{
                        width: '100%',
                        border: 'none',
                        background: 'transparent',
                        fontSize: '11.5px',
                        fontWeight: 500,
                        color: '#0f172a',
                        outline: 'none',
                        padding: 0
                      }}
                    />
                  </div>
                </div>

                {searchLoading && (
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '4px', fontStyle: 'italic' }}>
                    Searching...
                  </div>
                )}

                {/* Autocomplete dropdown for matched existing customers */}
                {showCustomerDropdown && (customerName.trim().length >= 2 || customerPhone.trim().length >= 2) && searchResults.length > 0 && (
                  <div style={{
                    marginTop: '4px',
                    maxHeight: '130px',
                    overflowY: 'auto',
                    border: '1px solid #e2e8f0',
                    borderRadius: '6px',
                    background: '#ffffff',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)'
                  }}>
                    {searchResults.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectCustomer(c)}
                        style={{
                          width: '100%',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '7px 10px',
                          border: 'none',
                          borderBottom: '1px solid #f1f5f9',
                          background: 'transparent',
                          cursor: 'pointer',
                          fontSize: '11.5px',
                          textAlign: 'left',
                          transition: 'background 0.15s'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.background = '#f8fafc'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                      >
                        <span style={{ fontWeight: 600, color: '#334155' }}>{c.name || c.phone || ''}</span>
                        <span style={{ color: '#94a3b8', fontSize: '10.5px' }}>{c.phone || '—'}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ── Attached Customer Card (from local selection via allowCustomerSelection) ── */}
            {customersEnabled && allowCustomerSelection && localCustomer && !isCreditPayment && (
              <div style={{
                marginTop: '6px',
                padding: '8px 12px',
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
                borderRadius: '10px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <FaUser size={10} style={{ color: '#16a34a' }} />
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#15803d' }}>{localCustomer.name || localCustomer.phone || ''}</div>
                    {localCustomer.phone && <div style={{ fontSize: '10.5px', color: '#4ade80' }}>{localCustomer.phone}</div>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRemoveLocalCustomer}
                  title="Change customer"
                  style={{
                    background: 'transparent',
                    border: '1px solid #bbf7d0',
                    borderRadius: '5px',
                    padding: '3px 8px',
                    fontSize: '10px',
                    fontWeight: 600,
                    color: '#16a34a',
                    cursor: 'pointer'
                  }}
                >
                  Change
                </button>
              </div>
            )}

            {loyaltyEnabled && hasAttachedCustomer && !isCreditPayment && !carried && (
              <div style={{
                marginTop: '6px',
                padding: '10px 12px',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: '700', color: '#1e293b' }}>
                    Loyalty Points
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '11px', fontWeight: '700', color: currentPoints > 0 ? '#ea580c' : '#64748b', background: currentPoints > 0 ? '#fff7ed' : '#f1f5f9', padding: '2px 7px', borderRadius: '6px', border: currentPoints > 0 ? '1px solid #ffedd5' : '1px solid #e2e8f0' }}>
                      {currentPoints} pts
                    </span>
                    <button
                      type="button"
                      title="Refresh points"
                      onClick={() => fetchLoyaltyData(true)}
                      disabled={loyaltyLoading}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: loyaltyLoading ? '#94a3b8' : '#64748b',
                        cursor: loyaltyLoading ? 'not-allowed' : 'pointer',
                        padding: '2px 4px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '11px',
                        transition: 'transform 0.3s ease',
                        transform: loyaltyLoading ? 'rotate(180deg)' : 'none',
                      }}
                    >
                      <FaSyncAlt style={{ animation: loyaltyLoading ? 'spin 1s linear infinite' : 'none' }} />
                    </button>
                  </div>
                </div>

                {customerInfo.name || customerInfo.phone ? (
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginBottom: '6px' }}>
                    Customer: <strong style={{ color: '#334155' }}>{customerInfo.name || customerInfo.phone || ''}</strong> {customerInfo.name && customerInfo.phone ? `(${customerInfo.phone})` : ''}
                  </div>
                ) : null}

                {loyaltyLoading && (
                  <div style={{ fontSize: '11.5px', color: '#64748b', fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaSyncAlt className="animate-spin" style={{ fontSize: '10px' }} /> Loading balance...
                  </div>
                )}

                {loyaltyFetchError && !loyaltyLoading && (
                  <div style={{ fontSize: '11.5px', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span>{loyaltyFetchError}</span>
                    <button
                      type="button"
                      onClick={() => fetchLoyaltyData(true)}
                      style={{
                        background: '#fee2e2',
                        border: '1px solid #fca5a5',
                        color: '#991b1b',
                        borderRadius: '4px',
                        padding: '2px 6px',
                        fontSize: '10.5px',
                        cursor: 'pointer',
                        fontWeight: '600'
                      }}
                    >
                      Retry
                    </button>
                  </div>
                )}

                {!loyaltyLoading && !loyaltyFetchError && !loyaltyProgram && (
                  <div style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                    No active loyalty programme available.
                  </div>
                )}

                {!loyaltyLoading && !loyaltyFetchError && loyaltyProgram && currentPoints <= 0 && (
                  <div style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                    No points available to redeem.
                  </div>
                )}

                {!loyaltyLoading && !loyaltyFetchError && loyaltyProgram && currentPoints > 0 && maxRedeemablePoints <= 0 && (
                  <div style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                    {redemptionRules?.minPoints ? `Min ${redemptionRules.minPoints} pts required.` : 'No redeemable points.'}
                  </div>
                )}

                {!loyaltyLoading && maxRedeemablePoints > 0 && redemptionRules && (
                  <div>
                    <div style={{ fontSize: '10.5px', color: '#64748b', marginBottom: '6px' }}>
                      Rate: {redemptionRules.pointsRequired} pts = {sym}{redemptionRules.discountAmount} Off
                      {' · '}Usable now: {usablePoints} pts
                      {!redemptionRules.allowPartial ? ` · Multiples of ${redemptionRules.pointsRequired}` : ''}
                      {redemptionRules.maxPointsPerOrder ? ` · Max ${redemptionRules.maxPointsPerOrder}/order` : ''}
                    </div>

                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <input
                        type="number"
                        min={0}
                        step={redemptionRules.allowPartial ? 1 : (redemptionRules.pointsRequired || 1)}
                        max={usablePoints}
                        value={inputPoints}
                        onChange={(e) => setInputPoints(e.target.value)}
                        placeholder="Points..."
                        aria-invalid={!!redeemInputError}
                        style={{
                          flex: 1,
                          height: '32px',
                          borderRadius: '6px',
                          border: redeemInputError ? '1px solid #dc2626' : '1px solid #cbd5e1',
                          background: '#ffffff',
                          fontSize: '12px',
                          fontWeight: '500',
                          color: '#0f172a',
                          outline: 'none',
                          padding: '0 8px',
                          boxSizing: 'border-box'
                        }}
                      />

                      <button
                        type="button"
                        disabled={inputPoints === '' || !!redeemInputError}
                        onClick={() => {
                          // Never silently change what the cashier typed: apply only valid input.
                          if (validateRedeemPoints(inputPoints)) return;
                          setAppliedLoyaltyPoints(parseInt(inputPoints, 10));
                        }}
                        style={{
                          height: '32px',
                          padding: '0 12px',
                          borderRadius: '6px',
                          border: 'none',
                          background: (inputPoints === '' || redeemInputError) ? '#fdba74' : '#ea580c',
                          color: '#ffffff',
                          fontSize: '12px',
                          fontWeight: '600',
                          cursor: (inputPoints === '' || redeemInputError) ? 'not-allowed' : 'pointer',
                          transition: 'background 0.2s ease'
                        }}
                      >
                        Apply
                      </button>

                      {appliedLoyaltyPoints > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setAppliedLoyaltyPoints(0);
                            setInputPoints('');
                          }}
                          style={{
                            height: '32px',
                            padding: '0 10px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            background: '#ffffff',
                            color: '#64748b',
                            fontSize: '11.5px',
                            fontWeight: '500',
                            cursor: 'pointer'
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {redeemInputError && (
                      <div role="alert" style={{ fontSize: '11.5px', color: '#dc2626', marginTop: '6px' }}>
                        {redeemInputError}
                      </div>
                    )}

                    {appliedLoyaltyPoints > 0 && loyaltyDiscount > 0 && !appliedLoyaltyError && (
                      <div style={{
                        fontSize: '11.5px',
                        fontWeight: '600',
                        color: '#15803d',
                        marginTop: '6px',
                        padding: '5px 8px',
                        borderRadius: '6px',
                        background: '#f0fdf4',
                        border: '1px solid #bbf7d0',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        ✓ Applied {appliedLoyaltyPoints} pts (−{money(loyaltyDiscount)} Off)
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </DialogColumn>

          {/* Right Column: Payment Method Selection & Settle Actions */}
          <DialogColumn>
            <Field style={{ marginBottom: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: '700', color: '#334155' }}>Payment Method</span>
                <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: '500' }}>Select method</span>
              </div>

              <MethodGrid>
                {selectOptions.map((opt) => {
                  const isSelected = paymentMethod === opt.value;
                  const rawLabel = opt.value === 'CREDIT' ? 'Credit Ledger' 
                    : (opt.value === 'MIXED' ? 'Mixed' 
                    : (opt.displayName || opt.label.replace(' (Credit Ledger)', '').replace(' / Split Payment', '').replace(' / Mixed Payment', '')));
                  const displayLabel = rawLabel.length <= 3 ? rawLabel.toUpperCase() : (rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1));
                  const isGreenTheme = theme.name === 'green';
                  const btnBorderColor = isSelected 
                    ? (isGreenTheme ? '#059669' : '#ea580c')
                    : (isGreenTheme ? '#bbf7d0' : '#fed7aa');
                  const btnBg = isSelected 
                    ? (isGreenTheme ? '#f0fdf4' : '#fff7ed')
                    : '#ffffff';
                  const btnColor = isSelected 
                    ? (isGreenTheme ? '#047857' : '#ea580c')
                    : '#334155';
                  const btnShadow = isSelected 
                    ? (isGreenTheme ? '0 2px 8px rgba(16, 185, 129, 0.2)' : '0 2px 8px rgba(234, 88, 12, 0.16)')
                    : '0 1px 2px rgba(0, 0, 0, 0.02)';

                  return (
                    <MethodButton
                      key={opt.value}
                      type="button"
                      $active={isSelected}
                      $borderColor={btnBorderColor}
                      $bg={btnBg}
                      $color={btnColor}
                      $shadow={btnShadow}
                      onClick={() => chooseMethod(opt.value)}
                    >
                      <span>{displayLabel}</span>
                    </MethodButton>
                  );
                })}
              </MethodGrid>
            </Field>

            {isOnlineOrUpi && (
              <div
                style={{
                  marginTop: '6px',
                  marginBottom: '10px',
                  background: '#f0f9ff',
                  border: '1.5px solid #bae6fd',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                {effectiveUpiId ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '15px' }}>📱</span>
                        <span style={{ fontSize: '12.5px', fontWeight: '700', color: '#0369a1' }}>
                          Scan to Pay with Any UPI App
                        </span>
                      </div>
                      <span style={{
                        fontSize: '10px',
                        fontWeight: '700',
                        color: '#0284c7',
                        background: '#e0f2fe',
                        padding: '2px 7px',
                        borderRadius: '12px',
                        border: '1px solid #7dd3fc'
                      }}>
                        Direct Bank • 0% Fee
                      </span>
                    </div>

                    <div style={{
                      background: '#ffffff',
                      padding: '6px',
                      borderRadius: '8px',
                      boxShadow: '0 2px 8px rgba(2, 132, 199, 0.12)',
                      border: '1px solid #e0f2fe',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center'
                    }}>
                      <UpiQrCodeSvg
                        value={buildUpiUri({
                          upiId: effectiveUpiId,
                          payeeName: effectiveUpiPayeeName,
                          amount: payable,
                          billRef: order?.order_no || order?.orderNo || (order?.id ? String(order.id).slice(0, 8).toUpperCase() : ''),
                          note: `POS Order ${order?.order_no || order?.orderNo || ''}`.trim(),
                          currencyCode: config?.currencyCode,
                          currencyDecimals
                        })}
                        size={140}
                        margin={2}
                      />
                    </div>

                    <div style={{ textAlign: 'center', width: '100%' }}>
                      <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>
                        {money(payable)}
                      </div>
                      {effectiveUpiPayeeName && (
                        <div style={{ fontSize: '12px', fontWeight: '600', color: '#0369a1', marginTop: '2px' }}>
                          {effectiveUpiPayeeName}
                        </div>
                      )}
                    </div>

                    <div style={{ width: '100%', marginTop: '2px' }}>
                      <input
                        type="text"
                        value={onlineRefNo}
                        onChange={(e) => setOnlineRefNo(e.target.value)}
                        placeholder="UPI Ref / UTR No. (Optional)"
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          fontSize: '12px',
                          background: '#ffffff',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <div style={{ textAlign: 'center', padding: '6px 0', color: '#64748b', fontSize: '11.5px', lineHeight: '1.4' }}>
                    <div style={{ fontSize: '18px', marginBottom: '2px' }}>💡</div>
                    <strong style={{ color: '#0369a1' }}>Direct UPI QR Code</strong>
                    <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '11px' }}>
                      To display dynamic payment QR codes on this screen and print them on receipts, enter your UPI ID in <em>Organization and Team &gt; Branch Management</em>.
                    </p>
                  </div>
                )}
              </div>
            )}

            {isCreditSelected && (
              <CreditPanel>
                <CreditLabel>Credit Customer</CreditLabel>
                <CreditPickerRow>
                  <NiceSelect
                    value={creditCustomerId}
                    onChange={setCreditCustomerId}
                    placeholder="Choose customer..."
                    options={creditCustomerOptions}
                    maxHeight={320}
                    style={{ height: 42, minWidth: 0 }}
                  />
                  <NewCreditButton type="button" onClick={() => setShowNewCreditCustomer(true)}>
                    <FaPlus /> New
                  </NewCreditButton>
                </CreditPickerRow>
                {creditLimitWarning && (
                  <div style={{
                    marginTop: '8px',
                    padding: '8px 12px',
                    background: '#fff7ed',
                    border: '1px solid #ffedd5',
                    borderRadius: '8px',
                    color: '#ea580c',
                    fontSize: '12px',
                    fontWeight: '600',
                    lineHeight: '1.4',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}>
                    <span style={{ fontSize: '14px' }}>⚠️</span>
                    {creditLimitWarning}
                  </div>
                )}
              </CreditPanel>
            )}

            {paymentMethod === 'MIXED' && (
              <SplitPanel $theme={theme}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 6, borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                    Mixed Split Allocation
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const half = Number((payable / 2).toFixed(dp));
                      const otherHalf = Number((payable - half).toFixed(dp));
                      setPaymentSplits([
                        { paymentMethod: 'CASH', amount: String(half) },
                        { paymentMethod: 'ONLINE', amount: String(otherHalf) }
                      ]);
                    }}
                    style={{
                      background: theme.primaryLight,
                      border: `1px solid ${theme.primaryBorder}`,
                      color: theme.primaryDark,
                      borderRadius: 6,
                      padding: '3px 8px',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    Split 50/50
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {paymentSplits.map((split, index) => {
                    const isCash = split.paymentMethod === 'CASH';
                    const methodLabel = isCash ? 'Cash' : 'Online';
                    const methodColor = isCash ? '#16a34a' : '#0284c7';
                    const methodBg = isCash ? '#f0fdf4' : '#f0f9ff';
                    const methodBorder = isCash ? '#bbf7d0' : '#bae6fd';

                    return (
                      <div
                        key={`${split.paymentMethod}-${index}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          background: '#f8fafc',
                          padding: '7px 10px',
                          borderRadius: 10,
                          border: '1px solid #e2e8f0'
                        }}
                      >
                        <div style={{
                          minWidth: 74,
                          padding: '4px 8px',
                          borderRadius: 6,
                          background: methodBg,
                          border: `1px solid ${methodBorder}`,
                          color: methodColor,
                          fontWeight: 700,
                          fontSize: 12,
                          textAlign: 'center'
                        }}>
                          {methodLabel}
                        </div>

                        <div style={{ position: 'relative', flex: 1 }}>
                          <span style={{
                            position: 'absolute',
                            left: 10,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: '#64748b',
                            fontWeight: 700,
                            fontSize: 13,
                            pointerEvents: 'none'
                          }}>
                            {sym}
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={split.amount}
                            placeholder="0.00"
                            onChange={(event) => updateSplit(index, 'amount', event.target.value)}
                            style={{
                              width: '100%',
                              padding: '7px 10px 7px 24px',
                              borderRadius: 8,
                              border: '1px solid #cbd5e1',
                              fontSize: 13.5,
                              fontWeight: 700,
                              color: '#0f172a',
                              outline: 'none',
                              background: '#ffffff',
                              boxSizing: 'border-box'
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: 4,
                  fontSize: 12,
                  fontWeight: 700
                }}>
                  <span style={{ color: '#64748b', fontSize: 11.5, fontWeight: 600 }}>Allocated</span>
                  <div>
                    {Math.abs(mixedTotal - payable) < 0.001 ? (
                      <span style={{ color: '#15803d', background: '#ecfdf5', padding: '2px 8px', borderRadius: 6, border: '1px solid #a7f3d0' }}>
                        ✓ {money(mixedTotal)} Balanced
                      </span>
                    ) : (
                      <span style={{ color: '#c2410c', background: '#fff7ed', padding: '2px 8px', borderRadius: 6, border: '1px solid #fed7aa' }}>
                        {money(mixedTotal)} / {money(payable)}
                      </span>
                    )}
                  </div>
                </div>

                {mixedInvalid && (
                  <div style={{
                    fontSize: 11.5,
                    color: '#b91c1c',
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    borderRadius: 8,
                    padding: '6px 10px',
                    lineHeight: 1.3
                  }}>
                    {isMixedNotSplit
                      ? `Mixed payment requires at least two non-zero amounts totaling ${money(payable)}.`
                      : `Mixed payment amounts must total exactly ${money(payable)}.`}
                  </div>
                )}
              </SplitPanel>
            )}

            {showCashTender && (
              <div style={{
                marginTop: '6px',
                padding: '10px 12px',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: '#64748b' }}>
                    Cash Received
                  </span>
                  <span style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 500 }}>
                    Cash due: {money(cashDue)}
                  </span>
                </div>
                <div style={{ position: 'relative' }}>
                  <span style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#64748b',
                    fontWeight: 700,
                    fontSize: 13,
                    pointerEvents: 'none'
                  }}>
                    {sym}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={cashReceived}
                    onChange={(event) => setCashReceived(event.target.value)}
                    placeholder={cashDue.toFixed(dp)}
                    style={{
                      width: '100%',
                      padding: '7px 10px 7px 24px',
                      borderRadius: 8,
                      border: '1px solid #cbd5e1',
                      fontSize: 13.5,
                      fontWeight: 700,
                      color: '#0f172a',
                      outline: 'none',
                      background: '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '7px 10px',
                  borderRadius: 8,
                  background: cashShortBy > 0 ? '#fef2f2' : '#f0fdf4',
                  border: `1px solid ${cashShortBy > 0 ? '#fecaca' : '#bbf7d0'}`
                }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: cashShortBy > 0 ? '#b91c1c' : '#15803d' }}>
                    {cashShortBy > 0 ? 'Short By' : 'Refund to Customer'}
                  </span>
                  <strong style={{ fontSize: 15, fontWeight: 800, color: cashShortBy > 0 ? '#b91c1c' : '#15803d' }}>
                    {money(cashShortBy > 0 ? cashShortBy : refundAmount)}
                  </strong>
                </div>
              </div>
            )}

            {creditInvalid && (
              <ErrorText>Choose a credit customer to complete this order as credit.</ErrorText>
            )}
            {!isRoundOffValid && (
              <ErrorText>Manual round off must not exceed the limit of ±{sym}{roundOffManualLimit.toFixed(dp)}.</ErrorText>
            )}
            {loyaltyInvalid && (
              <ErrorText>Loyalty points: {appliedLoyaltyError} Change or clear the redeemed points to continue.</ErrorText>
            )}

            <Actions>
              <Button type="button" $theme={theme} disabled={loading} onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" $theme={theme} $primary disabled={loading || billQuote.pending || mixedInvalid || creditInvalid || !isRoundOffValid || loyaltyInvalid} onClick={submit}>
                {loading ? 'Settling...' : isCreditSelected ? <><FaBook /> Complete as Credit</> : <><FaWallet /> Settle & Finish</>}
              </Button>
            </Actions>
          </DialogColumn>
        </DialogBody>
        <CreditCustomerQuickCreateModal
          open={showNewCreditCustomer}
          themeColor="#14b8a6"
          onClose={() => setShowNewCreditCustomer(false)}
          onCreated={handleCreditCustomerCreated}
        />
        {discountsEnabled && !disableEditDiscount && showDiscountModal && (
          <ModalBackdrop onClick={() => setShowDiscountModal(false)}>
            <DiscountModalContent onClick={e => e.stopPropagation()}>
              <DiscountModalHeader>
                <button
                  type="button"
                  onClick={() => setShowDiscountModal(false)}
                  style={{
                    border: 'none',
                    background: '#f1f5f9',
                    width: '26px',
                    height: '26px',
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    color: '#64748b',
                    transition: 'all 0.15s ease'
                  }}
                  onMouseOver={e => { e.currentTarget.style.background = '#e2e8f0'; e.currentTarget.style.color = '#0f172a'; }}
                  onMouseOut={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = '#64748b'; }}
                  aria-label="Close discounts modal"
                >
                  <FaTimes size={10} />
                </button>
              </DiscountModalHeader>
              <DiscountTabHeader>
                <DiscountTabButton
                  type="button"
                  $active={discountModalTab === 'total'}
                  $themeColor={theme.primaryDark}
                  onClick={() => setDiscountModalTab('total')}
                >
                  Total Discount
                </DiscountTabButton>
                <DiscountTabButton
                  type="button"
                  $active={discountModalTab === 'line'}
                  $themeColor={theme.primaryDark}
                  onClick={() => setDiscountModalTab('line')}
                >
                  Line Discounts
                </DiscountTabButton>
              </DiscountTabHeader>
              <DiscountModalBody>
                {discountModalTab === 'line' ? (
                  cartItems.length === 0 ? (
                    <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontWeight: '600' }}>
                      Add items to your cart first to apply discounts.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {cartItems.map(item => {
                        const key = cartKeyFor(item);
                        const disc = localDiscounts[key] || { type: 'amount', value: 0 };
                        return (
                          <DiscountRow key={key}>
                            <DiscountRowInfo>
                              <span>{item.displayName || item.name}</span>
                              <small>{sym}{Number(item.price || 0).toFixed(dp)} x {formatQty(item.qty, uomPrecisionOf(item))}</small>
                            </DiscountRowInfo>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <DiscountInputWrapper $themeColor={theme.primaryDark}>
                                <input 
                                  type="number"
                                  min="0"
                                  max={disc.type === 'percentage' ? 100 : undefined}
                                  value={disc.value || ''}
                                  onChange={e => {
                                    const val = parseFloat(e.target.value) || 0;
                                    setLocalDiscounts(prev => ({
                                      ...prev,
                                      [key]: { ...prev[key], value: val }
                                    }));
                                  }}
                                  style={{
                                    border: 'none',
                                    outline: 'none',
                                    width: '60px',
                                    padding: '0 4px',
                                    fontSize: '13px',
                                    fontWeight: '700',
                                    textAlign: 'right',
                                    color: '#000000'
                                  }}
                                />
                              </DiscountInputWrapper>
                              <div style={{ display: 'flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px' }}>
                                <DiscUnitToggle 
                                  type="button"
                                  $active={disc.type === 'amount'} 
                                  $themeColor={theme.primaryDark}
                                  onClick={() => {
                                    setLocalDiscounts(prev => ({
                                      ...prev,
                                      [key]: { ...prev[key], type: 'amount' }
                                    }));
                                  }}
                                >
                                  {sym}
                                </DiscUnitToggle>
                                <DiscUnitToggle 
                                  type="button"
                                  $active={disc.type === 'percentage'} 
                                  $themeColor={theme.primaryDark}
                                  onClick={() => {
                                    setLocalDiscounts(prev => ({
                                      ...prev,
                                      [key]: { ...prev[key], type: 'percentage' }
                                    }));
                                  }}
                                >
                                  %
                                </DiscUnitToggle>
                              </div>
                            </div>
                          </DiscountRow>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div style={{ padding: '16px 0' }}>
                    <DiscountRow style={{ background: '#f8fafc', borderColor: '#edf2f7', justifyContent: 'space-between', padding: '12px 16px' }}>
                      <span style={{ fontWeight: 800, fontSize: '13.5px', color: '#1e293b' }}>Total Discount</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <DiscountInputWrapper $themeColor={theme.primaryDark}>
                          <input 
                            type="number"
                            min="0"
                            max={localOrderDiscountType === 'percentage' || localOrderDiscountType === 'percent' ? 100 : undefined}
                            value={localOrderDiscountValue || ''}
                            onChange={e => {
                              const val = parseFloat(e.target.value) || 0;
                              setLocalOrderDiscountValue(val);
                            }}
                            style={{
                              border: 'none',
                              outline: 'none',
                              width: '60px',
                              padding: '0 4px',
                              fontSize: '13px',
                              fontWeight: '700',
                              textAlign: 'right',
                              color: '#000000',
                              background: 'transparent'
                            }}
                          />
                        </DiscountInputWrapper>
                        <div style={{ display: 'flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px' }}>
                          <DiscUnitToggle 
                            type="button"
                            $active={localOrderDiscountType === 'amount'} 
                            $themeColor={theme.primaryDark}
                            onClick={() => setLocalOrderDiscountType('amount')}
                          >
                            {sym}
                          </DiscUnitToggle>
                          <DiscUnitToggle 
                            type="button"
                            $active={localOrderDiscountType === 'percentage' || localOrderDiscountType === 'percent'} 
                            $themeColor={theme.primaryDark}
                            onClick={() => setLocalOrderDiscountType('percentage')}
                          >
                            %
                          </DiscUnitToggle>
                        </div>
                      </div>
                    </DiscountRow>
                  </div>
                )}
              </DiscountModalBody>
              <DiscountModalFooter>
                <button 
                  type="button"
                  onClick={handleClearAllDiscounts} 
                  style={{
                    flex: 1, 
                    height: '36px', 
                    borderRadius: '8px', 
                    border: '1px solid #cbd5e1', 
                    background: 'white', 
                    fontWeight: '700', 
                    fontSize: '13px',
                    color: '#64748b',
                    cursor: 'pointer'
                  }}
                >
                  Clear All
                </button>
                <button 
                  type="button"
                  onClick={handleApplyDiscounts}
                  style={{
                    flex: 1, 
                    height: '36px', 
                    borderRadius: '8px', 
                    border: 'none', 
                    background: theme.primaryDark, 
                    fontWeight: '700', 
                    fontSize: '13px',
                    color: 'white',
                    cursor: 'pointer'
                  }}
                >
                  Apply
                </button>
              </DiscountModalFooter>
            </DiscountModalContent>
          </ModalBackdrop>
        )}
      </Card>
    </Overlay>
  );
}

