// components/KotPrint.js
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useCurrencyDecimals } from '../hooks/useCurrencyConfig';
import { useCurrencySymbol } from '../hooks/useCurrencySymbol';
import { buildReceiptText, buildKotText, downloadTextAndShare, toDisplayItems, applyLineCustomNames } from '../utils/printUtils';
import { bitmapToPngBase64, logoUrlToBitmapGrid } from '../utils/logoBitmap';
import api from '../utils/api';
import {
  printUniversal,
  isNewNonNetworkAndroidProfile,
  extractProfilePrintTargets,
} from '../utils/printGateway';
import { Capacitor } from '@capacitor/core';
import Cookies from 'js-cookie';
import { isNativePrintServicePaired } from '../utils/printServiceClient';
import { printKotByStation } from '../utils/kotRouter';
import { ensurePrintTemplatesSynced } from '../utils/printTemplateSync';
import { markCloudPrintJobPrinted } from '../utils/cloudPrintStation';

const PRINT_DEDUP_KEY = 'KOTPRINT_PRINTED_V1';
const PRINT_DEDUP_TTL_MS = 120_000; // 2 minutes

const uniq = (arr) => Array.from(new Set((Array.isArray(arr) ? arr : []).filter(Boolean)));

function readJson(key, fallback) {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function getRouteNetworkTargets(route) {
  const relayUrl =
    typeof window === 'undefined' ? '' : (localStorage.getItem('PRINT_RELAY_URL') || '').trim();

  const list = readJson('PRINT_NET_PRINTERS_V1', []);
  const map = new Map((Array.isArray(list) ? list : []).map((p) => [p?.id, p]));
  const ids = uniq(route?.netPrinterIds || []);
  const targets = ids
    .map((id) => map.get(id))
    .filter((p) => p && p.ip)
    .map((p) => ({ ip: String(p.ip).trim(), port: Number(p.port || 9100) || 9100 }));

  return { relayUrl, targets };
}

function kotRoutesEnabled() {
  try {
    if (typeof window === 'undefined') return false;
    if (localStorage.getItem('PRINT_KOT_CATEGORY_ROUTING') === '1') return true;
    const list = readJson('PRINT_KOT_ROUTES_V1', []);
    return Array.isArray(list) && list.some(r => r && (r.enabled !== false || r.categories?.length > 0) && Array.isArray(r.categories) && r.categories.length > 0);
  } catch {
    return false;
  }
}

function getItemCategoryName(oi) {
  const category = oi?.categoryName || oi?.category_name || oi?.category || oi?.menu_items?.category || oi?.product?.category || oi?.categoryTitle || oi?.category_title || oi?.group || oi?.groupName;
  if (!category) return '';
  if (typeof category === 'string') return category.trim();
  return String(category.name || category.categoryName || category.label || category.title || '').trim();
}

function getItemCategoryId(oi) {
  const catId = oi?.categoryId || oi?.category_id || oi?.category?.id || oi?.menu_items?.category_id || oi?.product?.category_id || oi?.product?.categoryId;
  if (!catId) return '';
  return String(catId).trim();
}

function toLegacyItemsFromOrderItems(orderItems) {
  return (Array.isArray(orderItems) ? orderItems : []).map((oi) => ({
    name: oi?.productName || oi?.product_name || oi?.name || oi?.item_name || oi?.itemName || 'Item',
    quantity: Number(oi?.quantity ?? oi?.qty ?? 1),
    price: Number(oi?.unitPrice ?? oi?.price ?? oi?.rate ?? 0),
    category: getItemCategoryName(oi),
    variantname: oi?.variantName || oi?.variant_name || null,
  }));
}

const ORDER_ITEM_KEYS = ['lines', 'orderLines', 'lineItems', 'order_items', 'orderItems', 'items'];

function rawItemsFromOrder(value) {
  const source = ORDER_ITEM_KEYS
    .map(key => value?.[key])
    .find(items => Array.isArray(items) && items.length > 0);
  return source || [];
}

function mergeOrderForPrint(primary, fallback) {
  const merged = { ...(fallback || {}), ...(primary || {}) };

  // Preserve removed_items / isEdited from whichever source carries them.
  // The cloud print job payload has them; a fresh API fetch does NOT.
  const removedItems =
    (Array.isArray(primary?.removed_items) && primary.removed_items.length ? primary.removed_items : null) ||
    (Array.isArray(fallback?.removed_items) && fallback.removed_items.length ? fallback.removed_items : null) ||
    (Array.isArray(primary?.removedItems) && primary.removedItems.length ? primary.removedItems : null) ||
    (Array.isArray(fallback?.removedItems) && fallback.removedItems.length ? fallback.removedItems : null) ||
    [];
  const isEdited =
    primary?.is_edited ?? primary?.isEdited ?? fallback?.is_edited ?? fallback?.isEdited ?? false;

  const mergedItems = toDisplayItems(merged);
  const fallbackItems = toDisplayItems(fallback);

  if (mergedItems.length || !fallbackItems.length) {
    if (isEdited && fallbackItems.length) {
      const fallbackRawItems = rawItemsFromOrder(fallback);
      return {
        ...merged,
        lines: fallbackRawItems.length ? fallbackRawItems : fallbackItems,
        items: Array.isArray(fallback?.items) && fallback.items.length ? fallback.items : fallbackItems,
        order_items: Array.isArray(fallback?.order_items) && fallback.order_items.length ? fallback.order_items : fallbackRawItems,
        removed_items: removedItems,
        removedItems: removedItems,
        is_edited: isEdited,
        isEdited,
      };
    }
    return { ...merged, removed_items: removedItems, removedItems: removedItems, is_edited: isEdited, isEdited };
  }

  const fallbackRawItems = rawItemsFromOrder(fallback);
  return {
    ...merged,
    lines: fallbackRawItems.length ? fallbackRawItems : fallbackItems,
    items: Array.isArray(fallback?.items) && fallback.items.length ? fallback.items : fallbackItems,
    order_items: Array.isArray(fallback?.order_items) && fallback.order_items.length
      ? fallback.order_items
      : merged.order_items,
    removed_items: removedItems,
    removedItems: removedItems,
    is_edited: isEdited,
    isEdited,
  };
}

function hasPrintedRecently(orderId, kind = 'bill', isEdited = false) {
  if (!orderId) return false;
  try {
    if (typeof window === 'undefined') return false;
    const now = Date.now();
    const key = `${orderId}:${kind}`;
    const ttl = isEdited ? 15_000 : PRINT_DEDUP_TTL_MS;

    // 1. Check KOTPRINT_PRINTED_V1 map
    const raw = localStorage.getItem(PRINT_DEDUP_KEY) || '{}';
    const map = JSON.parse(raw);
    let dirty = false;
    for (const [k, ts] of Object.entries(map)) {
      if (now - ts > PRINT_DEDUP_TTL_MS) {
        delete map[k];
        dirty = true;
      }
    }
    if (dirty) localStorage.setItem(PRINT_DEDUP_KEY, JSON.stringify(map));
    if (map[key] && (now - Number(map[key]) < ttl)) return true;

    // 2. Check cafeqr_printed_jobs map
    const rawCloud = localStorage.getItem('cafeqr_printed_jobs') || '{}';
    const cloudMap = JSON.parse(rawCloud);
    if (cloudMap[key] && (now - Number(cloudMap[key]) < ttl)) return true;

    return false;
  } catch {
    return false;
  }
}

function markPrinted(orderId, kind = 'bill') {
  if (!orderId) return;
  try {
    if (typeof window === 'undefined') return;
    const now = Date.now();
    const key = `${orderId}:${kind}`;

    // Write to KOTPRINT_PRINTED_V1
    const raw = localStorage.getItem(PRINT_DEDUP_KEY) || '{}';
    const map = JSON.parse(raw);
    map[key] = now;
    localStorage.setItem(PRINT_DEDUP_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}


function getOrderTypeLabelLocal(order) {
  if (!order) return '';
  if (order.tableNumber && order.tableNumber !== null) {
    return `Dine in (Table ${order.tableLabel || order.tableNumber})`;
  }
  const type = String(order.fulfillmentType || '').toUpperCase();
  if (type === 'PARCEL' || type === 'TAKEAWAY') return 'Takeaway';
  if (type === 'DELIVERY') return 'Delivery';
  if (type === 'DINE_IN') return 'Dine in';
  return '';
}

function isNativeAndroid() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function hasNewNonNetworkAndroidProfileForKind(jobKind) {
  if (!isNativeAndroid()) return false;
  const docType = String(jobKind || 'bill').toUpperCase();
  const profiles = readJson('PRINT_PROFILES', []);
  return profiles.some((p) => {
    if (!isNewNonNetworkAndroidProfile(p)) return false;
    const docs = Array.isArray(p?.documents) ? p.documents : [];
    return docs.length === 0 || docs.includes(docType) || (docType === 'INVOICE' && docs.includes('BILL'));
  });
}

function isAndroidPWA() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (isNativeAndroid()) return false;

  const uaAndroid = /Android/i.test(navigator.userAgent || '');
  const inStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;

  return uaAndroid && inStandalone;
}

function isDesktopPWA() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
    return standalone && !/Android/i.test(navigator.userAgent || '');
  } catch {
    return false;
  }
}

// Check if we need offline flags
function isOfflinePrintOrder(order) {
  return Boolean(order?.offline || order?.offlineOperationId || order?.syncStatus === 'QUEUED');
}

function getPrintJobMeta(order, kind = 'bill', target = 'default') {
  const offline = isOfflinePrintOrder(order);
  const orderId = !offline && order?.id ? String(order.id) : undefined;
  const offlineOperationId = order?.offlineOperationId || (offline && order?.id ? String(order.id) : undefined);
  const orderNo = order?.orderNo || order?.order_no;
  const ref = String(offlineOperationId || orderId || orderNo || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '').slice(-48);
  const baseTargetKey = String(target || 'default').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const manualSuffix = order?._manualPrint ? `manual-${Date.now()}` : '';
  const targetKey = String(manualSuffix ? `${baseTargetKey}-${manualSuffix}` : baseTargetKey).slice(0, 48);

  return {
    jobId: `print:${kind}:${targetKey}:${ref}`,
    orderId,
    offlineOperationId,
    orderNo,
    printTarget: targetKey,
  };
}

function fallbackRestaurantProfile() {
  return {
    restaurant_name: Cookies.get('orgName') || Cookies.get('clientName') || 'CafeQR',
    bill_footer_enabled: true,
    timezone: Cookies.get('timezone'),
  };
}

async function ensurePrinterConfigured() {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const n = navigator;

    const hasUsb = n?.usb && (await n.usb.getDevices()).length > 0;
    const hasSerial = n?.serial && (await n.serial.getPorts()).length > 0;

    const hasRelay =
      !!localStorage.getItem('PRINT_RELAY_URL') && !!localStorage.getItem('PRINTER_IP');

    if (hasUsb || hasSerial || hasRelay) return true;
    if (isNativeAndroid()) return true;
    return false;
  } catch {
    return false;
  }
}

let cachedLogoGrid = null;

export default function KotPrint({ order, onClose, onPrint, autoPrint = true, kind = 'bill' }) {
  const currencyDecimals = useCurrencyDecimals();
  const currencySymbol = useCurrencySymbol();
  const [status, setStatus] = useState('');
  const [outputOverride, setOutputOverride] = useState('DEFAULT');
  const [fullOrder, setFullOrder] = useState(() => mergeOrderForPrint(order, null));
  const [bill] = useState(order?.bill || null);
  const [restaurantProfile, setRestaurantProfile] = useState(() => fallbackRestaurantProfile());
  const [loadingData, setLoadingData] = useState(true);

  const ranRef = useRef(false);
  const lockRef = useRef(false);
  const nonRetryableRef = useRef(false);

  const isClient = typeof window !== 'undefined';
  const androidPwa = isClient && isAndroidPWA();
  const desktopPwa = isClient && isDesktopPWA();
  const printerReady = isClient ? localStorage.getItem('PRINTER_READY') : null;

  const closeAfterPrint = useCallback(() => {
    if (!autoPrint) onClose?.();
  }, [autoPrint, onClose]);

  useEffect(() => {
    ranRef.current = false;
    lockRef.current = false;
    nonRetryableRef.current = false;
    setStatus('');
  }, [order?.id, kind]);

  // Signal the cloud print station to pause/resume while a local print is active
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('cafeqr-local-print-active'));
    return () => {
      window.dispatchEvent(new CustomEvent('cafeqr-local-print-done'));
    };
  }, []);

  useEffect(() => {
    setFullOrder(prev => {
      if (prev?.id && order?.id && prev.id === order.id) {
        return mergeOrderForPrint(order, prev);
      }
      return mergeOrderForPrint(order, null);
    });
  }, [order]);

  useEffect(() => {
    if (!androidPwa) return;
    const onKey = (ev) => {
      if (ev.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [androidPwa, onClose]);

  useEffect(() => {
    let alive = true;

    (async () => {
      // ── Sync customized print templates from backend BEFORE building text ──
      // This ensures buildKotText() / buildReceiptText() use the template settings
      // (paper width, columns, font sizes, header/footer, visibility toggles)
      // saved in Templates & Paper, rather than hardcoded defaults.
      ensurePrintTemplatesSynced().catch(() => null);

      try {
        const { data: cfgRes } = await api.get('/api/v1/configurations');
        if (alive && cfgRes.data) {
          const cfg = cfgRes.data;
          let logoBitmap = cfg.printLogoBitmap;
          let logoCols = cfg.printLogoCols;
          let logoRows = cfg.printLogoRows;
          let logoBase64 = null;

          if (cfg.logoUrl) {
            try {
              if (cachedLogoGrid && cachedLogoGrid.url === cfg.logoUrl) {
                logoBitmap = cachedLogoGrid.bitmap;
                logoCols = cachedLogoGrid.cols;
                logoRows = cachedLogoGrid.rows;
                logoBase64 = cfg.logoUrl;
              } else {
                const grid = await logoUrlToBitmapGrid(cfg.logoUrl);
                if (grid) {
                  logoBitmap = grid.bitmap;
                  logoCols = grid.cols;
                  logoRows = grid.rows;
                  logoBase64 = cfg.logoUrl;
                  cachedLogoGrid = { ...grid, url: cfg.logoUrl };
                }
              }
            } catch (err) {
              console.warn('Failed to convert logoUrl to bitmap grid:', err);
            }
          }

          setRestaurantProfile({
            restaurant_name: cfg.restaurantName || Cookies.get('orgName') || Cookies.get('clientName'),
            shipping_address_line1: cfg.shippingAddressLine1,
            shipping_address_line2: cfg.shippingAddressLine2,
            shipping_city: cfg.shippingCity,
            shipping_address_state: cfg.shippingState || cfg.shippingAddressState,
            shipping_pincode: cfg.shippingPincode,
            phone: cfg.phone,
            gstin: cfg.gstin,
            tax_enabled: cfg.taxEnabled,
            tax_label_global: cfg.taxLabelGlobal || 'GST',
            tax_rates: cfg.taxRates || [],
            tax_split_enabled: cfg.taxSplitEnabled === true,
            fssai_license: cfg.fssaiLicense,
            bill_footer_text: cfg.billFooter || cfg.billFooterText,
            bill_footer_enabled: cfg.billFooterEnabled !== false,
            receipt_cols: cfg.printCols,
            currency_code: cfg.currencyCode,
            currency_decimals: cfg.currencyDecimalPlaces,
            print_logo_bitmap: logoBitmap,
            print_logo_cols: logoCols,
            print_logo_rows: logoRows,
            logo_base64: logoBase64 || (logoBitmap ? bitmapToPngBase64(logoBitmap, logoCols, logoRows) : null),
            upi_id: cfg.upiId || '',
            upi_payee_name: cfg.upiPayeeName || '',
            timezone: cfg.timezone || Cookies.get('timezone')
          });
          if (typeof window !== 'undefined') {
            localStorage.setItem('PRINT_UPI_ID', String(cfg.upiId || '').trim());
            localStorage.setItem('PRINT_UPI_PAYEE_NAME', String(cfg.upiPayeeName || '').trim());
          }
        }
      } catch (err) {
        if (err?.code !== 'OFFLINE_CACHE_MISS') {
          console.warn('Unable to hydrate print configuration:', err?.message || err);
        }
        if (alive) {
          setRestaurantProfile((current) => current || fallbackRestaurantProfile());
        }
      } finally {
        if (alive) setLoadingData(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [order]);

  const doPrint = useCallback(async () => {
    if (lockRef.current) return false;
    lockRef.current = true;

    try {
      // Open-price lines: swap in the per-order custom name (per KOT/bill template flag) before any renderer sees the order.
      const normalizedOrder = applyLineCustomNames(mergeOrderForPrint(fullOrder, order), kind === 'kot' ? 'KOT' : 'RECEIPT');
      const isEdited = Boolean(normalizedOrder?.is_edited || normalizedOrder?.isEdited || order?.is_edited || order?.isEdited);
      const isManual = Boolean(order?._manualPrint);
      if (!isManual && autoPrint && normalizedOrder?.id && hasPrintedRecently(normalizedOrder.id, kind, isEdited)) {
        console.log('[kot-print] Order already printed recently, skipping autoPrint:', normalizedOrder.id);
        onPrint?.();
        closeAfterPrint();
        return true;
      }

      // Always mark printed locally and suppress cloud job once dispatched
      // A merged bill is not an order: it has no print jobs of its own to suppress.
      if (normalizedOrder?.id && !normalizedOrder.isCombinedBill) {
        markPrinted(normalizedOrder.id, kind);
        markCloudPrintJobPrinted({ id: normalizedOrder.id }, kind).catch(() => null);
      }
      
      const baseDocument = {
        order: normalizedOrder,
        restaurant: restaurantProfile,
        bill,
      };
      const nativeOutput = outputOverride === 'DEFAULT' ? undefined : outputOverride;

      const onAndroidPWA = isAndroidPWA();
      // Never show browser print dialog — the gateway's auto-discovery
      // and winspool fallback handle silent printing automatically.
      const allowSystemDialog = false;
      const scale = 'normal';

      const printDefaults = readJson('PRINT_DEFAULTS', {});
      const masterKotEnabled = typeof window !== 'undefined' &&
        (localStorage.getItem('PRINT_MASTER_KOT_ENABLED') === '1' || printDefaults?.printMasterKot === true);
      const routingActive = kotRoutesEnabled() || masterKotEnabled;

      if (kind !== 'kot' || !routingActive) {
        const text =
          kind === 'kot'
            ? buildKotText(normalizedOrder, restaurantProfile)
            : buildReceiptText(normalizedOrder, bill, restaurantProfile);

        if (onAndroidPWA) {
          try {
            await printUniversal({
              text,
              allowPrompt: true,
              allowSystemDialog: true,
              scale,
              jobKind: kind,
              outputFormat: nativeOutput,
              document: baseDocument,
              ...getPrintJobMeta(normalizedOrder, kind, 'main'),
            });
            onPrint?.();
            return true;
          } catch (e) {
            setStatus('✗ ' + (e.message || 'Printing failed'));
            return false;
          }
        }

        const suppressLegacyIp = hasNewNonNetworkAndroidProfileForKind(kind);
        await printUniversal({
          text,
          relayUrl: suppressLegacyIp ? undefined : ((typeof window !== 'undefined' && localStorage.getItem('PRINT_RELAY_URL')) || undefined),
          ip: suppressLegacyIp ? undefined : ((typeof window !== 'undefined' && localStorage.getItem('PRINTER_IP')) || undefined),
          port: Number((typeof window !== 'undefined' && localStorage.getItem('PRINTER_PORT')) || 9100),
          codepage: 0,
          allowPrompt: false,
          allowSystemDialog,
          scale,
          jobKind: kind,
          outputFormat: nativeOutput,
          document: baseDocument,
          ...getPrintJobMeta(normalizedOrder, kind, 'main'),
        });

        onPrint?.();
        closeAfterPrint();
        return true;
      }

      const allRoutes = readJson('PRINT_KOT_ROUTES_V1', []);
      const routes = allRoutes.filter((r) => r && (
        r.enabled === true ||
        (r.enabled !== false && (r.printerNames?.length > 0 || r.profileIds?.length > 0 || r.btAddresses?.length > 0)) ||
        (Array.isArray(r.categories) && r.categories.length > 0 && (r.printerNames?.length > 0 || r.profileIds?.length > 0 || r.btAddresses?.length > 0))
      ));
      const allOrderItems = rawItemsFromOrder(normalizedOrder);
      const allProfiles = readJson('PRINT_PROFILES', []);
      const profileMap = new Map(allProfiles.map(p => [p.id, p]));
      const matchedItemIds = new Set();

      // --- 1. Print Consolidated Master KOT (if enabled) ---
      if (masterKotEnabled) {
        const masterKotProfileIds = readJson('PRINT_MASTER_KOT_PROFILE_IDS', printDefaults?.masterKotProfileIds || []);
        const masterKotPrinters = readJson('PRINT_MASTER_KOT_PRINTERS', []);
        const masterKotBtAddrs = readJson('PRINT_MASTER_KOT_BT_ADDRESSES', []);

        const masterProfiles = (masterKotProfileIds || []).map(id => profileMap.get(id)).filter(Boolean);
        let masterWinPrinterNames = masterProfiles.filter(p => p.connectionType === 'WINDOWS_QUEUE').map(p => p.windowsPrinterName).filter(Boolean);
        const masterIpPrinters = masterProfiles.filter(p => p.connectionType === 'NETWORK').map(p => ({ ip: p.host, port: Number(p.port || 9100), copies: Math.max(1, Number(p.copies || 1)) })).filter(p => p.ip);
        let masterBtPrinters = masterProfiles.filter(p => p.connectionType === 'BLUETOOTH_COM' || p.connectionType === 'BLUETOOTH').map(p => ({ addr: p.btAddress || p.macAddress || p.comPort, copies: Math.max(1, Number(p.copies || 1)) })).filter(p => p.addr);
        const masterUsbTargets = masterProfiles.map(p => {
          const ex = extractProfilePrintTargets(p);
          return ex.usbTarget ? { target: ex.usbTarget, copies: Math.max(1, Number(p.copies || 1)) } : null;
        }).filter(Boolean);
        const masterTransportTargets = masterProfiles.map(p => {
          const ex = extractProfilePrintTargets(p);
          return ex.transportTarget ? { target: ex.transportTarget, copies: Math.max(1, Number(p.copies || 1)) } : null;
        }).filter(Boolean);

        for (const addr of masterKotBtAddrs) {
          if (typeof addr === 'string' && addr && !masterBtPrinters.some(b => b.addr === addr)) {
            masterBtPrinters.push({ addr, copies: 1 });
          }
        }

        for (const pName of masterKotPrinters) {
          if (typeof pName === 'string' && pName && !masterWinPrinterNames.includes(pName)) {
            masterWinPrinterNames.push(pName);
          }
        }

        if (masterWinPrinterNames.length === 0 && masterIpPrinters.length === 0 && masterBtPrinters.length === 0) {
          const defaultWin = readJson('PRINT_WIN_PRINTER_NAMES_KOT', []);
          if (defaultWin.length > 0) {
            masterWinPrinterNames = [...defaultWin];
          } else {
            const singleWinKot = typeof window !== 'undefined' ? localStorage.getItem('PRINT_WIN_PRINTER_NAME_KOT') : null;
            if (singleWinKot) {
              masterWinPrinterNames.push(singleWinKot);
            } else {
              const singleWinBill = typeof window !== 'undefined' ? localStorage.getItem('PRINT_WIN_PRINTER_NAME') : null;
              if (singleWinBill) masterWinPrinterNames.push(singleWinBill);
            }
          }
        }

        // On Native Android, always ensure masterBtPrinters has the paired KOT Bluetooth printer if no BT/IP/USB/transport printer was resolved
        if (isNativeAndroid() && masterBtPrinters.length === 0 && masterIpPrinters.length === 0 && masterUsbTargets.length === 0 && masterTransportTargets.length === 0) {
          const defaultBt = readJson('BT_PRINTER_ADDRS_KOT', []);
          const singleBt = typeof window !== 'undefined' ? (localStorage.getItem('BT_PRINTER_ADDR_KOT') || localStorage.getItem('BT_PRINTER_ADDR')) : null;
          if (defaultBt.length > 0) {
            masterBtPrinters = defaultBt.map(addr => ({ addr, copies: 1 }));
          } else if (singleBt) {
            masterBtPrinters = [{ addr: singleBt, copies: 1 }];
          }
        }

        const masterOrder = {
          ...normalizedOrder,
          restaurant_name: `${restaurantProfile?.restaurant_name || normalizedOrder.restaurant_name || ''} [MASTER KOT]`.trim(),
        };
        const masterProfile = {
          ...restaurantProfile,
          restaurant_name: masterOrder.restaurant_name,
        };
        const text = buildKotText(masterOrder, masterProfile);

        const hasMasterTargets = masterWinPrinterNames.length > 0 || masterIpPrinters.length > 0 || masterBtPrinters.length > 0 || masterUsbTargets.length > 0 || masterTransportTargets.length > 0;

        if (hasMasterTargets || onAndroidPWA || isNativeAndroid()) {
          // 1. Direct Network (LAN IP) printers
          for (const t of masterIpPrinters) {
            try {
              await printUniversal({
                text,
                relayUrl: (typeof window !== 'undefined' && localStorage.getItem('PRINT_RELAY_URL')) || undefined,
                ip: t.ip,
                port: t.port,
                copies: t.copies,
                codepage: 0,
                allowPrompt: false,
                allowSystemDialog: false,
                scale,
                jobKind: 'kot',
                outputFormat: nativeOutput,
                document: { ...baseDocument, order: masterOrder },
                ...getPrintJobMeta(masterOrder, 'kot', `master-kot-net-${t.ip}`),
              });
            } catch (e) {
              console.warn('[print] master kot net fail:', e);
            }
          }

          // 2. Windows Queue / WebUSB printers (skip on Native Android)
          if (!isNativeAndroid() && masterWinPrinterNames.length > 0) {
            try {
              await printUniversal({
                text,
                codepage: 0,
                allowPrompt: false,
                allowSystemDialog,
                scale,
                jobKind: 'kot',
                outputFormat: nativeOutput,
                document: { ...baseDocument, order: masterOrder },
                winPrinterNames: masterWinPrinterNames.length > 0 ? masterWinPrinterNames : undefined,
                ...getPrintJobMeta(masterOrder, 'kot', `master-kot-win-${masterWinPrinterNames.join('-')}`),
              });
            } catch (e) {
              console.warn('[print] master kot win fail:', e);
            }
          }

          // 3. Bluetooth printers
          if (masterBtPrinters.length > 0) {
            for (const t of masterBtPrinters) {
              try {
                await printUniversal({
                  text,
                  codepage: 0,
                  allowPrompt: false,
                  allowSystemDialog,
                  scale,
                  jobKind: 'kot',
                  copies: t.copies,
                  outputFormat: nativeOutput,
                  document: { ...baseDocument, order: masterOrder },
                  btAddresses: [t.addr],
                  ...getPrintJobMeta(masterOrder, 'kot', `master-kot-bt-${t.addr}`),
                });
              } catch (e) {
                console.warn('[print] master kot bt fail:', e);
              }
            }
          }

          // 3b. Pinned Android USB printers
          for (const entry of masterUsbTargets) {
            try {
              await printUniversal({
                text,
                codepage: 0,
                allowPrompt: false,
                allowSystemDialog: false,
                scale,
                jobKind: 'kot',
                copies: entry.copies,
                outputFormat: nativeOutput,
                document: { ...baseDocument, order: masterOrder },
                usbTargets: [entry.target],
                ...getPrintJobMeta(masterOrder, 'kot', `master-kot-usb-${entry.target.vendorId}-${entry.target.productId}`),
              });
            } catch (e) {
              console.warn('[print] master kot usb fail:', e);
            }
          }

          // 3c. Phase 4 Android transports (USB_SERIAL, BLUETOOTH_BLE, built-in SDKs, IPP)
          for (const entry of masterTransportTargets) {
            try {
              await printUniversal({
                text,
                codepage: 0,
                allowPrompt: false,
                allowSystemDialog: false,
                scale,
                jobKind: 'kot',
                copies: entry.copies,
                outputFormat: nativeOutput,
                document: { ...baseDocument, order: masterOrder },
                transportTargets: [entry.target],
                ...getPrintJobMeta(masterOrder, 'kot', `master-kot-tr-${entry.target.connectionType}`),
              });
            } catch (e) {
              console.warn('[print] master kot transport fail:', e);
            }
          }

          // 4. Android native or PWA fallback if no specific targets were dispatched
          if ((isNativeAndroid() || onAndroidPWA) && !masterIpPrinters.length && !masterBtPrinters.length && !masterUsbTargets.length && !masterTransportTargets.length) {
            try {
              await printUniversal({
                text,
                allowPrompt: false,
                allowSystemDialog: false,
                scale,
                jobKind: 'kot',
                outputFormat: nativeOutput,
                document: { ...baseDocument, order: masterOrder },
                ...getPrintJobMeta(masterOrder, 'kot', 'master-kot-android'),
              });
            } catch (e) {
              console.warn('[print] master kot android fail:', e);
            }
          }
        }
      }

      // --- 2. Print Kitchen Routes or Default Fallback KOT ---
      if (!routes.length) {
        const text = buildKotText(normalizedOrder, restaurantProfile);

        if (onAndroidPWA) {
          try {
            await printUniversal({
              text,
              allowPrompt: true,
              allowSystemDialog: true,
              scale,
              jobKind: 'kot',
              outputFormat: nativeOutput,
              document: baseDocument,
              ...getPrintJobMeta(normalizedOrder, 'kot', 'main'),
            });
            onPrint?.();
            return true;
          } catch (e) {
            setStatus('✗ ' + (e.message || 'Printing failed'));
            return false;
          }
        }

        await printUniversal({
          text,
          allowPrompt: false,
          allowSystemDialog,
          scale,
          codepage: 0,
          jobKind: 'kot',
          outputFormat: nativeOutput,
          document: baseDocument,
          ...getPrintJobMeta(normalizedOrder, 'kot', 'main'),
        });

        onPrint?.();
        closeAfterPrint();
        return true;
      }

      for (const r of routes) {
        // If route specifies orderTypes, verify this order matches (e.g. DINE_IN, TAKEAWAY, DELIVERY)
        if (Array.isArray(r.orderTypes) && r.orderTypes.length > 0) {
          const rawType = String(
            normalizedOrder?.fulfillmentType ||
            normalizedOrder?.fulfillment_type ||
            normalizedOrder?.orderType ||
            normalizedOrder?.order_type ||
            (normalizedOrder?.tableNumber && normalizedOrder?.tableNumber !== 'COUNTER' ? 'DINE_IN' : 'TAKEAWAY')
          ).toUpperCase();
          const matchesOrderType = r.orderTypes.some((t) => {
            const ot = String(t).toUpperCase();
            if (ot === rawType) return true;
            if (ot === 'DINE_IN' && (rawType === 'TABLE' || rawType === 'DINEIN')) return true;
            if (ot === 'TAKEAWAY' && (rawType === 'PARCEL' || rawType === 'COUNTER')) return true;
            return false;
          });
          if (!matchesOrderType) continue;
        }

        const cats = Array.isArray(r.categories) ? r.categories : [];
        const norm = (s) => String(s || '').trim().toUpperCase();
        const catSet = new Set(cats.map(norm));
        const subset = allOrderItems.filter((oi) => {
          const name = norm(getItemCategoryName(oi));
          const id = norm(getItemCategoryId(oi));
          if (catSet.has(name) || (id && catSet.has(id))) return true;
          // Partial name match fallback (e.g. "Meals" matching "Meals & Combos")
          if (name) {
            for (const c of catSet) {
              if (c && (name.includes(c) || c.includes(name))) return true;
            }
          }
          return false;
        });
        if (!subset.length) continue;

        subset.forEach(oi => matchedItemIds.add(oi.id || oi.productId || oi.name || oi.clientLineId));

        const stationLabel = r.label || r.name || 'Kitchen';
        const routedOrder = {
          ...normalizedOrder,
          lines: subset,
          order_lines: subset,
          orderLines: subset,
          lineItems: subset,
          orderItems: subset,
          items: toLegacyItemsFromOrderItems(subset),
          restaurant_name: `${restaurantProfile?.restaurant_name || normalizedOrder.restaurant_name || ''} [${stationLabel}]`.trim(),
        };
        const routeProfile = {
          ...restaurantProfile,
          restaurant_name: routedOrder.restaurant_name,
        };
        const text = buildKotText(routedOrder, routeProfile);

        const routeProfiles = (r.profileIds || []).map(id => profileMap.get(id)).filter(Boolean);
        const routeWinPrinterNames = routeProfiles.filter(p => p.connectionType === 'WINDOWS_QUEUE').map(p => p.windowsPrinterName).filter(Boolean);
        const routeIpPrinters = routeProfiles.filter(p => p.connectionType === 'NETWORK').map(p => ({ ip: p.host, port: Number(p.port || 9100), copies: Math.max(1, Number(r.copies || p.copies || 1)) })).filter(p => p.ip);
        const routeBtPrinters = routeProfiles.filter(p => p.connectionType === 'BLUETOOTH_COM' || p.connectionType === 'BLUETOOTH').map(p => p.btAddress || p.macAddress || p.comPort).filter(Boolean);
        const routeUsbTargets = routeProfiles.map(p => {
          const ex = extractProfilePrintTargets(p);
          return ex.usbTarget ? { target: ex.usbTarget, copies: Math.max(1, Number(r.copies || p.copies || 1)) } : null;
        }).filter(Boolean);
        const routeTransportTargets = routeProfiles.map(p => {
          const ex = extractProfilePrintTargets(p);
          return ex.transportTarget ? { target: ex.transportTarget, copies: Math.max(1, Number(r.copies || p.copies || 1)) } : null;
        }).filter(Boolean);
        if (Array.isArray(r.btAddresses)) r.btAddresses.filter(Boolean).forEach(a => routeBtPrinters.push(a));

        const routeNet = getRouteNetworkTargets(r);
        if (routeNet.targets.length) routeNet.targets.forEach(t => routeIpPrinters.push({ ip: t.ip, port: t.port, copies: Math.max(1, Number(r.copies || 1)) }));
        if (Array.isArray(r.printerNames)) r.printerNames.forEach(n => routeWinPrinterNames.push(n));

        const uniqWin = [...new Set(routeWinPrinterNames)];
        const uniqBt = [...new Set(routeBtPrinters)];

        // On Native Android, fall back to default paired Bluetooth KOT printer if route has no explicit Bluetooth/IP/USB/transport target
        if (isNativeAndroid() && uniqBt.length === 0 && routeIpPrinters.length === 0 && routeUsbTargets.length === 0 && routeTransportTargets.length === 0) {
          const defaultBt = readJson('BT_PRINTER_ADDRS_KOT', []);
          const singleBt = typeof window !== 'undefined' ? (localStorage.getItem('BT_PRINTER_ADDR_KOT') || localStorage.getItem('BT_PRINTER_ADDR')) : null;
          if (defaultBt.length > 0) {
            defaultBt.forEach(addr => uniqBt.push(addr));
          } else if (singleBt) {
            uniqBt.push(singleBt);
          }
        }

        let printedRoute = false;

        for (const t of routeIpPrinters) {
          await printUniversal({
            text,
            relayUrl: routeNet.relayUrl || (typeof window !== 'undefined' && localStorage.getItem('PRINT_RELAY_URL')) || undefined,
            ip: t.ip,
            port: t.port,
            copies: t.copies,
            codepage: 0,
            allowPrompt: false,
            allowSystemDialog: false,
            scale,
            jobKind: 'kot',
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: routedOrder },
            ...getPrintJobMeta(routedOrder, 'kot', `route-net-${r.id || r.name || t.ip}`),
          });
          printedRoute = true;
        }

        if (!isNativeAndroid() && uniqWin.length) {
          await printUniversal({
            text,
            codepage: 0,
            allowPrompt: false,
            allowSystemDialog,
            scale,
            jobKind: 'kot',
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: routedOrder },
            winPrinterNames: uniqWin,
            ...getPrintJobMeta(routedOrder, 'kot', `route-win-${r.id || r.name || uniqWin.join('-')}`),
          });
          printedRoute = true;
        }

        if (uniqBt.length) {
          await printUniversal({
            text,
            codepage: 0,
            allowPrompt: false,
            allowSystemDialog,
            scale,
            jobKind: 'kot',
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: routedOrder },
            btAddresses: uniqBt,
            ...getPrintJobMeta(routedOrder, 'kot', `route-bt-${r.id || r.name || uniqBt.join('-')}`),
          });
          printedRoute = true;
        }

        for (const entry of routeUsbTargets) {
          await printUniversal({
            text,
            codepage: 0,
            allowPrompt: false,
            allowSystemDialog: false,
            scale,
            jobKind: 'kot',
            copies: entry.copies,
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: routedOrder },
            usbTargets: [entry.target],
            ...getPrintJobMeta(routedOrder, 'kot', `route-usb-${r.id || r.name || entry.target.vendorId}`),
          });
          printedRoute = true;
        }

        for (const entry of routeTransportTargets) {
          await printUniversal({
            text,
            codepage: 0,
            allowPrompt: false,
            allowSystemDialog: false,
            scale,
            jobKind: 'kot',
            copies: entry.copies,
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: routedOrder },
            transportTargets: [entry.target],
            ...getPrintJobMeta(routedOrder, 'kot', `route-tr-${r.id || r.name || entry.target.connectionType}`),
          });
          printedRoute = true;
        }

        if (!printedRoute && onAndroidPWA) {
          try {
            await printUniversal({
              text,
              allowPrompt: true,
              allowSystemDialog: true,
              scale,
              jobKind: 'kot',
              outputFormat: nativeOutput,
              document: { ...baseDocument, order: routedOrder },
              ...getPrintJobMeta(routedOrder, 'kot', `route-${r.id || r.name || r.label || 'android'}`),
            });
          } catch (e) {
            console.error(e);
          }
          printedRoute = true;
        } else if (!printedRoute && isNativeAndroid()) {
          try {
            await printUniversal({
              text,
              allowPrompt: false,
              allowSystemDialog: false,
              scale,
              jobKind: 'kot',
              outputFormat: nativeOutput,
              document: { ...baseDocument, order: routedOrder },
              ...getPrintJobMeta(routedOrder, 'kot', `route-${r.id || r.name || r.label || 'android-native'}`),
            });
          } catch (e) {
            console.error(e);
          }
          printedRoute = true;
        } else if (!printedRoute) {
          await printUniversal({
            text,
            relayUrl: (typeof window !== 'undefined' && localStorage.getItem('PRINT_RELAY_URL')) || undefined,
            ip: (typeof window !== 'undefined' && localStorage.getItem('PRINTER_IP')) || undefined,
            port: Number((typeof window !== 'undefined' && localStorage.getItem('PRINTER_PORT')) || 9100),
            codepage: 0,
            allowPrompt: false,
            allowSystemDialog,
            scale,
            jobKind: 'kot',
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: routedOrder },
            ...getPrintJobMeta(routedOrder, 'kot', `route-default-${r.id || r.name || 'fallback'}`),
          });
        }
      }

      const unroutedItems = allOrderItems.filter(oi => !matchedItemIds.has(oi.id || oi.productId || oi.name || oi.clientLineId));
      if (unroutedItems.length > 0) {
        const fallbackOrder = {
          ...normalizedOrder,
          lines: unroutedItems,
          order_items: unroutedItems,
          orderLines: unroutedItems,
          lineItems: unroutedItems,
          orderItems: unroutedItems,
          items: toLegacyItemsFromOrderItems(unroutedItems),
        };
        const text = buildKotText(fallbackOrder, restaurantProfile);

        // Determine specific fallback printer if available, rather than broadcasting to all KOT printers
        const primaryFallbackKotPrinter = typeof window !== 'undefined'
          ? (localStorage.getItem('PRINT_WIN_PRINTER_NAME_KOT') || localStorage.getItem('PRINT_WIN_PRINTER_NAME'))
          : null;
        const fallbackWinPrinters = primaryFallbackKotPrinter ? [primaryFallbackKotPrinter] : undefined;

        if (onAndroidPWA) {
          try {
            await printUniversal({
              text,
              allowPrompt: true,
              allowSystemDialog: true,
              scale,
              jobKind: 'kot',
              outputFormat: nativeOutput,
              document: { ...baseDocument, order: fallbackOrder },
              winPrinterNames: fallbackWinPrinters,
              ...getPrintJobMeta(fallbackOrder, 'kot', 'fallback-android'),
            });
          } catch (e) {
            console.error(e);
          }
        } else {
          const suppressLegacyKotIp = hasNewNonNetworkAndroidProfileForKind('kot');
          await printUniversal({
            text,
            relayUrl: suppressLegacyKotIp ? undefined : ((typeof window !== 'undefined' && localStorage.getItem('PRINT_RELAY_URL')) || undefined),
            ip: suppressLegacyKotIp ? undefined : ((typeof window !== 'undefined' && localStorage.getItem('PRINTER_IP')) || undefined),
            port: Number((typeof window !== 'undefined' && localStorage.getItem('PRINTER_PORT')) || 9100),
            allowPrompt: false,
            allowSystemDialog,
            scale,
            codepage: 0,
            jobKind: 'kot',
            outputFormat: nativeOutput,
            document: { ...baseDocument, order: fallbackOrder },
            winPrinterNames: fallbackWinPrinters,
            ...getPrintJobMeta(fallbackOrder, 'kot', 'fallback-main'),
          });
        }
      }


      onPrint?.();
      closeAfterPrint();
      return true;
    } catch (e) {
      if (!autoPrint) {
        try {
          await downloadTextAndShare(fullOrder, bill, restaurantProfile);
          onPrint?.();
          return true;
        } catch {
        }
      }
      const message = e?.message || '';
      if (e?.code === 'PRINTER_NOT_CONFIGURED' || message.includes('printer configured. Open Settings')) {
        nonRetryableRef.current = true;
        const documentName = kind === 'kot' ? 'KOT' : kind === 'invoice' ? 'Invoice' : 'Bill';
        setStatus(`✗ No ${documentName} printer configured. Open Settings > Hardware.`);
        return false;
      }
      if (message.includes('NO_PRINTER_CONFIGURED') || message.includes('NO_WIN_PRINTER')) {
        console.warn('[print] printer not configured:', message);
        setStatus('Order saved. Printer not configured.');
        return false;
      }
      if (message.includes('PRINT_HUB_UNREACHABLE')) {
        console.warn('[print] PrintHub unreachable:', message);
        setStatus('Order saved. PrintHub is not running.');
        return false;
      }
      if (message.includes('PRINT_HUB_FAILED')) {
        console.warn('[print] PrintHub failed:', message);
        setStatus('Order saved. Printer rejected the job.');
        return false;
      }
      console.error('[print] failed:', e);
      setStatus('Printing failed. Order remains saved.');
      return false;
    } finally {
      setTimeout(() => {
        lockRef.current = false;
      }, 600);
    }
  }, [fullOrder, order, bill, restaurantProfile, onPrint, kind, closeAfterPrint, autoPrint, outputOverride]);

  useEffect(() => {
    if (!autoPrint || !order?.id || loadingData) return;

    const id = order.id;
    const isEdited = Boolean(order?.is_edited || order?.isEdited);
    const isManual = Boolean(order?._manualPrint);
    if (!isManual && hasPrintedRecently(id, kind, isEdited)) return;
    if (ranRef.current) return;
    ranRef.current = true;

    // Dispatch event to pause cloud print station while local print executes
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cafeqr-local-print-active'));
    }

    (async () => {
      try {
        const printed = await doPrint();
        if (printed) {
          markPrinted(id, kind);
          if (id) {
            markCloudPrintJobPrinted({ id }, kind).catch(() => null);
          }
          // Notify cloud print station that local print is done
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('cafeqr-local-print-done'));
          }
        } else if (!nonRetryableRef.current) {
          ranRef.current = false;
        }
      } catch {
        ranRef.current = false;
      }
    })();
  }, [autoPrint, loadingData, order?.id, order?._manualPrint, order?.is_edited, order?.isEdited, kind, doPrint]);

  if (androidPwa) {
    const amount = Number(
      bill?.total_amount ?? fullOrder?.total_amount ?? 0
    );

    return (
      <div className="pwa-print-backdrop">
        <div className="pwa-print-card" role="dialog" aria-modal="true">
          <div className="pwa-print-head">
            <h3>Print Bill / KOT</h3>
            <button className="x" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
          <div className="pwa-preview">
            <pre>{`Order: #${(fullOrder?.orderNo || '').slice(-6).toUpperCase()}
Type: ${getOrderTypeLabelLocal(fullOrder)}
Amount: ${currencySymbol}${amount.toFixed(currencyDecimals)}`}</pre>
          </div>
          {status ? (
            <div className={`note ${status.includes('✗') ? 'err' : 'ok'}`}>{status}</div>
          ) : null}
          <button className="primary" type="button" onClick={doPrint} disabled={loadingData}>
            {loadingData ? 'Loading...' : '🖨️ Print via Thermer'}
          </button>
        </div>
        <style jsx>{`
          .pwa-print-backdrop { position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(0,0,0,0.5); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 20px; }
          .pwa-print-card { background: white; border-radius: 16px; width: 100%; max-width: 400px; padding: 24px; box-shadow: 0 10px 25px rgba(0,0,0,0.1); }
          .pwa-print-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; }
          .pwa-print-head h3 { margin: 0; font-size: 18px; font-weight: 800; }
          .pwa-print-head .x { background: none; border: none; font-size: 20px; cursor: pointer; color: #94a3b8; }
          .pwa-preview { background: #f8fafc; border-radius: 12px; padding: 16px; margin-bottom: 20px; }
          .pwa-preview pre { margin: 0; font-family: monospace; font-size: 14px; color: #334155; line-height: 1.5; }
          .note { padding: 10px; border-radius: 8px; margin-bottom: 20px; font-size: 13px; font-weight: 600; text-align: center; }
          .note.ok { background: #f0fdf4; color: #16a34a; }
          .note.err { background: #fef2f2; color: #ef4444; }
          .primary { width: 100%; background: #f97316; color: white; border: none; padding: 14px; border-radius: 12px; font-weight: 700; cursor: pointer; transition: 0.2s; }
          .primary:disabled { opacity: 0.7; cursor: not-allowed; }
        `}</style>
      </div>
    );
  }

  if (desktopPwa && !printerReady) {
    return (
      <div className="kot-overlay">
        <div className="kot-modal">
          <div className="kot-header">
            <h2>Printer setup</h2>
          </div>
          <p>Select your USB/Serial/Network printer once to enable silent printing.</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="primary"
              onClick={async () => {
                const ok = await ensurePrinterConfigured();
                setStatus(ok ? '✓ Printer saved' : '✗ Setup cancelled');
                if (ok) {
                  await doPrint();
                }
              }}
            >
              Select printer
            </button>
            <button onClick={onClose}>Skip</button>
          </div>
          {status && <div style={{ marginTop: 12 }}>{status}</div>}
        </div>
        <style jsx>{`
          .kot-overlay { position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 9999; }
          .kot-modal { background: white; padding: 24px; border-radius: 16px; width: 90%; max-width: 400px; box-shadow: 0 10px 25px rgba(0,0,0,0.1); }
          .kot-header { margin-bottom: 16px; }
          .kot-header h2 { margin: 0; font-size: 20px; font-weight: 800; }
          .primary { background: #f97316; color: white; border: none; padding: 10px 20px; border-radius: 8px; font-weight: 700; cursor: pointer; }
        `}</style>
      </div>
    );
  }

  if (autoPrint && !status) return null;

  return (
    <div className="kot-overlay">
      <div className="kot-modal">
        <div className="kot-header">
          <h2>{loadingData ? 'Loading Data...' : (status ? 'Print Status' : 'Printing...')}</h2>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
        {status && (
          <div className={`status ${status.includes('✗') ? 'error' : 'success'}`}>{status}</div>
        )}
        {!autoPrint && !loadingData && !status && (
          <div className="manual-print">
            {isNativePrintServicePaired() && (
              <div className="output-choice">
                {[
                  ['DEFAULT', 'Saved default'],
                  ['THERMAL', 'Thermal'],
                  ['REGULAR', 'Regular'],
                  ['BOTH', 'Both'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    className={outputOverride === value ? 'active' : ''}
                    onClick={() => setOutputOverride(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button className="print-now" onClick={doPrint}>
              Print {kind === 'kot' ? 'KOT' : 'Bill'}
            </button>
          </div>
        )}
      </div>
      <style jsx>{`
        .kot-overlay { position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 9999; }
        .kot-modal { background: white; padding: 24px; border-radius: 16px; width: 90%; max-width: 400px; }
        .kot-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
        .kot-header h2 { margin: 0; font-size: 18px; font-weight: 800; }
        .close-btn { background: none; border: none; font-size: 20px; cursor: pointer; color: #94a3b8; }
        .status { padding: 12px; border-radius: 8px; font-weight: 600; text-align: center; }
        .status.success { background: #f0fdf4; color: #16a34a; }
        .status.error { background: #fef2f2; color: #ef4444; }
        .manual-print { display: flex; flex-direction: column; gap: 14px; }
        .output-choice { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
        .output-choice button { min-height: 38px; border: 1px solid #dbe2ea; background: white; color: #475569; font-weight: 700; border-radius: 7px; cursor: pointer; }
        .output-choice button.active { border-color: #f97316; background: #fff7ed; color: #c2410c; }
        .print-now { min-height: 44px; border: 0; border-radius: 7px; background: #f97316; color: white; font-weight: 800; cursor: pointer; }
      `}</style>
    </div>
  );
}
