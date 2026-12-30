// utils/printGateway.ts
import { Capacitor } from '@capacitor/core';
import { textToEscPos } from './escpos';
import { buildKotText, buildReceiptText } from './printUtils';
import { isNativePrintServicePaired, submitNativePrintJob } from './printServiceClient';

let lastHubProbeFail = 0;
let cachedDiscoveredHubPrinter: string | null = null;

const BUILTIN_SDK_TRANSPORTS = new Set([
  'SUNMI_INTERNAL',
  'IMIN_INTERNAL',
  'EPSON_EPOS',
  'STAR_PRNT',
  'PAX_INTERNAL',
  'CLOVER_INTERNAL',
]);

const PHASE4_ANDROID_TRANSPORTS = new Set([
  'USB_SERIAL',
  'BLUETOOTH_BLE',
  'IPP',
  ...BUILTIN_SDK_TRANSPORTS,
]);

type UsbTarget = { vendorId: number; productId: number; serialNumber?: string };
type TransportTarget = { connectionType: string; target: Record<string, any> };

export function isNewNonNetworkAndroidProfile(profile: any): boolean {
  if (!profile || profile.enabled === false) return false;
  const conn = String(profile.connectionType || '').toUpperCase();
  if (conn === 'ANDROID_USB' || conn === 'USB_SERIAL') {
    return Number(profile.usbVendorId) > 0 && Number(profile.usbProductId) > 0;
  }
  if (conn === 'BLUETOOTH_BLE') {
    return Boolean(profile.btAddress || profile.macAddress);
  }
  if (conn === 'IPP') {
    return Boolean(profile.host || profile.ippUrl);
  }
  return BUILTIN_SDK_TRANSPORTS.has(conn);
}

export function isAndroidCapableProfile(profile: any): boolean {
  if (!profile || profile.enabled === false) return false;
  const conn = String(profile.connectionType || '').toUpperCase();
  if ((conn === 'BLUETOOTH' || conn === 'BLUETOOTH_COM') && (profile.btAddress || profile.macAddress)) {
    return true;
  }
  if (conn === 'NETWORK' && profile.host) {
    return true;
  }
  return isNewNonNetworkAndroidProfile(profile);
}

export function extractProfilePrintTargets(profile: any): {
  ip?: string;
  port?: number;
  btAddress?: string;
  usbTarget?: UsbTarget;
  transportTarget?: TransportTarget;
} {
  if (!profile || profile.enabled === false) return {};
  const conn = String(profile.connectionType || '').toUpperCase();
  if ((conn === 'BLUETOOTH' || conn === 'BLUETOOTH_COM') && (profile.btAddress || profile.macAddress)) {
    return { btAddress: profile.btAddress || profile.macAddress };
  }
  if (conn === 'NETWORK' && profile.host) {
    return { ip: profile.host, port: Number(profile.port || 9100) };
  }
  if (conn === 'ANDROID_USB' && Number(profile.usbVendorId) > 0 && Number(profile.usbProductId) > 0) {
    return {
      usbTarget: {
        vendorId: Number(profile.usbVendorId),
        productId: Number(profile.usbProductId),
        serialNumber: profile.usbSerialNumber ? String(profile.usbSerialNumber) : undefined,
      },
    };
  }
  if (PHASE4_ANDROID_TRANSPORTS.has(conn) && isNewNonNetworkAndroidProfile(profile)) {
    return { transportTarget: { connectionType: conn, target: { ...profile } } };
  }
  return {};
}

type Options = {
  text: string;
  vendorId?: number;
  productId?: number;
  relayUrl?: string;
  ip?: string;
  port?: number;
  copies?: number;
  codepage?: number;
  allowPrompt?: boolean;
  allowSystemDialog?: boolean;
  scale?: 'normal' | 'large';
  jobKind?: 'bill' | 'kot' | 'invoice';
  winPrinterNames?: string[];
  btAddresses?: string[];
  usbTargets?: UsbTarget[];
  transportTargets?: TransportTarget[];
  jobId?: string;
  orderId?: string | number;
  offlineOperationId?: string;
  orderNo?: string;
  printTarget?: string;
  outputFormat?: 'THERMAL' | 'REGULAR' | 'BOTH';
  printerProfileId?: string;
  routeId?: string;
  document?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /**
   * Raw ESC/POS bytes sent as-is instead of rendering `text` (no reset, feed, cut or codepage).
   * Used for device commands such as the cash drawer kick.
   */
  rawPayload?: Uint8Array;
  /**
   * 'immediate' skips the global print queue so a device command (cash drawer kick) is not held
   * behind receipt/KOT jobs. Only honoured together with `rawPayload`; ignored otherwise.
   * Transports that cannot be shared (WebUSB, WebSerial, Android Bluetooth) still wait for the queue.
   */
  priority?: 'immediate';
};

function readJsonArray(key: string): string[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function uniq(arr: string[]) {
  return Array.from(new Set((arr || []).map((s) => String(s).trim()).filter(Boolean)));
}

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

function hashText(value: string) {
  let hash = 0;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function stripEscPosForMatch(value: string) {
  const text = String(value || '');
  let out = '';
  let i = 0;

  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x1b) {
      const cmd = text.charCodeAt(i + 1);
      if (cmd === 0x40) {
        i += 2;
        continue;
      }
      if ([0x20, 0x21, 0x45, 0x4d, 0x61, 0x74].includes(cmd)) {
        i += 3;
        continue;
      }
      i += 2;
      continue;
    }
    if (code === 0x1d) {
      const cmd = text.charCodeAt(i + 1);
      if ([0x21, 0x56].includes(cmd)) {
        i += 3;
        continue;
      }
      if ([0x4c, 0x57].includes(cmd)) {
        i += 4;
        continue;
      }
      i += 2;
      continue;
    }
    if (code >= 32 && code !== 127) out += text[i];
    i += 1;
  }

  return out.replace(/\s+/g, ' ').trim();
}

function removeUnexpectedFinalTotalRow(text: string) {
  const lines = String(text || '').split('\n');
  const output: string[] = [];
  let afterGrandTotal = false;

  for (const line of lines) {
    const clean = stripEscPosForMatch(line);
    const isSeparator = /^-+$/.test(clean);

    if (afterGrandTotal) {
      if (!clean) {
        output.push(line);
        continue;
      }
      if (/^TOTAL\s*:\s*(?:[\u20b9$]|Rs\.?|INR)?\s*[-+]?\d[\d,.]*$/i.test(clean)) {
        afterGrandTotal = false;
        continue;
      }
      if (isSeparator) afterGrandTotal = false;
      else afterGrandTotal = false;
    }

    output.push(line);
    if (/\bGRAND\s+TOTAL\s*:/i.test(clean)) {
      afterGrandTotal = true;
    }
  }

  return output.join('\n');
}

function looksLikeLegacyKotText(text: string) {
  const clean = stripEscPosForMatch(text);
  if (!clean || /\bKOT\s+Ref\s*:/i.test(clean)) return false;

  return /\*+\s*KOT\s*\*+/i.test(clean)
    && /\bOrder\s*:/i.test(clean)
    && /\bType\s*:/i.test(clean)
    && /\b\d+(?:\.\d+)?\s*x\s+\S/i.test(clean);
}

function getOrderLikeDocument(document: Options['document']) {
  if (!document || typeof document !== 'object') return null;
  const source = document as Record<string, unknown>;
  const order = source.order && typeof source.order === 'object'
    ? source.order as Record<string, unknown>
    : source;
  const hasOrderShape = Boolean(
    order.id ||
    order.orderNo ||
    order.order_no ||
    order.saleOrderNo ||
    order.sale_order_no ||
    Array.isArray(order.lines) ||
    Array.isArray(order.orderLines) ||
    Array.isArray(order.order_items) ||
    Array.isArray(order.items)
  );
  if (!hasOrderShape) return null;
  return order;
}

function looksLikeLegacyReceiptText(text: string) {
  const clean = stripEscPosForMatch(text);
  if (!clean) return false;
  if (/\bPowered\s+by\s+Cafe\s+QR\b/i.test(clean)) return false;

  return /\bTOTAL\s*:/i.test(clean) || /\bGRAND\s+TOTAL\s*:/i.test(clean) || /\bBill\s+No\s*:/i.test(clean);
}

function normalizeReceiptPrintOptions(opts: Options): Options {
  if (!looksLikeLegacyReceiptText(opts.text)) return opts;

  const order = getOrderLikeDocument(opts.document);
  if (!order) {
    console.warn('[print-gateway] Legacy receipt text detected, but no structured order payload was available to rebuild it.');
    return opts;
  }

  try {
    const document = (opts.document || {}) as Record<string, unknown>;
    const restaurant = document.restaurant && typeof document.restaurant === 'object'
      ? document.restaurant as Record<string, unknown>
      : undefined;
    const bill = document.bill && typeof document.bill === 'object'
      ? document.bill as Record<string, unknown>
      : undefined;
    const rebuiltText = buildReceiptText(order, bill || null, restaurant);
    console.info('[print-gateway] Rebuilt legacy receipt text with customized receipt renderer.', {
      hasRestaurant: Boolean(restaurant),
      hasBill: Boolean(bill),
    });
    return { ...opts, text: rebuiltText };
  } catch (error: any) {
    console.warn('[print-gateway] Failed to rebuild legacy receipt text. Printing original receipt payload.', error?.message || error);
    return opts;
  }
}

function normalizeKotPrintOptions(opts: Options): Options {
  if (!looksLikeLegacyKotText(opts.text)) return opts;

  const order = getOrderLikeDocument(opts.document);
  if (!order) {
    console.warn('[print-gateway] Legacy KOT text detected, but no structured order payload was available to rebuild it.');
    return opts;
  }

  try {
    const document = (opts.document || {}) as Record<string, unknown>;
    const restaurant = document.restaurant && typeof document.restaurant === 'object'
      ? document.restaurant as Record<string, unknown>
      : undefined;
    const rebuiltText = buildKotText(order, restaurant);
    console.info('[print-gateway] Rebuilt legacy KOT text with customized KOT renderer.', {
      hasRestaurant: Boolean(restaurant),
      hasKotRef: /\bKOT\s+Ref\s*:/i.test(stripEscPosForMatch(rebuiltText)),
    });
    return { ...opts, text: rebuiltText };
  } catch (error: any) {
    console.warn('[print-gateway] Failed to rebuild legacy KOT text. Printing original KOT payload.', error?.message || error);
    return opts;
  }
}

function normalizePrintOptions(opts: Options): Options {
  if (opts.rawPayload) return opts; // raw device commands (e.g. drawer kick) are sent untouched
  const kind = opts.jobKind === 'kot' ? 'kot' : opts.jobKind === 'invoice' ? 'invoice' : 'bill';
  if (kind === 'kot') return normalizeKotPrintOptions(opts);
  if (kind === 'bill' || kind === 'invoice') {
    const normalized = normalizeReceiptPrintOptions(opts);
    const text = removeUnexpectedFinalTotalRow(normalized.text);
    return text === normalized.text ? normalized : { ...normalized, text };
  }
  return opts;
}

function createPrintJobRecord(opts: Options) {
  const orderRef = opts.offlineOperationId || opts.orderId || opts.orderNo;
  if (!opts.jobId && !orderRef) return null;

  const kind = opts.jobKind === 'kot' ? 'kot' : opts.jobKind === 'invoice' ? 'invoice' : 'bill';
  const targetKey = opts.printTarget || uniq(opts.winPrinterNames || []).join(',') || opts.ip || 'default';
  const id = opts.jobId || `print:${kind}:${String(orderRef)}:${targetKey}:${hashText(opts.text)}`;

  return {
    id,
    kind,
    orderId: opts.orderId ? String(opts.orderId) : null,
    offlineOperationId: opts.offlineOperationId || null,
    orderNo: opts.orderNo || null,
    target: targetKey,
    winPrinterNames: uniq(opts.winPrinterNames || []),
    relayUrl: opts.relayUrl || null,
    ip: opts.ip || null,
    port: opts.port || null,
    textHash: hashText(opts.text),
    text: opts.text,
  };
}

/**
 * Global print queue:
 * - guarantees Route-1 KOT finishes before Route-2 begins
 * - prevents WebUSB/WebSerial races
 */
let printChain: Promise<void> = Promise.resolve();

export function recordPrintDebugLog(entry: any) {
  if (typeof window === 'undefined') return;
  try {
    const existingRaw = JSON.parse(window.localStorage.getItem('CAFEQR_PRINT_DEBUG_LOGS') || '[]');
    const now = new Date();
    const timeStr = now.toLocaleTimeString();
    const logItem = {
      id: Math.random().toString(36).substring(2, 9),
      time: timeStr,
      ...entry,
    };
    const updated = [logItem, ...existingRaw].slice(0, 50);
    (window as any).__cafeqr_print_logs = updated;
    window.localStorage.setItem('CAFEQR_PRINT_DEBUG_LOGS', JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to record print debug log:', e);
  }
}

/** Public API: queued printing (never drops a job). */
export function printUniversal(opts: Options) {
  if (opts.priority === 'immediate' && opts.rawPayload) {
    return printImmediate(opts);
  }
  const normalizedOpts = normalizePrintOptions(opts);
  const numCopies = Math.max(1, Number(opts.copies || 1));
  const job = printChain.then(async () => {
    try {
      let lastRes: any;
      for (let copy = 0; copy < numCopies; copy++) {
        lastRes = await printUniversalNow(normalizedOpts);
        if (copy < numCopies - 1) {
          await sleep(150);
        }
      }

      // small gap helps some printers/helpers flush before next job
      await sleep(100);

      recordPrintDebugLog({
        jobKind: normalizedOpts.jobKind || 'bill',
        via: lastRes?.via || 'unknown',
        status: 'SUCCESS',
        disableEscMargins: localStorage.getItem('DISABLE_ESC_MARGINS') === '1',
        paperMm: Number(window.localStorage.getItem('PRINT_PAPER_MM') || 58),
        textSnippet: String(normalizedOpts.text || '').substring(0, 100),
      });

      return lastRes;
    } catch (error: any) {
      recordPrintDebugLog({
        jobKind: normalizedOpts.jobKind || 'bill',
        via: 'error',
        status: 'ERROR',
        error: error?.message || String(error),
        disableEscMargins: localStorage.getItem('DISABLE_ESC_MARGINS') === '1',
        paperMm: Number(window.localStorage.getItem('PRINT_PAPER_MM') || 58),
        textSnippet: String(normalizedOpts.text || '').substring(0, 100),
      });
      throw error;
    }
  });

  // keep the chain alive even if a job fails
  printChain = job.then(
    () => undefined,
    () => undefined
  );

  return job;
}

/** Queue-bypassing path for raw device commands (cash drawer kick). Never touches `printChain`. */
async function printImmediate(opts: Options) {
  try {
    const res = await printUniversalNow(opts);
    recordPrintDebugLog({
      jobKind: opts.jobKind || 'bill',
      via: res?.via || 'unknown',
      status: 'SUCCESS',
      textSnippet: '[raw device command]',
    });
    return res;
  } catch (error: any) {
    recordPrintDebugLog({
      jobKind: opts.jobKind || 'bill',
      via: 'error',
      status: 'ERROR',
      error: error?.message || String(error),
      textSnippet: '[raw device command]',
    });
    throw error;
  }
}

async function printUniversalNow(opts: Options) {
  const jobKind: 'bill' | 'kot' | 'invoice' = opts.jobKind === 'kot'
    ? 'kot'
    : opts.jobKind === 'invoice'
      ? 'invoice'
      : 'bill';

  // NOTE: This module can be imported in Next.js server build,
  // but printUniversal should only be called in the browser.
  if (typeof window === 'undefined') {
    throw new Error('PRINT_CALLED_ON_SERVER');
  }

  const paperMm = Number(window.localStorage.getItem('PRINT_PAPER_MM') || 0);
  const autoScale = paperMm >= 76 ? 'large' : 'normal';

  const prefix = jobKind === 'kot' ? 'PRINT_KOT_' : 'PRINT_RECEIPT_';
  const localFeed = window.localStorage.getItem(`${prefix}FEED_LINES`);
  const feedCount = localFeed !== null ? Math.max(0, Number(localFeed)) : 4;

  const localAutoCut = window.localStorage.getItem(`${prefix}AUTO_CUT`) ?? window.localStorage.getItem('PRINT_WIN_AUTOCUT');
  const isCutEnabled = localAutoCut !== null ? (localAutoCut === '1' || localAutoCut === 'true') : false;

  const localSoundAlert = window.localStorage.getItem(`${prefix}SOUND_ALERT`) ?? window.localStorage.getItem('PRINT_WIN_SOUND_ALERT');
  const isSoundEnabled = localSoundAlert !== null ? (localSoundAlert === '1' || localSoundAlert === 'true') : false;

  const payload = opts.rawPayload
    ? opts.rawPayload
    : textToEscPos(opts.text, {
      codepage: opts.codepage,
      feed: feedCount,
      cut: isCutEnabled ? 'full' : 'none',
      sound: isSoundEnabled,
      scale: opts.scale || autoScale,
    });

  const base64 = btoa(String.fromCharCode(...payload));

  // --- Windows helper config (PRINT_WIN_*) ---
  const winCfg = (kind: 'bill' | 'kot' | 'invoice') => {
    const url = window.localStorage.getItem('PRINT_WIN_URL') || 'http://127.0.0.1:3333/printRaw';

    // V2 arrays
    const billNames = readJsonArray('PRINT_WIN_PRINTER_NAMES_BILL');
    const kotNames = readJsonArray('PRINT_WIN_PRINTER_NAMES_KOT');

    // V1 single fallback
    const bill1 = window.localStorage.getItem('PRINT_WIN_PRINTER_NAME') || '';
    const kot1 = window.localStorage.getItem('PRINT_WIN_PRINTER_NAME_KOT') || '';

    const fallback =
      kind === 'kot'
        ? (kot1 ? [kot1] : [])
        : (bill1 ? [bill1] : []);

    const names = uniq(
      (kind === 'kot' ? kotNames : billNames).length
        ? (kind === 'kot' ? kotNames : billNames)
        : fallback
    );

    return { url, names };
  };

  const forcedWinPrinterNames = uniq(opts.winPrinterNames || []);
  const hasWinHelperConfig =
    !!window.localStorage.getItem('PRINT_WIN_URL') ||
    readJsonArray('PRINT_WIN_PRINTER_NAMES_BILL').length > 0 ||
    readJsonArray('PRINT_WIN_PRINTER_NAMES_KOT').length > 0 ||
    !!window.localStorage.getItem('PRINT_WIN_PRINTER_NAME') ||
    !!window.localStorage.getItem('PRINT_WIN_PRINTER_NAME_KOT') ||
    forcedWinPrinterNames.length > 0;

  const mode = window.localStorage.getItem('PRINTER_MODE') || '';

  // ── Auto-discovery: probe the local Print Hub when no mode is configured ──
  // This allows silent printing to work out of the box on Windows without
  // manual setup, matching the production Cafe-QR behavior.
  async function autoDiscoverWinHub(): Promise<string | null> {
    if (cachedDiscoveredHubPrinter) return cachedDiscoveredHubPrinter;
    if (Date.now() - lastHubProbeFail < 10000) return null;

    const hubListUrl = window.localStorage.getItem('PRINT_WIN_LIST_URL') || 'http://127.0.0.1:3333/printers';
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1500);
      const resp = await fetch(hubListUrl, { signal: ctrl.signal });
      clearTimeout(t);
      if (!resp.ok) {
        lastHubProbeFail = Date.now();
        return null;
      }
      const printers: string[] = await resp.json();
      if (!Array.isArray(printers) || printers.length === 0) {
        lastHubProbeFail = Date.now();
        return null;
      }

      // Find a POS/thermal printer (common names)
      const thermalHints = ['pos', 'thermal', 'receipt', 'xp-', 'rongta', 'epson', 'star', 'bixolon', 'citizen', 'custom'];
      const thermalPrinter = printers.find((p) => thermalHints.some((h) => p.toLowerCase().includes(h)));
      const chosen = thermalPrinter || printers[0];

      cachedDiscoveredHubPrinter = chosen;

      // Auto-configure so subsequent prints don't need re-discovery
      window.localStorage.setItem('PRINT_WIN_URL', 'http://127.0.0.1:3333/printRaw');
      window.localStorage.setItem('PRINT_WIN_PRINTER_NAME', chosen);
      window.localStorage.setItem('PRINTER_MODE', 'winspool');
      window.localStorage.setItem('PRINTER_READY', '1');
      console.log('[print] Auto-discovered Windows printer:', chosen);
      return chosen;
    } catch {
      lastHubProbeFail = Date.now();
      return null;
    }
  }

  async function printWinspool(localOpts: Options) {
    const kind: 'bill' | 'kot' | 'invoice' = localOpts.jobKind === 'kot'
      ? 'kot'
      : localOpts.jobKind === 'invoice'
        ? 'invoice'
        : 'bill';
    console.log('[print-gateway] printWinspool triggered. Job kind:', kind);
    const { url, names } = winCfg(kind);
    console.log('[print-gateway] Retrieved configuration from winCfg:', { url, configuredNames: names });

    const forced = uniq(localOpts.winPrinterNames || []);
    const targets = forced.length ? forced : names;
    console.log('[print-gateway] Resolved target printers:', { forced, fallbackNames: names, finalTargets: targets });
    
    if (!targets.length) {
      console.error('[print-gateway] No target printers found! Throwing NO_WIN_PRINTER.');
      throw new Error('NO_WIN_PRINTER');
    }

    const base64Plain = base64;

    for (const printerName of targets) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      let resp: Response;

      console.log(`[print-gateway] Hitting local print service endpoint ${url} for printer: ${printerName}`);
      try {
        resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ printerName, dataBase64: base64Plain }),
          signal: ctrl.signal,
        });
        console.log(`[print-gateway] Print service response for ${printerName}: Status ${resp.status}`);
      } catch (error: any) {
        console.error(`[print-gateway] Failed to reach local print service for ${printerName}:`, error);
        throw new Error(`PRINT_HUB_UNREACHABLE ${printerName} ${error?.message || ''}`.trim());
      } finally {
        clearTimeout(t);
      }

      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        console.error(`[print-gateway] Print service returned error for ${printerName}:`, text);
        throw new Error(`PRINT_HUB_FAILED ${printerName} ${text}`.trim());
      }
    }

    console.log('[print-gateway] printWinspool completed successfully for all targets.');
    return { via: 'winspool' as const };
  }

  try {
    // 1) Native Android → DevicePrinter (USB / BT)
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      // @ts-ignore
      const { DevicePrinter } = (window as any).Capacitor.Plugins;
      await DevicePrinter.ensurePermissions();

      if (opts.ip) {
        // Await native socket directly — Java manages its own 5s connect + 5s SO timeout.
        // No JS-side Promise.race: avoids orphaned threads that cause infinite re-prints.
        await DevicePrinter.printTcpRaw({
          base64,
          host: opts.ip,
          port: opts.port ?? 9100
        });
        return { via: 'android-pos' as const };
      }

      const job: 'bill' | 'kot' | 'invoice' = opts.jobKind === 'kot'
        ? 'kot'
        : opts.jobKind === 'invoice'
          ? 'invoice'
          : 'bill';

      // Resolve targets from PRINT_PROFILES, defaults, and legacy keys
      const forcedBt = uniq(opts.btAddresses || []);
      const netTargets: Array<{ host: string; port: number }> = [];
      const btTargets: string[] = [...forcedBt];
      const usbTargets: UsbTarget[] = Array.isArray(opts.usbTargets)
        ? opts.usbTargets
            .filter((u) => u && Number(u.vendorId) > 0 && Number(u.productId) > 0)
            .map((u) => ({
              vendorId: Number(u.vendorId),
              productId: Number(u.productId),
              serialNumber: u.serialNumber ? String(u.serialNumber) : undefined,
            }))
        : [];
      const transportTargets: TransportTarget[] = Array.isArray(opts.transportTargets)
        ? opts.transportTargets
            .filter((t) => t && t.connectionType)
            .map((t) => ({
              connectionType: String(t.connectionType).toUpperCase(),
              target: t.target && typeof t.target === 'object' ? { ...t.target } : {},
            }))
        : [];
      // On Android native, winPrinterNames or printTarget label should never suppress Bluetooth/LAN/USB fallback
      const hasExplicitTarget =
        forcedBt.length > 0 ||
        Boolean(opts.ip) ||
        Boolean(opts.usbTargets?.length) ||
        Boolean(opts.transportTargets?.length);

      const pushProfileTarget = (profile: any) => {
        const extracted = extractProfilePrintTargets(profile);
        if (extracted.btAddress) btTargets.push(extracted.btAddress);
        else if (extracted.ip) netTargets.push({ host: extracted.ip, port: extracted.port ?? 9100 });
        else if (extracted.usbTarget) usbTargets.push(extracted.usbTarget);
        else if (extracted.transportTarget) transportTargets.push(extracted.transportTarget);
      };

      if (!btTargets.length && !hasExplicitTarget) {
        try {
          const profilesRaw = window.localStorage.getItem('PRINT_PROFILES');
          const defaultsRaw = window.localStorage.getItem('PRINT_DEFAULTS');
          const profiles: any[] = profilesRaw ? JSON.parse(profilesRaw) : [];
          const defaults: any = defaultsRaw ? JSON.parse(defaultsRaw) : {};

          const profileMap = new Map<string, any>(profiles.map((p) => [p.id, p]));
          const key = job === 'kot' ? 'kotProfileIds' : job === 'invoice' ? 'invoiceProfileIds' : 'billProfileIds';
          const assignedIds: string[] = Array.isArray(defaults?.[key]) ? defaults[key] : [];

          for (const id of assignedIds) {
            pushProfileTarget(profileMap.get(id));
          }

          // Also check all Android-capable profiles supporting document type if no specific assigned defaults
          if (!btTargets.length && !netTargets.length && !usbTargets.length && !transportTargets.length && profiles.length > 0) {
            for (const profile of profiles) {
              if (profile.enabled !== false) {
                const docs = Array.isArray(profile.documents) ? profile.documents : [];
                const supports = docs.length === 0 || docs.includes(job.toUpperCase());
                if (supports) {
                  pushProfileTarget(profile);
                }
              }
            }
          }
        } catch (e) {
          console.warn('[print-gateway] Failed to parse PRINT_PROFILES for Android target resolution:', e);
        }
      }

      // Fallback to legacy localStorage arrays if profiles gave nothing
      if (!btTargets.length && !netTargets.length && !usbTargets.length && !transportTargets.length && !hasExplicitTarget) {
        const modeKey = job === 'kot' ? 'ANDROID_KOT_MODE' : 'ANDROID_BILL_MODE';
        const isLan = window.localStorage.getItem(modeKey) === 'lan';
        if (isLan) {
          const netIpKey = job === 'kot' ? 'PRINTER_IP_KOT' : 'PRINTER_IP';
          const netPortKey = job === 'kot' ? 'PRINTER_PORT_KOT' : 'PRINTER_PORT';
          const savedIp = (window.localStorage.getItem(netIpKey) || '').trim();
          const savedPort = Number(window.localStorage.getItem(netPortKey) || 9100);

          if (savedIp) {
            netTargets.push({ host: savedIp, port: savedPort });
          }
        }

        if (!netTargets.length) {
          const addrArrKey = job === 'kot' ? 'BT_PRINTER_ADDRS_KOT' : 'BT_PRINTER_ADDRS_BILL';
          const savedAddrs = uniq(readJsonArray(addrArrKey));
          const addrKey = job === 'kot' ? 'BT_PRINTER_ADDR_KOT' : 'BT_PRINTER_ADDR';
          const addr1 = (window.localStorage.getItem(addrKey) || '').trim();

          if (savedAddrs.length) btTargets.push(...savedAddrs);
          else if (addr1) btTargets.push(addr1);
        }
      }

      const nameHintKey = job === 'kot' ? 'BT_PRINTER_NAME_HINT_KOT' : 'BT_PRINTER_NAME_HINT';
      let nameHint: string | undefined = (window.localStorage.getItem(nameHintKey) || '').trim() || 'pos';

      const finalBtTargets = uniq(btTargets);
      const finalUsbTargets: UsbTarget[] = [];
      const seenUsb = new Set<string>();
      for (const u of usbTargets) {
        const k = `${u.vendorId}:${u.productId}:${u.serialNumber || ''}`;
        if (!seenUsb.has(k)) {
          seenUsb.add(k);
          finalUsbTargets.push(u);
        }
      }
      const finalTransportTargets: TransportTarget[] = [];
      const seenTransport = new Set<string>();
      for (const tr of transportTargets) {
        const k = `${tr.connectionType}:${tr.target?.id || JSON.stringify(tr.target || {})}`;
        if (!seenTransport.has(k)) {
          seenTransport.add(k);
          finalTransportTargets.push(tr);
        }
      }

      // Prompt ONLY if zero targets resolved AND allowPrompt is true AND not an explicit target
      if (
        !finalBtTargets.length &&
        !netTargets.length &&
        !finalUsbTargets.length &&
        !finalTransportTargets.length &&
        opts.allowPrompt &&
        !hasExplicitTarget
      ) {
        try {
          const pick = await DevicePrinter.pickPrinter();
          const addr = pick?.address || '';
          if (addr) {
            try { await DevicePrinter.pairDevice({ address: addr }); } catch { }
            const addrKey = job === 'kot' ? 'BT_PRINTER_ADDR_KOT' : 'BT_PRINTER_ADDR';
            window.localStorage.setItem(addrKey, addr);
            finalBtTargets.push(addr);
            if (pick?.name) window.localStorage.setItem(nameHintKey, pick.name);
          }
        } catch {
          nameHint = undefined;
        }
      }

      // Shared exclusive transports (BT/USB/transport): an immediate job must not interleave with queued prints.
      if (
        opts.priority === 'immediate' &&
        (finalBtTargets.length > 0 || finalUsbTargets.length > 0 || finalTransportTargets.length > 0 || !hasExplicitTarget)
      ) {
        await printChain;
      }

      let deliveredCount = 0;

      // 1) Execute LAN prints
      let netDelivered = 0;
      let lastNetError: any = null;
      for (const netTarget of netTargets) {
        try {
          await DevicePrinter.printTcpRaw({
            base64,
            host: netTarget.host,
            port: netTarget.port
          });
          netDelivered += 1;
          deliveredCount += 1;
        } catch (netErr) {
          lastNetError = netErr;
          console.warn(`[print-gateway] Android TCP print to ${netTarget.host}:${netTarget.port} failed:`, netErr);
        }
      }

      // 2) Execute Bluetooth prints
      let lastBtError: any = null;
      for (const address of finalBtTargets) {
        try {
          await DevicePrinter.printRaw({ base64, address, nameContains: nameHint });
          deliveredCount += 1;
        } catch (btErr) {
          lastBtError = btErr;
          if (opts.rawPayload) {
            throw btErr;
          }
          console.warn(`[print-gateway] Android Bluetooth print to ${address} failed:`, btErr);
        }
      }

      // 3) Execute Pinned Android USB prints
      let lastUsbError: any = null;
      for (const usb of finalUsbTargets) {
        try {
          await DevicePrinter.printUsbPinned({
            base64,
            vendorId: usb.vendorId,
            productId: usb.productId,
            serialNumber: usb.serialNumber,
          });
          deliveredCount += 1;
        } catch (usbErr: any) {
          lastUsbError = usbErr;
          if (opts.rawPayload) {
            throw new Error(`PRINTER_USB_FAILED ${usbErr?.message || usbErr || ''}`.trim());
          }
          console.warn(`[print-gateway] Android USB pinned print (${usb.vendorId}:${usb.productId}) failed:`, usbErr);
        }
      }

      // 4) Execute Phase 4 Transports (USB_SERIAL, BLUETOOTH_BLE, SUNMI_INTERNAL, IMIN_INTERNAL, etc.)
      let lastTransportError: any = null;
      for (const tr of finalTransportTargets) {
        try {
          await DevicePrinter.printViaTransport({
            connectionType: tr.connectionType,
            base64,
            target: tr.target,
          });
          deliveredCount += 1;
        } catch (trErr: any) {
          lastTransportError = trErr;
          if (opts.rawPayload) {
            throw new Error(`PRINTER_TRANSPORT_FAILED ${trErr?.message || trErr || ''}`.trim());
          }
          console.warn(`[print-gateway] Android transport print (${tr.connectionType}) failed:`, trErr);
        }
      }

      if (deliveredCount > 0) {
        return { via: 'android-pos' as const };
      }

      if (
        netTargets.length > 0 &&
        finalBtTargets.length === 0 &&
        finalUsbTargets.length === 0 &&
        finalTransportTargets.length === 0
      ) {
        // Device commands (cash drawer kick) must not report success when no printer received them:
        // the caller records the outcome in an audit trail.
        if (opts.rawPayload) {
          throw new Error(`PRINTER_TCP_FAILED ${lastNetError?.message || lastNetError || ''}`.trim());
        }
        // Fall back to USB/Bluetooth when TCP fails completely (e.g. USB-only printer with a saved LAN IP).
        try {
          await DevicePrinter.printRaw({ base64, address: undefined, nameContains: nameHint });
          return { via: 'android-pos' as const };
        } catch (usbErr: any) {
          throw new Error(`PRINTER_TCP_FAILED ${lastNetError?.message || lastNetError || ''} | USB_FALLBACK_FAILED ${usbErr?.message || usbErr || ''}`.trim());
        }
      }

      if (
        netTargets.length === 0 &&
        finalBtTargets.length === 0 &&
        finalUsbTargets.length === 0 &&
        finalTransportTargets.length === 0
      ) {
        // Fallback single attempt only if no explicit target was requested
        if (!hasExplicitTarget) {
          await DevicePrinter.printRaw({ base64, address: undefined, nameContains: nameHint });
        }
        return { via: 'android-pos' as const };
      }

      if (lastUsbError) {
        throw new Error(`PRINTER_USB_FAILED ${lastUsbError?.message || lastUsbError || ''}`.trim());
      }
      if (lastTransportError) {
        throw new Error(`PRINTER_TRANSPORT_FAILED ${lastTransportError?.message || lastTransportError || ''}`.trim());
      }
      if (lastBtError) {
        throw lastBtError;
      }
      throw new Error(`PRINTER_TCP_FAILED ${lastNetError?.message || lastNetError || ''}`.trim());
    }

    // 1b) Paired CafeQR Windows Service. It persists the job before returning,
    // so browser closure or a Windows restart cannot lose an acknowledged job.
    if (isNativePrintServicePaired()) {
      const { names } = winCfg(jobKind);
      const forced = uniq(opts.winPrinterNames || []);
      const targets = forced.length ? forced : names;

      try {
        const result = await submitNativePrintJob({
          idempotencyKey: opts.jobId || (
            opts.offlineOperationId || opts.orderId || opts.orderNo
              ? `local:${jobKind}:${opts.offlineOperationId || opts.orderId || opts.orderNo}:${hashText(opts.text)}`
              : `local:${jobKind}:${Date.now()}:${hashText(opts.text)}`
          ),
          jobKind,
          outputFormat: opts.outputFormat,
          printerProfileId: opts.printerProfileId,
          winPrinterNames: targets,
          routeId: opts.routeId,
          text: opts.text,
          dataBase64: base64,
          document: opts.document,
          metadata: {
            ...(opts.metadata || {}),
            orderId: opts.orderId,
            orderNo: opts.orderNo,
            offlineOperationId: opts.offlineOperationId,
          },
        });
        return { via: 'cafeqr-print-service' as const, jobs: result };
      } catch (err: any) {
        console.warn('[print-gateway] submitNativePrintJob failed, falling back to local print:', err);
      }
    }

    const n: any = navigator as any;

    // 1b-desktop) Opt-in Desktop Web Bluetooth (BLUETOOTH_BLE)
    const explicitBleTargets = (Array.isArray(opts.transportTargets) ? opts.transportTargets : []).filter(
      (t) => t && String(t.connectionType || '').toUpperCase() === 'BLUETOOTH_BLE'
    );
    const profileBleTargets: any[] = [];
    if (!explicitBleTargets.length && !forcedWinPrinterNames.length) {
      try {
        const profilesRaw = window.localStorage.getItem('PRINT_PROFILES');
        const defaultsRaw = window.localStorage.getItem('PRINT_DEFAULTS');
        const profiles: any[] = profilesRaw ? JSON.parse(profilesRaw) : [];
        const defaults: any = defaultsRaw ? JSON.parse(defaultsRaw) : {};
        const profileMap = new Map<string, any>(profiles.map((p) => [p.id, p]));
        const key = jobKind === 'kot' ? 'kotProfileIds' : jobKind === 'invoice' ? 'invoiceProfileIds' : 'billProfileIds';
        const assignedIds: string[] = Array.isArray(defaults?.[key]) ? defaults[key] : [];
        for (const id of assignedIds) {
          const p = profileMap.get(id);
          if (p && p.enabled !== false && String(p.connectionType || '').toUpperCase() === 'BLUETOOTH_BLE') {
            profileBleTargets.push(p);
          }
        }
        if (!profileBleTargets.length && profiles.length > 0) {
          for (const p of profiles) {
            if (p && p.enabled !== false && String(p.connectionType || '').toUpperCase() === 'BLUETOOTH_BLE') {
              const docs = Array.isArray(p.documents) ? p.documents : [];
              if (docs.length === 0 || docs.includes(jobKind.toUpperCase())) {
                profileBleTargets.push(p);
              }
            }
          }
        }
      } catch {
        // ignore parse errors
      }
    }

    const hasWinTargetForJob = forcedWinPrinterNames.length > 0 || winCfg(jobKind).names.length > 0;
    const wantsDesktopBle =
      mode === 'bluetooth-ble' ||
      explicitBleTargets.length > 0 ||
      (profileBleTargets.length > 0 && !hasWinTargetForJob && mode !== 'winspool');

    if (wantsDesktopBle && n?.bluetooth) {
      if (opts.priority === 'immediate') await printChain;
      const BLE_SERVICES = [
        '000018f0-0000-1000-8000-00805f9b34fb',
        'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
        '49535343-fe7d-4ae5-8fa9-9fafd205e455',
        '0000fff0-0000-1000-8000-00805f9b34fb',
        '0000ffe0-0000-1000-8000-00805f9b34fb',
      ];
      const targetBle = explicitBleTargets[0]?.target || profileBleTargets[0] || {};
      const customSvc = targetBle.bleServiceUuid ? String(targetBle.bleServiceUuid).trim().toLowerCase() : '';
      const customChar = targetBle.bleCharUuid ? String(targetBle.bleCharUuid).trim().toLowerCase() : '';
      const candidateServices = customSvc
        ? [customSvc, ...BLE_SERVICES.filter((s) => s !== customSvc)]
        : BLE_SERVICES;

      let bleDevice: any = null;
      if (typeof n.bluetooth.getDevices === 'function') {
        try {
          const existing: any[] = await n.bluetooth.getDevices();
          if (Array.isArray(existing) && existing.length > 0) {
            const wantedName = targetBle.btNameHint || targetBle.name;
            bleDevice =
              (wantedName && existing.find((d) => d?.name && String(d.name).includes(String(wantedName)))) ||
              existing[0];
          }
        } catch {
          // ignore getDevices errors
        }
      }
      if (!bleDevice && opts.allowPrompt === true && typeof n.bluetooth.requestDevice === 'function') {
        bleDevice = await n.bluetooth.requestDevice({
          acceptAllDevices: true,
          optionalServices: candidateServices,
        });
      }
      if (!bleDevice || !bleDevice.gatt) {
        throw new Error('BLUETOOTH_BLE_DEVICE_NOT_AUTHORIZED');
      }

      const server = await bleDevice.gatt.connect();
      try {
        let writeChar: any = null;
        for (const svcUuid of candidateServices) {
          try {
            const service = await server.getPrimaryService(svcUuid);
            const chars: any[] = await service.getCharacteristics();
            if (customChar) {
              writeChar = chars.find((c) => String(c.uuid || '').toLowerCase() === customChar) || null;
            }
            if (!writeChar) {
              writeChar = chars.find((c) => c?.properties?.writeWithoutResponse || c?.properties?.write) || null;
            }
            if (writeChar) break;
          } catch {
            // try next service UUID
          }
        }
        if (!writeChar) {
          throw new Error('BLUETOOTH_BLE_CHARACTERISTIC_NOT_FOUND');
        }
        const CHUNK = 20;
        for (let i = 0; i < payload.length; i += CHUNK) {
          const slice = payload.slice(i, Math.min(i + CHUNK, payload.length));
          if (writeChar.properties?.writeWithoutResponse && typeof writeChar.writeValueWithoutResponse === 'function') {
            await writeChar.writeValueWithoutResponse(slice);
          } else {
            await writeChar.writeValue(slice);
          }
        }
        return { via: 'bluetooth-ble' as const };
      } finally {
        try {
          if (server?.connected) server.disconnect();
        } catch {
          // ignore disconnect errors
        }
      }
    }

    // 1c) Legacy Windows helper mode
    const wantsWinspool = mode === 'winspool' || (!mode && hasWinHelperConfig) || forcedWinPrinterNames.length > 0;
    if (wantsWinspool) {
      return await printWinspool(opts);
    }

    // WebUSB / WebSerial are exclusive-access: an immediate job waits for queued prints here.
    if (opts.priority === 'immediate' && (n.usb || n.serial)) await printChain;

    // 2) WebUSB
    if (n.usb) {
      try {
        const list: USBDevice[] = await n.usb.getDevices();
        if (list && list.length) {
          const device = list[0];
          await device.open();
          if (device.configuration == null) await device.selectConfiguration(1);

          const iface = device.configuration!.interfaces.find((i: any) =>
            i.alternates.some((a: any) => a.endpoints.some((e: any) => e.direction === 'out'))
          );
          if (!iface) throw new Error('No USB OUT endpoint');

          await device.claimInterface(iface.interfaceNumber);
          const outEp = iface.alternates[0].endpoints.find((e: any) => e.direction === 'out')!;
          await device.transferOut(outEp.endpointNumber, payload);
          await device.close();

          return { via: 'webusb' as const };
        }
      } catch {
        // fall through
      }

      if (opts.allowPrompt) {
        try {
          const filters =
            opts.vendorId && opts.productId
              ? [{ vendorId: opts.vendorId, productId: opts.productId }]
              : [{}];

          // @ts-ignore
          const device: USBDevice = await n.usb.requestDevice({ filters });
          await device.open();
          if (device.configuration == null) await device.selectConfiguration(1);

          const iface = device.configuration!.interfaces.find((i: any) =>
            i.alternates.some((a: any) => a.endpoints.some((e: any) => e.direction === 'out'))
          );
          if (!iface) throw new Error('No USB OUT endpoint');

          await device.claimInterface(iface.interfaceNumber);
          const alt = iface.alternates[0];
          const outEp = alt.endpoints.find((e: any) => e.direction === 'out')!;
          await device.transferOut(outEp.endpointNumber, payload);
          await device.close();

          return { via: 'webusb' as const };
        } catch {
          // continue
        }
      }
    }

    // 3) Web Serial
    if (n.serial) {
      try {
        const ports: SerialPort[] = await n.serial.getPorts();
        if (ports && ports.length) {
          const port = ports[0];
          await port.open({ baudRate: 9600 });
          const w = port.writable!.getWriter();
          await w.write(payload);
          w.releaseLock();
          await port.close();

          return { via: 'webserial' as const };
        }
      } catch {
        // fall through
      }

      if (opts.allowPrompt) {
        try {
          // @ts-ignore
          const port: SerialPort = await n.serial.requestPort({});
          await port.open({ baudRate: 9600 });
          const writer = port.writable!.getWriter();
          await writer.write(payload);
          writer.releaseLock();
          await port.close();

          return { via: 'webserial' as const };
        } catch {
          // continue
        }
      }
    }

    // 4) Relay TCP 9100
    if (opts.relayUrl && opts.ip) {
      await fetch(opts.relayUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: opts.ip,
          port: opts.port ?? 9100,
          dataBase64: base64,
        }),
      });
      return { via: 'relay' as const };
    }

    // 4b) Auto-discover Windows Print Hub (if no explicit mode was set)
    //     This probes localhost:3333 to see if print-hub.ps1 is running.
    //     If found, it auto-configures winspool and prints silently.
    if (!mode && !hasWinHelperConfig) {
      const discovered = await autoDiscoverWinHub();
      if (discovered) {
        return await printWinspool({
          ...opts,
          winPrinterNames: [discovered],
        });
      }
    }

    if (!opts.allowSystemDialog) {
      throw new Error('NO_PRINTER_CONFIGURED');
    }

    // 5) Browser fallbacks (Hidden Iframe for reliability)
    // NOTE: This is the LAST resort and shows a browser print dialog.
    // For silent printing, ensure the Windows Print Hub is running
    // (print-hub-win/print-hub.ps1) or pair a USB printer via WebUSB.
    console.warn('[print] No silent print path available. Falling back to browser print dialog. Start the Print Hub (print-hub-win/print-hub.ps1) for silent printing.');
    const frameId = 'print-iframe-' + Date.now();
    let iframe = document.getElementById(frameId);
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = frameId;
      iframe.style.position = 'absolute';
      iframe.style.width = '0px';
      iframe.style.height = '0px';
      iframe.style.border = 'none';
      document.body.appendChild(iframe);
    }

    const doc = iframe && (iframe.contentWindow ? iframe.contentWindow.document : iframe.contentDocument);
    if (doc) {
      doc.open();
      doc.write(`
        <html>
          <body style="margin:0; padding:10px; font-family:monospace; white-space:pre-wrap; font-size:14px;">
            ${opts.text.replace(/</g, '&lt;')}
          </body>
          <script>
            window.onload = function() {
              window.print();
              setTimeout(() => { window.parent.document.body.removeChild(window.frameElement); }, 1000);
            };
          </script>
        </html>
      `);
      doc.close();
      return { via: 'system' as const };
    }

    if (navigator.canShare && navigator.canShare({ text: opts.text })) {
      await navigator.share({ title: 'Receipt', text: opts.text });
      return { via: 'share' as const };
    }

    throw new Error('NO_SILENT_PATH');
  } catch (e) {
    throw e;
  }
}
