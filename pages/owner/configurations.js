// pages/owner/configurations.js — Enterprise POS Configuration Engine
// SUPER_ADMIN only | Responsive | Modern Segmented Tabs | Centered Layout

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useCurrencyDecimals } from '../../hooks/useCurrencyConfig';
import { useCurrencySymbol } from '../../hooks/useCurrencySymbol';
import { useAuth } from '../../context/AuthContext';
import DashboardLayout from '../../components/DashboardLayout';
import RoleGate from '../../components/RoleGate';
import NiceSelect from '../../components/NiceSelect';
import api from '../../utils/api';
import PrintPlatformSetup from '../../components/PrintPlatformSetup';
import { fileToBitmapGrid } from '../../utils/logoBitmap';
import PrintLivePreview from '../../components/PrintLivePreview';
import { invalidatePrintTemplateCache } from '../../utils/printTemplateSync';
import { boldDefaults, syncBoldToLocalStorage } from '../../utils/printBoldOptions';
import BoldTextPicker from '../../components/BoldTextPicker';
import { clearAllPosCache } from '../../components/PosSale/services/posIndexedDb';
import { setCachedConfig } from '../../utils/moduleVisibility';
import { isNonFoodType } from '../../utils/businessTerms';
import WhatsAppGatewayCard from '../../components/settings/WhatsAppGatewayCard';
import CashDrawerSettings from '../../components/settings/CashDrawerSettings';
import BarcodeScannerSettings from '../../components/settings/BarcodeScannerSettings';
import { validateTaxRateComponents } from '../../utils/taxSplit';
import { FaEye, FaEyeSlash, FaReceipt, FaPlus, FaTrashAlt, FaCheck, FaEdit, FaPercent, FaBarcode, FaTh, FaList, FaBolt, FaHistory, FaCashRegister, FaTable, FaBroom, FaSearch } from 'react-icons/fa';

// No unnecessary icon imports needed - clean iconless enterprise design
// ═════════════════════════════════════════════════════════════════════════════
// TABS
// ═════════════════════════════════════════════════════════════════════════════

const TABS = [
  { key: 'modules',  label: 'Configuration',    mobileLabel: 'Config' },
  { key: 'tax',      label: 'Tax Rules',        mobileLabel: 'Tax' },
  { key: 'roundoff', label: 'Round-off',        mobileLabel: 'Round-off' },
  { key: 'print',    label: 'Templates & Paper', mobileLabel: 'Templates' },
  { key: 'hardware', label: 'Hardware',         mobileLabel: 'Hardware' },
];

// ═════════════════════════════════════════════════════════════════════════════
// MODULES
// ═════════════════════════════════════════════════════════════════════════════

const MODULES = [
  { key: 'pm_online_payment',   title: 'Online Payment',    desc: 'Allow Razorpay on customer app',            color: '#ea580c' },
  { key: 'pm_menu_images',      title: 'Menu Images',       desc: 'Show product photos in menu',               color: '#f97316' },
  { key: 'pm_credit_ledger',    title: 'Credit Ledger',     desc: 'Manage customer tabs & credit',             color: '#f97316' },
  { key: 'pm_table_management', title: 'Table Management',  desc: 'Manage floor plan & tables',                color: '#f97316' },
  { key: 'pm_qr_ordering',      title: 'QR Ordering',       desc: 'QR codes for customer self-ordering',       color: '#f97316' },
  { key: 'pm_inventory',        title: 'Inventory',         desc: 'Stock tracking & management',               color: '#f97316' },
  { key: 'pm_purchase',         title: 'Purchase Orders',   desc: 'Vendor order & purchasing management',      color: '#f97316' },
  { key: 'pm_customers',        title: 'Customers',         desc: 'Customer directory & profiles',             color: '#f97316' },
  { key: 'pm_loyalty',          title: 'Loyalty',           desc: 'Points & rewards program',                  color: '#f97316' },
  { key: 'pm_discount',         title: 'Enable Discounts',  desc: 'Allow order and item discounts',            color: '#f97316' },
  { 
    key: 'pm_send_to_kitchen',  
    title: 'Send to Kitchen',   
    desc: 'Forward orders to kitchen display',         
    color: '#f97316',
    children: [
      { key: 'pm_item_ready', title: 'Item Ready Status', desc: 'Mark each item ready, show ready times on orders and the kitchen display, and keep Settle Payment off until every item is ready (off by default).' },
      { key: 'pm_takeaway_auto_kot', title: 'Auto-Print KOT on Takeaway Settlement', desc: 'When completing/settling a Takeaway order, automatically print Final Bill first, followed by KOT.' },
      { key: 'pm_takeaway_hide_kitchen', title: 'Hide Kitchen Mode for Takeaway POS', desc: 'Force Takeaway orders directly to Settle mode and hide the Kitchen mode toggle button.' },
      { key: 'pm_dinein_auto_kot', title: 'Auto-Print KOT on Dine-In Settlement', desc: 'When completing/settling a Dine-In order, automatically print Final Bill first, followed by KOT.' },
      { key: 'pm_dinein_hide_kitchen', title: 'Hide Kitchen Mode for Dine-In POS', desc: 'Force Dine-In orders directly to Settle mode and hide the Kitchen mode toggle button.' }
    ]
  },
  {
    key: 'pm_cash_drawer',
    title: 'Cash Drawer',
    desc: 'Open the printer-connected cash drawer on settle and from the POS',
    color: '#f97316',
    children: [
      { key: 'pm_cd_auto_sale', title: 'Auto-open on POS Sale Settlement', desc: 'Open the drawer when a direct sale is paid in cash or with a split payment that includes cash.' },
      { key: 'pm_cd_auto_order', title: 'Auto-open on Kitchen / Table Order Settlement', desc: 'Open the drawer when an existing kitchen or table order is settled in cash or with a cash split.' },
      { key: 'pm_cd_reason_required', title: 'Require Reason for Manual Open', desc: 'Users must pick a reason before a No Sale drawer open. Every open is logged in Cash Drawer History.' }
    ]
  },
  { key: 'pm_online_delivery',  title: 'Online Delivery',   desc: 'Enable delivery ordering',                  color: '#f97316' },
  { key: 'pm_offline_sync',     title: 'Offline Billing & Sync', desc: 'Enable offline POS billing & cloud syncing', color: '#f97316' },
  { key: 'pm_user_guide',       title: 'First-Time User Guide', desc: 'Show step-by-step guides on each screen for new users (off by default)', color: '#f97316' },
  { key: 'pm_bill_merge',       title: 'Merge Bill',        desc: 'Take one payment for several running orders; each keeps its own invoice (off by default)', color: '#f97316' },
  { key: 'pm_barcode_scanner',  title: 'Barcode Scanner',   desc: 'Scan product barcodes at POS & counter sale', color: '#f97316' },
  { key: 'pm_payroll',          title: 'Payroll & HR',      desc: 'Staff, time tracking, leave approvals, salary rules & payroll', color: '#f97316' },
  { key: 'pm_mcp',              title: 'Enable MCP',        desc: 'Ask CafeQR AI assistant and AI app connections (read-only reports)', color: '#f97316', superAdminOnly: true, comingSoon: true },
];

const MODULE_SUBSCRIPTIONS = {
  pm_send_to_kitchen: 'KOT',
  pm_inventory: 'INVENTORY',
  pm_purchase: 'INVENTORY',
  pm_credit_ledger: 'CREDIT_LEDGER',
  pm_customers: 'CRM',
  pm_loyalty: 'CRM',
  pm_barcode_scanner: 'BARCODE_SCANNER',
};

// ═════════════════════════════════════════════════════════════════════════════
// HELPERS & SYNC UTILS
// ═════════════════════════════════════════════════════════════════════════════

const DEFAULT_THERMAL_LAYOUT = {
  preset: '58MM',
  widthMm: 58,
  columns: 32,
  printableDots: 384,
  leftMargin: 0,
  rightMargin: 0,
  lineSpacing: 0,
  autoCut: true,
  soundAlert: false,
  feedLines: 3,
  showRestaurantName: true,
  showDailyBillNo: true,
  showCustomerDetails: true,
  showTableLabel: true,
  showFssai: true,
  leftMarginDots: 0,
  rightMarginDots: 0,
  guardCols: 0,
  safeCols: 0,
};

const DEFAULT_KOT_TEMPLATE = {
  ...DEFAULT_THERMAL_LAYOUT,
  showGstBreakdown: false,
  showInstructions: true,
  showCreatedBy: false,
  titleFontSize: 'DOUBLE',
  fontSize: 'NORMAL',
  totalFontSize: 'DOUBLE',
  header: '*** KOT ***',
  footer: '*** SEND TO KITCHEN ***',
  dailyBillNoFontSize: 'NORMAL',
  remarksFontSize: 'NORMAL',
  itemNotesFontSize: 'NORMAL',
  ...boldDefaults('kot'),
};

const DEFAULT_RECEIPT_TEMPLATE = {
  ...DEFAULT_THERMAL_LAYOUT,
  showGstBreakdown: true,
  showRemarks: true,
  showUpiQr: true,
  upiId: '',
  upiPayeeName: '',
  titleFontSize: 'DOUBLE',
  fontSize: 'NORMAL',
  totalFontSize: 'DOUBLE',
  header: '*** TAX INVOICE ***',
  footer: '* THANK YOU! VISIT AGAIN !! *',
  dailyBillNoFontSize: 'NORMAL',
  remarksFontSize: 'NORMAL',
  ...boldDefaults('receipt'),
};

const DEFAULT_THERMAL_TEMPLATE = {
  ...DEFAULT_THERMAL_LAYOUT,
  fontSize: DEFAULT_RECEIPT_TEMPLATE.fontSize,
  kotFontSize: DEFAULT_KOT_TEMPLATE.fontSize,
  titleFontSize: DEFAULT_RECEIPT_TEMPLATE.titleFontSize,
  kotTitleFontSize: DEFAULT_KOT_TEMPLATE.titleFontSize,
  showGstBreakdown: true,
  showInstructions: true,
  showRemarks: true,
  kotHeader: DEFAULT_KOT_TEMPLATE.header,
  kotFooter: DEFAULT_KOT_TEMPLATE.footer,
  receiptHeader: DEFAULT_RECEIPT_TEMPLATE.header,
  receiptFooter: DEFAULT_RECEIPT_TEMPLATE.footer,
  dailyBillNoFontSize: DEFAULT_RECEIPT_TEMPLATE.dailyBillNoFontSize,
  kotDailyBillNoFontSize: DEFAULT_KOT_TEMPLATE.dailyBillNoFontSize,
};

const DEFAULT_REGULAR_TEMPLATE = {
  paperPreset: 'A4',
  widthMm: 210,
  heightMm: 297,
  orientation: 'PORTRAIT',
  marginMm: 10,
  paperSource: '',
  scaling: 100,
  colorMode: 'GRAYSCALE',
  showLogo: true,
  showCustomer: true,
  showTax: true,
  showHsnSac: true,
  showUnits: true,
  showDiscounts: true,
  showPayment: true,
  showAmountInWords: true,
  showTerms: true,
  showFooter: true,
  showSignature: true,
  terms: '',
  footer: 'Thank you for your business.',
};

const FONT_SIZE_OPTIONS = [
  { value: 'NORMAL', label: 'Normal (1x)' },
  { value: 'ONE_HALF', label: 'Medium (1.5x)' },
  { value: 'DOUBLE_HEIGHT', label: 'Double Height (2H)' },
  { value: 'DOUBLE_WIDTH', label: 'Double Width (2W)' },
  { value: 'DOUBLE', label: 'Double (2x)' },
];

const THERMAL_PAPER_PRESETS = [
  { preset: '58MM', label: '2 inch / 58 mm', widthMm: 58, columns: 32, printableDots: 384 },
  { preset: '80MM', label: '3 inch / 80 mm', widthMm: 80, columns: 48, printableDots: 576 },
  { preset: '4IN', label: '4 inch', widthMm: 101.6, columns: 64, printableDots: 832 },
];

const REGULAR_PAPER_PRESETS = {
  A4: { widthMm: 210, heightMm: 297 },
  A5: { widthMm: 148, heightMm: 210 },
  LETTER: { widthMm: 215.9, heightMm: 279.4 },
  LEGAL: { widthMm: 215.9, heightMm: 355.6 },
  CUSTOM: {},
};

const stripPrintMeta = (settings) => {
  const { _meta, ...rest } = settings || {};
  return rest;
};

const mergeThermalTemplate = (template) => ({
  ...DEFAULT_THERMAL_TEMPLATE,
  ...(template || {}),
});

const mergeKotTemplate = (template) => {
  const source = template || {};
  return {
    ...DEFAULT_KOT_TEMPLATE,
    ...source,
    showInstructions: source.showInstructions !== false,
    showCreatedBy: source.showCreatedBy === true,
    titleFontSize: source.titleFontSize ?? source.kotTitleFontSize ?? DEFAULT_KOT_TEMPLATE.titleFontSize,
    fontSize: source.fontSize ?? source.kotFontSize ?? DEFAULT_KOT_TEMPLATE.fontSize,
    totalFontSize: source.totalFontSize ?? source.kotTotalFontSize ?? DEFAULT_KOT_TEMPLATE.totalFontSize,
    header: source.header ?? source.kotHeader ?? DEFAULT_KOT_TEMPLATE.header,
    footer: source.footer ?? source.kotFooter ?? DEFAULT_KOT_TEMPLATE.footer,
    dailyBillNoFontSize: source.dailyBillNoFontSize ?? source.kotDailyBillNoFontSize ?? DEFAULT_KOT_TEMPLATE.dailyBillNoFontSize,
  };
};

const mergeReceiptTemplate = (template) => {
  const source = template || {};
  return {
    ...DEFAULT_RECEIPT_TEMPLATE,
    ...source,
    showRemarks: source.showRemarks !== false,
    showUpiQr: source.showUpiQr !== false,
    upiId: source.upiId ?? '',
    upiPayeeName: source.upiPayeeName ?? '',
    titleFontSize: source.titleFontSize ?? DEFAULT_RECEIPT_TEMPLATE.titleFontSize,
    fontSize: source.fontSize ?? DEFAULT_RECEIPT_TEMPLATE.fontSize,
    totalFontSize: source.totalFontSize ?? DEFAULT_RECEIPT_TEMPLATE.totalFontSize,
    header: source.header ?? source.receiptHeader ?? DEFAULT_RECEIPT_TEMPLATE.header,
    footer: source.footer ?? source.receiptFooter ?? DEFAULT_RECEIPT_TEMPLATE.footer,
    dailyBillNoFontSize: source.dailyBillNoFontSize ?? DEFAULT_RECEIPT_TEMPLATE.dailyBillNoFontSize,
  };
};

const mergeRegularTemplate = (template) => ({
  ...DEFAULT_REGULAR_TEMPLATE,
  ...(template || {}),
});

const DEFAULT_LABEL_TEMPLATE = {
  widthMm: 50,
  heightMm: 25,
  barcodeFormat: 'AUTO',
  showName: true,
  showPrice: true,
  showMrp: true,
};

const mergeLabelTemplate = (template) => ({
  ...DEFAULT_LABEL_TEMPLATE,
  ...(template || {}),
});

const buildThermalCompatibilityTemplate = (kotInput, receiptInput) => {
  const kot = mergeKotTemplate(kotInput);
  const receipt = mergeReceiptTemplate(receiptInput);
  return {
    ...DEFAULT_THERMAL_TEMPLATE,
    ...receipt,
    soundAlert: receipt.soundAlert || false,
    fontSize: receipt.fontSize,
    titleFontSize: receipt.titleFontSize,
    totalFontSize: receipt.totalFontSize,
    showRestaurantName: receipt.showRestaurantName !== false,
    showDailyBillNo: receipt.showDailyBillNo !== false,
    showCustomerDetails: receipt.showCustomerDetails !== false,
    showTableLabel: receipt.showTableLabel !== false,
    showFssai: receipt.showFssai !== false,
    showGstBreakdown: receipt.showGstBreakdown !== false,
    showRemarks: receipt.showRemarks !== false,
    showInstructions: kot.showInstructions !== false,
    showCreatedBy: kot.showCreatedBy === true,
    kotFontSize: kot.fontSize,
    kotTitleFontSize: kot.titleFontSize,
    kotTotalFontSize: kot.totalFontSize,
    kotHeader: kot.header,
    kotFooter: kot.footer,
    receiptHeader: receipt.header,
    receiptFooter: receipt.footer,
    dailyBillNoFontSize: receipt.dailyBillNoFontSize,
    kotDailyBillNoFontSize: kot.dailyBillNoFontSize,
  };
};

const syncThermalTemplateToLocalStorage = (documentKey, template) => {
  const prefix = documentKey === 'KOT' ? 'PRINT_KOT_' : 'PRINT_RECEIPT_';
  localStorage.setItem(`${prefix}PAPER_MM`, String(template.widthMm || '58'));
  localStorage.setItem(`${prefix}WIDTH_COLS`, String(template.columns || 32));
  localStorage.setItem(`${prefix}PRINTABLE_DOTS`, String(template.printableDots || 384));
  localStorage.setItem(`${prefix}LEFT_MARGIN_DOTS`, String(template.leftMarginDots ?? 0));
  localStorage.setItem(`${prefix}RIGHT_MARGIN_DOTS`, String(template.rightMarginDots ?? 0));
  localStorage.setItem(`${prefix}GUARD_COLS`, String(template.guardCols ?? 0));
  localStorage.setItem(`${prefix}SAFE_COLS`, String(template.safeCols ?? 0));
  localStorage.setItem(`${prefix}FEED_LINES`, String(template.feedLines ?? 3));
  localStorage.setItem(`${prefix}AUTO_CUT`, template.autoCut !== false ? '1' : '0');
  localStorage.setItem(`${prefix}SOUND_ALERT`, template.soundAlert ? '1' : '0');
  localStorage.setItem(`${prefix}SHOW_RESTAURANT_NAME`, template.showRestaurantName !== false ? '1' : '0');
  localStorage.setItem(`${prefix}SHOW_DAILY_BILL_NO`, template.showDailyBillNo !== false ? '1' : '0');
  localStorage.setItem(`${prefix}SHOW_CUSTOMER_DETAILS`, template.showCustomerDetails !== false ? '1' : '0');
  localStorage.setItem(`${prefix}SHOW_TABLE_LABEL`, template.showTableLabel !== false ? '1' : '0');
  localStorage.setItem(`${prefix}SHOW_FSSAI`, template.showFssai !== false ? '1' : '0');
  localStorage.setItem(`${prefix}ITEM_NAME_OWN_LINE`, template.itemNameOwnLine === true ? '1' : '0');
  localStorage.setItem(`${prefix}SHOW_GST_BREAKDOWN`, template.showGstBreakdown !== false ? '1' : '0');
  if (documentKey === 'KOT') {
    localStorage.setItem(`${prefix}SHOW_INSTRUCTIONS`, template.showInstructions !== false ? '1' : '0');
    localStorage.setItem(`${prefix}SHOW_CREATED_BY`, template.showCreatedBy === true ? '1' : '0');
  } else {
    localStorage.setItem(`${prefix}SHOW_REMARKS`, template.showRemarks !== false ? '1' : '0');
    localStorage.setItem(`${prefix}SHOW_UPI_QR`, template.showUpiQr !== false ? '1' : '0');
  }
  localStorage.setItem(`${prefix}TITLE_FONT_SIZE`, template.titleFontSize || 'DOUBLE');
  localStorage.setItem(`${prefix}FONT_SIZE`, template.fontSize || 'NORMAL');
  localStorage.setItem(`${prefix}TOTAL_FONT_SIZE`, template.totalFontSize || 'DOUBLE');
  localStorage.setItem(`${prefix}DAILY_BILL_NO_FONT_SIZE`, template.dailyBillNoFontSize || 'NORMAL');
  localStorage.setItem(`${prefix}REMARKS_FONT_SIZE`, template.remarksFontSize || 'NORMAL');
  localStorage.setItem(`${prefix}ITEM_NOTES_FONT_SIZE`, template.itemNotesFontSize || 'NORMAL');
  syncBoldToLocalStorage(documentKey === 'KOT' ? 'kot' : 'receipt', template);
};

function syncPrintSettingsToLocalStorage(config) {
  if (typeof window === 'undefined' || !config) return;
  try {
    const kot = mergeKotTemplate(config.kotTemplate || config.thermalTemplate);
    const receipt = mergeReceiptTemplate(config.receiptTemplate || config.thermalTemplate);

    syncThermalTemplateToLocalStorage('KOT', kot);
    syncThermalTemplateToLocalStorage('RECEIPT', receipt);

    localStorage.setItem('PRINT_SHOW_RESTAURANT_NAME', receipt.showRestaurantName !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_DAILY_BILL_NO', receipt.showDailyBillNo !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_CUSTOMER_DETAILS', receipt.showCustomerDetails !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_TABLE_LABEL', receipt.showTableLabel !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_FSSAI', receipt.showFssai !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_GST_BREAKDOWN', receipt.showGstBreakdown !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_REMARKS', receipt.showRemarks !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_SHOW_UPI_QR', receipt.showUpiQr !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_KOT_SHOW_INSTRUCTIONS', kot.showInstructions !== false ? 'true' : 'false');
    localStorage.setItem('PRINT_KOT_SHOW_CREATED_BY', kot.showCreatedBy === true ? 'true' : 'false');

    localStorage.setItem('PRINT_TITLE_FONT_SIZE', receipt.titleFontSize || 'DOUBLE');
    localStorage.setItem('PRINT_FONT_SIZE', receipt.fontSize || 'NORMAL');
    localStorage.setItem('PRINT_TOTAL_FONT_SIZE', receipt.totalFontSize || 'DOUBLE');
    localStorage.setItem('PRINT_KOT_TITLE_FONT_SIZE', kot.titleFontSize || 'DOUBLE');
    localStorage.setItem('PRINT_KOT_TOTAL_FONT_SIZE', kot.totalFontSize || 'DOUBLE');

    localStorage.setItem('PRINT_DAILY_BILL_NO_FONT_SIZE', receipt.dailyBillNoFontSize || 'NORMAL');
    localStorage.setItem('PRINT_KOT_DAILY_BILL_NO_FONT_SIZE', kot.dailyBillNoFontSize || 'NORMAL');

    localStorage.setItem('PRINT_KOT_HEADER', kot.header ?? '*** KOT ***');
    localStorage.setItem('PRINT_KOT_FOOTER', kot.footer ?? '*** SEND TO KITCHEN ***');
    localStorage.setItem('PRINT_RECEIPT_HEADER', receipt.header ?? '*** TAX INVOICE ***');
    localStorage.setItem('PRINT_RECEIPT_FOOTER', receipt.footer ?? '* THANK YOU! VISIT AGAIN !! *');
    
    localStorage.setItem('PRINT_PAPER_MM', String(receipt.widthMm || '58'));
    localStorage.setItem('PRINT_WIDTH_COLS', String(receipt.columns || 32));
    localStorage.setItem('PRINT_LEFT_MARGIN_DOTS', String(receipt.leftMarginDots ?? 0));
    localStorage.setItem('PRINT_RIGHT_MARGIN_DOTS', String(receipt.rightMarginDots ?? 0));
    localStorage.setItem('PRINT_GUARD_COLS', String(receipt.guardCols ?? 0));
    localStorage.setItem('PRINT_SAFE_COLS', String(receipt.safeCols ?? 0));
    
    const disableEsc = Boolean(
      config.disable_esc_margins || 
      config.disableEscMargins || 
      config.receiptTemplate?.disableEscMargins || 
      config.thermalTemplate?.disableEscMargins
    );
    localStorage.setItem('DISABLE_ESC_MARGINS', disableEsc ? '1' : '0');
  } catch (err) {
    console.error('Failed to sync print settings to localStorage:', err);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// PAGE EXPORT
// ═════════════════════════════════════════════════════════════════════════════

export default function ConfigurationsPage() {
  return (
    <RoleGate allowedRoles={['ADMIN', 'SUPER_ADMIN', 'STAFF']}>
      <ConfigurationsContent />
    </RoleGate>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// CONTENT
// ═════════════════════════════════════════════════════════════════════════════

function ConfigurationsContent() {
  const currencyDecimals = useCurrencyDecimals();
  const currencySymbol = useCurrencySymbol();
  const { orgId, orgName, hasModule, updateSubscription, posType, userRole, canOpenCashDrawer } = useAuth();
  const isSuperAdmin = userRole === 'SUPER_ADMIN' || userRole === 'ROLE_SUPER_ADMIN';
  const isNonFood = isNonFoodType(posType);
  const hasBranchContext = Boolean(orgId && orgId !== '0');
  const configEndpoint = useMemo(
    () => (hasBranchContext ? `/api/v1/configurations/branch/${orgId}` : '/api/v1/configurations'),
    [hasBranchContext, orgId]
  );
  const [activeTab, setActiveTab] = useState('modules');
  const [configSearch, setConfigSearch] = useState('');
  const configQuery = configSearch.trim().toLowerCase();
  const matchesConfigQuery = (...parts) => !configQuery || parts.join(' ').toLowerCase().includes(configQuery);
  const moduleMatches = (m) => matchesConfigQuery(m.title, m.desc, ...(m.children || []).flatMap(c => [c.title, c.desc]));
  const salesMatches = matchesConfigQuery('sales pos terminal screen classic counter standard cache catalog v2 history category categories order sort sequence');
  const visibleModules = MODULES.filter(m => (!m.superAdminOnly || isSuperAdmin) && moduleMatches(m));
  const [loading, setLoading]     = useState(true);
  const [saving, setSaving]       = useState(false);
  const [message, setMessage]     = useState(null);
  const [msgType, setMsgType]     = useState('success');
  const [activeTooltip, setActiveTooltip] = useState(null);
  const [activeTemplateDoc, setActiveTemplateDoc] = useState('receipt');

  // UI State for Tax feature
  const [newRate, setNewRate]     = useState('');
  const [editingPartsId, setEditingPartsId] = useState(null);
  const [rateError, setRateError] = useState('');
  const [printConfigRaw, setPrintConfigRaw] = useState(null);

  // ─── State ─────────────────────────────────────────────────────────────────

  const [config, setConfig] = useState({
    pm_online_payment: false, razorpay_key_id: '', razorpay_key_secret: '', pm_menu_images: false, pm_credit_ledger: false,
    pm_table_management: false, pm_qr_ordering: false, pm_inventory: false,
    pm_purchase: true,
    non_stock_sales_policy: 'NONE',
    non_stock_transfer_policy: 'NONE',
    costing_method: 'AVERAGE_PO',
    pm_customers: false, pm_loyalty: false,
    pm_send_to_kitchen: false, pm_item_ready: false, pm_takeaway_auto_kot: false, pm_takeaway_hide_kitchen: false, pm_dinein_auto_kot: false, pm_dinein_hide_kitchen: false, pm_online_delivery: false, pm_offline_sync: false, pm_barcode_scanner: false, pm_user_guide: false, pm_bill_merge: false, pm_payroll: false, pm_mcp: false, pm_allow_multi_customer: false,
    pm_customer_age: false,
    pm_cash_drawer: false, pm_cd_auto_sale: true, pm_cd_auto_order: true, pm_cd_reason_required: true, cd_open_tenders: 'CASH',
    credit_allocation_mode: 'OLDEST_FIRST',
    pm_highlight_pos: true,
    category_sort_mode: 'NAME_ASC',
    
    tax_enabled: false,
    tax_label_global: 'Tax',
    tax_rates: [
      { id: 't1', name: 'Tax 5%', value: 5 },
      { id: 't2', name: 'Tax 12%', value: 12 },
      { id: 't3', name: 'Tax 18%', value: 18 }
    ],
    tax_default_id: 't1',
    tax_prices_include: false,
    tax_split_enabled: false,

    currency_symbol: '',
    currency_position: 'before',
    
    ro_enabled: false, ro_mode: 'automatic', ro_auto_factor: 1.0, ro_manual_limit: 10.0,
    bill_footer: '',
    default_billing_ui_mode: 'board',
    sales_version: 'v2',
    pos_v2_enabled: true,
    pm_pos_product_listing: true,
    pm_discount: true,
    print_logo_bitmap: null, print_logo_cols: null, print_logo_rows: null,
    
    // Hardware & paper (New)
    paper_mm: '58',
    print_cols: 32,
    left_dots: 0,
    right_dots: 0,
    auto_cut: false,
    sound_alert: false,
    print_win_list_url: 'http://127.0.0.1:3333/printers',
    print_win_post_url: 'http://127.0.0.1:3333/printRaw',

    // Print templates
    kotTemplate: DEFAULT_KOT_TEMPLATE,
    receiptTemplate: DEFAULT_RECEIPT_TEMPLATE,
    thermalTemplate: DEFAULT_THERMAL_TEMPLATE,
    regularTemplate: DEFAULT_REGULAR_TEMPLATE,
    labelTemplate: DEFAULT_LABEL_TEMPLATE,
  });

  const [taxName, setTaxName] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [logoSaving, setLogoSaving] = useState(false);
  const [logoMsg, setLogoMsg]       = useState('');
  const [cacheClearing, setCacheClearing] = useState(false);

  const handleLogoFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoSaving(true);
    setLogoMsg('');
    try {
      const { bitmap, cols, rows } = await fileToBitmapGrid(file);
      setConfig(prev => ({ ...prev, print_logo_bitmap: bitmap, print_logo_cols: cols, print_logo_rows: rows }));
      setLogoMsg('✓ Logo stored locally. Press Save to push to cloud.');
      setTimeout(() => setLogoMsg(''), 4000);
    } catch (err) {
      setLogoMsg('✗ ' + (err.message || String(err)));
    } finally {
      setLogoSaving(false);
      if (e.target) e.target.value = '';
    }
  };

  const clearLogo = (e) => {
    e.preventDefault(); e.stopPropagation();
    setConfig(prev => ({ ...prev, print_logo_bitmap: null, print_logo_cols: null, print_logo_rows: null }));
    setLogoMsg('✓ Logo removed. Press Save to confirm.');
    setTimeout(() => setLogoMsg(''), 4000);
  };

  // ─── Toast auto-dismiss ────────────────────────────────────────────────────
  useEffect(() => {
    if (message) { const t = setTimeout(() => setMessage(null), 5000); return () => clearTimeout(t); }
  }, [message]);

  // ─── Load ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      setLoading(true);
      setMessage(null);
      try {
        const printParams = {};
        if (orgId && orgId !== '0') {
          printParams.orgId = orgId;
        }

        const [resp, subResp, printResp] = await Promise.all([
          api.get(configEndpoint),
          api.get('/api/v1/subscription/status').catch(() => null),
          api.get('/api/v1/print-configurations/effective', { params: printParams }).catch(() => null)
        ]);

        if (subResp?.data?.success) {
          const subData = subResp.data.data || {};
          updateSubscription(subData.status, subData.expiryDate, subData.activeModules, subData.activeModulesDetailed);
        }

        if (resp.data?.success && resp.data?.data) {
          const d = resp.data.data;
          
          let parsedRates = [
            { id: 't1', name: 'Tax 5%', value: 5 },
            { id: 't2', name: 'Tax 12%', value: 12 },
            { id: 't3', name: 'Tax 18%', value: 18 }
          ];
          
          if (Array.isArray(d.taxRates) && d.taxRates.length > 0) {
            // Check if backend already sent objects or old flat numbers
            parsedRates = d.taxRates.map((r, i) => 
               typeof r === 'object' ? r : { id: `tr-${i}-${Date.now()}`, name: `${d.taxLabelGlobal || 'Tax'} ${r}%`, value: r }
            );
          }
          
          let kot = DEFAULT_KOT_TEMPLATE;
          let receipt = DEFAULT_RECEIPT_TEMPLATE;
          let thermal = DEFAULT_THERMAL_TEMPLATE;
          let regular = DEFAULT_REGULAR_TEMPLATE;
          let label = DEFAULT_LABEL_TEMPLATE;
          if (printResp?.data?.success && printResp?.data?.data) {
            const pc = stripPrintMeta(printResp.data.data);
            setPrintConfigRaw(pc);
            const legacyThermal = mergeThermalTemplate(pc.thermalTemplate);
            kot = mergeKotTemplate(pc.kotTemplate || legacyThermal);
            receipt = mergeReceiptTemplate(pc.receiptTemplate || legacyThermal);
            thermal = mergeThermalTemplate(pc.thermalTemplate || buildThermalCompatibilityTemplate(kot, receipt));
            if (pc.regularTemplate) {
              regular = mergeRegularTemplate(pc.regularTemplate);
            }
            if (pc.labelTemplate) {
              label = mergeLabelTemplate(pc.labelTemplate);
            }
          } else {
            setPrintConfigRaw(null);
          }

          setConfig({
            pm_online_payment: !!d.onlinePaymentEnabled,
            razorpay_key_id: d.razorpayKeyId || '',
            razorpay_key_secret: d.razorpayKeySecret || '',
            pm_menu_images: !!d.menuImagesEnabled,
            pm_credit_ledger: !!d.creditEnabled, pm_table_management: !!d.tableManagementEnabled,
            pm_qr_ordering: d.qrOrderingEnabled !== false, pm_inventory: !!d.inventoryEnabled,
            pm_purchase: d.purchaseEnabled !== false,
            non_stock_sales_policy: d.nonStockSalesPolicy || 'NONE',
            non_stock_transfer_policy: d.nonStockTransferPolicy || 'NONE',
            costing_method: d.costingMethod || 'AVERAGE_PO',
            pm_customers: !!d.customersEnabled,
            pm_loyalty: !!d.loyaltyEnabled, pm_send_to_kitchen: d.sendToKitchenEnabled !== false,
            pm_item_ready: d.kitchenItemReadyEnabled === true,
            pm_takeaway_auto_kot: !!d.takeawayAutoPrintKotOnSettle, pm_takeaway_hide_kitchen: !!d.takeawayHideKitchenMode,
            pm_dinein_auto_kot: !!d.dineInAutoPrintKotOnSettle, pm_dinein_hide_kitchen: !!d.dineInHideKitchenMode,
            pm_online_delivery: !!d.onlineDeliveryEnabled, pm_offline_sync: !!d.offlineSyncEnabled, pm_barcode_scanner: !!d.barcodeScannerEnabled, pm_user_guide: d.userGuideEnabled === true, pm_bill_merge: d.billMergeEnabled === true, pm_payroll: !!d.payrollEnabled, pm_mcp: false, // Enable MCP is not available yet: always off pm_allow_multi_customer: false,
            pm_customer_age: false,
            pm_cash_drawer: d.cashDrawerEnabled === true, pm_cd_auto_sale: d.cashDrawerAutoOpenOnSale !== false,
            pm_cd_auto_order: d.cashDrawerAutoOpenOnOrderSettle !== false, pm_cd_reason_required: d.cashDrawerManualReasonRequired !== false,
            cd_open_tenders: d.cashDrawerOpenTenders || 'CASH',
            pm_highlight_pos: d.highlightPosEnabled !== false,
            credit_allocation_mode: d.creditAllocationMode || 'OLDEST_FIRST',
            category_sort_mode: d.categorySortMode || 'NAME_ASC',
            
            tax_enabled: !!d.taxEnabled, 
            tax_label_global: d.taxLabelGlobal || 'Tax',
            tax_rates: parsedRates,
            tax_default_id: d.taxDefaultId || (parsedRates[0]?.id || null),
            tax_prices_include: !!d.pricesIncludeTax,
            tax_split_enabled: !!d.taxSplitEnabled,

            currency_symbol: d.currencySymbol || '',
            currency_position: d.currencyPosition || 'before',

            ro_enabled: !!d.roundOffEnabled, ro_mode: d.roundOffMode || 'automatic',
            ro_auto_factor: d.roundOffAutoFactor ?? 1.0, ro_manual_limit: d.roundOffManualLimit ?? 10.0,
            bill_footer: d.billFooter || '',
            default_billing_ui_mode: (d.defaultBillingUiMode || 'board').toLowerCase(),
            sales_version: (d.salesVersion || 'v2').toLowerCase(),
            pos_v2_enabled: (d.salesVersion || '').toLowerCase() !== 'v1',
            pm_pos_product_listing: d.posProductListingEnabled !== false,
            pm_discount: d.discountEnabled !== false,
            print_logo_bitmap: d.printLogoBitmap || null,
            print_logo_cols: d.printLogoCols || null,
            print_logo_rows: d.printLogoRows || null,
            disable_esc_margins: !!d.disableEscMargins,
            
            paper_mm: d.paperMm || '58',
            print_cols: d.printCols || 32,
            left_dots: d.printLeftMarginDots || 0,
            right_dots: d.printRightMarginDots || 0,
            auto_cut: !!d.printAutoCut,
            sound_alert: !!d.printSoundAlert,
            print_win_list_url: d.printWinListUrl || 'http://127.0.0.1:3333/printers',
            print_win_post_url: d.printWinPostUrl || 'http://127.0.0.1:3333/printRaw',

            upiId: d.upiId || '',
            upiPayeeName: d.upiPayeeName || '',
            upiQrOnBillEnabled: d.upiQrOnBillEnabled !== false,
            upiQrOnPosEnabled: d.upiQrOnPosEnabled !== false,

            kotTemplate: kot,
            receiptTemplate: {
              ...receipt,
              upiId: d.upiId || '',
              upiPayeeName: d.upiPayeeName || '',
              showUpiQr: receipt.showUpiQr !== false && d.upiQrOnBillEnabled !== false,
            },
            thermalTemplate: thermal,
            regularTemplate: regular,
            labelTemplate: label,
          });
        }
      } catch (err) {
        setMsgType('error');
        setMessage(err.response?.data?.message || err.message || 'Failed to load configuration');
      }
      finally { setLoading(false); }
    })();
  }, [configEndpoint, orgId]);

  const toggle = useCallback((f) => setConfig(p => ({ ...p, [f]: !p[f] })), []);
  const set = useCallback((f, v) => setConfig(p => ({ ...p, [f]: v })), []);
  const setTemplate = useCallback((kind, key, value) => {
    const base = kind === 'regularTemplate'
      ? DEFAULT_REGULAR_TEMPLATE
      : kind === 'kotTemplate'
        ? DEFAULT_KOT_TEMPLATE
        : kind === 'receiptTemplate'
          ? DEFAULT_RECEIPT_TEMPLATE
          : kind === 'labelTemplate'
            ? DEFAULT_LABEL_TEMPLATE
            : DEFAULT_THERMAL_TEMPLATE;
    setConfig((previous) => ({
      ...previous,
      [kind]: {
        ...base,
        ...(previous[kind] || {}),
        [key]: value,
      },
    }));
  }, []);
  const setTemplateValues = useCallback((kind, values) => {
    const base = kind === 'regularTemplate'
      ? DEFAULT_REGULAR_TEMPLATE
      : kind === 'kotTemplate'
        ? DEFAULT_KOT_TEMPLATE
        : kind === 'receiptTemplate'
          ? DEFAULT_RECEIPT_TEMPLATE
          : kind === 'labelTemplate'
            ? DEFAULT_LABEL_TEMPLATE
            : DEFAULT_THERMAL_TEMPLATE;
    setConfig((previous) => ({
      ...previous,
      [kind]: {
        ...base,
        ...(previous[kind] || {}),
        ...values,
      },
    }));
  }, []);

  // Tax Array Handlers
  const addTaxRate = () => {
    const val = parseFloat(newRate);
    if (isNaN(val) || val < 0) {
      setRateError('Enter a rate of 0% or more.');
      return;
    }
    // Bills look rules up by rate %, so two rules with the same % would be ambiguous.
    if (config.tax_rates.some(r => Math.abs(Number(r.value) - val) < 0.0001)) {
      setRateError(`A ${val}% rate already exists.`);
      return;
    }
    const newObj = {
      id: `tr-${Date.now()}`,
      name: taxName.trim() || `${config.tax_label_global} ${val}%`,
      value: val
    };
    setConfig(p => ({
      ...p,
      tax_rates: [...p.tax_rates, newObj],
      tax_default_id: p.tax_default_id || newObj.id
    }));
    setNewRate('');
    setTaxName('');
    setRateError('');
  };

  const mapRuleComponents = (rateId, fn) => {
    setConfig(p => ({
      ...p,
      tax_rates: p.tax_rates.map(r => r.id === rateId
        ? { ...r, components: fn(Array.isArray(r.components) ? r.components : [], r) }
        : r)
    }));
  };

  // Values stay as typed (strings) while editing; they are cleaned on Done and on save.
  const updateTaxComponent = (rateId, index, field, value) => {
    mapRuleComponents(rateId, (comps, rule) => comps.map((c, i) => {
      if (i !== index) return c;
      if (field === 'value') {
        if (value === '' || value === '.' || value === '0.') return { ...c, value };
        const num = Number(value);
        if (isNaN(num) || num < 0) return c;
        const ruleVal = Number(rule.value) || 0;
        const otherSum = comps.reduce((s, other, oi) => oi !== index ? s + (Number(other.value) || 0) : s, 0);
        const maxAllowed = Math.max(0, Math.round((ruleVal - otherSum) * 10000) / 10000);
        if (num > maxAllowed) {
          return { ...c, value: maxAllowed > 0 ? String(maxAllowed) : '' };
        }
        return { ...c, value };
      }
      return { ...c, [field]: value };
    }));
  };

  const addBlankTaxComponent = (rateId) => {
    mapRuleComponents(rateId, (comps, rule) => {
      const used = comps.reduce((s, c) => s + (Number(c.value) || 0), 0);
      const left = Math.round((Number(rule.value) - used) * 10000) / 10000;
      if (left <= 0.0001) return comps;
      return [...comps, { name: '', value: String(left) }];
    });
  };

  // A split needs at least two parts, so start with the rate divided equally in two.
  const openPartsEditor = (rule) => {
    const comps = Array.isArray(rule.components) ? rule.components : [];
    if (comps.length === 0) {
      const half = String(Math.round((Number(rule.value) / 2) * 10000) / 10000);
      mapRuleComponents(rule.id, () => [{ name: '', value: half }, { name: '', value: half }]);
    }
    setEditingPartsId(rule.id);
  };

  const cleanComponents = (comps) => comps
    .filter(c => String(c.name || '').trim() !== '' || (Number(c.value) || 0) > 0)
    .map(c => ({ ...c, name: String(c.name || '').trim(), value: Number(c.value) || 0 }));

  const closePartsEditor = (rateId) => {
    let canClose = true;
    mapRuleComponents(rateId, (comps, rule) => {
      const cleaned = cleanComponents(comps);
      const sum = cleaned.reduce((s, c) => s + (Number(c.value) || 0), 0);
      const ruleVal = Number(rule.value) || 0;
      if (cleaned.length > 0 && Math.abs(sum - ruleVal) > 0.0001) {
        canClose = false;
        return comps;
      }
      return cleaned;
    });
    if (canClose) {
      setEditingPartsId(null);
    }
  };

  const removeTaxComponent = (rateId, index) => {
    setConfig(p => ({
      ...p,
      tax_rates: p.tax_rates.map(r => r.id === rateId
        ? { ...r, components: (r.components || []).filter((_, i) => i !== index) }
        : r)
    }));
  };

  const removeTaxRate = (id) => {
    setConfig(p => {
      const remaining = p.tax_rates.filter(r => r.id !== id);
      return {
        ...p,
        tax_rates: remaining,
        tax_default_id: p.tax_default_id === id ? (remaining[0]?.id || null) : p.tax_default_id
      };
    });
  };




  // ─── Save ──────────────────────────────────────────────────────────────────
  const save = useCallback(async () => {
    if (config.tax_enabled) {
      const problems = validateTaxRateComponents(config.tax_rates);
      if (problems.length > 0) {
        setMsgType('error');
        setMessage(`Fix tax components before saving — ${problems.join('; ')}`);
        return;
      }
    }
    setSaving(true);
    setMessage(null);
    try {
      const payload = {
        onlinePaymentEnabled: config.pm_online_payment,
        razorpayKeyId: config.razorpay_key_id ? config.razorpay_key_id.trim() : null,
        razorpayKeySecret: config.razorpay_key_secret ? config.razorpay_key_secret.trim() : null,
        menuImagesEnabled: config.pm_menu_images,
        creditEnabled: hasModule('CREDIT_LEDGER', orgId) ? config.pm_credit_ledger : false, tableManagementEnabled: config.pm_table_management,
        creditAllocationMode: config.credit_allocation_mode || 'OLDEST_FIRST',
        categorySortMode: config.category_sort_mode || 'NAME_ASC',
        qrOrderingEnabled: config.pm_qr_ordering, inventoryEnabled: hasModule('INVENTORY', orgId) ? config.pm_inventory : false,
        purchaseEnabled: hasModule('INVENTORY', orgId) ? config.pm_purchase : false,
        nonStockSalesPolicy: (config.pm_inventory && hasModule('INVENTORY', orgId)) ? (config.non_stock_sales_policy || 'NONE') : 'NONE',
        nonStockTransferPolicy: (config.pm_inventory && hasModule('INVENTORY', orgId)) ? (config.non_stock_transfer_policy || 'NONE') : 'NONE',
        costingMethod: config.costing_method || 'AVERAGE_PO',
        productionEnabled: false, customersEnabled: hasModule('CRM', orgId) ? config.pm_customers : false,
        loyaltyEnabled: hasModule('CRM', orgId) ? config.pm_loyalty : false, sendToKitchenEnabled: hasModule('KOT', orgId) ? config.pm_send_to_kitchen : false,
        kitchenItemReadyEnabled: config.pm_item_ready,
        takeawayAutoPrintKotOnSettle: config.pm_takeaway_auto_kot, takeawayHideKitchenMode: config.pm_takeaway_hide_kitchen,
        dineInAutoPrintKotOnSettle: config.pm_dinein_auto_kot, dineInHideKitchenMode: config.pm_dinein_hide_kitchen,
        onlineDeliveryEnabled: config.pm_online_delivery, offlineSyncEnabled: config.pm_offline_sync, barcodeScannerEnabled: hasModule('BARCODE_SCANNER', orgId) ? config.pm_barcode_scanner : false, userGuideEnabled: config.pm_user_guide === true, billMergeEnabled: config.pm_bill_merge === true, payrollEnabled: config.pm_payroll, mcpEnabled: false, // Enable MCP is not available yet: always off allowMultipleCustomersPerOrder: false,
        customerAgeEnabled: false,
        cashDrawerEnabled: !!config.pm_cash_drawer, cashDrawerAutoOpenOnSale: config.pm_cd_auto_sale !== false,
        cashDrawerAutoOpenOnOrderSettle: config.pm_cd_auto_order !== false, cashDrawerManualReasonRequired: config.pm_cd_reason_required !== false,
        cashDrawerOpenTenders: config.cd_open_tenders || 'CASH',
        highlightPosEnabled: config.pm_highlight_pos !== false,

        taxEnabled: config.tax_enabled,
        taxLabelGlobal: config.tax_label_global,
        taxRates: config.tax_rates.map(r => ({ ...r, components: cleanComponents(Array.isArray(r.components) ? r.components : []) })),
        taxDefaultId: config.tax_default_id,
        pricesIncludeTax: config.tax_prices_include,
        taxSplitEnabled: config.tax_split_enabled,

        currencyPosition: config.currency_position,

        roundOffEnabled: config.ro_enabled, roundOffMode: config.ro_mode,
        roundOffAutoFactor: Number(config.ro_auto_factor), roundOffManualLimit: Number(config.ro_manual_limit),
        billFooter: config.bill_footer || '',
        defaultBillingUiMode: config.default_billing_ui_mode || 'board',
        salesVersion: config.sales_version || 'v2',
        posV2Enabled: config.sales_version === 'v2',
        posProductListingEnabled: config.pm_pos_product_listing !== false,
        discountEnabled: config.pm_discount,
        printLogoBitmap: config.print_logo_bitmap,
        printLogoCols: config.print_logo_cols,
        printLogoRows: config.print_logo_rows,
        disableEscMargins: config.disable_esc_margins,
        printSoundAlert: config.sound_alert,

        upiQrOnBillEnabled: config.receiptTemplate?.showUpiQr !== false,
        upiQrOnPosEnabled: config.upiQrOnPosEnabled !== false,
      };

      const existingPrintSettings = stripPrintMeta(printConfigRaw);
      const kotTemplate = mergeKotTemplate({
        ...(existingPrintSettings.kotTemplate || {}),
        ...(config.kotTemplate || {}),
      });
      const receiptTemplate = mergeReceiptTemplate({
        ...(existingPrintSettings.receiptTemplate || {}),
        ...(config.receiptTemplate || {}),
        showUpiQr: config.receiptTemplate?.showUpiQr !== false,
      });
      delete receiptTemplate.upiId;
      delete receiptTemplate.upiPayeeName;
      const printSettings = {
        ...existingPrintSettings,
        kotTemplate,
        receiptTemplate,
        thermalTemplate: buildThermalCompatibilityTemplate(kotTemplate, receiptTemplate),
        regularTemplate: mergeRegularTemplate({
          ...(existingPrintSettings.regularTemplate || {}),
          ...(config.regularTemplate || {}),
        }),
        labelTemplate: mergeLabelTemplate({
          ...(existingPrintSettings.labelTemplate || {}),
          ...(config.labelTemplate || {}),
        }),
      };

      const [generalResp, printResp] = await Promise.all([
        api.put(configEndpoint, payload),
        api.put('/api/v1/print-configurations', {
          scopeType: hasBranchContext ? 'ORGANIZATION' : 'CLIENT',
          scopeId: hasBranchContext ? orgId : null,
          orgId: hasBranchContext ? orgId : null,
          settings: printSettings,
        }),
      ]);

      if (!generalResp.data?.success) {
        throw new Error(generalResp.data?.message || 'Configuration save failed');
      }
      if (!printResp.data?.success) {
        throw new Error(printResp.data?.message || 'Print template save failed');
      }

      setPrintConfigRaw(stripPrintMeta(printResp.data?.data || printSettings));
      if (generalResp.data?.data) {
        setCachedConfig(generalResp.data.data);
      }
      if (typeof window !== 'undefined') {
        localStorage.removeItem('cafeqr_sales_config');
        Object.keys(localStorage)
          .filter((key) => key.startsWith('cafeqr_sales_config:'))
          .forEach((key) => localStorage.removeItem(key));
        window.dispatchEvent(new Event('cafeqr-config-updated'));
        invalidatePrintTemplateCache();
      }
      syncPrintSettingsToLocalStorage(config);
      setMsgType('success');
      setMessage(hasBranchContext
        ? `Configuration saved for ${orgName || 'selected branch'}`
        : 'Default configuration saved successfully');
    } catch (err) {
      setMsgType('error');
      setMessage(err.response?.data?.message || err.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [config, configEndpoint, hasBranchContext, orgId, orgName, printConfigRaw]);

  const kotTemplate = mergeKotTemplate(config.kotTemplate || config.thermalTemplate);
  const receiptTemplate = mergeReceiptTemplate(config.receiptTemplate || config.thermalTemplate);
  const regularTemplate = mergeRegularTemplate(config.regularTemplate);
  const labelTemplate = mergeLabelTemplate(config.labelTemplate || printConfigRaw?.labelTemplate);

  const renderThermalTemplateEditor = (kind, template, title, icon, copy) => {
    const visibilityOptions = [
      ['showRestaurantName', 'Restaurant name'],
      ['showDailyBillNo', 'Daily bill number'],
      ['showCustomerDetails', 'Customer details'],
      ['showTableLabel', 'Table / order type'],
      ['showFssai', 'FSSAI license'],
      ...(kind === 'kotTemplate' ? [['showInstructions', 'Instructions'], ['showCreatedBy', 'Created by (staff name)']] : []),
      ...(kind === 'receiptTemplate' ? [['showGstBreakdown', 'GST breakdown'], ['showRemarks', 'Remarks'], ['showUpiQr', 'UPI Payment QR Code']] : []),
    ];

    return (
      <div className="template-group">
        <div className="template-group-title">{icon} {title}</div>
        <span className="group-desc">{copy}</span>
        <div className="paper-preset-row">
          {[...THERMAL_PAPER_PRESETS, { preset: 'CUSTOM', label: 'Custom' }].map((preset) => (
            <button
              type="button"
              key={preset.preset}
              className={template.preset === preset.preset ? 'active' : ''}
              onClick={() => setTemplateValues(kind, {
                preset: preset.preset,
                ...(preset.widthMm ? {
                  widthMm: preset.widthMm,
                  columns: preset.columns,
                  printableDots: preset.printableDots,
                } : {}),
              })}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="template-grid-fields">
          <div className="input-group">
            <label className="group-lbl">Width (mm)</label>
            <input type="number" className="form-input" value={template.widthMm} onChange={(e) => setTemplate(kind, 'widthMm', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Columns</label>
            <input type="number" className="form-input" value={template.columns} onChange={(e) => setTemplate(kind, 'columns', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Printable dots</label>
            <input type="number" className="form-input" value={template.printableDots} onChange={(e) => setTemplate(kind, 'printableDots', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Feed lines</label>
            <input type="number" className="form-input" value={template.feedLines} onChange={(e) => setTemplate(kind, 'feedLines', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Left margin dots</label>
            <input type="number" min="0" max="100" className="form-input" value={template.leftMarginDots ?? 0} onChange={(e) => setTemplate(kind, 'leftMarginDots', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Right margin dots</label>
            <input type="number" min="0" max="100" className="form-input" value={template.rightMarginDots ?? 0} onChange={(e) => setTemplate(kind, 'rightMarginDots', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Guard columns</label>
            <input type="number" min="0" max="10" className="form-input" value={template.guardCols ?? 0} onChange={(e) => setTemplate(kind, 'guardCols', Number(e.target.value))} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Safe columns</label>
            <input type="number" min="0" max="10" className="form-input" value={template.safeCols ?? 0} onChange={(e) => setTemplate(kind, 'safeCols', Number(e.target.value))} />
          </div>
        </div>

        <button type="button" className={`template-toggle-row ${template.autoCut ? 'checked' : ''}`} onClick={() => setTemplate(kind, 'autoCut', !template.autoCut)}>
          <span>Auto-cut after print</span>
          <div className={`toggle-switch ${template.autoCut ? 'on' : ''}`}><div className="toggle-thumb" /></div>
        </button>

        {kind === 'receiptTemplate' && (
          <button
            type="button"
            className={`template-toggle-row ${template.itemNameOwnLine ? 'checked' : ''}`}
            aria-pressed={Boolean(template.itemNameOwnLine)}
            onClick={() => setTemplate(kind, 'itemNameOwnLine', !template.itemNameOwnLine)}
          >
            <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', gap: '2px' }}>
              <span style={{ fontWeight: '600' }}>Item name on its own line</span>
              <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '400' }}>
                Prints the item name first, with quantity, rate and total on the line below it.
              </span>
            </div>
            <div className={`toggle-switch ${template.itemNameOwnLine ? 'on' : ''}`}><div className="toggle-thumb" /></div>
          </button>
        )}

        <button type="button" className={`template-toggle-row ${template.soundAlert ? 'checked' : ''}`} onClick={() => setTemplate(kind, 'soundAlert', !template.soundAlert)}>
          <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', gap: '2px' }}>
            <span style={{ fontWeight: '600' }}>Sound alert (Buzzer) after print</span>
            <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '400' }}>
              Beeps printer internal speaker when print completes (TVS RP 3200 Lite, Rongta, Epson, etc.)
            </span>
          </div>
          <div className={`toggle-switch ${template.soundAlert ? 'on' : ''}`}><div className="toggle-thumb" /></div>
        </button>

        <button
          type="button"
          className={`template-toggle-row ${Boolean(config.disable_esc_margins || config.disableEscMargins) ? 'checked' : ''}`}
          style={{
            marginTop: '8px',
            background: Boolean(config.disable_esc_margins || config.disableEscMargins) ? '#fff7ed' : 'transparent',
            borderColor: Boolean(config.disable_esc_margins || config.disableEscMargins) ? '#ea580c' : '#e2e8f0',
            padding: '12px 14px'
          }}
          onClick={() => {
            const nextVal = !Boolean(config.disable_esc_margins || config.disableEscMargins);
            set('disable_esc_margins', nextVal);
            set('disableEscMargins', nextVal);
            if (typeof window !== 'undefined') {
              localStorage.setItem('DISABLE_ESC_MARGINS', nextVal ? '1' : '0');
            }
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', gap: '2px' }}>
            <span style={{ fontWeight: '700', fontSize: '13.5px', color: '#0f172a' }}>
              Disable GS L / GS W Margins (Scangle & Embedded Printer Compatibility)
            </span>
            <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '400' }}>
              Enable if receipts fail or print blank output on Scangle or built-in Android thermal printers.
            </span>
          </div>
          <div className={`toggle-switch ${config.disable_esc_margins ? 'on' : ''}`}>
            <div className="toggle-thumb" />
          </div>
        </button>

        <div className="template-checkbox-grid">
          {visibilityOptions.map(([key, label]) => {
            const isChecked = template[key] !== false;
            return (
              <button
                type="button"
                key={key}
                className={`template-check ${isChecked ? 'checked' : ''}`}
                onClick={() => setTemplate(kind, key, !isChecked)}
                aria-pressed={isChecked}
              >
                <span>{label}</span>
                <div className={`toggle-switch small ${isChecked ? 'on' : ''}`}>
                  <div className="toggle-thumb" />
                </div>
              </button>
            );
          })}
        </div>

        {(kind === 'kotTemplate' || kind === 'receiptTemplate') && (
          <BoldTextPicker
            kind={kind === 'kotTemplate' ? 'kot' : 'receipt'}
            template={template}
            onChange={(values) => setTemplateValues(kind, values)}
          />
        )}

        <div className="template-grid-fields">
          {[
            ['titleFontSize', 'Title font'],
            ['fontSize', 'Body font'],
            ['totalFontSize', 'Total font'],
            ['dailyBillNoFontSize', 'Daily bill no. font'],
            ['remarksFontSize', kind === 'kotTemplate' ? 'Instructions font' : 'Remarks font'],
            ...(kind === 'kotTemplate' ? [['itemNotesFontSize', 'Item notes font']] : []),
          ].map(([key, label]) => (
            <div key={key} className="input-group">
              <label className="group-lbl">{label}</label>
              <NiceSelect value={template[key]} onChange={(v) => setTemplate(kind, key, v)} options={FONT_SIZE_OPTIONS} />
            </div>
          ))}
        </div>

        <div className="template-grid-fields">
          <div className="input-group">
            <label className="group-lbl">Header</label>
            <input className="form-input" value={template.header || ''} onChange={(e) => setTemplate(kind, 'header', e.target.value)} placeholder={kind === 'kotTemplate' ? '*** KOT ***' : '*** TAX INVOICE ***'} />
          </div>
          <div className="input-group">
            <label className="group-lbl">Footer</label>
            <input className="form-input" value={template.footer || ''} onChange={(e) => setTemplate(kind, 'footer', e.target.value)} placeholder={kind === 'kotTemplate' ? '*** SEND TO KITCHEN ***' : '* THANK YOU! VISIT AGAIN !! *'} />
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <DashboardLayout title="System Configurations" showBack={false}>
         <div className="loading-state">
            <div className="loader-box">
               <div className="spinner"></div>
               <p>Loading Engine...</p>
            </div>
         </div>
         <style jsx>{`
            .loading-state { height: 60vh; display: flex; align-items: center; justify-content: center; font-family: 'Plus Jakarta Sans', sans-serif; }
            .loader-box { text-align: center; }
            .spinner { width: 40px; height: 40px; border: 4px solid #e2e8f0; border-top-color: #f97316; border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 16px; }
            @keyframes spin { to { transform: rotate(360deg); } }
            p { color: #64748b; font-weight: 600; font-size: 15px; }
         `}</style>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title="System Configurations" showBack={false}>
      <div className="config-container">
        
        {/* Segmented Control Tabs */}
        <div className="segmented-tabs">
          {TABS.map(tab => (
            <button
              key={tab.key}
              className={`segmented-tab ${activeTab === tab.key ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.key)}
            >
              <span className="tab-label desktop-only">{tab.label}</span>
              <span className="tab-label mobile-only">{tab.mobileLabel}</span>
            </button>
          ))}
        </div>

        {/* Content Area */}
        <div className="tab-content">
          
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* TAB: POWER MODULES                                                */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {activeTab === 'modules' && (
            <div className="fade-in">
              <div className="section-header">
                <h2>Configuration</h2>
                <p>Activate specific business features required for your workflow.</p>
              </div>

              <div className="config-search">
                <FaSearch size={13} />
                <input
                  type="search"
                  placeholder="Search settings..."
                  value={configSearch}
                  onChange={e => setConfigSearch(e.target.value)}
                />
              </div>

              
              <div className="dense-grid">
                {visibleModules.map(m => {
                  const requiredSub = MODULE_SUBSCRIPTIONS[m.key];
                  const isSubscribed = !requiredSub || hasModule(requiredSub, orgId);
                  const comingSoon = !!m.comingSoon;
                  const isToggleOn = !comingSoon && isSubscribed && config[m.key];
                  
                  return (
                    <div key={m.key} className={`module-wrapper ${isToggleOn ? 'is-active' : ''} ${!isSubscribed || comingSoon ? 'is-locked' : ''}`}>
                      <div className="menu-box" aria-disabled={comingSoon || undefined} onClick={() => {
                        if (comingSoon) {
                          setMsgType('info');
                          setMessage(`'${m.title}' is coming soon and cannot be turned on yet.`);
                          return;
                        }
                        if (!isSubscribed) {
                          setMsgType('error');
                          setMessage(`Subscription required to enable '${m.title}'. Please visit the billing center.`);
                          return;
                        }
                        toggle(m.key);
                      }}>
                        <div className="box-content">
                          <h3 style={{ display: 'inline-flex', alignItems: 'center' }}>
                            {m.key === 'pm_send_to_kitchen' && isNonFood ? 'Pay Later' : m.title}
                            <InfoTooltip
                              id={`tip-${m.key}`} 
                              text={m.desc} 
                              activeTooltip={activeTooltip} 
                              setActiveTooltip={setActiveTooltip} 
                            />
                          </h3>
                          <p>{m.desc}</p>
                        </div>
                        {comingSoon ? (
                          <div className="lock-badge">
                            COMING SOON
                          </div>
                        ) : isSubscribed ? (
                          <div className={`toggle-switch ${config[m.key] ? 'on' : ''}`}>
                            <div className="toggle-thumb"></div>
                          </div>
                        ) : (
                          <div className="lock-badge">
                            LOCKED
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {!visibleModules.length && !salesMatches && (
                <div className="config-search-empty">No settings match &ldquo;{configSearch}&rdquo;.</div>
              )}

              {/* ═══ SALES & POS SETTINGS ═══ */}
              {salesMatches && <div className="pos-simple">
                <div className="pos-simple-title">Sales &amp; POS</div>
                <div className="pos-simple-sub">Terminal version and billing screen.</div>

                <div className="pos-simple-row">
                  <div className="pos-simple-text">
                    <span className="pos-simple-label">Terminal</span>
                    <span className="pos-simple-desc">Classic is the standard terminal. POS V2 adds live sales history.</span>
                  </div>
                  <div className="pos-seg">
                    <button
                      type="button"
                      className={config.sales_version === 'v1' ? 'on' : ''}
                      onClick={() => { set('sales_version', 'v1'); set('pos_v2_enabled', false); }}
                    >
                      Classic
                    </button>
                    <button
                      type="button"
                      className={config.sales_version !== 'v1' ? 'on' : ''}
                      onClick={() => { set('sales_version', 'v2'); set('pos_v2_enabled', true); }}
                    >
                      POS V2 + History
                    </button>
                  </div>
                </div>

                <div className="pos-simple-row">
                  <div className="pos-simple-text">
                    <span className="pos-simple-label">Category order</span>
                    <span className="pos-simple-desc">How category tabs are ordered on the sales screen. Sequence No uses the number set on each category. Sold-based options use the last 30 days.</span>
                  </div>
                  <div className="small-select" style={{ minWidth: 200 }}>
                    <NiceSelect
                      value={config.category_sort_mode || 'NAME_ASC'}
                      onChange={(v) => set('category_sort_mode', v)}
                      maxHeight={380}
                      options={[
                        { value: 'SEQUENCE', label: 'Sequence No' },
                        { value: 'NAME_ASC', label: 'A to Z' },
                        { value: 'NAME_DESC', label: 'Z to A' },
                        { value: 'MOST_SOLD', label: 'Most sold' },
                        { value: 'LEAST_SOLD', label: 'Least sold' },
                        { value: 'HIGHEST_REVENUE', label: 'Highest revenue' },
                        { value: 'RECENTLY_SOLD', label: 'Recently sold' },
                        { value: 'MOST_PRODUCTS', label: 'Most products' }
                      ]}
                    />
                  </div>
                </div>

                <div className="pos-simple-row">
                  <div className="pos-simple-text">
                    <span className="pos-simple-label">Highlight POS in menu</span>
                    <span className="pos-simple-desc">Lists POS first and shows a blinking orange outline on the main menu and sidebar, so new users find it quickly.</span>
                  </div>
                  <div className="pos-seg">
                    <button
                      type="button"
                      className={config.pm_highlight_pos !== false ? 'on' : ''}
                      onClick={() => set('pm_highlight_pos', true)}
                    >
                      On
                    </button>
                    <button
                      type="button"
                      className={config.pm_highlight_pos === false ? 'on' : ''}
                      onClick={() => set('pm_highlight_pos', false)}
                    >
                      Off
                    </button>
                  </div>
                </div>

                {config.sales_version === 'v2' && (
                  <>
                    <div className="pos-simple-row">
                      <div className="pos-simple-text">
                        <span className="pos-simple-label">Screen</span>
                        <span className="pos-simple-desc">Standard shows the product catalog. Counter is for fast keyboard billing.</span>
                      </div>
                      <div className="pos-seg">
                        <button
                          type="button"
                          className={config.pm_pos_product_listing !== false ? 'on' : ''}
                          onClick={() => set('pm_pos_product_listing', true)}
                        >
                          Standard
                        </button>
                        <button
                          type="button"
                          className={config.pm_pos_product_listing === false ? 'on' : ''}
                          onClick={() => set('pm_pos_product_listing', false)}
                        >
                          Counter
                        </button>
                      </div>
                    </div>

                    <div className="pos-simple-foot">
                      <span>Local catalog cache</span>
                      <button
                        type="button"
                        className="pos-link-danger"
                        disabled={cacheClearing}
                        onClick={async (e) => {
                          e.preventDefault();
                          setCacheClearing(true);
                          try {
                            await clearAllPosCache();
                            setMsgType('success');
                            setMessage('Local POS cache wiped successfully. A fresh catalog will load on next POS visit.');
                          } catch (err) {
                            setMsgType('error');
                            setMessage('Failed to clear local cache: ' + (err.message || String(err)));
                          } finally {
                            setCacheClearing(false);
                          }
                        }}
                      >
                        {cacheClearing ? 'Clearing...' : 'Clear cache'}
                      </button>
                    </div>
                  </>
                )}
              </div>}

              {/* Sub-config panels rendered BELOW the grid — cards stay uniform height */}
              {visibleModules.map(m => {
                const requiredSub = MODULE_SUBSCRIPTIONS[m.key];
                const isSubscribed = !requiredSub || hasModule(requiredSub, orgId);
                if (!isSubscribed || !config[m.key]) return null;
                const hasChildren = m.children && m.children.length > 0;
                const isCreditLedger = m.key === 'pm_credit_ledger';
                const isOnlinePayment = m.key === 'pm_online_payment';
                const isInventory = m.key === 'pm_inventory';
                const isCustomers = m.key === 'pm_customers';
                if (!hasChildren && !isCreditLedger && !isOnlinePayment && !isInventory && !isCustomers) return null;
                if (isInventory && (!config.pm_inventory || !hasModule('INVENTORY', orgId))) return null;
                return (
                  <div key={`sub-${m.key}`} className="subconfig-strip" style={{ borderLeftColor: isCustomers ? '#25D366' : '#f97316' }}>
                    <div className="subconfig-strip-label" style={{ color: isCustomers ? '#16a34a' : '#ea580c' }}>
                      {m.title.toUpperCase()} OPTIONS
                    </div>
                    <div className="subconfig-strip-body">
                      {hasChildren && m.children.map(child => (
                        <div key={child.key} className="subconfig-row" onClick={e => { e.stopPropagation(); toggle(child.key); }}>
                          <div className="subconfig-row-text">
                            <strong>{child.title}</strong>
                            <span>{child.desc}</span>
                          </div>
                          <div className={`toggle-switch small ${config[child.key] ? 'on' : ''}`}>
                            <div className="toggle-thumb"></div>
                          </div>
                        </div>
                      ))}
                      {isOnlinePayment && (
                        <div className="subconfig-row" onClick={e => e.stopPropagation()} style={{ cursor: 'default', flexDirection: 'column', alignItems: 'stretch', gap: 14, padding: '18px 20px', width: '100%' }}>
                          <div className="razorpay-head">
                            <div className="subconfig-row-text">
                              <strong style={{ fontSize: 14, color: '#0f172a', fontWeight: 800 }}>Razorpay API Credentials (BYO Gateway)</strong>
                              <span style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Enter your Razorpay Key ID and Secret to receive online customer payments directly into your bank account.</span>
                            </div>
                            <a
                              href="https://dashboard.razorpay.com/app/keys"
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: 12, color: '#f97316', textDecoration: 'underline', fontWeight: 700 }}
                            >
                              Get Keys from Razorpay Dashboard →
                            </a>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 14, width: '100%' }}>
                            <div>
                              <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
                                Razorpay Key ID <span style={{ color: '#ef4444' }}>*</span>
                              </label>
                              <input
                                type="text"
                                placeholder="rzp_test_... or rzp_live_..."
                                value={config.razorpay_key_id || ''}
                                onChange={e => set('razorpay_key_id', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '10px 14px',
                                  borderRadius: 10,
                                  border: '1.5px solid #e2e8f0',
                                  fontSize: 13,
                                  outline: 'none',
                                  fontFamily: 'monospace',
                                  color: '#0f172a',
                                  backgroundColor: '#fafbfc'
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
                                Razorpay Key Secret <span style={{ color: '#ef4444' }}>*</span>
                              </label>
                              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%' }}>
                                <input
                                  type={showSecret ? 'text' : 'password'}
                                  placeholder={config.razorpay_key_secret ? '••••••••••••••••' : 'Enter Razorpay Key Secret'}
                                  value={config.razorpay_key_secret || ''}
                                  onChange={e => set('razorpay_key_secret', e.target.value)}
                                  style={{
                                    width: '100%',
                                    padding: '10px 42px 10px 14px',
                                    borderRadius: 10,
                                    border: '1.5px solid #e2e8f0',
                                    fontSize: 13,
                                    outline: 'none',
                                    fontFamily: 'monospace',
                                    color: '#0f172a',
                                    backgroundColor: '#fafbfc'
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowSecret(prev => !prev)}
                                  title={showSecret ? 'Hide Secret' : 'Show Secret'}
                                  aria-label={showSecret ? 'Hide Secret' : 'Show Secret'}
                                  style={{
                                    position: 'absolute',
                                    right: '8px',
                                    backgroundColor: '#fff7ed',
                                    border: '1px solid #ffedd5',
                                    borderRadius: 7,
                                    cursor: 'pointer',
                                    padding: '6px 8px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                  }}
                                >
                                  {showSecret ? <FaEyeSlash style={{ fontSize: 14, color: '#ea580c' }} /> : <FaEye style={{ fontSize: 14, color: '#f97316' }} />}
                                </button>
                              </div>
                            </div>
                          </div>
                          <div style={{ background: '#fff7ed', padding: '12px 16px', borderRadius: 10, border: '1px solid #ffedd5', fontSize: 12, color: '#c2410c', fontWeight: 600 }}>
                            Direct Settlement: Funds from customer UPI/Card payments will be settled directly into your linked bank account by Razorpay (T+1 days).
                          </div>
                        </div>
                      )}
                      {isCreditLedger && (
                        <div className="subconfig-row" onClick={e => e.stopPropagation()} style={{ cursor: 'default' }}>
                          <div className="subconfig-row-text">
                            <strong>Credit Allocation Mode</strong>
                            <span>Determine order priority when settlement occurs</span>
                          </div>
                          <div className="small-select subconfig-select">
                            <NiceSelect
                              value={config.credit_allocation_mode}
                              onChange={(v) => set('credit_allocation_mode', v)}
                              options={[
                                { value: 'OLDEST_FIRST', label: 'Oldest Bills First' },
                                { value: 'FIFO', label: 'First In First Out' }
                              ]}
                            />
                          </div>
                        </div>
                      )}
                      {isInventory && (
                        <>
                          <div className="subconfig-row" onClick={e => e.stopPropagation()} style={{ cursor: 'default' }}>
                            <div className="subconfig-row-text">
                              <strong>Allow Non-Stock Products in Sales</strong>
                              <span>Policy when selling items with zero or negative inventory in warehouse</span>
                            </div>
                            <div className="small-select subconfig-select">
                              <NiceSelect
                                value={config.non_stock_sales_policy || 'NONE'}
                                onChange={(v) => set('non_stock_sales_policy', v)}
                                options={[
                                  { value: 'NONE', label: 'None (Allow freely)' },
                                  { value: 'WARNING', label: 'Warning (Alert only)' },
                                  { value: 'BLOCK', label: 'Block (Prevent sale)' }
                                ]}
                              />
                            </div>
                          </div>
                          <div className="subconfig-row" onClick={e => e.stopPropagation()} style={{ cursor: 'default' }}>
                            <div className="subconfig-row-text">
                              <strong>Allow Non-Stock Products in Stock Transfer</strong>
                              <span>Policy when transferring items with zero or insufficient inventory in source warehouse</span>
                            </div>
                            <div className="small-select subconfig-select">
                              <NiceSelect
                                value={config.non_stock_transfer_policy || 'NONE'}
                                onChange={(v) => set('non_stock_transfer_policy', v)}
                                options={[
                                  { value: 'NONE', label: 'None (Allow freely)' },
                                  { value: 'WARNING', label: 'Warning (Alert only)' },
                                  { value: 'BLOCK', label: 'Block (Prevent transfer)' }
                                ]}
                              />
                            </div>
                          </div>
                          <div className="subconfig-row" onClick={e => e.stopPropagation()} style={{ cursor: 'default' }}>
                            <div className="subconfig-row-text">
                              <strong>Costing Method</strong>
                              <span>How stock cost and cost of goods sold are calculated from purchases</span>
                            </div>
                            <div className="small-select subconfig-select">
                              <NiceSelect
                                value={config.costing_method || 'AVERAGE_PO'}
                                onChange={(v) => set('costing_method', v)}
                                options={[
                                  { value: 'AVERAGE_PO', label: 'Weighted Average (on purchase)' },
                                  { value: 'LAST_PO', label: 'Last Purchase Price' },
                                  { value: 'STANDARD', label: 'Standard (manual cost)' }
                                ]}
                              />
                            </div>
                          </div>
                        </>
                      )}
                      {isCustomers && (
                        <div style={{ width: '100%', marginTop: 8 }} onClick={e => e.stopPropagation()}>
                          <WhatsAppGatewayCard orgId={orgId} orgName={orgName} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'tax' && (() => {
            const label = (config.tax_label_global || '').trim() || 'Tax';
            const Label = label.charAt(0).toUpperCase() + label.slice(1);
            const rules = config.tax_rates || [];
            const defaultRule = rules.find(r => r.id === config.tax_default_id) || null;
            const rateVal = Number(defaultRule?.value) || 0;
            const comps = (defaultRule && Array.isArray(defaultRule.components)) ? defaultRule.components.filter(c => c && c.name) : [];
            const isInc = !!config.tax_prices_include;
            const showSplit = !!config.tax_split_enabled && comps.length > 0;

            const sym = config.currency_symbol || currencySymbol;
            const pos = config.currency_position;
            const money = (v) => {
              const s = (Number(v) || 0).toFixed(currencyDecimals);
              return pos === 'before' ? `${sym}${s}` : `${s}${sym}`;
            };

            const menuPrice = 100;
            const taxAmt = isInc ? menuPrice - (menuPrice / (1 + rateVal / 100)) : menuPrice * (rateVal / 100);
            const netPrice = isInc ? menuPrice - taxAmt : menuPrice;
            const total = isInc ? menuPrice : menuPrice + taxAmt;
            const compAmt = (c) => rateVal > 0 ? taxAmt * ((Number(c.value) || 0) / rateVal) : 0;

            return (
            <div className="fade-in tax-screen-container">
              <div className="tax-grid">

                <div className="tax-main-col">
                  <div className="form-card">
                      {/* Master switch */}
                      <div className="form-row toggle-row banner-row" onClick={() => toggle('tax_enabled')}>
                        <div className="row-icon"><FaReceipt /></div>
                        <div className="row-info">
                           <label>Charge {label} on bills</label>
                           <span>{config.tax_enabled ? `${Label} is calculated automatically on every bill.` : `Turn on to add ${label} to bills automatically.`}</span>
                        </div>
                        <div className={`toggle-switch ${config.tax_enabled ? 'on' : ''}`}>
                            <div className="toggle-thumb"></div>
                        </div>
                      </div>

                      {config.tax_enabled && (
                        <div className="tax-steps animate-slide-down">

                          {/* Step 1: tax name */}
                          <div className="tax-step">
                            <div className="tax-step-num">1</div>
                            <div className="tax-step-body">
                              <div className="tax-step-title">What do you call this tax?</div>
                              <div className="tax-step-hint">This name is printed on bills and reports.</div>
                              <div className="tax-name-row">
                                <input
                                  value={config.tax_label_global}
                                  onChange={e => set('tax_label_global', e.target.value)}
                                  className="form-input"
                                  placeholder="e.g. GST, VAT"
                                  style={{ maxWidth: 180 }}
                                />
                                {['GST', 'VAT', 'Tax'].map(n => (
                                  <button
                                    key={n}
                                    type="button"
                                    className={`tax-chip ${config.tax_label_global === n ? 'active' : ''}`}
                                    onClick={() => set('tax_label_global', n)}
                                  >{n}</button>
                                ))}
                              </div>
                            </div>
                          </div>

                          {/* Step 2: default rate */}
                          <div className="tax-step">
                            <div className="tax-step-num">2</div>
                            <div className="tax-step-body">
                              <div className="tax-step-title">Your {label} rates</div>
                              <div className="tax-step-hint">Select the default rate, used for any item that doesn&apos;t have its own rate.</div>

                              <div className="rate-list" role="radiogroup">
                                {rules.length === 0 && (
                                  <div className="rate-empty">No rates yet. Add your first rate below.</div>
                                )}
                                {rules.map(r => {
                                  const isDefault = config.tax_default_id === r.id;
                                  const parts = Array.isArray(r.components) ? r.components : [];
                                  const partSum = parts.reduce((s, c) => s + (Number(c.value) || 0), 0);
                                  const remaining = Math.round((Number(r.value) - partSum) * 10000) / 10000;
                                  const namesOk = parts.every(c => String(c.name || '').trim() && Number(c.value) > 0);
                                  const partsOk = parts.length === 0 || (Math.abs(remaining) < 0.0001 && namesOk);
                                  const editing = editingPartsId === r.id;
                                  return (
                                    <div key={r.id} className={`rate-item ${isDefault ? 'is-default' : ''}`}>
                                      <div className="rate-main">
                                        <button
                                          type="button"
                                          role="radio"
                                          aria-checked={isDefault}
                                          className="rate-pick"
                                          onClick={() => set('tax_default_id', r.id)}
                                          title={isDefault ? 'Default rate' : 'Make this the default rate'}
                                        >
                                          <span className="tax-choice-dot" />
                                          <span className="rate-pct">{r.value}%</span>
                                          <span className="rate-name">{(r.name || '').replace(/GST|Tax/gi, label)}</span>
                                          {isDefault && <span className="rate-default">Default</span>}
                                        </button>
                                        <button
                                          type="button"
                                          className="rate-icon-btn danger"
                                          aria-label={`Remove ${r.name || `${r.value}%`}`}
                                          title="Remove rate"
                                          onClick={() => removeTaxRate(r.id)}
                                        ><FaTrashAlt /></button>
                                      </div>

                                      {config.tax_split_enabled && !editing && (
                                        <div className="rate-parts">
                                          {parts.length > 0 ? (
                                            <div className="rate-parts-line">
                                              <span className="rate-parts-lbl">Prints as</span>
                                              {parts.map((c, ci) => (
                                                <span key={ci} className="part-chip">{c.name || '—'} {Number(c.value) || 0}%</span>
                                              ))}
                                            </div>
                                          ) : (
                                            <span className="rate-parts-lbl">Prints as one line</span>
                                          )}
                                          <button type="button" className="tax-link" onClick={() => openPartsEditor(r)}>
                                            {parts.length ? 'Edit parts' : 'Split into parts'}
                                          </button>
                                          {!partsOk && (
                                            <span className="part-status bad">Needs fixing</span>
                                          )}
                                        </div>
                                      )}

                                      {config.tax_split_enabled && editing && (
                                        <div className="parts-editor">
                                          <div className="parts-head">
                                            <span>Part name</span>
                                            <span>Rate</span>
                                            <span />
                                          </div>
                                          {parts.map((c, ci) => (
                                            <div className="parts-row" key={ci}>
                                              <input
                                                className="form-input"
                                                placeholder={`Part ${ci + 1} name`}
                                                value={c.name}
                                                autoFocus={ci === 0 && !c.name}
                                                onChange={e => updateTaxComponent(r.id, ci, 'name', e.target.value)}
                                              />
                                              <div className="pct-input">
                                                <input
                                                  className="form-input"
                                                  type="number"
                                                  min="0"
                                                  max={Math.max(0, Math.round(((Number(r.value) || 0) - parts.reduce((s, other, oi) => oi !== ci ? s + (Number(other.value) || 0) : s, 0)) * 10000) / 10000)} step="any"
                                                  placeholder="0"
                                                  value={c.value}
                                                  onChange={e => updateTaxComponent(r.id, ci, 'value', e.target.value)}
                                                />
                                                <span>%</span>
                                              </div>
                                              <button
                                                type="button"
                                                className="rate-icon-btn danger"
                                                aria-label={`Remove part ${ci + 1}`}
                                                title="Remove part"
                                                onClick={() => removeTaxComponent(r.id, ci)}
                                              ><FaTrashAlt /></button>
                                            </div>
                                          ))}
                                          <div className="parts-foot">
                                            <button
                                              type="button"
                                              className="tax-link"
                                              disabled={remaining <= 0.0001}
                                              onClick={() => addBlankTaxComponent(r.id)}
                                              style={remaining <= 0.0001 ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                                              title={remaining <= 0.0001 ? `No rate left to split (rule is ${r.value}%)` : 'Add another part'}
                                            >
                                              <FaPlus style={{ fontSize: 10, marginRight: 4 }} />Add part
                                            </button>
                                            {parts.length > 0 && (
                                              <button
                                                type="button"
                                                className="tax-link danger"
                                                style={{ marginLeft: 8 }}
                                                onClick={() => mapRuleComponents(r.id, () => [])}
                                              >
                                                Clear parts
                                              </button>
                                            )}
                                            <span className={`part-status ${partsOk && parts.length ? 'ok' : 'bad'}`}>
                                              {parts.length === 0
                                                ? 'No parts — prints as one line'
                                                : partsOk
                                                  ? <><FaCheck style={{ fontSize: 10 }} /> Total {Number(partSum.toFixed(4))}% matches {r.value}%</>
                                                  : remaining > 0.0001
                                                    ? `Total ${Number(partSum.toFixed(4))}% — ${remaining}% left to assign`
                                                    : remaining < -0.0001
                                                      ? `Total ${Number(partSum.toFixed(4))}% is more than ${r.value}%`
                                                      : 'Give every part a name and a rate above 0%'}
                                            </span>
                                            <button
                                              type="button"
                                              className="btn-secondary parts-done"
                                              disabled={!partsOk}
                                              title={!partsOk ? (remaining < -0.0001 ? `Total exceeds ${r.value}%` : `Total must match ${r.value}%`) : ''}
                                              style={!partsOk ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                                              onClick={() => closePartsEditor(r.id)}
                                            >
                                              Done
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}

                                <div className="rate-add">
                                  <div className="pct-input">
                                    <input
                                      className="form-input"
                                      type="number"
                                      min="0"
                                      placeholder="Rate"
                                      value={newRate}
                                      onChange={e => { setNewRate(e.target.value); setRateError(''); }}
                                      onKeyDown={e => { if (e.key === 'Enter') addTaxRate(); }}
                                    />
                                    <span>%</span>
                                  </div>
                                  <input
                                    className="form-input"
                                    placeholder={newRate ? `${label} ${newRate}%` : 'Name (optional)'}
                                    value={taxName}
                                    onChange={e => setTaxName(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') addTaxRate(); }}
                                  />
                                  <button type="button" className="btn-secondary" onClick={addTaxRate}>
                                    <FaPlus style={{ fontSize: 11 }} /> Add rate
                                  </button>
                                </div>
                                {rateError && <div className="part-warn" style={{ margin: '0 14px 12px' }}>{rateError}</div>}
                              </div>

                              <div className="tax-split-row" onClick={() => toggle('tax_split_enabled')}>
                                <div>
                                  <div className="tax-split-title">Show {label} as separate parts on bills</div>
                                  <div className="tax-step-hint" style={{ margin: 0 }}>
                                    For example CGST + SGST instead of one {label} line. Set the parts on each rate above.
                                  </div>
                                </div>
                                <div className={`toggle-switch small ${config.tax_split_enabled ? 'on' : ''}`}>
                                  <div className="toggle-thumb"></div>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Step 3: inclusive / exclusive */}
                          <div className="tax-step last">
                            <div className="tax-step-num">3</div>
                            <div className="tax-step-body">
                              <div className="tax-step-title">Do your menu prices already include {label}?</div>
                              <div className="tax-step-hint">Example uses a {money(menuPrice)} item at {rateVal}%.</div>
                              <div className="tax-choice-grid" role="radiogroup">
                                <button
                                  type="button"
                                  role="radio"
                                  aria-checked={!isInc}
                                  className={`tax-choice ${!isInc ? 'active' : ''}`}
                                  onClick={() => set('tax_prices_include', false)}
                                >
                                  <span className="tax-choice-dot" />
                                  <span className="tax-choice-title">No, add {label} on top</span>
                                  <span className="tax-choice-desc">
                                    Customer pays <b>{money(menuPrice + menuPrice * rateVal / 100)}</b>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  role="radio"
                                  aria-checked={isInc}
                                  className={`tax-choice ${isInc ? 'active' : ''}`}
                                  onClick={() => set('tax_prices_include', true)}
                                >
                                  <span className="tax-choice-dot" />
                                  <span className="tax-choice-title">Yes, prices include {label}</span>
                                  <span className="tax-choice-desc">
                                    Customer pays <b>{money(menuPrice)}</b> ({money(menuPrice - menuPrice / (1 + rateVal / 100))} is {label})
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                  </div>
                </div>

                {/* Bill preview */}
                {config.tax_enabled && (
                  <div className="tax-side-col">
                    <div className="simulator-card">
                      <div className="sim-title">Bill preview</div>
                      <p className="sim-desc">How a {money(menuPrice)} menu item will appear on the bill.</p>

                      <div className="sim-receipt">
                        <div className="sim-row">
                          <span>Item price{isInc ? ` (before ${label})` : ''}</span>
                          <strong>{money(netPrice)}</strong>
                        </div>
                        {showSplit ? comps.map((c, i) => (
                          <div className="sim-row" key={`${c.name}-${i}`}>
                            <span>{c.name} ({c.value}%)</span>
                            <strong>{money(compAmt(c))}</strong>
                          </div>
                        )) : (
                          <div className="sim-row">
                            <span>{label} ({rateVal}%)</span>
                            <strong>{money(taxAmt)}</strong>
                          </div>
                        )}
                        <div className="sim-divider" />
                        <div className="sim-row total">
                          <span>Customer pays</span>
                          <strong>{money(total)}</strong>
                        </div>
                      </div>

                      <div className="sim-foot">
                        {isInc
                          ? `${Label} is taken out of the menu price — the customer pays exactly what's on the menu.`
                          : `${Label} is added on top of the menu price.`}
                      </div>
                    </div>
                  </div>
                )}

              </div>
            </div>
            );
          })()}

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* TAB: ROUND-OFF                                                    */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {activeTab === 'roundoff' && (
            <div className="fade-in">
              <div className="section-header">
                <h2>Round-off Engine</h2>
                <p>Configure automatic or manual bill rounding behavior.</p>
              </div>

              <div className="form-card">
                  <div className="form-row toggle-row banner-row" onClick={() => toggle('ro_enabled')}>
                    <div className="row-info">
                       <label style={{ display: 'inline-flex', alignItems: 'center' }}>
                         Enable Round-off
                         <InfoTooltip id="tip_ro_enabled" text="Activate rounding adjustments to avoid decimal values in cash or digital bills." activeTooltip={activeTooltip} setActiveTooltip={setActiveTooltip} />
                       </label>
                       <span>Allow rounding adjustments on the final billing amount</span>
                    </div>
                    <div className={`toggle-switch ${config.ro_enabled ? 'on' : ''}`}>
                        <div className="toggle-thumb"></div>
                    </div>
                  </div>

                  {config.ro_enabled && (
                    <div className="nested-forms animate-slide-down">
                      <div className="input-group">
                        <label className="group-lbl" style={{ display: 'inline-flex', alignItems: 'center' }}>
                          Mode of Operation
                          <InfoTooltip id="tip_ro_mode" text="Automatic: System auto-rounds final bill based on factor. Manual: Cashier decides whether to apply rounding up to limit." activeTooltip={activeTooltip} setActiveTooltip={setActiveTooltip} />
                        </label>
                        <div style={{ maxWidth: '300px' }}>
                          <NiceSelect 
                             value={config.ro_mode} 
                             onChange={(v) => set('ro_mode', v)}
                             options={[
                               { value: 'automatic', label: 'Automatic (Always Run)' }, 
                               { value: 'manual', label: 'Manual (Cashier Discretion)' }
                             ]} 
                          />
                        </div>
                      </div>

                      {config.ro_mode === 'automatic' ? (
                        <div className="input-group">
                          <label className="group-lbl" style={{ display: 'inline-flex', alignItems: 'center' }}>
                            Auto Rounding Factor
                            <InfoTooltip id="tip_ro_auto_factor" text={`The precision factor to round the bill total to. E.g. 1.00 rounds ${currencySymbol}15.40 to ${currencySymbol}15.00.`}activeTooltip={activeTooltip} setActiveTooltip={setActiveTooltip} />
                          </label>
                          <span className="group-desc">The multiple to round towards (e.g. 1.00 rounds {currencySymbol}150.40 to {currencySymbol}150.00)</span>
                          <div className="add-input-wrap" style={{ maxWidth: '200px' }}>
                            <span className="input-prefix">{currencySymbol}</span>
                            <input 
                              type="number" step="0.01" 
                              value={config.ro_auto_factor} 
                              onChange={(e) => set('ro_auto_factor', e.target.value)} 
                              placeholder="1.00"
                              className="form-input"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="input-group">
                          <label className="group-lbl" style={{ display: 'inline-flex', alignItems: 'center' }}>
                            Maximum Manual Limit
                            <InfoTooltip id="tip_ro_manual_limit" text="The maximum amount a cashier is allowed to manually discount/round-off on a bill." activeTooltip={activeTooltip} setActiveTooltip={setActiveTooltip} />
                          </label>
                          <span className="group-desc">The maximum allowed absolute Round-off value a cashier can apply</span>
                          <div className="add-input-wrap" style={{ maxWidth: '200px' }}>
                            <span className="input-prefix">{currencySymbol}</span>
                            <input 
                              type="number" step="0.01" 
                              value={config.ro_manual_limit} 
                              onChange={(e) => set('ro_manual_limit', e.target.value)} 
                              placeholder="10.00"
                              className="form-input"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
              </div>
            </div>
          )}



          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* TAB: PRINT & RECEIPT CUSTOMIZATION ENGINE                        */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {activeTab === 'print' && (
             <div className="fade-in">
               <div className="section-header">
                <h2>Templates & Paper</h2>
                <p>Configure thermal receipts, KOTs, and regular tax invoices in one place.</p>
              </div>

              <div className="template-configuration-section form-card full-width">
                <div className="template-section-heading">
                  <div className="pt-section-title">
                    Print Template Configuration
                  </div>
                  <span className="group-desc">Thermal receipts, KOTs, regular invoices, and receipt logo settings are saved together.</span>
                </div>

                <div className="print-editor-layout template-layout">
                  <div className="print-editor-controls">
                    <div className="template-doc-selector">
                      {[
                        ['receipt', 'Final Bill Receipt'],
                        ['kot', 'KOT'],
                        ['label', 'Barcode Sticker Label'],
                        ['regular', 'Regular A4 Invoice'],
                      ].map(([key, label]) => (
                        <button
                          type="button"
                          key={key}
                          className={activeTemplateDoc === key ? 'active' : ''}
                          onClick={() => setActiveTemplateDoc(key)}
                        >
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>

                    {activeTemplateDoc === 'receipt' && renderThermalTemplateEditor(
                      'receiptTemplate',
                      receiptTemplate,
                      'Final bill receipt',
                      null,
                      'Thermal customer bill layout, content, and paper settings.'
                    )}

                    {activeTemplateDoc === 'kot' && renderThermalTemplateEditor(
                      'kotTemplate',
                      kotTemplate,
                      'Kitchen order ticket',
                      null,
                      'Thermal kitchen ticket layout, content, and paper settings.'
                    )}

                    {activeTemplateDoc === 'label' && (
                      <div className="template-group">
                        <div className="template-group-title">
                          <FaBarcode style={{ color: '#ea580c', marginRight: '6px' }} /> Barcode Sticker Label Template
                        </div>
                        <span className="group-desc">
                          Customize standard label dimensions, barcode formats, and visible text elements for thermal sticker printers (e.g. PeriPeri BT-58L, HOIN HL58).
                        </span>

                        <div className="template-grid-fields">
                          <div className="input-group">
                            <label className="group-lbl">Label Width (mm)</label>
                            <input
                              type="number"
                              min="20"
                              max="100"
                              className="form-input"
                              value={labelTemplate.widthMm || 50}
                              onChange={(e) => setTemplate('labelTemplate', 'widthMm', Number(e.target.value) || 50)}
                            />
                          </div>
                          <div className="input-group">
                            <label className="group-lbl">Label Height (mm)</label>
                            <input
                              type="number"
                              min="15"
                              max="100"
                              className="form-input"
                              value={labelTemplate.heightMm || 25}
                              onChange={(e) => setTemplate('labelTemplate', 'heightMm', Number(e.target.value) || 25)}
                            />
                          </div>
                          <div className="input-group">
                            <label className="group-lbl">Barcode Format</label>
                            <NiceSelect
                              value={labelTemplate.barcodeFormat || 'AUTO'}
                              onChange={(val) => setTemplate('labelTemplate', 'barcodeFormat', val)}
                              options={[
                                { value: 'AUTO', label: 'Auto Detect (EAN-13 / Code128)' },
                                { value: 'EAN13', label: 'EAN-13 (13 Digits)' },
                                { value: 'EAN8', label: 'EAN-8 (8 Digits)' },
                                { value: 'CODE128', label: 'Code 128 (Alphanumeric)' },
                                { value: 'UPC', label: 'UPC-A (12 Digits)' },
                              ]}
                            />
                          </div>
                        </div>

                        <div className="template-checkbox-grid" style={{ marginTop: '12px' }}>
                          {[
                            ['showName', 'Show Product Name'],
                            ['showPrice', 'Show Price'],
                            ['showMrp', 'Show MRP'],
                          ].map(([key, label]) => {
                            const isChecked = labelTemplate[key] !== false;
                            return (
                              <button
                                type="button"
                                key={key}
                                className={`template-check ${isChecked ? 'checked' : ''}`}
                                onClick={() => setTemplate('labelTemplate', key, !isChecked)}
                                aria-pressed={isChecked}
                              >
                                <span>{label}</span>
                                <div className={`toggle-switch small ${isChecked ? 'on' : ''}`}>
                                  <div className="toggle-thumb" />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {activeTemplateDoc === 'regular' && (
                    <div className="template-group">
                      <div className="template-group-title">Regular tax invoice</div>
                      <div className="template-grid-fields">
                        <div className="input-group">
                          <label className="group-lbl">Paper</label>
                          <NiceSelect
                            value={regularTemplate.paperPreset}
                            onChange={(value) => setTemplateValues('regularTemplate', {
                              paperPreset: value,
                              ...(REGULAR_PAPER_PRESETS[value] || {}),
                            })}
                            options={[
                              { value: 'A4', label: 'A4' },
                              { value: 'A5', label: 'A5' },
                              { value: 'LETTER', label: 'Letter' },
                              { value: 'LEGAL', label: 'Legal' },
                              { value: 'CUSTOM', label: 'Custom driver form' },
                            ]}
                          />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Orientation</label>
                          <NiceSelect
                            value={regularTemplate.orientation}
                            onChange={(value) => setTemplate('regularTemplate', 'orientation', value)}
                            options={[
                              { value: 'PORTRAIT', label: 'Portrait' },
                              { value: 'LANDSCAPE', label: 'Landscape' },
                            ]}
                          />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Width (mm)</label>
                          <input type="number" className="form-input" value={regularTemplate.widthMm} onChange={(e) => setTemplate('regularTemplate', 'widthMm', Number(e.target.value))} />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Height (mm)</label>
                          <input type="number" className="form-input" value={regularTemplate.heightMm} onChange={(e) => setTemplate('regularTemplate', 'heightMm', Number(e.target.value))} />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Margins (mm)</label>
                          <input type="number" className="form-input" value={regularTemplate.marginMm} onChange={(e) => setTemplate('regularTemplate', 'marginMm', Number(e.target.value))} />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Scaling (%)</label>
                          <input type="number" min="50" max="200" className="form-input" value={regularTemplate.scaling || 100} onChange={(e) => setTemplate('regularTemplate', 'scaling', Number(e.target.value))} />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Paper source</label>
                          <input className="form-input" value={regularTemplate.paperSource || ''} onChange={(e) => setTemplate('regularTemplate', 'paperSource', e.target.value)} placeholder="Driver default" />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Colour mode</label>
                          <NiceSelect
                            value={regularTemplate.colorMode}
                            onChange={(value) => setTemplate('regularTemplate', 'colorMode', value)}
                            options={[
                              { value: 'GRAYSCALE', label: 'Grayscale' },
                              { value: 'COLOR', label: 'Colour' },
                            ]}
                          />
                        </div>
                      </div>

                      <div className="template-checkbox-grid">
                        {[
                          ['showLogo', 'Logo'],
                          ['showCustomer', 'Customer'],
                          ['showTax', 'GST / tax'],
                          ['showHsnSac', 'HSN / SAC'],
                          ['showUnits', 'Units'],
                          ['showDiscounts', 'Discounts'],
                          ['showPayment', 'Payment'],
                          ['showAmountInWords', 'Amount in words'],
                          ['showTerms', 'Terms'],
                          ['showFooter', 'Footer'],
                          ['showSignature', 'Signature'],
                        ].map(([key, label]) => {
                          const isChecked = regularTemplate[key] !== false;
                          return (
                            <button
                              type="button"
                              key={key}
                              className={`template-check ${isChecked ? 'checked' : ''}`}
                              onClick={() => setTemplate('regularTemplate', key, !isChecked)}
                              aria-pressed={isChecked}
                            >
                              <span>{label}</span>
                              <div className={`toggle-switch small ${isChecked ? 'on' : ''}`}>
                                <div className="toggle-thumb" />
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="template-grid-fields">
                        <div className="input-group">
                          <label className="group-lbl">Terms</label>
                          <textarea rows="3" className="form-input form-textarea" value={regularTemplate.terms || ''} onChange={(e) => setTemplate('regularTemplate', 'terms', e.target.value)} />
                        </div>
                        <div className="input-group">
                          <label className="group-lbl">Footer</label>
                          <textarea rows="3" className="form-input form-textarea" value={regularTemplate.footer || ''} onChange={(e) => setTemplate('regularTemplate', 'footer', e.target.value)} />
                        </div>
                      </div>
                    </div>
                    )}

                    <div className="template-group">
                      <div className="template-group-title">Receipt logo and footer message</div>
                      <div className="logo-upload-row">
                        <div className="logo-upload-copy">
                          <input type="file" accept="image/*" onChange={handleLogoFile} disabled={logoSaving} style={{ display: 'none' }} id="logo-input" />
                          <label htmlFor="logo-input" className="btn-secondary">Choose Image File</label>
                          {logoSaving && <span>Processing...</span>}
                        </div>
                        {config.print_logo_bitmap && <button type="button" onClick={clearLogo} className="logo-clear-btn">Clear</button>}
                      </div>
                      {logoMsg && <div className={`template-message ${logoMsg.startsWith('✗') ? 'error' : 'success'}`}>{logoMsg}</div>}
                      {config.print_logo_bitmap && !logoMsg && <div className="template-message success">Thermal logo ready</div>}

                      <div className="input-group">
                        <label className="group-lbl">Bill footer message</label>
                        <span className="group-desc">This optional message appears below the thermal receipt footer.</span>
                        <textarea value={config.bill_footer} onChange={(e) => set('bill_footer', e.target.value)} placeholder="e.g. Thank you for your visit!" rows="3" maxLength={200} className="form-input form-textarea" />
                      </div>
                    </div>
                  </div>

                  <div className="print-preview-panel">
                    <PrintLivePreview config={config} activeDoc={activeTemplateDoc} onDocChange={setActiveTemplateDoc} />
                  </div>
                </div>
              </div>

             </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* TAB: HARDWARE                                                     */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {activeTab === 'hardware' && (
             <div className="fade-in">
                <div className="section-header">
                  <h2>Hardware Integration</h2>
                  <p>Define local device connections for thermal printers and order routing logic.</p>
                </div>
                
                <div className="hardware-wrapper">
                    <PrintPlatformSetup
                      restaurantId={null} 
                      config={config} 
                      onConfigChange={set} 
                   />
                    {/* Only shown when Cash Drawer is turned on under Configuration */}
                    {!!config.pm_cash_drawer && (
                      <CashDrawerSettings
                        enabled
                        canTest={canOpenCashDrawer === true || ['ADMIN', 'SUPER_ADMIN'].includes(String(userRole || '').toUpperCase())}
                      />
                    )}
                    {/* Only shown when Barcode Scanner is turned on under Configuration */}
                    {!!config.pm_barcode_scanner && (
                      <BarcodeScannerSettings enabled />
                    )}
                </div>
             </div>
          )}
        </div>




        {/* ═══ Floating Save Component ═══ */}
        <div className="action-footer">
           <div className="action-footer-inner">
             {message && (
               <div className={`status-msg ${msgType}`}>
                 {message}
               </div>
             )}
             <button className="btn-primary" onClick={save} disabled={saving}>
                {saving ? 'Saving System Core...' : 'Save Configuration'}
             </button>
           </div>
        </div>

      </div>

      <style jsx>{`
        /* ─── BASE LAYOUT ─── */
        .config-container {
           width: 100%;
           padding: 24px 4px 120px;
           animation: fadeIn 0.4s ease;
        }
        @media (max-width: 1024px) { .config-container { padding: 32px 0 100px; } }
        @media (max-width: 768px) { .config-container { padding: 24px 0 100px; } }

        .fade-in { animation: fadeIn 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }

        .config-header-main { margin-bottom: 40px; text-align: left; }
        .config-header-main h1 { margin: 0; font-size: 32px; font-weight: 800; color: #0f172a; letter-spacing: -0.03em; }
        .config-header-main p { margin: 8px 0 0; font-size: 16px; color: #64748b; font-weight: 500; max-width: 600px; }

        /* ─── MODERN SEGMENTED TABS ─── */
        .segmented-tabs {
           display: flex; gap: 8px;
           background: #f1f5f9;
           padding: 8px;
           border-radius: 16px;
           margin-bottom: 32px;
           overflow-x: auto;
           flex-wrap: nowrap;
           box-shadow: inset 0 2px 4px rgba(0,0,0,0.02);
           -webkit-overflow-scrolling: touch;
        }
        .segmented-tabs::-webkit-scrollbar { display: none; }
        
        .segmented-tab {
           flex: 1; min-width: max-content;
           display: flex; align-items: center; justify-content: center; gap: 10px;
           padding: 10px 16px;
           background: transparent; border: none; border-radius: 12px;
           font-size: 14px; font-weight: 700; color: #64748b;
           cursor: pointer; transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
           font-family: inherit;
        }
        .segmented-tab:hover:not(.active) { color: #334155; background: rgba(255,255,255,0.6); }
         .segmented-tab.active {
            background: #f97316; color: white;
            box-shadow: 0 4px 16px rgba(249,115,22,0.2), 0 1px 2px rgba(249,115,22,0.1);
            transform: translateY(-1px);
         }
        .tab-icon { font-size: 18px; }
        .mobile-only { display: none; }

        /* ─── SECTION HEADER ─── */
        .section-header { margin-bottom: 24px; padding-left: 4px; }
        .section-header h2 { margin: 0; font-size: 24px; font-weight: 800; color: #1e293b; letter-spacing: -0.02em; }
        .section-header p { margin: 6px 0 0; font-size: 15px; color: #64748b; font-weight: 500; }

        /* ─── CARDS & GRID ─── */
        .dense-grid {
           display: grid;
           grid-template-columns: repeat(auto-fill, minmax(min(232px, 100%), 1fr));
           gap: 8px;
           margin-bottom: 20px;
        }

        .config-search {
          display: flex; align-items: center; gap: 8px;
          background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px;
          padding: 0 12px; margin-bottom: 16px; color: #94a3b8;
        }
        .config-search:focus-within { border-color: #fdba74; box-shadow: 0 0 0 3px rgba(249,115,22,0.10); }
        .config-search input {
          flex: 1; min-width: 0; border: 0; outline: none; background: transparent;
          padding: 10px 0; font-size: 13px; color: #0f172a;
        }
        .config-search-empty { font-size: 13px; color: #94a3b8; padding: 24px 0; text-align: center; }
        .pos-simple {
          background: #ffffff;
          border: 1px solid #e8edf3;
          border-left: 3px solid #f97316;
          border-radius: 14px;
          padding: 14px 16px;
          margin-bottom: 20px;
        }
        .pos-simple-title {
          font-size: 14px; font-weight: 800; color: #ea580c; letter-spacing: 0.01em;
        }
        .pos-simple-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
        .pos-simple-row {
          display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
          margin-top: 8px; padding-top: 8px; border-top: 1px solid #f1f5f9;
        }
        .pos-simple-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 260px; }
        .pos-simple-label { font-size: 12.5px; font-weight: 600; color: #334155; }
        .pos-simple-desc { font-size: 11.5px; color: #94a3b8; line-height: 1.4; }
        .pos-seg {
          display: inline-flex; gap: 2px; padding: 3px; background: #f1f5f9; border-radius: 8px;
        }
        .pos-seg button {
          border: 0; background: transparent; padding: 9px 18px; border-radius: 7px;
          font-size: 13px; font-weight: 600; color: #64748b; cursor: pointer; transition: all 0.15s ease;
        }
        .pos-seg button.on {
          background: #f97316; color: #ffffff; box-shadow: 0 2px 6px rgba(249,115,22,0.30);
        }
        .pos-simple-foot {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          margin-top: 12px; padding: 10px 12px;
          background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px;
          font-size: 12.5px; font-weight: 600; color: #334155;
        }
        .pos-link-danger {
          border: 0; background: #ffffff; padding: 6px 12px; border-radius: 7px; cursor: pointer;
          font-size: 12.5px; font-weight: 700; color: #dc2626; border: 1px solid #fecaca;
        }
        .pos-link-danger:disabled { color: #94a3b8; cursor: not-allowed; }
        .sales-config-unified-section {
          background: #ffffff;
          border: 1.5px solid #e2e8f0;
          border-radius: 18px;
          padding: 22px 24px;
          margin-bottom: 24px;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.02);
        }
        .sales-config-header {
          margin-bottom: 18px;
          padding-bottom: 14px;
          border-bottom: 1px solid #f1f5f9;
        }
        .sales-config-header-title {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .sales-config-header h3 {
          margin: 0;
          font-size: 16px;
          font-weight: 800;
          color: #0f172a;
        }
        .sales-config-header p {
          margin: 4px 0 0 0;
          font-size: 13px;
          color: #64748b;
          font-weight: 500;
        }
        .sales-config-body {
          display: flex;
          flex-direction: column;
        }
        .sales-group-title {
          display: flex;
          align-items: baseline;
          gap: 8px;
          margin-bottom: 12px;
          flex-wrap: wrap;
        }
        .sales-group-title strong {
          font-size: 13.5px;
          font-weight: 800;
          color: #1e293b;
        }
        .sales-group-sub {
          font-size: 12.5px;
          color: #64748b;
          font-weight: 500;
        }

        .pos-mode-section {
          background: #ffffff;
          border: 1.5px solid #e2e8f0;
          border-radius: 16px;
          padding: 20px 22px;
          margin-bottom: 24px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.02);
        }
        .pos-mode-header {
          margin-bottom: 14px;
        }
        .pos-mode-header-title {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .pos-mode-header h3 {
          margin: 0;
          font-size: 15px;
          font-weight: 800;
          color: #0f172a;
        }
        .pos-mode-header p {
          margin: 4px 0 0 0;
          font-size: 12.5px;
          color: #64748b;
          font-weight: 500;
        }
        .pos-mode-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
          gap: 14px;
        }
        .pos-mode-card {
          display: flex;
          align-items: flex-start;
          gap: 14px;
          padding: 16px 18px;
          border-radius: 14px;
          border: 1.5px solid #e2e8f0;
          background: #ffffff;
          cursor: pointer;
          transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
          user-select: none;
        }
        .pos-mode-card:hover {
          border-color: #cbd5e1;
          background: #ffffff;
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.03);
        }
        .pos-mode-card.active {
          border-color: #fdba74;
          background: #fffcf9;
          box-shadow: 0 2px 10px rgba(249, 115, 22, 0.06);
        }
        .pos-mode-card.active:hover {
          border-color: #fb923c;
        }
        .pos-mode-icon {
          width: 38px;
          height: 38px;
          border-radius: 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: all 0.2s;
        }
        .pos-mode-details {
          flex: 1;
          min-width: 0;
        }
        .pos-mode-title-row {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 4px;
        }
        .pos-mode-title-row strong {
          font-size: 14px;
          font-weight: 800;
          color: #0f172a;
        }
        .pos-mode-badge {
          font-size: 9.5px;
          font-weight: 700;
          padding: 2px 7px;
          border-radius: 6px;
          background: #fff7ed;
          color: #c2410c;
          border: 1px solid #fdba74;
          letter-spacing: 0.03em;
        }
        .pos-mode-details p {
          margin: 0;
          font-size: 12px;
          color: #64748b;
          line-height: 1.45;
          font-weight: 500;
        }

        .module-wrapper {
           display: flex;
           flex-direction: column;
           justify-content: center;
           background: #ffffff;
           border: 1px solid #e8edf3;
           border-radius: 12px;
           transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
           position: relative;
           min-height: 58px;
           height: 58px;
           min-width: 0;
        }
        .module-wrapper:hover,
        .module-wrapper:focus-within {
           border-color: #cbd5e1;
           box-shadow: 0 6px 16px rgba(15,23,42,0.06);
           transform: translateY(-1px);
           z-index: 50;
        }
        .module-wrapper.is-active {
           border-color: #fdba74;
           box-shadow: inset 3px 0 0 #f97316, 0 4px 14px rgba(249,115,22,0.10);
           background: linear-gradient(120deg, #ffffff 0%, #fff7ed 100%);
        }
         .module-wrapper.no-hover:hover {
            transform: none !important;
            border-color: #fed7aa !important;
            box-shadow: 0 8px 32px rgba(249,115,22,0.08) !important;
         }
         .small-select :global(.nice-select-trigger) {
            height: 34px !important;
            padding: 6px 12px !important;
            border-radius: 8px !important;
         }
         .small-select :global(.nice-select-trigger span) {
            font-size: 12.5px !important;
            font-weight: 600 !important;
         }
        
        .menu-box {
          padding: 10px 14px;
          display: flex; align-items: center; gap: 10px;
          cursor: pointer; position: relative; z-index: 2;
        }
        
        .box-icon {
          width: 36px; height: 36px; border-radius: 10px;
          display: flex; align-items: center; justify-content: center;
          font-size: 16px; flex-shrink: 0; transition: all 0.4s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .is-active .box-icon {
           box-shadow: 0 8px 16px rgba(0,0,0,0.15), inset 0 2px 4px rgba(255,255,255,0.3);
           transform: scale(1.05); /* Make active icons pop beautifully */
        }
        
        .box-content { flex: 1; }
        .box-content { min-width: 0; }
        .box-content h3 { margin: 0; font-size: 13.5px; font-weight: 700; letter-spacing: 0.01em; color: #0f172a; transition: color 0.2s; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .box-content p { margin: 2px 0 0; font-size: 11.5px; color: #94a3b8; line-height: 1.3; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .module-wrapper.is-active .box-content h3 { color: #c2410c; }

        .sub-box {
           position: relative; z-index: 1;
           padding: 0 12px 12px 60px; /* Align with text perfectly */
           display: flex; align-items: center; justify-content: space-between; gap: 10px;
           animation: slideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1);
           cursor: pointer;
        }
        .sub-box:last-child {
           padding-bottom: 24px;
        }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }

        .sub-connecting-line {
           position: absolute; left: 30px; top: -14px; bottom: 32px;
           width: 3px; background: #fed7aa; border-radius: 4px; z-index: 0;
        }
        .sub-box .box-content h3 { font-size: 12.5px; color: #334155; }
        .sub-box .box-content p { font-size: 11px; }

        /* ─── SUB-CONFIG STRIP ─── */
        .subconfig-strip {
           margin-top: 8px;
           background: white;
           border: 1.5px solid #e2e8f0;
           border-left-width: 3px;
           border-radius: 14px;
           position: relative;
           z-index: 10;
           animation: slideDown 0.22s cubic-bezier(0.16, 1, 0.3, 1);
           box-shadow: 0 2px 6px rgba(0,0,0,0.02);
        }
        .subconfig-strip-label {
           padding: 6px 14px;
           font-size: 9.5px;
           font-weight: 800;
           letter-spacing: 0.07em;
           text-transform: uppercase;
           background: #f8fafc;
           border-bottom: 1px solid #f1f5f9;
           display: flex;
           align-items: center;
           border-top-left-radius: 12px;
           border-top-right-radius: 12px;
        }
        .subconfig-strip-body {
           display: flex;
           flex-wrap: wrap;
        }
        .subconfig-row {
           flex: 1 1 min(260px, 100%);
           display: flex;
           align-items: center;
           justify-content: space-between;
           gap: 12px;
           padding: 10px 14px;
           cursor: pointer;
           border-right: 1px solid #f8fafc;
           border-bottom: 1px solid #f8fafc;
           transition: background 0.12s;
        }
        .subconfig-row:hover { background: #fafbfc; }
        .subconfig-row-text { flex: 1; min-width: 0; }
        .subconfig-select { width: 220px; max-width: 100%; flex: 0 1 220px; }
        .razorpay-head {
           display: flex;
           flex-wrap: wrap;
           align-items: flex-start;
           justify-content: space-between;
           gap: 8px 16px;
        }
        .razorpay-head > .subconfig-row-text { flex: 1 1 260px; min-width: 0; }
        .razorpay-head > a { white-space: nowrap; }
        @media (max-width: 480px) {
           .subconfig-row { flex-wrap: wrap; padding: 12px; }
           .subconfig-select { width: 100%; flex: 1 1 100%; }
        }
        .subconfig-row-text strong { display: block; font-size: 12px; font-weight: 700; color: #1e293b; }
        .subconfig-row-text span { display: block; font-size: 10.5px; color: #64748b; margin-top: 1px; font-weight: 500; }

        /* ─── FORM CARD ─── */
        .form-card {
           background: white; border-radius: 16px; border: 1px solid #e2e8f0;
           padding: 18px; box-shadow: 0 4px 16px rgba(0,0,0,0.02);
           display: flex; flex-direction: column; gap: 18px;
           max-width: 900px; /* Don't stretch simple forms to infinity */
        }
        .form-card.full-width { max-width: 100%; }

        .form-row.toggle-row {
           display: flex; align-items: center; justify-content: space-between;
           cursor: pointer; padding: 4px 0; gap: 16px;
        }
        .banner-row {
           background: #fafbfc; padding: 16px 20px; border-radius: 16px; border: 1px solid #f1f5f9;
        }
        .banner-row:hover { border-color: #e2e8f0; }
        .row-icon {
            width: 40px; height: 40px; border-radius: 10px; background: #fff5ed; color: #f97316;
           display: flex; align-items: center; justify-content: center; font-size: 24px; flex-shrink: 0;
           box-shadow: inset 0 -2px 0 rgba(0,0,0,0.05);
        }
        .row-info { flex: 1; }
        .row-info label { display: block; font-size: 17px; font-weight: 800; color: #0f172a; cursor: pointer; margin: 0; }
        .row-info span { display: block; font-size: 14px; color: #64748b; margin-top: 6px; font-weight: 500; }

         .nested-forms {
            padding: 16px 20px;
            background: #f8fafc;
            border-radius: 16px;
            border: 1px solid #e2e8f0;
            border-left: none;
            margin-top: 16px;
            margin-left: 0;
            display: flex;
            flex-direction: column;
            gap: 16px;
         }

        /* ─── GROUP FIELDS REFINED ─── */
        .input-group { display: flex; flex-direction: column; gap: 8px; }
        .group-lbl { font-size: 14px; font-weight: 700; color: #334155; margin:0;}
        .group-desc { font-size: 13px; color: #64748b; margin-top: -2px; margin-bottom: 4px; }

        .form-input {
           width: 100%; padding: 14px 16px; border: 1.5px solid #e2e8f0; border-radius: 10px;
           font-size: 15px; color: #0f172a; font-family: inherit; transition: all 0.2s;
           background: #fafbfc;
        }
        .form-input:focus { outline: none; border-color: #fb923c; background: white; box-shadow: 0 0 0 4px rgba(251,146,60,0.1); }
        .form-textarea { resize: vertical; line-height: 1.5; }

        .add-input-wrap { position: relative; display: flex; align-items: center; flex: 1;}
        .input-suffix { position: absolute; right: 16px; color: #94a3b8; font-weight: 700; pointer-events: none;}
        .input-prefix { position: absolute; left: 16px; color: #94a3b8; font-weight: 700; pointer-events: none;}
        .add-input-wrap .input-prefix ~ .form-input { padding-left: 36px; }

        .divider-line { display: block; height: 1px; background: #f1f5f9; margin: 0; }

        /* ─── TOGGLE ─── */
        .toggle-switch {
           width: 36px; height: 20px; background: #e2e8f0;
           border-radius: 99px; position: relative; transition: all 0.3s;
           flex-shrink: 0; cursor: pointer;
           box-shadow: inset 0 2px 4px rgba(0,0,0,0.06);
        }
        .toggle-switch.on { background: #10b981; } /* Subtler green or keep f97316? Let's use f97316 */
        .toggle-switch.on { background: #f97316; }
        .toggle-thumb {
           width: 14px; height: 14px; background: white; border-radius: 50%;
           position: absolute; top: 3px; left: 3px; transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
           box-shadow: 0 1px 3px rgba(0,0,0,0.2);
        }
        .toggle-switch.on .toggle-thumb { transform: translateX(16px); }
        .toggle-switch.small { width: 40px; height: 24px; }
        .toggle-switch.small .toggle-thumb { width: 16px; height: 16px; top: 4px; left: 4px; }
        .toggle-switch.small.on .toggle-thumb { transform: translateX(16px); }

        /* ─── TAX RATES TAGS ─── */
        .tax-tags-area {
           display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 8px; padding: 12px;
           background: #fafbfc; border: 1px dashed #cbd5e1; border-radius: 12px; min-height: 56px;
        }
        .empty-state { color: #94a3b8; font-size: 13.5px; font-style: italic; display: flex; align-items: center; justify-content: center; width: 100%;}
        
        .tax-tag {
           display: inline-flex; align-items: center; gap: 8px;
           background: white; border: 1px solid #e2e8f0;
           padding: 6px 12px 6px 14px; border-radius: 99px; /* Pill shape */
           cursor: pointer; transition: all 0.2s;
           box-shadow: 0 2px 4px rgba(0,0,0,0.03);
        }
        .tax-tag.default-tag {
           background: #fffaf5; border-color: #f97316; box-shadow: 0 4px 10px rgba(249,115,22,0.15);
           transform: scale(1.02);
        }
        .tax-tag:hover:not(.default-tag) { border-color: #cbd5e1; box-shadow: 0 4px 8px rgba(0,0,0,0.05);}
        .rate-val { font-weight: 800; font-size: 15px; color: #1e293b; }
        .default-tag .rate-val { color: #ea580c; }
        .default-badge {
           font-size: 9px; font-weight: 900; background: #f97316; color: white;
           padding: 3px 8px; border-radius: 99px; letter-spacing: 0.05em;
        }
        .del-btn {
           background: #f1f5f9; border: none; font-size: 11px;
           color: #64748b; cursor: pointer; width: 22px; height: 22px;
           border-radius: 50%; display: flex; align-items: center; justify-content: center;
           transition: all 0.2s; margin-left: 4px;
        }
        .del-btn:hover { background: #fee2e2; color: #dc2626; }

        .add-rate-control {
           display: flex; gap: 12px; align-items: center; max-width: 340px; margin-top: 8px;
        }
        .text-lg { font-size: 16px !important; font-weight: 600; }
        
        .btn-secondary {
           background: #f1f5f9; color: #0f172a; border: none;
           padding: 14px 20px; border-radius: 10px; font-weight: 700; font-size: 14px;
           cursor: pointer; transition: all 0.2s; white-space: nowrap; display: flex; align-items: center; gap: 8px;
        }
        .btn-secondary:hover { background: #e2e8f0; }

        /* ─── RECEIPT PREVIEW ─── */
        .preview-lbl { font-size: 11px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px; display: block; }
        .receipt-preview-envelope { margin-top: 8px; }
        .receipt-preview-box {
           background: white; border: 1px solid #e2e8f0; border-radius: 12px;
           max-width: 320px; overflow: hidden; box-shadow: 0 8px 16px rgba(0,0,0,0.04);
        }
        .receipt-dots { height: 8px; background: repeating-linear-gradient(90deg, #e2e8f0 0px, #e2e8f0 4px, transparent 4px, transparent 8px); }
        .receipt-content { padding: 24px 20px; text-align: center; }
        .receipt-line { color: #cbd5e1; font-size: 12px; letter-spacing: 2px; }
        .receipt-msg { font-family: 'Courier New', Courier, monospace; font-size: 14px; font-weight: 600; color: #334155; white-space: pre-wrap; line-height: 1.6; margin: 12px 0; }

        /* ─── ACTION FOOTER ─── */
        .action-footer {
           position: fixed; bottom: 0; left: 0; right: 0;
           background: rgba(255,255,255,0.9); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
           border-top: 1px solid rgba(226, 232, 240, 0.8);
           z-index: 50; padding: 10px 24px; padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px));
        }
        .action-footer-inner {
           width: 100%;
           display: flex; justify-content: flex-end; align-items: center; gap: 16px;
        }
        .btn-primary {
           background: #f97316; color: white; border: none; padding: 10px 20px;
           border-radius: 10px; font-weight: 700; font-size: 13.5px; cursor: pointer;
           transition: all 0.2s ease; box-shadow: 0 4px 12px rgba(249,115,22,0.2);
           display: flex; align-items: center; gap: 8px; font-family: inherit;
        }
        .btn-primary:hover:not(:disabled) { background: #ea580c; transform: translateY(-1px); box-shadow: 0 6px 16px rgba(249,115,22,0.25); }
        .btn-primary:disabled { opacity: 0.6; cursor: not-allowed; transform: none; box-shadow: none; }

        .status-msg {
           display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 14px;
           padding: 10px 16px; border-radius: 10px; animation: fadeIn 0.3s;
        }
        .status-msg.success { background: #ecfdf5; color: #059669; }
        .status-msg.error { background: #fef2f2; color: #dc2626; }
        .status-msg.info { background: #fff7ed; color: #c2410c; }

        .spinner-small {
           width: 18px; height: 18px; border: 2.5px solid rgba(255,255,255,0.4);
           border-top-color: white; border-radius: 50%; animation: spin 0.8s linear infinite;
        }

        /* ─── RESPONSIVE (CAPACITOR & MOBILE) ─── */
        @media (max-width: 768px) {
           .dense-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
           .action-footer-inner { justify-content: space-between; }
           .config-header-main h1 { font-size: 26px; }
           .segmented-tab { padding: 12px 16px; font-size: 14px; }
        }

        @media (max-width: 480px) {
           .dense-grid { grid-template-columns: minmax(0, 1fr); }
           .pos-simple { padding: 12px; }
           .pos-simple-row, .pos-simple-foot { align-items: flex-start; }
           .config-header-main { margin-bottom: 24px; }
           .config-container { padding: 16px 12px 100px; padding-top: env(safe-area-inset-top, 16px); }
           .config-header-main h1 { font-size: 24px; }
           .config-header-main p { font-size: 14px; }
           
           .menu-box { padding: 8px 12px; gap: 10px; border-radius: 12px; }
           .box-icon { width: 36px; height: 36px; font-size: 16px; }
           .box-content h3 { font-size: 13px; }
           .box-content p { font-size: 11px; }
           .sub-box { padding-left: 34px; padding-right: 16px; }
           .sub-connecting-line { left: 24px; bottom: 10px; }
           .sub-icon { width: 30px; height: 30px; font-size: 14px; }
           
           .desktop-only { display: none; }
           .mobile-only { display: inline; }
           .segmented-tabs { margin-bottom: 24px; border-radius: 12px; }
           .segmented-tab { padding: 10px 12px; font-size: 14px; gap: 6px; }
           
           .section-header h2 { font-size: 20px; }
           
           .form-card { padding: 20px 16px; border-radius: 16px; gap: 24px; }
           .banner-row { padding: 16px; border-radius: 12px; }
           .row-icon { display: none; } /* Reclaim real estate on mobile */
           .row-info label { font-size: 15px; }
           .nested-forms { padding-left: 14px; margin-left: 4px; gap: 24px; }
           
           .action-footer { padding: 12px 16px; padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
           .action-footer-inner { flex-direction: column; align-items: stretch; gap: 12px; }
           .btn-primary { width: 100%; justify-content: center; padding: 16px; font-size: 16px; }
           .status-msg { justify-content: center; width: 100%; text-align: center; }
           
           .add-rate-control { max-width: 100%; flex-wrap: wrap; }
           .add-input-wrap { min-width: 150px; }
           .tax-tags-area { padding: 12px 10px; }
        }

        /* ─── NEW TAX & I18N STYLES ─── */
        .tax-grid { display: grid; grid-template-columns: 1fr 340px; gap: 24px; align-items: start; margin-top: 8px; }
        @media (max-width: 1150px) { .tax-grid { grid-template-columns: minmax(0, 1fr); } }
        
        .section-title-sm { font-size: 13px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 20px; display: flex; align-items: center; gap: 8px; }
        
        .locale-inputs { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
        @media (max-width: 640px) { .locale-inputs { grid-template-columns: 1fr; } }
        
        .symbol-input-row { display: flex; gap: 12px; align-items: center; }
        
        .tax-rules-list { display: flex; flex-direction: column; gap: 12px; margin-bottom: 24px; }
        .tax-rule-card { 
            display: flex; align-items: center; justify-content: space-between; 
            padding: 18px 24px; background: #fafbfc; border: 1.5px solid #e2e8f0; border-radius: 16px; 
            cursor: pointer; transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .tax-rule-card:hover { border-color: #cbd5e1; background: white; transform: translateX(4px); }
        .tax-rule-card.active { border-color: #f97316; background: #fffaf5; box-shadow: 0 8px 20px rgba(249,115,22,0.08); }
        
        .rule-main { display: flex; align-items: center; gap: 16px; flex: 1; }
        .rule-info { display: flex; flex-direction: column; gap: 2px; }
        .rule-name { font-size: 15.5px; font-weight: 800; color: #0f172a; }
        .rule-rate { font-size: 13.5px; color: #64748b; font-weight: 600; }
        .active-badge { font-size: 10px; font-weight: 900; background: #f97316; color: white; padding: 4px 10px; border-radius: 99px; letter-spacing: 0.02em; }
        
        .rule-del { 
            width: 36px; height: 36px; border-radius: 10px; border: none; background: transparent; 
            color: #94a3b8; display: flex; align-items: center; justify-content: center; 
            cursor: pointer; transition: all 0.2s; 
        }
        .rule-del:hover { background: #fee2e2; color: #ef4444; }

        .add-rule-form { background: #f8fafc; padding: 20px; border-radius: 16px; border: 1.5px dashed #e2e8f0; margin-bottom: 8px;}
        .add-rule-inputs { display: grid; grid-template-columns: 1fr 140px; gap: 12px; margin-bottom: 16px; }
        .rate-input-wrap { position: relative; display: flex; align-items: center; }
        .perc-sign { position: absolute; right: 16px; font-weight: 800; color: #94a3b8; font-size: 14px; }
        .btn-add-tax { 
            width: 100%; padding: 14px; background: white; border: 1.5px solid #e2e8f0; border-radius: 12px; 
            color: #0f172a; font-weight: 800; font-size: 14px; cursor: pointer; transition: all 0.2s;
            display: flex; align-items: center; justify-content: center; gap: 10px;
        }
        .btn-add-tax:hover { background: #f1f5f9; border-color: #cbd5e1; }

        .tax-logic-toggles { display: flex; flex-direction: column; gap: 20px; margin-top: 12px; }

        /* ─── TAX STEPS ─── */
        .tax-steps { display: flex; flex-direction: column; margin-top: 20px; }
        .tax-step { display: flex; gap: 16px; position: relative; padding-bottom: 24px; }
        .tax-step:not(.last)::before { content: ''; position: absolute; left: 13px; top: 30px; bottom: 4px; width: 2px; background: #f1f5f9; }
        .tax-step.last { padding-bottom: 4px; }
        .tax-step-num {
            width: 28px; height: 28px; border-radius: 50%; flex-shrink: 0;
            background: #fff5ed; color: #ea580c; border: 1.5px solid #fed7aa;
            display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800;
        }
        .tax-step-body { flex: 1; min-width: 0; padding-top: 3px; }
        .tax-step-title { font-size: 15px; font-weight: 700; color: #0f172a; }
        .tax-step-hint { font-size: 13px; color: #64748b; margin: 3px 0 12px; }
        .tax-name-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
        .tax-chip {
            padding: 9px 14px; border-radius: 10px; border: 1.5px solid #e2e8f0; background: white;
            font-size: 13px; font-weight: 700; color: #475569; cursor: pointer; transition: all 0.15s;
        }
        .tax-chip:hover { border-color: #fdba74; color: #ea580c; }
        .tax-chip.active { border-color: #f97316; background: #fff7ed; color: #ea580c; }
        .rate-list { border: 1.5px solid #e2e8f0; border-radius: 14px; overflow: hidden; background: white; max-width: 620px; }
        .rate-empty { padding: 14px 16px; font-size: 13px; color: #64748b; }
        .rate-item { border-bottom: 1px solid #f1f5f9; transition: background 0.15s; }
        .rate-item.is-default { background: #fffaf5; }
        .rate-main { display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px 6px; }
        .rate-pick {
            flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 8px 8px;
            background: none; border: none; cursor: pointer; text-align: left; font-family: inherit; border-radius: 10px;
        }
        .rate-pick:hover { background: #f8fafc; }
        .rate-item.is-default .rate-pick:hover { background: transparent; }
        .rate-item.is-default .tax-choice-dot { border: 5px solid #f97316; }
        .rate-pct { font-family: 'JetBrains Mono', monospace; font-weight: 700; font-size: 14px; color: #0f172a; min-width: 48px; }
        .rate-name { font-size: 14px; color: #475569; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .rate-default { font-size: 11px; font-weight: 800; color: #ea580c; background: #ffedd5; padding: 3px 8px; border-radius: 99px; flex-shrink: 0; }
        .rate-icon-btn {
            width: 32px; height: 32px; border-radius: 8px; border: none; background: transparent; color: #94a3b8;
            display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; font-size: 13px;
        }
        .rate-icon-btn.danger:hover { background: #fee2e2; color: #ef4444; }
        .rate-parts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 0 16px 12px 46px; }
        .rate-parts-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .rate-parts-lbl { font-size: 12.5px; color: #64748b; }
        .part-chip {
            display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 99px;
            background: #f1f5f9; font-size: 12.5px; font-weight: 600; color: #334155;
        }
        .part-chip button { border: none; background: none; padding: 0; cursor: pointer; color: #94a3b8; font-size: 11px; line-height: 1; }
        .part-chip button:hover { color: #ef4444; }
        .part-warn { flex-basis: 100%; font-size: 12.5px; color: #b45309; }
        .part-status { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 600; }
        .part-status.ok { color: #15803d; }
        .part-status.bad { color: #b45309; }
        .parts-editor {
            margin: 0 14px 14px 46px; padding: 12px; border-radius: 12px;
            background: white; border: 1.5px solid #fed7aa; display: flex; flex-direction: column; gap: 8px;
        }
        .parts-head, .parts-row { display: grid; grid-template-columns: minmax(0, 1fr) 96px 32px; gap: 8px; align-items: center; }
        .parts-head span { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.04em; padding-left: 2px; }
        .parts-row .form-input { padding-top: 9px; padding-bottom: 9px; font-size: 14px; }
        .parts-foot { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding-top: 4px; border-top: 1px dashed #f1f5f9; margin-top: 2px; }
        .parts-foot .tax-link { display: inline-flex; align-items: center; text-decoration: none; }
        .parts-foot .part-status { flex: 1; min-width: 160px; }
        .parts-done { padding: 7px 16px !important; }
        @media (max-width: 560px) { .parts-editor { margin-left: 14px; } }
        .pct-input { position: relative; }
        .pct-input .form-input { padding-right: 28px; width: 100%; box-sizing: border-box; }
        .pct-input span { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); color: #94a3b8; font-weight: 700; font-size: 13px; pointer-events: none; }
        .rate-add { display: grid; grid-template-columns: 110px 1fr auto; gap: 8px; padding: 12px 14px; background: #f8fafc; }
        .rate-add .btn-secondary, .part-add .btn-secondary { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
        @media (max-width: 560px) {
            .rate-add { grid-template-columns: 1fr 1fr; }
            .rate-add .btn-secondary { grid-column: 1 / -1; justify-content: center; }
            .part-add { grid-template-columns: 1fr 90px; }
            .part-add .btn-secondary { grid-column: 1 / -1; justify-content: center; }
            .rate-parts { padding-left: 16px; }
        }
        .tax-split-row { margin-top: 14px; max-width: 620px; padding: 12px 14px; border-radius: 12px; background: #fafbfc; border: 1.5px solid #f1f5f9; }
        .tax-split-title { font-size: 14px; font-weight: 700; color: #0f172a; }
        .tax-choice-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        @media (max-width: 640px) { .tax-choice-grid { grid-template-columns: 1fr; } }
        .tax-choice {
            display: grid; grid-template-columns: 18px 1fr; column-gap: 10px; row-gap: 4px; align-items: center;
            text-align: left; padding: 14px 16px; border-radius: 14px; border: 1.5px solid #e2e8f0;
            background: white; cursor: pointer; transition: all 0.15s; font-family: inherit;
        }
        .tax-choice:hover { border-color: #fdba74; }
        .tax-choice.active { border-color: #f97316; background: #fff7ed; box-shadow: 0 0 0 3px rgba(249,115,22,0.08); }
        .tax-choice-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #cbd5e1; background: white; box-sizing: border-box; }
        .tax-choice.active .tax-choice-dot { border: 5px solid #f97316; }
        .tax-choice-title { font-size: 14px; font-weight: 700; color: #0f172a; }
        .tax-choice-desc { grid-column: 2; font-size: 13px; color: #64748b; }
        .tax-choice-desc b { color: #0f172a; }
        .tax-split-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; cursor: pointer; }
        .tax-note { margin-top: 12px; padding: 10px 14px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; font-size: 13px; color: #475569; }
        .tax-note.warn { background: #fffbeb; border-color: #fde68a; color: #92400e; }
        .tax-link { background: none; border: none; padding: 0; color: #ea580c; font-weight: 700; font-size: 13px; cursor: pointer; text-decoration: underline; }

        /* ─── BILL PREVIEW ─── */
        .simulator-card {
            background: white; border-radius: 20px; padding: 22px;
            position: sticky; top: 24px; border: 1.5px solid #e2e8f0;
            box-shadow: 0 10px 25px -10px rgba(15, 23, 42, 0.08);
        }
        .sim-title { font-size: 15px; font-weight: 800; color: #0f172a; margin-bottom: 4px; }
        .sim-desc { font-size: 13px; color: #64748b; margin: 0 0 16px; line-height: 1.5; }
        .sim-receipt {
            background: #fafaf9; border: 1.5px dashed #e2e8f0; border-radius: 12px; padding: 16px;
            display: flex; flex-direction: column; gap: 10px;
        }
        .sim-row { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; color: #475569; }
        .sim-row strong { font-family: 'JetBrains Mono', monospace; font-size: 14px; color: #0f172a; font-weight: 600; }
        .sim-divider { height: 1px; background: #e2e8f0; margin: 4px 0; }
        .sim-row.total { font-size: 16px; font-weight: 800; color: #0f172a; }
        .sim-row.total strong { font-size: 18px; font-weight: 800; color: #ea580c; }
        .sim-foot { margin-top: 14px; font-size: 12.5px; color: #64748b; line-height: 1.5; }

        .help-card { background: #fffaf5; border: 1.5px solid #fed7aa; border-radius: 20px; padding: 24px; margin-top: 24px; }
        .help-card h5 { margin: 0 0 10px; font-size: 15px; font-weight: 800; color: #9a3412; }
        .help-card p { margin: 0; font-size: 13.5px; color: #c2410c; line-height: 1.6; font-weight: 500; }
        
        .animate-slide-down { animation: slideDown 0.5s cubic-bezier(0.16, 1, 0.3, 1); }
        .tax-screen-container { min-height: 0; }

        /* ─── PRINT TEMPLATE CUSTOMIZER STYLES ─── */
        .print-editor-layout {
           display: grid;
           grid-template-columns: 1fr 380px;
           gap: 24px;
           align-items: start;
           margin-top: 8px;
        }
        .print-editor-controls {
           display: flex;
           flex-direction: column;
           gap: 20px;
        }
        .template-configuration-section {
           max-width: 100% !important;
           gap: 24px;
        }
        .template-section-heading {
           display: flex;
           flex-direction: column;
           gap: 6px;
        }
        .template-layout {
           margin-top: 0;
        }
        .template-doc-selector {
           display: grid;
           grid-template-columns: repeat(3, minmax(0, 1fr));
           gap: 8px;
           padding: 6px;
           background: #f8fafc;
           border: 1px solid #e2e8f0;
           border-radius: 12px;
        }
        .template-doc-selector button {
           border: 0;
           background: transparent;
           color: #64748b;
           padding: 10px 12px;
           border-radius: 8px;
           font-size: 12.5px;
           font-weight: 850;
           cursor: pointer;
           display: flex;
           align-items: center;
           justify-content: center;
           gap: 8px;
           transition: all 0.2s ease;
        }
        .template-doc-selector button:hover {
           color: #0f172a;
           background: #ffffff;
        }
        .template-doc-selector button.active {
           background: #f97316;
           color: #ffffff;
           box-shadow: 0 6px 14px rgba(249,115,22,0.18);
        }
        .template-group {
           border-top: 1px solid #f1f5f9;
           padding-top: 20px;
           display: flex;
           flex-direction: column;
           gap: 16px;
        }
        .template-group:first-child {
           border-top: 0;
           padding-top: 0;
        }
        .template-group-title {
           display: flex;
           align-items: center;
           gap: 8px;
           font-size: 13px;
           font-weight: 900;
           text-transform: uppercase;
           letter-spacing: 0.05em;
           color: #475569;
        }
        .template-group-title svg {
           color: #f97316;
        }
        .paper-preset-row {
           display: flex;
           gap: 8px;
           flex-wrap: wrap;
        }
        .paper-preset-row button {
           border: 1.5px solid #e2e8f0;
           background: #ffffff;
           color: #475569;
           padding: 8px 12px;
           border-radius: 8px;
           font-size: 12.5px;
           font-weight: 800;
           cursor: pointer;
           transition: all 0.2s ease;
        }
        .paper-preset-row button:hover,
        .paper-preset-row button.active {
           border-color: #f97316;
           background: #fff7ed;
           color: #c2410c;
        }
        .template-grid-fields {
           display: grid;
           grid-template-columns: repeat(2, minmax(0, 1fr));
           gap: 14px;
        }
        .template-toggle-row,
        .template-check {
           display: flex;
           align-items: center;
           justify-content: space-between;
           gap: 12px;
           width: 100%;
           background: #f8fafc;
           border: 1.5px solid #e2e8f0;
           border-radius: 10px;
           color: #475569;
           cursor: pointer;
           font-family: inherit;
           font-weight: 750;
           text-align: left;
           transition: all 0.2s ease;
        }
        .template-toggle-row:hover,
        .template-check:hover {
           background: #f1f5f9;
           border-color: #cbd5e1;
           color: #1e293b;
        }
        .template-toggle-row.checked,
        .template-check.checked {
           background: #fff7ed;
           border-color: #fdba74;
           color: #c2410c;
        }
        .template-toggle-row.checked span,
        .template-check.checked span {
           font-weight: 800;
           color: #9a3412;
        }
        .template-toggle-row {
           padding: 12px 14px;
        }
        .template-check {
           padding: 10px 12px;
           min-height: 48px;
           font-size: 13px;
        }
        .template-checkbox-grid {
           display: grid;
           grid-template-columns: repeat(2, minmax(0, 1fr));
           gap: 10px;
        }
        .logo-upload-row {
           display: flex;
           gap: 14px;
           align-items: center;
           padding: 14px;
           border: 1px dashed #cbd5e1;
           border-radius: 12px;
           background: #f8fafc;
        }
        .logo-icon-box {
           width: 46px;
           height: 46px;
           border-radius: 12px;
           background: white;
           border: 1px solid #e2e8f0;
           display: flex;
           align-items: center;
           justify-content: center;
           color: #94a3b8;
           flex-shrink: 0;
        }
        .logo-upload-copy {
           flex: 1;
           display: flex;
           align-items: center;
           gap: 12px;
           flex-wrap: wrap;
        }
        .logo-upload-copy span,
        .template-message {
           font-size: 12px;
           font-weight: 700;
        }
        .logo-clear-btn {
           background: #fef2f2;
           border: 1px solid #fee2e2;
           color: #ef4444;
           font-size: 12px;
           cursor: pointer;
           font-weight: 700;
           padding: 7px 12px;
           border-radius: 8px;
        }
        .template-message {
           display: flex;
           align-items: center;
           gap: 6px;
        }
        .template-message.success {
           color: #059669;
        }
        .template-message.error {
           color: #dc2626;
        }
        .print-preview-panel {
           position: sticky;
           top: 24px;
           z-index: 10;
        }
        .pt-section-title {
           font-size: 16px;
           font-weight: 800;
           display: flex;
           align-items: center;
           gap: 10px;
           color: #1e293b;
        }
        .pt-toggle-row {
           display: flex;
           align-items: center;
           justify-content: space-between;
           padding: 12px 0;
           border-bottom: 1px solid #f1f5f9;
           cursor: pointer;
           transition: background 0.2s;
        }
        .pt-toggle-row:last-child {
           border-bottom: none;
        }
        .pt-toggle-info {
           display: flex;
           flex-direction: column;
           gap: 2px;
        }
        .pt-toggle-info strong {
           font-size: 13.5px;
           color: #0f172a;
        }
        .pt-toggle-info span {
           font-size: 11.5px;
           color: #64748b;
        }
        .pt-font-grid {
           display: grid;
           grid-template-columns: 1fr 1fr;
           gap: 16px;
        }
        @media (max-width: 1024px) {
           .print-editor-layout {
              grid-template-columns: 1fr;
           }
           .print-preview-panel {
              position: static;
              margin-top: 24px;
           }
        }
        @media (max-width: 640px) {
           .template-doc-selector {
              grid-template-columns: 1fr;
           }
           .template-grid-fields,
           .template-checkbox-grid {
              grid-template-columns: 1fr;
           }
           .logo-upload-row {
              align-items: flex-start;
           }
        }

        /* Helper-rendered template editor controls need global selectors because
           styled-jsx does not scope class names inside renderThermalTemplateEditor. */
        :global(.template-configuration-section) {
           width: 100%;
           max-width: 100% !important;
           overflow: visible;
        }
        :global(.template-configuration-section .template-section-heading) {
           display: flex;
           flex-direction: column;
           gap: 6px;
           min-width: 0;
        }
        :global(.template-configuration-section .print-editor-layout) {
           display: grid;
           grid-template-columns: minmax(0, 1fr) minmax(320px, 420px);
           gap: clamp(18px, 2vw, 28px);
           align-items: start;
           width: 100%;
           min-width: 0;
           margin-top: 8px;
        }
        :global(.template-configuration-section .print-editor-controls) {
           display: flex;
           flex-direction: column;
           gap: 20px;
           min-width: 0;
        }
        :global(.template-configuration-section .template-doc-selector) {
           display: grid;
           grid-template-columns: repeat(3, minmax(0, 1fr));
           gap: 8px;
           padding: 6px;
           background: #f8fafc;
           border: 1px solid #e2e8f0;
           border-radius: 12px;
           width: 100%;
           min-width: 0;
        }
        :global(.template-configuration-section .template-doc-selector button) {
           min-width: 0;
           min-height: 40px;
           border: 0;
           background: transparent;
           color: #64748b;
           padding: 10px 12px;
           border-radius: 8px;
           font-size: clamp(11.5px, 0.8vw, 12.5px);
           font-weight: 850;
           cursor: pointer;
           display: inline-flex;
           align-items: center;
           justify-content: center;
           gap: 8px;
           transition: all 0.2s ease;
           white-space: normal;
           line-height: 1.25;
           text-align: center;
        }
        :global(.template-configuration-section .template-doc-selector button:hover) {
           color: #0f172a;
           background: #ffffff;
        }
        :global(.template-configuration-section .template-doc-selector button.active) {
           background: #f97316;
           color: #ffffff;
           box-shadow: 0 6px 14px rgba(249,115,22,0.18);
        }
        :global(.template-configuration-section .template-group) {
           border-top: 1px solid #f1f5f9;
           padding-top: 20px;
           display: flex;
           flex-direction: column;
           gap: 16px;
           min-width: 0;
           color: #1e293b;
        }
        :global(.template-configuration-section .template-doc-selector + .template-group) {
           border-top: 0;
           padding-top: 0;
        }
        :global(.template-configuration-section .template-group-title) {
           display: flex;
           align-items: center;
           gap: 8px;
           font-size: 13px;
           font-weight: 900;
           text-transform: uppercase;
           letter-spacing: 0.05em;
           color: #475569;
           line-height: 1.35;
        }
        :global(.template-configuration-section .template-group-title svg) {
           color: #f97316;
           flex: 0 0 auto;
        }
        :global(.template-configuration-section .group-desc) {
           display: block;
           color: #64748b;
           font-size: 13px;
           font-weight: 600;
           line-height: 1.45;
           margin: 0;
        }
        :global(.template-configuration-section .paper-preset-row) {
           display: flex;
           gap: 8px;
           flex-wrap: wrap;
           min-width: 0;
        }
        :global(.template-configuration-section .paper-preset-row button) {
           min-height: 40px;
           border: 1.5px solid #e2e8f0;
           background: #ffffff;
           color: #475569;
           padding: 8px 12px;
           border-radius: 8px;
           font-size: 12.5px;
           font-weight: 800;
           cursor: pointer;
           transition: all 0.2s ease;
           line-height: 1.25;
        }
        :global(.template-configuration-section .paper-preset-row button:hover),
        :global(.template-configuration-section .paper-preset-row button.active) {
           border-color: #f97316;
           background: #fff7ed;
           color: #c2410c;
        }
        :global(.template-configuration-section .template-grid-fields) {
           display: grid;
           grid-template-columns: repeat(2, minmax(0, 1fr));
           gap: 14px;
           width: 100%;
           min-width: 0;
        }
        :global(.template-configuration-section .input-group) {
           display: flex;
           flex-direction: column;
           gap: 8px;
           min-width: 0;
        }
        :global(.template-configuration-section .group-lbl) {
           display: block;
           font-size: 13.5px;
           font-weight: 800;
           color: #334155;
           line-height: 1.35;
           margin: 0;
        }
        :global(.template-configuration-section .form-input) {
           width: 100%;
           min-width: 0;
           min-height: 48px;
           padding: 12px 16px;
           border: 1.5px solid #e2e8f0;
           border-radius: 10px;
           font-size: 15px;
           color: #0f172a;
           font-family: inherit;
           font-weight: 600;
           transition: all 0.2s;
           background: #fafbfc;
           box-sizing: border-box;
        }
        :global(.template-configuration-section .form-input:focus) {
           outline: none;
           border-color: #fb923c;
           background: white;
           box-shadow: 0 0 0 4px rgba(251,146,60,0.1);
        }
        :global(.template-configuration-section textarea.form-input) {
           resize: vertical;
           line-height: 1.5;
           min-height: 96px;
        }
        :global(.template-configuration-section .template-toggle-row),
        :global(.template-configuration-section .template-check) {
           display: flex;
           align-items: center;
           justify-content: space-between;
           gap: 12px;
           width: 100%;
           min-width: 0;
           background: #f8fafc;
           border: 1.5px solid #e2e8f0;
           border-radius: 10px;
           color: #475569;
           cursor: pointer;
           font-family: inherit;
           font-weight: 800;
           text-align: left;
           box-sizing: border-box;
           transition: all 0.2s ease;
        }
        :global(.template-configuration-section .template-toggle-row:hover),
        :global(.template-configuration-section .template-check:hover) {
           background: #f1f5f9;
           border-color: #cbd5e1;
           color: #1e293b;
        }
        :global(.template-configuration-section .template-toggle-row.checked),
        :global(.template-configuration-section .template-check.checked) {
           background: #fff7ed;
           border-color: #fdba74;
           color: #c2410c;
        }
        :global(.template-configuration-section .template-toggle-row.checked span),
        :global(.template-configuration-section .template-check.checked span) {
           font-weight: 800;
           color: #9a3412;
        }
        :global(.template-configuration-section .template-toggle-row) {
           min-height: 52px;
           padding: 12px 14px;
        }
        :global(.template-configuration-section .template-check) {
           min-height: 48px;
           padding: 10px 12px;
           font-size: 13px;
           line-height: 1.3;
        }
        :global(.template-configuration-section .template-check span),
        :global(.template-configuration-section .template-toggle-row span) {
           min-width: 0;
           overflow-wrap: anywhere;
        }
        :global(.template-configuration-section .template-checkbox-grid) {
           display: grid;
           grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
           gap: 10px;
           width: 100%;
           min-width: 0;
        }
        :global(.template-configuration-section .toggle-switch) {
           width: 38px;
           height: 22px;
           background: #cbd5e1;
           border-radius: 99px;
           position: relative;
           transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
           flex-shrink: 0;
           cursor: pointer;
           box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.15);
        }
        :global(.template-configuration-section .toggle-switch.on) {
           background: #f97316;
           box-shadow: 0 2px 8px rgba(249, 115, 22, 0.35);
        }
        :global(.template-configuration-section .toggle-thumb) {
           width: 16px;
           height: 16px;
           background: #ffffff;
           border-radius: 50%;
           position: absolute;
           top: 3px;
           left: 3px;
           transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
           box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
        }
        :global(.template-configuration-section .toggle-switch.on .toggle-thumb) {
           transform: translateX(16px);
        }
        :global(.template-configuration-section .toggle-switch.small) {
           width: 36px;
           height: 20px;
        }
        :global(.template-configuration-section .toggle-switch.small .toggle-thumb) {
           width: 14px;
           height: 14px;
           top: 3px;
           left: 3px;
        }
        :global(.template-configuration-section .toggle-switch.small.on .toggle-thumb) {
           transform: translateX(16px);
        }
        :global(.template-configuration-section .logo-upload-row) {
           display: flex;
           gap: 14px;
           align-items: center;
           padding: 14px;
           border: 1px dashed #cbd5e1;
           border-radius: 12px;
           background: #f8fafc;
           min-width: 0;
        }
        :global(.template-configuration-section .logo-icon-box) {
           width: 46px;
           height: 46px;
           border-radius: 12px;
           background: white;
           border: 1px solid #e2e8f0;
           display: flex;
           align-items: center;
           justify-content: center;
           color: #94a3b8;
           flex-shrink: 0;
        }
        :global(.template-configuration-section .logo-upload-copy) {
           flex: 1;
           display: flex;
           align-items: center;
           gap: 12px;
           flex-wrap: wrap;
           min-width: 0;
        }
        :global(.template-configuration-section .logo-upload-copy span),
        :global(.template-configuration-section .template-message) {
           color: #334155;
           font-size: 12px;
           font-weight: 700;
        }
        :global(.template-configuration-section .template-message) {
           display: flex;
           align-items: center;
           gap: 6px;
           line-height: 1.4;
        }
        :global(.template-configuration-section .template-message.success) {
           color: #059669;
        }
        :global(.template-configuration-section .template-message.error) {
           color: #dc2626;
        }
        :global(.template-configuration-section .logo-clear-btn) {
           background: #fef2f2;
           border: 1px solid #fee2e2;
           color: #ef4444;
           font-size: 12px;
           cursor: pointer;
           font-weight: 800;
           padding: 8px 12px;
           border-radius: 8px;
           min-height: 36px;
        }
        :global(.template-configuration-section .print-preview-panel) {
           position: sticky;
           top: 24px;
           z-index: 10;
           width: 100%;
           min-width: 0;
           max-width: 440px;
           justify-self: end;
           transition: max-width 0.3s ease;
        }
        :global(.template-configuration-section .print-preview-panel:has(.is-regular)) {
           max-width: 540px;
        }
        :global(.template-configuration-section .print-preview-panel > *) {
           max-width: 100%;
        }
        @media (max-width: 1280px) {
           :global(.template-configuration-section .print-editor-layout) {
              grid-template-columns: minmax(0, 1fr) minmax(300px, 400px);
              gap: 16px;
           }
        }
        @media (max-width: 1100px) {
           :global(.template-configuration-section .print-editor-layout) {
              grid-template-columns: 1fr;
           }
           :global(.template-configuration-section .print-preview-panel) {
              position: static;
              max-width: min(100%, 540px);
              justify-self: center;
              margin-top: 16px;
              margin-left: auto;
              margin-right: auto;
           }
        }
        @media (max-width: 768px) {
           :global(.template-configuration-section) {
              padding: 16px !important;
              border-radius: 16px !important;
           }
           :global(.template-configuration-section .template-doc-selector) {
              grid-template-columns: 1fr;
           }
           :global(.template-configuration-section .template-doc-selector button) {
              justify-content: flex-start;
              text-align: left;
              min-height: 44px;
           }
           :global(.template-configuration-section .template-grid-fields),
           :global(.template-configuration-section .template-checkbox-grid) {
              grid-template-columns: 1fr;
           }
           :global(.template-configuration-section .paper-preset-row button) {
              flex: 1 1 calc(50% - 8px);
           }
           :global(.template-configuration-section .logo-upload-row) {
              align-items: flex-start;
              flex-wrap: wrap;
           }
        }
        @media (max-width: 420px) {
           :global(.template-configuration-section) {
              padding: 14px 12px !important;
           }
           :global(.template-configuration-section .paper-preset-row button) {
              flex-basis: 100%;
           }
           :global(.template-configuration-section .form-input) {
              min-height: 46px;
              font-size: 14px;
              padding: 11px 13px;
           }
           :global(.template-configuration-section .template-check),
           :global(.template-configuration-section .template-toggle-row) {
              min-height: 46px;
           }
        }

        /* ─── INFO TOOLTIP STYLES ─── */
        :global(.custom-tooltip-wrapper) {
          position: relative;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          margin-left: 6px;
          vertical-align: middle;
          z-index: 10;
        }
        :global(.custom-tooltip-wrapper:hover) {
          z-index: 1000;
        }
        /* Touch screens: the 16px icon is too small to hit, and a near-miss toggles the
           surrounding setting row instead. Enlarge the tap area invisibly. */
        @media (hover: none) {
          :global(.custom-tooltip-wrapper::before) {
            content: '';
            position: absolute;
            top: -10px; right: -10px; bottom: -10px; left: -10px;
          }
        }
        :global(.custom-tooltip-icon) {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: #f1f5f9;
          color: #64748b;
          font-size: 11px;
          font-weight: 700;
          font-family: Georgia, serif;
          font-style: italic;
          cursor: pointer;
          transition: all 0.2s ease;
        }
        :global(.custom-tooltip-icon:hover),
        :global(.custom-tooltip-icon.active) {
          background: #ffedd5;
          color: #ea580c;
          transform: scale(1.1);
        }
        :global(.custom-tooltip-box) {
          position: fixed;
          width: 220px;
          max-width: calc(100vw - 16px);
          box-sizing: border-box;
          background: #ea580c;
          color: #ffffff;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 11.5px;
          font-weight: 600;
          line-height: 1.45;
          box-shadow: 0 12px 24px rgba(234, 88, 12, 0.35), 0 4px 6px rgba(0, 0, 0, 0.08);
          z-index: 99999 !important;
          white-space: normal;
          text-align: left;
          animation: tooltip-fade-in 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
          pointer-events: none;
        }
        :global(.custom-tooltip-arrow) {
          position: absolute;
          bottom: -6px;
          transform: translateX(-50%);
          width: 0;
          height: 0;
          border-left: 6px solid transparent;
          border-right: 6px solid transparent;
          border-top: 6px solid #ea580c;
        }
        :global(.custom-tooltip-box.below .custom-tooltip-arrow) {
          bottom: auto;
          top: -6px;
          border-top: none;
          border-bottom: 6px solid #ea580c;
        }
        /* ─── TAX RULE MODAL STYLES ─── */
        .modal-overlay {
            position: fixed; top: 0; left: 0; right: 0; bottom: 0;
            background: rgba(15, 23, 42, 0.4);
            backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
            z-index: 2000; display: flex; align-items: center; justify-content: center;
            animation: modalFadeIn 0.2s ease forwards;
        }
        .modal-card {
            background: white; border-radius: 20px; border: 1px solid #e2e8f0;
            border-top: 4px solid #f97316;
            width: 90%; max-width: 400px; padding: 24px;
            box-shadow: 0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04);
            animation: modalPop 0.3s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
        }
        .modal-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
        .modal-header h3 { margin: 0; font-size: 18px; font-weight: 800; color: #0f172a; }
        .close-btn { background: transparent; border: none; font-size: 16px; color: #94a3b8; cursor: pointer; display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; transition: all 0.2s; }
        .close-btn:hover { background: #f1f5f9; color: #0f172a; }
        .modal-body { display: flex; flex-direction: column; gap: 16px; margin-bottom: 24px; }
        .modal-footer { display: flex; justify-content: flex-end; gap: 12px; }
        
        @keyframes modalFadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
        }
        @keyframes modalPop {
            from { transform: scale(0.9) translateY(10px); opacity: 0; }
            to { transform: scale(1) translateY(0); opacity: 1; }
        }


        .styled-toggle-card {
            background: #fafbfc;
            padding: 16px 20px;
            border-radius: 14px;
            border: 1.5px solid #f1f5f9;
            transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
            display: flex;
            align-items: center;
            justify-content: space-between;
            cursor: pointer;
        }
        .styled-toggle-card:hover {
            border-color: #fed7aa;
            background: #fffcf9;
            transform: translateY(-1px);
            box-shadow: 0 4px 12px rgba(249,115,22,0.02);
        }
        .row-icon-small {
            width: 36px; height: 36px; border-radius: 10px; background: #fff5ed; color: #f97316;
            display: flex; align-items: center; justify-content: center; font-size: 16px; flex-shrink: 0;
            box-shadow: inset 0 -1.5px 0 rgba(0,0,0,0.05);
        }
        .btn-secondary {
            background: #fff5eb !important;
            color: #ea580c !important;
            border: 1.5px solid #fed7aa !important;
            padding: 8px 16px !important;
            height: 34px !important;
            border-radius: 8px !important;
            font-weight: 700 !important;
            font-size: 12.5px !important;
            cursor: pointer !important;
            transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
            white-space: nowrap !important;
            display: flex !important;
            align-items: center !important;
            gap: 8px !important;
        }
        .btn-secondary:hover {
            background: #ffedd5 !important;
            border-color: #f97316 !important;
            color: #c2410c !important;
            transform: translateY(-1px) !important;
            box-shadow: 0 4px 8px rgba(249,115,22,0.05) !important;
        }
        .form-input {
            transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1) !important;
        }
        .form-input:focus {
            border-color: #f97316 !important;
            box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.1) !important;
        }
        .form-card {
            position: relative;
            overflow: hidden;
            border-top: 4px solid #f97316 !important;
            border-radius: 20px !important;
            box-shadow: 0 10px 30px -5px rgba(0,0,0,0.02), 0 1px 3px rgba(0,0,0,0.01) !important;
        }
        :global(.template-configuration-section.form-card) {
            overflow: visible;
        }
        .module-wrapper.is-locked {
            opacity: 0.85;
        }
        .module-wrapper.is-locked .menu-box {
            cursor: not-allowed !important;
            background: #fafbfc !important;
            border-color: #e2e8f0 !important;
        }
        .module-wrapper.is-locked .menu-box:hover {
            transform: none !important;
            box-shadow: none !important;
            border-color: #e2e8f0 !important;
        }
        .lock-badge {
            flex-shrink: 0;
            background: #f1f5f9;
            padding: 4px 10px;
            border-radius: 8px;
            font-size: 11px !important;
            color: #64748b !important;
            border: 1px solid #cbd5e1;
            font-weight: 700;
            display: flex;
            align-items: center;
            gap: 4px;
        }
      `}</style>
    </DashboardLayout>
  );
}

const InfoTooltip = ({ id, text, activeTooltip, setActiveTooltip }) => {
  const isOpen = activeTooltip === id;
  const iconRef = React.useRef(null);
  const boxRef = React.useRef(null);
  const [pos, setPos] = useState(null);

  // The popup is portalled to <body> with fixed positioning so parents with
  // overflow:hidden (card titles, .form-card) can no longer clip it.
  React.useLayoutEffect(() => {
    if (!isOpen || !iconRef.current || !boxRef.current) { setPos(null); return; }
    const icon = iconRef.current.getBoundingClientRect();
    const box = boxRef.current.getBoundingClientRect();
    const margin = 8;
    const centre = icon.left + icon.width / 2;
    const left = Math.min(Math.max(centre - box.width / 2, margin), window.innerWidth - box.width - margin);
    const above = icon.top - box.height - 10 >= margin;
    const top = above ? icon.top - box.height - 10 : icon.bottom + 10;
    setPos({ top, left, above, arrowLeft: Math.min(Math.max(centre - left, 14), box.width - 14) });
  }, [isOpen, text]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const close = () => setActiveTooltip(null);
    document.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [isOpen, setActiveTooltip]);

  const canHover = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches;

  return (
    <span
      className="custom-tooltip-wrapper"
      onMouseEnter={() => { if (canHover()) setActiveTooltip(id); }}
      onMouseLeave={() => { if (canHover() && activeTooltip === id) setActiveTooltip(null); }}
      onClick={(e) => {
        e.stopPropagation();
        setActiveTooltip(isOpen ? null : id);
      }}
    >
      <span ref={iconRef} className={`custom-tooltip-icon ${isOpen ? 'active' : ''}`}>i</span>
      {isOpen && typeof document !== 'undefined' && createPortal(
        <span
          ref={boxRef}
          className={`custom-tooltip-box ${pos && !pos.above ? 'below' : ''}`}
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
          onClick={(e) => e.stopPropagation()}
        >
          {text}
          <span className="custom-tooltip-arrow" style={{ left: pos ? pos.arrowLeft : '50%' }} />
        </span>,
        document.body
      )}
    </span>
  );
};
