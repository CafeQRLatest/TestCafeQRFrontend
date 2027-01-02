import Cookies from 'js-cookie';
import { Capacitor } from '@capacitor/core';
import api from './api';
import { isKnownOffline } from './networkState';
import {
  printUniversal,
  isAndroidCapableProfile,
  extractProfilePrintTargets,
} from './printGateway';
import { buildKotText, buildReceiptText, applyLineCustomNames } from './printUtils';
import { bitmapToPngBase64, logoUrlToBitmapGrid } from './logoBitmap';
import { isNativePrintServicePaired } from './printServiceClient';
import { ensurePrintTemplatesSynced } from './printTemplateSync';

const isBrowser = () => typeof window !== 'undefined';
let cloudPrintFailureCount = 0;
let cloudPrintPausedUntil = 0;

function hasExplicitPrintStationFlag() {
  if (!isBrowser()) return false;
  return window.localStorage.getItem('CAFEQR_PRINT_STATION_ENABLED') === '1'
    || window.localStorage.getItem('CAFEQR_MAIN_OFFLINE_DEVICE') === '1';
}

function readJsonArray(key) {
  try {
    const raw = window.localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function isNativeAndroid() {
  if (!isBrowser()) return false;
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function hasAndroidPrinterConfig() {
  if (!isNativeAndroid()) return false;
  if (
    window.localStorage.getItem('BT_PRINTER_ADDR') ||
    window.localStorage.getItem('BT_PRINTER_ADDR_KOT') ||
    readJsonArray('BT_PRINTER_ADDRS_BILL').length ||
    readJsonArray('BT_PRINTER_ADDRS_KOT').length ||
    window.localStorage.getItem('PRINTER_IP') ||
    window.localStorage.getItem('PRINTER_IP_KOT')
  ) {
    return true;
  }
  const profiles = readJsonArray('PRINT_PROFILES');
  return profiles.some(p => isAndroidCapableProfile(p));
}

export function isAndroidPrintStationEnabled() {
  return isNativeAndroid() && (hasExplicitPrintStationFlag() || hasAndroidPrinterConfig());
}

function matchesProfileDocumentKind(profile, kind) {
  if (!profile || profile.enabled === false) return false;
  const docs = Array.isArray(profile.documents)
    ? profile.documents.map((d) => String(d || '').toUpperCase()).filter(Boolean)
    : [];
  if (docs.length === 0) return true;
  const k = String(kind || '').toLowerCase();
  if (k === 'kot') return docs.includes('KOT');
  if (k === 'invoice') return docs.includes('INVOICE') || docs.includes('BILL');
  if (k === 'bill') return docs.includes('BILL');
  return true;
}

const PENDING_PRINT_ACKS_KEY = 'CAFEQR_PENDING_PRINT_ACKS';

function readPendingPrintAcks() {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(PENDING_PRINT_ACKS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function writePendingPrintAcks(ids) {
  if (!isBrowser()) return;
  try {
    const unique = Array.from(new Set((ids || []).filter(Boolean))).slice(-50);
    if (unique.length) {
      window.localStorage.setItem(PENDING_PRINT_ACKS_KEY, JSON.stringify(unique));
    } else {
      window.localStorage.removeItem(PENDING_PRINT_ACKS_KEY);
    }
  } catch { }
}

async function ackPrintJobPrinted(jobId) {
  if (!jobId) return;
  const delays = [0, 1500, 4000];
  for (let i = 0; i < delays.length; i += 1) {
    if (delays[i] > 0) {
      await new Promise((resolve) => setTimeout(resolve, delays[i]));
    }
    try {
      await api.post(`/api/v1/print-jobs/${jobId}/printed`, null, {
        backgroundSync: true,
        skipAuthRedirect: true,
        skipOfflineQueue: true,
      });
      const remaining = readPendingPrintAcks().filter((id) => id !== jobId);
      writePendingPrintAcks(remaining);
      return true;
    } catch {
      // Retry on transient failures
    }
  }
  const pending = readPendingPrintAcks();
  if (!pending.includes(jobId)) {
    writePendingPrintAcks([...pending, jobId]);
  }
  return false;
}

export async function flushPendingPrintAcks() {
  if (!isBrowser() || isKnownOffline()) return;
  const pending = readPendingPrintAcks();
  if (!pending.length) return;
  const stillPending = [];
  for (const jobId of pending) {
    try {
      await api.post(`/api/v1/print-jobs/${jobId}/printed`, null, {
        backgroundSync: true,
        skipAuthRedirect: true,
        skipOfflineQueue: true,
      });
    } catch {
      stillPending.push(jobId);
    }
  }
  writePendingPrintAcks(stillPending);
}

export function getSupportedClaimKinds() {
  if (!isBrowser()) return [];
  const kinds = [];
  if (hasActiveLocalPrinter('kot')) kinds.push('KOT');
  if (hasActiveLocalPrinter('bill')) kinds.push('BILL');
  if (hasActiveLocalPrinter('invoice')) kinds.push('INVOICE');
  return kinds;
}

export function hasActiveLocalPrinter(kind = 'kot') {
  if (!isBrowser()) return false;
  if (window.localStorage.getItem('CAFEQR_PREFER_CLOUD_PRINT') === '1') return false;

  const k = String(kind || '').toLowerCase();
  const mode = window.localStorage.getItem('PRINTER_MODE');
  const isReady = window.localStorage.getItem('PRINTER_READY') === '1';

  // Native Print Service pairing
  if (isNativePrintServicePaired()) {
    return true;
  }

  // Check KOT category routing or master KOT configurations
  if (k === 'kot') {
    const routingOn = window.localStorage.getItem('PRINT_KOT_CATEGORY_ROUTING') === '1';
    const masterOn = window.localStorage.getItem('PRINT_MASTER_KOT_ENABLED') === '1';
    const legacyRoutes = readJsonArray('PRINT_KOT_ROUTES_V1');
    const hasActiveRoutes = legacyRoutes.some(r => r && r.enabled !== false && (r.printerNames?.length > 0 || r.profileIds?.length > 0 || r.btAddresses?.length > 0));
    const masterPrinters = readJsonArray('PRINT_MASTER_KOT_PRINTERS');
    const masterProfiles = readJsonArray('PRINT_MASTER_KOT_PROFILE_IDS');
    const masterBt = readJsonArray('PRINT_MASTER_KOT_BT_ADDRESSES');
    if ((routingOn && hasActiveRoutes) || (masterOn && (masterPrinters.length > 0 || masterProfiles.length > 0 || masterBt.length > 0))) {
      return true;
    }
  }

  // Windows Spooler check: Only valid on Windows OS with an active printer configured
  const isWindowsOS = typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent || navigator.platform || '');
  if (mode === 'winspool' || isWindowsOS) {
    const hasWinPrinter = Boolean(
      (k === 'kot' ? (window.localStorage.getItem('WIN_PRINTER_KOT') || window.localStorage.getItem('PRINT_WIN_PRINTER_NAME_KOT') || readJsonArray('PRINT_WIN_PRINTER_NAMES_KOT').length > 0)
                   : (window.localStorage.getItem('WIN_PRINTER_BILL') || window.localStorage.getItem('PRINT_WIN_PRINTER_NAME') || readJsonArray('PRINT_WIN_PRINTER_NAMES_BILL').length > 0)) ||
      window.localStorage.getItem('WIN_PRINTER_NAME') ||
      readJsonArray('PRINT_PROFILES').some(p => p && p.enabled !== false && p.connectionType === 'WINDOWS_QUEUE' && p.windowsPrinterName && matchesProfileDocumentKind(p, k))
    );
    if (hasWinPrinter) return true;
  }

  // WebUSB check
  if (mode === 'webusb') {
    return isReady;
  }

  // Native Android check: Valid with paired BT MAC address, Network IP, or active Profiles
  if (isNativeAndroid()) {
    const hasLegacyBt = k === 'kot'
      ? Boolean(window.localStorage.getItem('BT_PRINTER_ADDR_KOT') || window.localStorage.getItem('BT_PRINTER_ADDR') || readJsonArray('BT_PRINTER_ADDRS_KOT').length > 0)
      : Boolean(window.localStorage.getItem('BT_PRINTER_ADDR') || readJsonArray('BT_PRINTER_ADDRS_BILL').length > 0);
    if (hasLegacyBt) return true;

    const hasLegacyNet = k === 'kot'
      ? Boolean(window.localStorage.getItem('PRINTER_IP_KOT') || window.localStorage.getItem('PRINTER_IP'))
      : Boolean(window.localStorage.getItem('PRINTER_IP'));
    if (hasLegacyNet) return true;

    const profiles = readJsonArray('PRINT_PROFILES');
    const activeProfiles = profiles.filter(p => isAndroidCapableProfile(p));
    if (!activeProfiles.length) return false;

    if (k === 'kot') {
      const routingOn = window.localStorage.getItem('PRINT_KOT_CATEGORY_ROUTING') === '1';
      const masterOn = window.localStorage.getItem('PRINT_MASTER_KOT_ENABLED') === '1';
      if (routingOn || masterOn) return true;
      return activeProfiles.some(p => {
        const docs = Array.isArray(p.documents) ? p.documents : [];
        return docs.length === 0 || docs.includes('KOT');
      });
    }

    if (k === 'bill' || k === 'invoice') {
      return activeProfiles.some(p => {
        const docs = Array.isArray(p.documents) ? p.documents : [];
        return docs.length === 0 || docs.includes('BILL');
      });
    }

    return true;
  }

  // Check general active profiles (e.g. NETWORK / LAN printers across desktop/web)
  const profiles = readJsonArray('PRINT_PROFILES');
  if (profiles.some(p => p && p.enabled !== false && p.connectionType === 'NETWORK' && p.host && matchesProfileDocumentKind(p, k))) {
    return true;
  }

  return false;
}

export function localPrintWillHandleKind(kind) {
  if (!isBrowser()) return false;
  if (!['kot', 'bill', 'invoice'].includes(String(kind).toLowerCase())) return false;
  return hasActiveLocalPrinter(kind);
}

export function isPrintStationEnabled() {
  if (!isBrowser()) return false;
  
  if (window.localStorage.getItem('CAFEQR_PREFER_CLOUD_PRINT') === '1') {
    return false;
  }

  if (window.localStorage.getItem('CAFEQR_IS_CLIENT_TERMINAL') === '1') {
    return false;
  }

  if (hasExplicitPrintStationFlag()) {
    return true;
  }

  if (window.localStorage.getItem('CAFEQR_PRINT_STATION_DISABLED') === '1') {
    return false;
  }

  // Mobile Web / Mobile Browser check: Unless explicitly enabled via CAFEQR_PRINT_STATION_ENABLED === '1',
  // mobile web browsers (Waiters taking orders on phones/tablets) are default Order Placement Clients, NOT Print Stations.
  const isMobileUserAgent = typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  if (isMobileUserAgent && !isNativeAndroid()) {
    return false;
  }

  const hasAnyPrinterConfigured = Boolean(
    window.localStorage.getItem('PRINTER_READY') === '1' ||
    window.localStorage.getItem('PRINTER_MODE') ||
    window.localStorage.getItem('WIN_PRINTER_NAME') ||
    window.localStorage.getItem('WIN_PRINTER_KOT') ||
    window.localStorage.getItem('WIN_PRINTER_BILL') ||
    window.localStorage.getItem('BT_PRINTER_ADDR') ||
    window.localStorage.getItem('BT_PRINTER_ADDR_KOT') ||
    readJsonArray('PRINT_PROFILES').length > 0
  );

  return hasAnyPrinterConfigured;
}

export function isCloudPrintCoolingDown() {
  return Date.now() < cloudPrintPausedUntil;
}

function noteCloudPrintSuccess() {
  cloudPrintFailureCount = 0;
  cloudPrintPausedUntil = 0;
}

function noteCloudPrintFailure(error) {
  const status = error?.response?.status;
  if (!status || status >= 500) {
    cloudPrintFailureCount += 1;
    const delay = Math.min(30000, 5000 * (2 ** Math.min(cloudPrintFailureCount - 1, 4)));
    cloudPrintPausedUntil = Date.now() + delay;
  }
}

function fallbackRestaurantProfile() {
  return {
    restaurant_name: Cookies.get('orgName') || Cookies.get('clientName') || 'Restaurant',
    bill_footer_enabled: true,
    timezone: Cookies.get('timezone'),
    posType: Cookies.get('posType')
  };
}

let cachedProfile = null;
let cachedProfileAt = 0;

export function invalidateRestaurantProfileCache() {
  cachedProfile = null;
  cachedProfileAt = 0;
}

if (isBrowser()) {
  window.addEventListener('cafeqr-config-updated', invalidateRestaurantProfileCache);
}

export async function getRestaurantProfile() {
  const now = Date.now();
  if (cachedProfile && now - cachedProfileAt < 300000) {
    return cachedProfile;
  }

  try {
    const { data } = await api.get('/api/v1/configurations', {
      backgroundSync: true,
      skipAuthRedirect: true,
    });
    const cfg = data?.data;
    if (cfg) {
      let logoBitmap = cfg.printLogoBitmap;
      let logoCols = cfg.printLogoCols;
      let logoRows = cfg.printLogoRows;
      let logoBase64 = null;

      if (cfg.logoUrl) {
        try {
          const grid = await logoUrlToBitmapGrid(cfg.logoUrl);
          if (grid) {
            logoBitmap = grid.bitmap;
            logoCols = grid.cols;
            logoRows = grid.rows;
            logoBase64 = cfg.logoUrl;
          }
        } catch (err) {
          console.warn('Failed to convert logoUrl to bitmap grid:', err);
        }
      }

      cachedProfile = {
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
        currency_decimals: cfg.currencyDecimalPlaces,
        fssai_license: cfg.fssaiLicense,
        bill_footer_text: cfg.billFooter || cfg.billFooterText,
        bill_footer_enabled: cfg.billFooterEnabled !== false,
        receipt_cols: cfg.printCols,
        print_logo_bitmap: logoBitmap,
        print_logo_cols: logoCols,
        print_logo_rows: logoRows,
        logo_base64: logoBase64 || (logoBitmap ? bitmapToPngBase64(logoBitmap, logoCols, logoRows) : null),
        upi_id: cfg.upiId || '',
        upi_payee_name: cfg.upiPayeeName || '',
        timezone: cfg.timezone || Cookies.get('timezone'),
        posType: Cookies.get('posType')
      };
      if (isBrowser()) {
        window.localStorage.setItem('PRINT_UPI_ID', String(cfg.upiId || '').trim());
        window.localStorage.setItem('PRINT_UPI_PAYEE_NAME', String(cfg.upiPayeeName || '').trim());
      }
    } else {
      cachedProfile = fallbackRestaurantProfile();
      cachedProfile.timezone = Cookies.get('timezone');
    }
  } catch {
    cachedProfile = fallbackRestaurantProfile();
  }
  cachedProfileAt = now;
  return cachedProfile;
}

function normalizeJob(raw) {
  const payload = raw?.payload || {};
  const order = payload.order || raw.order || {};
  const bill = payload.bill || raw.bill || null;
  const jobKind = String(raw?.jobKind || payload.jobKind || 'bill').toLowerCase();
  return {
    ...raw,
    kind: jobKind === 'kot' ? 'kot' : jobKind === 'invoice' ? 'invoice' : 'bill',
    order,
    bill,
  };
}

export async function fetchCloudPrintJobs() {
  if (isKnownOffline() || isCloudPrintCoolingDown()) return [];
  try {
    const { data } = await api.get('/api/v1/print-jobs/recent', {
      backgroundSync: true,
      skipAuthRedirect: true,
      skipOfflineCache: true,
    });
    noteCloudPrintSuccess();
    return (data?.data || []).map(normalizeJob);
  } catch (error) {
    noteCloudPrintFailure(error);
    throw error;
  }
}

export async function enqueueCloudPrintJob(order, kind = 'bill') {
  if (!order?.id) return null;
  const { data } = await api.post('/api/v1/print-jobs', {
    orderId: order.id,
    jobKind: kind,
  }, {
    skipOfflineQueue: true,
  });
  return normalizeJob(data?.data);
}

export async function checkPrintPulse(version = 0) {
  if (isKnownOffline() || isCloudPrintCoolingDown()) return { hasNew: false, version };
  try {
    const { data } = await api.get('/api/v1/print-jobs/pulse', {
      params: { version },
      backgroundSync: true,
      skipAuthRedirect: true,
      skipOfflineCache: true,
    });
    return data?.data || { hasNew: false, version };
  } catch (error) {
    return { hasNew: false, version };
  }
}

const inflightMarkPrinted = new Map();

export async function markCloudPrintJobPrinted(order, kind = 'bill') {
  if (!order?.id || order?.offline || isKnownOffline()) return [];
  const key = `${order.id}:${kind}`;
  const now = Date.now();
  const existing = inflightMarkPrinted.get(key);
  if (existing && (now - existing.timestamp < 10000)) {
    return existing.promise;
  }

  const promise = (async () => {
    try {
      const { data } = await api.post(`/api/v1/print-jobs/orders/${order.id}/${kind}/printed`, null, {
        backgroundSync: true,
        skipAuthRedirect: true,
        skipOfflineQueue: true,
      });
      noteCloudPrintSuccess();
      const jobs = (data?.data || []).map(normalizeJob);
      if (isBrowser()) {
        window.dispatchEvent(new CustomEvent('cafeqr-cloud-print-jobs-changed', { detail: { jobs } }));
      }
      return jobs;
    } catch (err) {
      throw err;
    } finally {
      setTimeout(() => {
        if (inflightMarkPrinted.get(key)?.timestamp === now) {
          inflightMarkPrinted.delete(key);
        }
      }, 5000);
    }
  })();

  inflightMarkPrinted.set(key, { timestamp: now, promise });
  return promise;
}

async function printClaimedJob(job) {
  const normalized = normalizeJob(job);
  const rawProfile = await getRestaurantProfile();

  // Clone profile and merge timezone from print job payload to enable autonomous print rendering
  const profile = { ...rawProfile };
  const jobTz = normalized?.payload?.restaurant?.timezone
    || normalized?.order?.restaurant?.timezone
    || normalized?.order?.timezone
    || normalized?.timezone;
  if (jobTz) {
    profile.timezone = jobTz;
  }
  const jobRestaurant = normalized?.payload?.restaurant;
  if (jobRestaurant && (
    Object.prototype.hasOwnProperty.call(jobRestaurant, 'upi_id') ||
    Object.prototype.hasOwnProperty.call(jobRestaurant, 'upiId')
  )) {
    profile.upi_id = String(jobRestaurant.upi_id ?? jobRestaurant.upiId ?? '').trim();
    profile.upi_payee_name = String(jobRestaurant.upi_payee_name ?? jobRestaurant.upiPayeeName ?? '').trim();
  }

  // Asynchronously ensure templates stay fresh in localStorage without blocking print
  ensurePrintTemplatesSynced().catch(() => null);

  const orderId = normalized.order?.id;
  const isDirected = Boolean(normalized.printerProfileId || normalized.payload?.reason === 'master');

  // If this order was already printed recently on local POS, skip physical re-print
  if (orderId) {
    const isEdited = Boolean(
      normalized.payload?.is_edited ?? normalized.payload?.isEdited ??
      normalized.order?.is_edited ?? normalized.order?.isEdited
    );

    // Deduplicate recently printed orders so cloud print station doesn't re-print what local POS already printed
    const rawDedup = typeof window !== 'undefined' ? window.localStorage.getItem('KOTPRINT_PRINTED_V1') || '{}' : '{}';
    const rawCloud = typeof window !== 'undefined' ? window.localStorage.getItem('cafeqr_printed_jobs') || '{}' : '{}';
    let dedupMap = {};
    let cloudMap = {};
    try { dedupMap = JSON.parse(rawDedup); } catch {}
    try { cloudMap = JSON.parse(rawCloud); } catch {}

    const jobSubtype = normalized.printerProfileId ? `prof-${normalized.printerProfileId}` : (normalized.payload?.reason || 'main');
    const specificKey = `${orderId}:${normalized.kind}:${jobSubtype}`;
    const generalKey = `${orderId}:${normalized.kind}`;

    const now = Date.now();
    // For edited orders, use a 30s window so local print isn't duplicated by background claim,
    // while subsequent edits after 30s can still be processed.
    const dedupWindow = isEdited ? 30_000 : 120_000;
    const dedupHit = (dedupMap[specificKey] && (now - Number(dedupMap[specificKey]) < dedupWindow)) ||
                     (!isDirected && dedupMap[generalKey] && (now - Number(dedupMap[generalKey]) < dedupWindow));
    const cloudHit = (cloudMap[specificKey] && (now - Number(cloudMap[specificKey]) < dedupWindow)) ||
                     (!isDirected && cloudMap[generalKey] && (now - Number(cloudMap[generalKey]) < dedupWindow));

    if (dedupHit || cloudHit) {
      console.log(`[cloud-print] Job ${normalized.id} (${normalized.kind}:${jobSubtype}) for order ${orderId} was already printed locally, marking completed.`);
      await api.post(`/api/v1/print-jobs/${normalized.id}/printed`, null, {
        backgroundSync: true,
        skipAuthRedirect: true,
        skipOfflineQueue: true,
      });
      return normalized;
    }
  }

  // Open-price lines: use the per-order custom name when this station's KOT/bill template allows it.
  normalized.order = applyLineCustomNames(normalized.order, normalized.kind === 'kot' ? 'KOT' : 'RECEIPT');

  if (normalized.kind === 'kot' && !normalized.printerProfileId) {
    const { printKotByStation } = require('./kotRouter');
    await printKotByStation(normalized.order, profile);
  } else {
    const text = normalized.kind === 'kot'
      ? buildKotText(normalized.order, profile)
      : buildReceiptText(normalized.order, normalized.bill, profile);

    let targetIp = undefined;
    let targetPort = undefined;
    let targetBt = undefined;
    let targetWin = undefined;
    let targetUsb = undefined;
    let targetTransports = undefined;

    if (normalized.printerProfileId && typeof window !== 'undefined') {
      try {
        const rawProfiles = window.localStorage.getItem('PRINT_PROFILES');
        const profiles = rawProfiles ? JSON.parse(rawProfiles) : [];
        const matchedProfile = Array.isArray(profiles) ? profiles.find(p => p?.id === normalized.printerProfileId) : null;
        if (matchedProfile) {
          if (matchedProfile.connectionType === 'WINDOWS_QUEUE' && matchedProfile.windowsPrinterName) {
            targetWin = [matchedProfile.windowsPrinterName];
          } else {
            const extracted = extractProfilePrintTargets(matchedProfile);
            if (extracted.ip) {
              targetIp = extracted.ip;
              targetPort = extracted.port ?? 9100;
            } else if (extracted.btAddress) {
              targetBt = [extracted.btAddress];
            } else if (extracted.usbTarget) {
              targetUsb = [extracted.usbTarget];
            } else if (extracted.transportTarget) {
              targetTransports = [extracted.transportTarget];
            }
          }
        }
      } catch { }
    }

    await printUniversal({
      text,
      allowPrompt: false,
      allowSystemDialog: false,
      codepage: 0,
      jobId: normalized.id,
      jobKind: normalized.kind,
      ip: targetIp,
      port: targetPort,
      btAddresses: targetBt,
      winPrinterNames: targetWin,
      usbTargets: targetUsb,
      transportTargets: targetTransports,
      document: {
        order: normalized.order,
        restaurant: profile,
      },
    });
  }

  // Acknowledge printed status asynchronously with retries so jobs do not stay stuck CLAIMED
  ackPrintJobPrinted(normalized.id).catch(() => null);
  return normalized;
}

export async function claimAndPrintCloudJobs(limit = 3) {
  if (!isPrintStationEnabled() || isKnownOffline() || isCloudPrintCoolingDown()) {
    return [];
  }

  const supportedKinds = getSupportedClaimKinds();
  if (!supportedKinds.length && !hasExplicitPrintStationFlag()) {
    return [];
  }

  let data;
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    const params = supportedKinds.length
      ? { limit, kinds: supportedKinds.join(',') }
      : { limit };
    const response = await api.post('/api/v1/print-jobs/claim', null, {
      params,
      timeout: 5000,
      signal: controller?.signal,
      backgroundSync: true,
      skipAuthRedirect: true,
      skipOfflineQueue: true,
    });
    if (timeoutId) clearTimeout(timeoutId);
    data = response.data;
    noteCloudPrintSuccess();
  } catch (error) {
    noteCloudPrintFailure(error);
    throw error;
  }

  const jobs = (data?.data || []).map(normalizeJob);
  const completed = [];

  for (const job of jobs) {
    try {
      await printClaimedJob(job);
      completed.push({ ...job, status: 'PRINTED' });
    } catch (error) {
      await api.post(`/api/v1/print-jobs/${job.id}/failed`, {
        message: error?.message || 'Print station failed to print this job',
        failureCode: error?.message === 'NO_PRINTER_CONFIGURED' ? 'NO_PRINTER_CONFIGURED' : undefined,
      }, {
        backgroundSync: true,
        skipAuthRedirect: true,
        skipOfflineQueue: true,
      }).catch(() => null);
      completed.push({ ...job, status: 'FAILED', errorMessage: error?.message });
    }
  }

  if (completed.length && isBrowser()) {
    window.dispatchEvent(new CustomEvent('cafeqr-cloud-print-jobs-changed', { detail: { jobs: completed } }));
  }

  return completed;
}

/**
 * Automatically prints new remote orders (KOT and Bills) that have not been printed yet.
 * Uses localStorage to track printed order IDs to prevent duplicates across tabs and sessions.
 */
export async function autoPrintNewRemoteOrders(orders, profile) {
  if (!isBrowser()) return;
  if (!isPrintStationEnabled() && !isNativePrintServicePaired()) return;

  const now = Date.now();
  const printedKey = 'cafeqr_printed_jobs';
  let printedJobs = {};
  try {
    printedJobs = JSON.parse(window.localStorage.getItem(printedKey) || '{}');
  } catch { }

  // Clean up entries older than 2 days to keep local storage clean
  let dirty = false;
  for (const key in printedJobs) {
    if (now - printedJobs[key] > 2 * 24 * 60 * 60 * 1000) {
      delete printedJobs[key];
      dirty = true;
    }
  }

  // Pre-seed: If the printedJobs list is empty, we pre-seed it with all current active orders.
  // This prevents printing dozens of old KOTs when the page is first loaded or refreshed.
  const isPreseeding = Object.keys(printedJobs).length === 0;

  // Import printKotByStation dynamically to ensure no bundling load issues
  const { printKotByStation } = require('./kotRouter');

  for (const order of orders) {
    if (!order?.id) continue;
    const orderId = String(order.id);
    const status = String(order.orderStatus || order.order_status || '').toUpperCase();

    // Check KOT printing (Kitchen & Order Statuses)
    const isKotStatus = ['KITCHEN', 'ORDERED', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'PENDING', 'NEW', 'SAVED', 'OPEN'].includes(status);
    if (isKotStatus) {
      const jobKey = `${orderId}:kot`;
      if (!printedJobs[jobKey]) {
        printedJobs[jobKey] = now;
        dirty = true;

        if (!isPreseeding) {
          console.log(`[auto-print] Triggering automatic KOT print for order ${orderId}`);
          try {
            await printKotByStation(order, profile);
          } catch (err) {
            console.error(`[auto-print] KOT print failed for order ${orderId}:`, err);
          }
        }
      }
    }

    // Check Bill printing (Billed/Completed statuses)
    const isBillStatus = ['BILLED', 'COMPLETED'].includes(status);
    if (isBillStatus) {
      const jobKey = `${orderId}:bill`;
      const rawDedup = typeof window !== 'undefined' ? window.localStorage.getItem('KOTPRINT_PRINTED_V1') || '{}' : '{}';
      if (rawDedup.includes(jobKey) || rawDedup.includes(orderId)) {
        printedJobs[jobKey] = now;
        dirty = true;
      }
      if (!printedJobs[jobKey]) {
        printedJobs[jobKey] = now;
        dirty = true;

        if (!isPreseeding) {
          console.log(`[auto-print] Triggering automatic Bill print for order ${orderId}`);
          try {
            const text = buildReceiptText(order, null, profile);
            await printUniversal({
              text,
              jobKind: 'bill',
              orderId,
              orderNo: order.order_no,
              document: { order, restaurant: profile }
            });
          } catch (err) {
            console.error(`[auto-print] Bill print failed for order ${orderId}:`, err);
          }
        }
      }
    }
  }

  if (dirty) {
    window.localStorage.setItem(printedKey, JSON.stringify(printedJobs));
  }
}
