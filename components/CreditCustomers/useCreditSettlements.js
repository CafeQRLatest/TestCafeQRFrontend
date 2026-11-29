import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import { useNotification } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import * as service from './creditCustomerService';
import { isFeatureEnabled } from '../../utils/moduleVisibility';
import { isVendorActive } from '../../hooks/usePurchaseOrders';
import { getLocalISOString, businessTimeToUtc, resolveTimezone } from '../../utils/timezoneUtils';

// Payment dates come back as UTC (LocalDateTime without offset); convert to the business-local
// YYYY-MM-DDTHH:mm string the date picker expects.
function utcToBusinessLocalIso(value, profileTz) {
  if (!value) return getLocalISOString(profileTz);
  const raw = String(value);
  const d = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`);
  if (isNaN(d.getTime())) return getLocalISOString(profileTz);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: resolveTimezone(profileTz),
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(d);
    const g = (t) => parts.find((p) => p.type === t)?.value || '00';
    const hh = g('hour') === '24' ? '00' : g('hour');
    return `${g('year')}-${g('month')}-${g('day')}T${hh}:${g('minute')}`;
  } catch {
    return getLocalISOString(profileTz);
  }
}

const emptyCustomerForm = {
  name: '',
  phone: '',
  email: '',
  creditLimit: '',
  openingBalance: '',
  notes: '',
};

const emptyVendorForm = {
  name: '',
  contactPerson: '',
  phone: '',
  email: '',
  address: '',
  gstin: '',
  creditLimit: '',
  openingBalance: '',
};

export default function useCreditSettlements() {
  const currencyDecimals = useCurrencyDecimals();
  const { notify } = useNotification();
  const { timezone, userRole, orgId, hasModule } = useAuth();

  // Mode: 'customers' or 'vendors'
  const [mode, setMode] = useState('customers');
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const purchaseEnabled = isFeatureEnabled(config, 'purchaseEnabled') && (userRole === 'OWNER' || hasModule('INVENTORY'));

  useEffect(() => {
    if (config && !purchaseEnabled && mode === 'vendors') {
      setMode('customers');
    }
  }, [config, purchaseEnabled, mode]);

  // ── CUSTOMERS STATE ────────────────────────────────────────────────────────
  const [customers, setCustomers] = useState([]);
  const [customerFormOpen, setCustomerFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [customerForm, setCustomerForm] = useState(emptyCustomerForm);
  const [savingCustomer, setSavingCustomer] = useState(false);

  // Customer Payments
  const [paymentCustomer, setPaymentCustomer] = useState(null);
  const [paymentInvoice, setPaymentInvoice] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [paymentDate, setPaymentDate] = useState(() => getLocalISOString(timezone));
  const [manualAllocations, setManualAllocations] = useState([]);
  // When set, the payment modal edits this payment (void original + create replacement).
  const [editingPayment, setEditingPayment] = useState(null);
  const canEditPayments = userRole !== 'STAFF';

  useEffect(() => {
    if (!paymentCustomer) setEditingPayment(null);
  }, [paymentCustomer]);

  // Expanded Customer Ledger
  const [expandedCustomer, setExpandedCustomer] = useState(null);
  const [ordersByCustomer, setOrdersByCustomer] = useState({});
  const [paymentsByCustomer, setPaymentsByCustomer] = useState({});

  // ── VENDORS STATE ──────────────────────────────────────────────────────────
  const [vendors, setVendors] = useState([]);
  const [vendorFormOpen, setVendorFormOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState(null);
  const [vendorForm, setVendorForm] = useState(emptyVendorForm);
  const [savingVendor, setSavingVendor] = useState(false);

  // Vendor Payments
  const [paymentVendor, setPaymentVendor] = useState(null);
  const [vendorPaymentOrder, setVendorPaymentOrder] = useState(null);
  const [vendorPaymentAmount, setVendorPaymentAmount] = useState('');
  const [vendorPaymentMethod, setVendorPaymentMethod] = useState('CASH');
  const [vendorPaymentNotes, setVendorPaymentNotes] = useState('');
  const [vendorPaymentDate, setVendorPaymentDate] = useState(() => getLocalISOString(timezone));
  const [vendorManualAllocations, setVendorManualAllocations] = useState([]);
  // When set, the vendor payment modal edits this payment (void original + create replacement).
  const [editingVendorPayment, setEditingVendorPayment] = useState(null);

  useEffect(() => {
    if (!paymentVendor) setEditingVendorPayment(null);
  }, [paymentVendor]);

  // Expanded Vendor Ledger
  const [expandedVendor, setExpandedVendor] = useState(null);
  const [ordersByVendor, setOrdersByVendor] = useState({});
  const [paymentsByVendor, setPaymentsByVendor] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('vendor_payments_history');
        return saved ? JSON.parse(saved) : {};
      } catch { return {}; }
    }
    return {};
  });

  useEffect(() => {
    if (typeof window !== 'undefined' && paymentsByVendor && Object.keys(paymentsByVendor).length > 0) {
      try {
        localStorage.setItem('vendor_payments_history', JSON.stringify(paymentsByVendor));
      } catch {}
    }
  }, [paymentsByVendor]);

  // Common UI State
  const [activeTab, setActiveTab] = useState('orders');
  const [viewingDoc, setViewingDoc] = useState(null);

  const SYM = config?.currencySymbol || '';
  const money = useCallback((value) => {
    return `${SYM}${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: currencyDecimals, maximumFractionDigits: currencyDecimals })}`;
  }, [SYM]);

  const [sequences, setSequences] = useState([]);

  // Sequence Number Helper
  const getNextSequence = useCallback((docType) => {
    const seq = sequences.find((s) => s.documentType === docType);
    const year = new Date().getFullYear();
    const branchCode = config?.branchCode || 'KKD';

    if (seq) {
      const defaultPfx = docType === 'OUTBOUND_PAYMENT' ? 'PAY-{YYYY}-' : 'REC-{YYYY}-';
      const defaultSfx = '-{BRANCH_CODE}';

      const pfx = (seq.prefix || defaultPfx)
        .replace(/{YYYY}/gi, year)
        .replace(/{BRANCH_CODE}/gi, branchCode);

      const sfx = (seq.suffix || defaultSfx)
        .replace(/{YYYY}/gi, year)
        .replace(/{BRANCH_CODE}/gi, branchCode);

      const nextNum = (seq.nextNumber == null || isNaN(seq.nextNumber)) ? 1 : Number(seq.nextNumber);
      const padLen = (seq.paddingLength == null || isNaN(seq.paddingLength)) ? 7 : Number(seq.paddingLength);

      const formattedNumber = `${pfx}${String(nextNum).padStart(padLen, '0')}${sfx}`;
      return { formattedNumber, sequenceObj: seq };
    }

    const defaultPrefix = docType === 'OUTBOUND_PAYMENT' ? `PAY-${year}-` : `REC-${year}-`;
    const formattedNumber = `${defaultPrefix}${String(Date.now()).slice(-7)}-${branchCode}`;
    return { formattedNumber, sequenceObj: null };
  }, [sequences, config]);

  const advanceSequence = async (seqObj) => {
    if (!seqObj?.id) return;
    try {
      const nextNum = Number(seqObj.nextNumber || 1) + 1;
      await api.put(`/api/v1/settings/sequences/${seqObj.id}`, {
        ...seqObj,
        nextNumber: nextNum,
      }).catch(() => {});
    } catch {}
  };

  // Load All Master Data
  // NOTE: ordersByVendor and paymentsByVendor are used as refs to avoid stale closures.
  const ordersByVendorRef = React.useRef(ordersByVendor);
  const paymentsByVendorRef = React.useRef(paymentsByVendor);
  React.useEffect(() => { ordersByVendorRef.current = ordersByVendor; }, [ordersByVendor]);
  React.useEffect(() => { paymentsByVendorRef.current = paymentsByVendor; }, [paymentsByVendor]);

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const currentOrgId = orgId || (typeof window !== 'undefined' ? (require('js-cookie').default.get('orgId') || '') : '');
      const isSuperAdmin = userRole === 'SUPER_ADMIN';
      const params = currentOrgId ? { orgId: currentOrgId } : {};

      const [configRes, customersRes, vendorsRes, sequencesRes] = await Promise.all([
        service.fetchConfigurations(),
        service.fetchCustomers().catch(() => ({ data: { data: [] } })),
        api.get('/api/v1/credit/partners', { params: { ...params, partnerType: 'VENDOR' } }).catch(() => ({ data: { data: [] } })),
        api.get('/api/v1/settings/sequences').catch(() => ({ data: { data: [] } })),
      ]);

      setConfig(configRes.data?.data || null);
      setCustomers(customersRes.data?.data || []);
      setSequences(sequencesRes.data?.data || []);

      const rawVendors = vendorsRes.data?.success ? vendorsRes.data.data || [] : (Array.isArray(vendorsRes.data?.data) ? vendorsRes.data.data : []);
      const filteredVendors = rawVendors.filter((v) => {
        if (!currentOrgId || isSuperAdmin) return true;
        const vOrg = String(v.organizationId || v.organization_id || v.orgId || v.org_id || '');
        return !vOrg || String(vOrg) === String(currentOrgId);
      });

      // CreditBPartnerDto directly includes backend-calculated `balance`
      const computedVendors = filteredVendors.map((v) => ({
        ...v,
        balance: Number(v.balance ?? 0),
      }));

      setVendors(computedVendors);
    } catch (error) {
      notify('error', error.response?.data?.message || 'Failed to load credit settlements data');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [notify, orgId, userRole]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ── CUSTOMERS LOGIC ────────────────────────────────────────────────────────
  const filteredCustomers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return customers;
    return customers.filter((c) => (
      String(c.name || '').toLowerCase().includes(term) ||
      String(c.phone || '').toLowerCase().includes(term)
    ));
  }, [customers, search]);

  const customerTotals = useMemo(() => ({
    active: (customers || []).filter((c) => String(c?.status || '').toUpperCase() === 'ACTIVE').length,
    owed: (customers || []).reduce((sum, c) => sum + Number(c?.balance || 0), 0),
    lifetime: (customers || []).reduce((sum, c) => sum + Number(c?.totalCreditExtended || 0), 0),
  }), [customers]);

  const openCustomerForm = (customer = null) => {
    setEditingCustomer(customer);
    setCustomerForm(customer ? {
      name: customer.name || '',
      phone: customer.phone || '',
      email: customer.email || '',
      creditLimit: customer.creditLimit ?? '',
      openingBalance: customer.openingBalance ?? '',
      notes: customer.notes || '',
    } : emptyCustomerForm);
    setCustomerFormOpen(true);
  };

  const saveCustomer = async () => {
    setSavingCustomer(true);
    try {
      const payload = {
        ...customerForm,
        creditLimit: Number(customerForm.creditLimit || 0),
        openingBalance: Number(customerForm.openingBalance || 0),
      };
      if (editingCustomer) {
        await service.updateCustomer(editingCustomer.id, payload);
      } else {
        await service.createCustomer(payload);
      }
      notify('success', editingCustomer ? 'Credit customer updated' : 'Credit customer created');
      setCustomerFormOpen(false);
      setEditingCustomer(null);
      await loadData();
    } catch (error) {
      notify('error', error.response?.data?.message || 'Save failed');
    } finally {
      setSavingCustomer(false);
    }
  };

  const toggleCustomerStatus = async (customer) => {
    const suspended = String(customer.status || '').toUpperCase() === 'SUSPENDED';
    try {
      if (suspended) {
        await service.reactivateCustomer(customer.id);
      } else {
        await service.suspendCustomer(customer.id);
      }
      notify('success', suspended ? 'Customer reactivated' : 'Customer suspended');
      await loadData();
    } catch (error) {
      notify('error', error.response?.data?.message || 'Status update failed');
    }
  };

  const loadCustomerOrders = async (customer, force = false, page = 0, size = 50) => {
    if (!customer?.id) return [];
    if (!force && ordersByCustomer[customer.id]) return ordersByCustomer[customer.id];
    try {
      const { data } = await service.fetchCustomerOrders(customer.id, page, size, 'CUSTOMER');
      const rows = Array.isArray(data.data) ? data.data : (data.data?.content || []);
      const unpaidRows = rows.filter((o) => {
        const st = String(o.status || '').toUpperCase();
        const due = Number(o.amountDue ?? 0);
        return st !== 'PAID' && (o.amountDue == null || due > 0);
      });
      setOrdersByCustomer((current) => ({ ...current, [customer.id]: unpaidRows }));
      return unpaidRows;
    } catch {
      notify('error', 'Failed to load customer orders');
      return [];
    }
  };

  const loadCustomerPayments = async (customer, force = false, page = 0, size = 50) => {
    if (!customer?.id) return [];
    if (!force && paymentsByCustomer[customer.id]) return paymentsByCustomer[customer.id];
    try {
      const { data } = await service.fetchCustomerPayments(customer.id, page, size, 'CUSTOMER');
      const rows = Array.isArray(data.data) ? data.data : (data.data?.content || []);
      setPaymentsByCustomer((current) => ({ ...current, [customer.id]: rows }));
      return rows;
    } catch {
      notify('error', 'Failed to load customer payments');
      return [];
    }
  };

  const openCustomerPayment = async (customer, invoice = null) => {
    setPaymentCustomer(customer);
    setPaymentInvoice(invoice);
    setPaymentAmount(invoice ? String(invoice.amountDue || '') : '');
    setPaymentMethod('CASH');
    setPaymentDate(getLocalISOString(timezone));
    if (invoice) {
      setManualAllocations([]);
      return;
    }
    try {
      const orders = await loadCustomerOrders(customer);
      setManualAllocations(orders
        .filter((order) => Number(order.amountDue || 0) > 0)
        .map((order) => ({ 
          invoiceId: order.invoiceId, 
          invoiceNo: order.invoiceNo, 
          orderNo: order.orderNo, 
          amountDue: order.amountDue, 
          amount: '' 
        })));
    } catch {
      setManualAllocations([]);
    }
  };

  const openEditCustomerPayment = (customer, payment) => {
    setEditingPayment(payment);
    setPaymentCustomer(customer);
    setPaymentInvoice(null);
    setPaymentAmount(String(payment.amount ?? ''));
    setPaymentMethod(payment.paymentMethod || 'CASH');
    setPaymentDate(utcToBusinessLocalIso(payment.transactionDate || payment.paymentDate, timezone));
    setManualAllocations([]);
  };

  const editInFlight = React.useRef(false);

  const submitEditedCustomerPayment = async () => {
    if (editInFlight.current) return; // ignore double clicks: the second PUT would hit "already voided"
    const amount = Number(paymentAmount || 0);
    if (amount <= 0) return notify('error', 'Enter a payment amount');
    // Voiding the original frees its amount, so the new ceiling is balance + original amount.
    const maxPayable = Math.max(0, Number(paymentCustomer.balance || 0)) + Number(editingPayment.amount || 0);
    if (amount > maxPayable + 0.01) return notify('error', `Amount exceeds outstanding due of ${money(maxPayable)}`);

    const customer = paymentCustomer;
    const original = editingPayment;
    editInFlight.current = true;
    try {
      await service.editPayment(customer.id, original.paymentId, {
        amount,
        paymentMethod,
        paymentDate: businessTimeToUtc(paymentDate, timezone) || null,
        allocationMode: config?.creditAllocationMode || 'OLDEST_FIRST',
        invoiceId: original.invoiceId || null,
        allocations: [],
      });
      notify('success', 'Payment updated — original voided and replacement recorded');
      setPaymentCustomer(null);
      setPaymentInvoice(null);
      setPaymentAmount('');
      setManualAllocations([]);
      // Refresh in parallel and without the full-page spinner so the ledger stays on screen.
      await Promise.all([
        loadCustomerOrders(customer, true),
        loadCustomerPayments(customer, true),
        loadData({ silent: true }),
      ]);
    } catch (error) {
      notify('error', error.response?.data?.message || 'Payment edit failed');
    } finally {
      editInFlight.current = false;
    }
  };

  const submitCustomerPayment = async () => {
    if (!paymentCustomer) return;
    if (editingPayment) return submitEditedCustomerPayment();
    const amount = Number(paymentAmount || 0);
    if (amount <= 0) return notify('error', 'Enter a payment amount');

    if (paymentInvoice) {
      // Direct invoice/order payment — validate against the invoice due amount only
      const invoiceDue = Number(paymentInvoice.amountDue || paymentInvoice.total || paymentInvoice.grandTotal || 0);
      if (invoiceDue > 0 && amount > invoiceDue + 0.01) {
        return notify('error', `Amount exceeds invoice due of ${money(invoiceDue)}`);
      }
    } else {
      // Bulk settlement — validate against customer overall balance
      const customerBalance = Number(paymentCustomer.balance || paymentCustomer.totalCreditExtended || 0);
      const maxPayable = customerBalance > 0 ? customerBalance : 0;
      if (maxPayable === 0) return notify('error', 'This customer has no outstanding balance');
      if (amount > maxPayable) return notify('error', `Amount exceeds outstanding due of ${money(maxPayable)}`);
    }

    const allocationMode = config?.creditAllocationMode || 'OLDEST_FIRST';
    const allocations = allocationMode === 'MANUAL'
      ? manualAllocations
          .map((row) => ({ invoiceId: row.invoiceId, amount: Number(row.amount || 0) }))
          .filter((row) => row.invoiceId && row.amount > 0)
      : [];

    // Snapshot customer before clearing state
    const paidCustomer = paymentCustomer;
    const paidInvoice = paymentInvoice;

    try {
      await service.recordPayment(paidCustomer.id, {
        amount,
        paymentMethod,
        paymentDate: businessTimeToUtc(paymentDate, timezone) || null,
        allocationMode,
        invoiceId: paidInvoice ? paidInvoice.invoiceId : null,
        allocations,
      });

      // ── Optimistic immediate UI update ──────────────────────────────────────
      // Update the specific order in ordersByCustomer instantly so the status
      // badge and amountDue change without requiring a page refresh.
      setOrdersByCustomer((current) => {
        const custOrders = current[paidCustomer.id] || [];
        const updatedOrders = custOrders.map((order) => {
          let newAmountDue = Number(order.amountDue || 0);
          let allocated = 0;

          if (paidInvoice) {
            // Direct single-invoice payment
            const matches =
              order.invoiceId === paidInvoice.invoiceId ||
              order.orderNo === paidInvoice.orderNo ||
              order.invoiceNo === paidInvoice.invoiceNo;
            if (matches) {
              allocated = Math.min(amount, newAmountDue);
            }
          } else if (allocationMode === 'MANUAL' && allocations.length > 0) {
            // Manual allocation
            const alloc = allocations.find((a) => a.invoiceId === order.invoiceId);
            if (alloc) allocated = Number(alloc.amount || 0);
          } else {
            // FIFO — will be recalculated when orders reload; skip optimistic here
            allocated = 0;
          }

          if (allocated > 0) {
            newAmountDue = Math.max(0, newAmountDue - allocated);
            const newStatus = newAmountDue <= 0.01 ? 'paid' : 'partial';
            return { ...order, amountDue: newAmountDue, status: newStatus };
          }
          return order;
        });
        return { ...current, [paidCustomer.id]: updatedOrders };
      });

      // Immediately reduce customer balance in customers list
      setCustomers((current) => current.map((c) => {
        if (c.id !== paidCustomer.id) return c;
        const newBalance = Math.max(0, Number(c.balance || 0) - amount);
        return { ...c, balance: newBalance };
      }));

      notify('success', 'Customer payment recorded successfully');
      setPaymentCustomer(null);
      setPaymentInvoice(null);
      setPaymentAmount('');
      setManualAllocations([]);

      // Confirm truth from the backend in parallel and without the full-page spinner,
      // so the ledger stays on screen while balances refresh.
      await Promise.all([
        loadCustomerOrders(paidCustomer, true),
        loadCustomerPayments(paidCustomer, true),
        loadData({ silent: true }),
      ]);
    } catch (error) {
      notify('error', error.response?.data?.message || 'Payment recording failed');
    }
  };

  const toggleCustomerOrders = async (customer) => {
    const isCurrent = expandedCustomer?.id === customer.id || expandedCustomer === customer.id;
    if (isCurrent) {
      setExpandedCustomer(null);
      return;
    }
    setExpandedCustomer(customer);
    setActiveTab('orders');
    await Promise.all([
      loadCustomerOrders(customer, true),
      loadCustomerPayments(customer, true),
    ]);
  };

  // ── VENDORS LOGIC ──────────────────────────────────────────────────────────
  const filteredVendors = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return vendors;
    return vendors.filter((v) => (
      String(v.name || '').toLowerCase().includes(term) ||
      String(v.contactPerson || '').toLowerCase().includes(term) ||
      String(v.phone || '').toLowerCase().includes(term) ||
      String(v.gstin || '').toLowerCase().includes(term)
    ));
  }, [vendors, search]);

  const vendorTotals = useMemo(() => ({
    active: (vendors || []).filter(isVendorActive).length,
    owed: (vendors || []).reduce((sum, v) => sum + Number(v?.balance ?? 0), 0),
    lifetime: (vendors || []).reduce((sum, v) => sum + Number(v?.creditLimit || v?.openingBalance || 0), 0),
  }), [vendors]);

  const openVendorForm = (vendor = null) => {
    setEditingVendor(vendor);
    setVendorForm(vendor ? {
      name: vendor.name || '',
      contactPerson: vendor.contactPerson || '',
      phone: vendor.phone || '',
      email: vendor.email || '',
      address: vendor.address || '',
      gstin: vendor.gstin || '',
      creditLimit: vendor.creditLimit ?? '',
      openingBalance: vendor.openingBalance ?? '',
    } : emptyVendorForm);
    setVendorFormOpen(true);
  };

  const saveVendor = async () => {
    setSavingVendor(true);
    try {
      const payload = {
        ...vendorForm,
        creditLimit: Number(vendorForm.creditLimit || 0),
        openingBalance: Number(vendorForm.openingBalance || 0),
      };
      if (editingVendor) {
        // The credit list row is a summary DTO; merge onto the full vendor so fields the
        // form doesn't show (status, pricelist, ...) are not wiped by the update.
        const { data: full } = await api.get(`/api/v1/purchasing/vendors/${editingVendor.id}`);
        await api.put(`/api/v1/purchasing/vendors/${editingVendor.id}`, { ...(full?.data || {}), ...payload });
      } else {
        await api.post('/api/v1/purchasing/vendors', payload);
      }
      notify('success', editingVendor ? 'Vendor updated successfully' : 'Vendor created successfully');
      setVendorFormOpen(false);
      setEditingVendor(null);
      await loadData();
    } catch (error) {
      notify('error', error.response?.data?.message || 'Failed to save vendor');
    } finally {
      setSavingVendor(false);
    }
  };

  const toggleVendorStatus = async (vendor) => {
    const isSuspended = !isVendorActive(vendor);
    try {
      // Rows here come from /credit/partners (status ACTIVE/INACTIVE, no contact/address fields),
      // so load the full vendor and send the flag under the name the API binds (isActive).
      const { data: full } = await api.get(`/api/v1/purchasing/vendors/${vendor.id}`);
      await api.put(`/api/v1/purchasing/vendors/${vendor.id}`, {
        ...(full?.data || {}),
        isActive: isSuspended ? 'Y' : 'N',
      });
      notify('success', isSuspended ? 'Vendor reactivated' : 'Vendor suspended');
      await loadData();
    } catch (error) {
      notify('error', error.response?.data?.message || 'Status update failed');
    }
  };

  const loadVendorOrders = async (vendor, force = false) => {
    if (!vendor?.id) return [];
    if (!force && ordersByVendor[vendor.id]) return ordersByVendor[vendor.id];
    try {
      // Use credit endpoint to get vendor bills (invoices) with accurate amountDue/amountPaid
      const { data } = await api.get(`/api/v1/credit/partners/${vendor.id}/orders`, {
        params: { partnerType: 'VENDOR', page: 0, size: 100 }
      });
      const rows = Array.isArray(data.data)
        ? data.data
        : (data.data?.content || []);
      const unpaidRows = rows.filter((o) => {
        const st = String(o.status || o.paymentStatus || '').toUpperCase();
        const due = Number(o.amountDue ?? 0);
        return st !== 'PAID' && (o.amountDue == null || due > 0);
      });
      setOrdersByVendor((current) => ({ ...current, [vendor.id]: unpaidRows }));
      return unpaidRows;
    } catch (err) {
      // Credit endpoint failed – fall back to raw purchase orders list
      console.warn('Credit orders endpoint failed, falling back to purchase orders:', err?.response?.data?.message || err?.message);
      try {
        const { data } = await api.get('/api/v1/purchase/orders', { params: { vendorId: vendor.id, size: 200 } });
        const rows = Array.isArray(data.data) ? data.data : (data.data?.content || []);
        const receivedOrders = rows.filter((o) => {
          const st = String(o.orderStatus || o.order_status || '').toUpperCase();
          return st === 'COMPLETED' || st === 'RECEIVED';
        });
        setOrdersByVendor((current) => ({ ...current, [vendor.id]: receivedOrders }));
        return receivedOrders;
      } catch {
        setOrdersByVendor((current) => ({ ...current, [vendor.id]: [] }));
        return [];
      }
    }
  };

  const loadVendorPayments = async (vendor, force = false, page = 0, size = 50) => {
    if (!vendor?.id) return [];
    if (!force && paymentsByVendor[vendor.id]) return paymentsByVendor[vendor.id];
    try {
      const { data } = await api.get(`/api/v1/credit/partners/${vendor.id}/payments`, {
        params: { partnerType: 'VENDOR', page, size }
      });
      const rows = Array.isArray(data.data) ? data.data : (data.data?.content || []);
      setPaymentsByVendor((current) => ({ ...current, [vendor.id]: rows }));
      return rows;
    } catch {
      notify('error', 'Failed to load vendor settlements history');
      return [];
    }
  };

  const openVendorPayment = async (vendor, order = null) => {
    setPaymentVendor(vendor);
    setVendorPaymentOrder(order);
    // When settling a specific order, prefill with REMAINING DUE from credit bill (amountDue)
    const due = order ? Math.max(0, Number(order.amountDue ?? 0)) : 0;
    setVendorPaymentAmount(order ? String(due) : '');
    setVendorPaymentMethod('CASH');
    setVendorPaymentNotes('');
    setVendorPaymentDate(getLocalISOString(timezone));

    if (order) {
      setVendorManualAllocations([]);
      return;
    }

    try {
      const orders = await loadVendorOrders(vendor, true);
      const unpaidOrders = orders.filter((o) => {
        const st = String(o.status || '').toUpperCase();
        return st !== 'PAID' && Number(o.amountDue ?? 0) > 0;
      });
      setVendorManualAllocations(unpaidOrders.map((o) => ({
        invoiceId: o.invoiceId,
        orderId: o.orderId,
        poNumber: o.orderNo || o.invoiceNo,
        totalAmount: Number(o.total ?? 0),
        amountPaid: Number(o.amountPaid ?? 0),
        amountDue: Number(o.amountDue ?? 0),
        amount: ''
      })));
    } catch {
      setVendorManualAllocations([]);
    }
  };

  const openEditVendorPayment = (vendor, payment) => {
    setEditingVendorPayment(payment);
    setPaymentVendor(vendor);
    setVendorPaymentOrder(null);
    setVendorPaymentAmount(String(payment.amount ?? payment.amountPaid ?? ''));
    setVendorPaymentMethod(payment.paymentMethod || 'CASH');
    setVendorPaymentNotes('');
    setVendorPaymentDate(utcToBusinessLocalIso(payment.transactionDate || payment.paymentDate, timezone));
    setVendorManualAllocations([]);
  };

  const submitEditedVendorPayment = async () => {
    if (editInFlight.current) return;
    const amount = Number(vendorPaymentAmount || 0);
    if (amount <= 0) return notify('error', 'Enter a valid payment amount');
    const vendor = paymentVendor;
    const original = editingVendorPayment;
    editInFlight.current = true;
    try {
      setSavingVendor(true);
      await api.put(`/api/v1/credit/partners/${vendor.id}/payments/${original.paymentId}`, {
        amount,
        paymentMethod: vendorPaymentMethod,
        description: vendorPaymentNotes || null,
        paymentDate: businessTimeToUtc(vendorPaymentDate, timezone) || null,
        invoiceId: original.invoiceId || null,
        partnerType: 'VENDOR',
      });
      notify('success', 'Vendor payment updated — original voided and replacement recorded');
      setPaymentVendor(null);
      setVendorPaymentOrder(null);
      setVendorPaymentAmount('');
      setVendorPaymentNotes('');
      setVendorManualAllocations([]);
      await Promise.all([
        loadData({ silent: true }),
        loadVendorOrders({ id: vendor.id }, true),
        loadVendorPayments({ id: vendor.id }, true),
      ]);
    } catch (error) {
      notify('error', error.response?.data?.message || 'Vendor payment edit failed');
    } finally {
      editInFlight.current = false;
      setSavingVendor(false);
    }
  };

  const submitVendorPayment = async () => {
    if (!paymentVendor) return;
    if (editingVendorPayment) return submitEditedVendorPayment();
    const amount = Number(vendorPaymentAmount || 0);
    if (amount <= 0) return notify('error', 'Enter a valid payment amount');

    // For direct order settlement, validate amount does not exceed invoice amountDue
    if (vendorPaymentOrder) {
      const due = Math.max(0, Number(vendorPaymentOrder.amountDue ?? 0));
      if (due > 0 && amount > due + 0.01) {
        return notify('error', `Amount ${SYM}${amount} exceeds remaining due of ${SYM}${due.toFixed(currencyDecimals)}`);
      }
    }

    try {
      setSavingVendor(true);

      // Resolve invoiceId to link the credit payment to a specific vendor bill
      const invoiceId = vendorPaymentOrder?.invoiceId ?? null;

      // Call credit payment API — backend handles allocation & invoice amountDue reduction
      await api.post(`/api/v1/credit/partners/${paymentVendor.id}/payments`, {
        amount,
        paymentMethod: vendorPaymentMethod,
        description: vendorPaymentNotes || null,
        paymentDate: businessTimeToUtc(vendorPaymentDate, timezone) || null,
        invoiceId,
        partnerType: 'VENDOR',
      });

      notify('success', `Vendor payment of ${money(amount)} settled successfully!`);
      setPaymentVendor(null);
      setVendorPaymentOrder(null);
      setVendorPaymentAmount('');
      setVendorPaymentNotes('');
      setVendorManualAllocations([]);
      // Reload fresh data (vendor balance, orders, payments) in parallel, without the full-page spinner
      await Promise.all([
        loadData({ silent: true }),
        ...(expandedVendor?.id
          ? [
              loadVendorOrders({ id: expandedVendor.id }, true),
              loadVendorPayments({ id: expandedVendor.id }, true),
            ]
          : []),
      ]);
    } catch (error) {
      notify('error', error.response?.data?.message || 'Vendor settlement failed');
    } finally {
      setSavingVendor(false);
    }
  };

  const toggleVendorOrders = async (vendor) => {
    if (expandedVendor?.id === vendor.id) {
      setExpandedVendor(null);
      return;
    }
    setExpandedVendor(vendor);
    setActiveTab('orders');
    await Promise.all([
      loadVendorOrders(vendor, true),
      loadVendorPayments(vendor, true),
    ]);
  };

  // Document Viewer Handlers
  const handleViewOrder = (order) => setViewingDoc({ order, type: 'order' });
  const handleViewPayment = (pay) => setViewingDoc({ order: pay, type: 'payment' });

  return {
    mode,
    setMode,
    purchaseEnabled,
    config,
    timezone,
    SYM,
    money,
    loading,
    search,
    setSearch,
    activeTab,
    setActiveTab,
    viewingDoc,
    setViewingDoc,
    handleViewOrder,
    handleViewPayment,

    // Customer Exports
    customers: filteredCustomers,
    customerTotals,
    customerFormOpen,
    setCustomerFormOpen,
    editingCustomer,
    customerForm,
    setCustomerForm,
    savingCustomer,
    paymentCustomer,
    setPaymentCustomer,
    paymentInvoice,
    setPaymentInvoice,
    paymentAmount,
    setPaymentAmount,
    paymentMethod,
    setPaymentMethod,
    paymentDate,
    setPaymentDate,
    manualAllocations,
    setManualAllocations,
    expandedCustomer,
    ordersByCustomer,
    paymentsByCustomer,
    openCustomerForm,
    saveCustomer,
    toggleCustomerStatus,
    openCustomerPayment,
    editingPayment,
    openEditCustomerPayment: canEditPayments ? openEditCustomerPayment : undefined,
    submitCustomerPayment,
    toggleCustomerOrders,

    // Vendor Exports
    vendors: filteredVendors,
    vendorTotals,
    vendorFormOpen,
    setVendorFormOpen,
    editingVendor,
    vendorForm,
    setVendorForm,
    savingVendor,
    paymentVendor,
    setPaymentVendor,
    vendorPaymentOrder,
    setVendorPaymentOrder,
    vendorPaymentAmount,
    setVendorPaymentAmount,
    vendorPaymentMethod,
    setVendorPaymentMethod,
    vendorPaymentNotes,
    setVendorPaymentNotes,
    vendorPaymentDate,
    setVendorPaymentDate,
    vendorManualAllocations,
    setVendorManualAllocations,
    expandedVendor,
    ordersByVendor,
    paymentsByVendor,
    openVendorForm,
    saveVendor,
    toggleVendorStatus,
    openVendorPayment,
    editingVendorPayment,
    openEditVendorPayment: canEditPayments ? openEditVendorPayment : undefined,
    submitVendorPayment,
    toggleVendorOrders,
  };
}
