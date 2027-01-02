// utils/kotRouter.ts
// Splits an order's items into per-station groups and triggers one print job per station.
//
// Flow:
//   order.order_lines[].category_name  ─┐
//   order.order_lines[].product        ─┼─► groupItemsByStation() ─► one KOT text per station
//   PrintRoutingConfig.stations         ┘

import { getPrintRouting, PrintRoutingConfig, KitchenStation, PrinterTarget } from './printRouting';
import { printUniversal } from './printGateway';
import { buildKotText } from './printUtils';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type OrderLine = {
  id?: string;
  product_id?: string;
  product_name?: string;
  productName?: string;
  name?: string;
  category_id?: string;    // from order_lines join products
  category_name?: string;  // denormalised snapshot in order_lines
  quantity?: number | string;
  unit_price?: number | string;
  line_total?: number | string;
  variant_name?: string;
  [key: string]: unknown;
};

export type KotOrder = {
  id?: string;
  order_no?: string;
  table_number?: string;
  table_label?: string;
  table_id?: string;
  created_at?: string;
  order_date?: string;
  special_instructions?: string;
  taken_by_name?: string;
  number_of_customers?: number;
  restaurant_name?: string;
  order_lines?: OrderLine[];
  lines?: OrderLine[];
  items?: OrderLine[];
  orderLines?: OrderLine[];
  order_items?: OrderLine[];
  removed_items?: OrderLine[];
  daily_bill_no?: number;
  [key: string]: unknown;
};

type StationBucket = {
  station: KitchenStation | null;
  printers: PrinterTarget[];
  items: OrderLine[];
};

// ---------------------------------------------------------------------------
// Core routing logic
// ---------------------------------------------------------------------------

function getLines(order: KotOrder): OrderLine[] {
  const keys = ['order_lines', 'lines', 'orderLines', 'order_items', 'items'] as const;
  for (const k of keys) {
    const v = order[k];
    if (Array.isArray(v) && v.length > 0) return v as OrderLine[];
  }
  return [];
}

function getCategoryIdForLine(line: OrderLine): string {
  return String(
    line.category_id ||
    line.categoryId ||
    (line as any)?.category?.id ||
    (line as any)?.product?.category_id ||
    (line as any)?.product?.categoryId ||
    (line as any)?.menu_items?.category_id ||
    ''
  ).trim();
}

function getCategoryNameForLine(line: OrderLine): string {
  const cat = line.category_name ||
    line.categoryName ||
    (line as any)?.category ||
    (line as any)?.category?.name ||
    (line as any)?.product?.category_name ||
    (line as any)?.product?.categoryName ||
    (line as any)?.menu_items?.category_name ||
    (line as any)?.menu_items?.categoryName ||
    '';
  if (typeof cat === 'object' && cat !== null) {
    return String(cat.name || cat.categoryName || cat.label || '').trim().toLowerCase();
  }
  return String(cat || '').trim().toLowerCase();
}

/**
 * Group order lines into per-station buckets.
 * Priority: 1. category_id UUID  2. category_name  3. fallback default
 */
export function groupItemsByStation(
  lines: OrderLine[],
  cfg: PrintRoutingConfig,
  categoryNameMap?: Record<string, string>
): StationBucket[] {
  const bucketMap = new Map<string, StationBucket>();
  const fallbackKey = '__default__';

  const nameToStation = new Map<string, KitchenStation>();
  if (categoryNameMap) {
    for (const station of cfg.stations) {
      for (const catId of station.categoryIds) {
        const label = categoryNameMap[catId];
        if (label) nameToStation.set(label.toLowerCase(), station);
      }
    }
  }

  for (const line of lines) {
    const catId = getCategoryIdForLine(line);
    const catName = getCategoryNameForLine(line);

    let matched: KitchenStation | null = null;
    if (catId) {
      matched = cfg.stations.find(s => s.categoryIds.includes(catId)) ?? null;
    }
    if (!matched && catName) {
      matched = nameToStation.get(catName) ?? null;
    }
    if (!matched && catName) {
      matched = cfg.stations.find(s =>
        Array.isArray(s.categoryIds) && s.categoryIds.some(c => String(c).trim().toLowerCase() === catName)
      ) ?? null;
    }
    if (!matched && catName) {
      matched = cfg.stations.find(s =>
        Array.isArray(s.categoryIds) && s.categoryIds.some(c => {
          const str = String(c).trim().toLowerCase();
          return str.length > 0 && (catName.includes(str) || str.includes(catName));
        })
      ) ?? null;
    }

    const key = matched ? matched.id : fallbackKey;
    if (!bucketMap.has(key)) {
      bucketMap.set(key, {
        station: matched,
        printers: matched ? matched.printers : cfg.kotDefaultPrinters,
        items: [],
      });
    }
    bucketMap.get(key)!.items.push(line);
  }

  return Array.from(bucketMap.values()).filter(b => b.items.length > 0);
}

// ---------------------------------------------------------------------------
// Print one KOT per station
// ---------------------------------------------------------------------------

export type KotPrintResult = {
  stationId: string | null;
  stationName: string;
  itemCount: number;
  status: 'sent' | 'failed' | 'no-printer';
  error?: string;
};

export async function printKotByStation(
  order: KotOrder,
  restaurantProfile: Record<string, unknown>,
  opts?: {
    cfg?: PrintRoutingConfig;
    categoryNameMap?: Record<string, string>;
    jobId?: string;
    offlineOperationId?: string;
  }
): Promise<KotPrintResult[]> {
  const cfg = opts?.cfg ?? getPrintRouting();
  const lines = getLines(order);
  const results: KotPrintResult[] = [];

  // No routing configured → single KOT (original behaviour preserved)
  if (cfg.stations.length === 0 && cfg.kotDefaultPrinters.length === 0) {
    const text = buildKotText(order, restaurantProfile);
    try {
      await printUniversal({
        text,
        jobKind: 'kot',
        orderId: order.id ? String(order.id) : undefined,
        orderNo: order.order_no,
        offlineOperationId: opts?.offlineOperationId,
        jobId: opts?.jobId,
      });
      results.push({ stationId: null, stationName: 'Default', itemCount: lines.length, status: 'sent' });
    } catch (err: any) {
      results.push({ stationId: null, stationName: 'Default', itemCount: lines.length, status: 'failed', error: err?.message || String(err) });
    }
    return results;
  }

function isNativeAndroid(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean((window as any).Capacitor?.isNativePlatform?.() && (window as any).Capacitor?.getPlatform?.() === 'android');
  } catch {
    return false;
  }
}

  // --- Print Consolidated Master KOT (if enabled) ---
  if (cfg.printMasterKot) {
    const masterPrinters = (cfg.masterKotPrinters && cfg.masterKotPrinters.length > 0)
      ? cfg.masterKotPrinters
      : cfg.kotDefaultPrinters;
    if (masterPrinters && masterPrinters.length > 0) {
      const masterOrder: KotOrder = {
        ...order,
        restaurant_name: `${restaurantProfile?.restaurant_name || order.restaurant_name || ''} [MASTER KOT]`.trim(),
      };
      const masterProfile = {
        ...restaurantProfile,
        restaurant_name: masterOrder.restaurant_name,
      };
      const text = buildKotText(masterOrder, masterProfile);

      const winPrinterNames: string[] = [];
      const btAddresses: string[] = [];
      const netPrinters: Array<{ host: string; port: number }> = [];
      const usbTargets: Array<{ vendorId: number; productId: number; serialNumber?: string }> = [];
      const transportTargets: Array<{ connectionType: string; target: Record<string, any> }> = [];
      for (const p of masterPrinters) {
        if (p.type === 'winspool') winPrinterNames.push(p.printerName);
        if (p.type === 'android-bt') btAddresses.push(p.address);
        if (p.type === 'network') netPrinters.push({ host: p.host, port: p.port });
        if (p.type === 'android-usb') usbTargets.push({ vendorId: p.vendorId, productId: p.productId, serialNumber: p.serialNumber || undefined });
        if (p.type === 'android-transport') transportTargets.push({ connectionType: p.connectionType, target: p.target });
      }

      if (isNativeAndroid()) {
        if (!btAddresses.length && !netPrinters.length && !usbTargets.length && !transportTargets.length) {
          const singleBt = typeof window !== 'undefined' ? (localStorage.getItem('BT_PRINTER_ADDR_KOT') || localStorage.getItem('BT_PRINTER_ADDR')) : null;
          if (singleBt) btAddresses.push(singleBt);
        }
        winPrinterNames.length = 0; // Windows print queues do not exist on Android
      }

      try {
        for (const np of netPrinters) {
          await printUniversal({
            text,
            jobKind: 'kot',
            orderId: order.id ? String(order.id) : undefined,
            orderNo: order.order_no,
            offlineOperationId: opts?.offlineOperationId,
            jobId: opts?.jobId ? `${opts.jobId}-master-net-${np.host}` : undefined,
            ip: np.host,
            port: np.port,
            printTarget: 'master-kot',
          });
        }
        if (winPrinterNames.length || btAddresses.length || usbTargets.length || transportTargets.length || !netPrinters.length) {
          await printUniversal({
            text,
            jobKind: 'kot',
            orderId: order.id ? String(order.id) : undefined,
            orderNo: order.order_no,
            offlineOperationId: opts?.offlineOperationId,
            jobId: opts?.jobId ? `${opts.jobId}-master` : undefined,
            winPrinterNames: winPrinterNames.length ? winPrinterNames : undefined,
            btAddresses: btAddresses.length ? btAddresses : undefined,
            usbTargets: usbTargets.length ? usbTargets : undefined,
            transportTargets: transportTargets.length ? transportTargets : undefined,
            printTarget: 'master-kot',
          });
        }
        results.push({ stationId: 'master', stationName: 'Master KOT', itemCount: lines.length, status: 'sent' });
      } catch (err: any) {
        results.push({ stationId: 'master', stationName: 'Master KOT', itemCount: lines.length, status: 'failed', error: err?.message || String(err) });
      }
    }
  }

  const buckets = groupItemsByStation(lines, cfg, opts?.categoryNameMap);

  for (const bucket of buckets) {
    const stationId = bucket.station?.id ?? null;
    const stationName = bucket.station?.name ?? 'Default Kitchen';

    if (bucket.printers.length === 0) {
      results.push({ stationId, stationName, itemCount: bucket.items.length, status: 'no-printer' });
      continue;
    }

    const baseRestaurantName = String(restaurantProfile?.restaurant_name || order.restaurant_name || '').trim();
    const partialOrder: KotOrder = {
      ...order,
      order_lines: bucket.items,
      lines: bucket.items,
      restaurant_name: bucket.station
        ? `${baseRestaurantName} [${stationName}]`.trim()
        : baseRestaurantName,
    };

    const stationProfile = {
      ...restaurantProfile,
      restaurant_name: partialOrder.restaurant_name,
    };

    const text = buildKotText(partialOrder, stationProfile);

    const winPrinterNames: string[] = [];
    const btAddresses: string[] = [];
    const netPrinters: Array<{ host: string; port: number }> = [];
    const usbTargets: Array<{ vendorId: number; productId: number; serialNumber?: string }> = [];
    const transportTargets: Array<{ connectionType: string; target: Record<string, any> }> = [];
    for (const p of bucket.printers) {
      if (p.type === 'winspool') winPrinterNames.push(p.printerName);
      if (p.type === 'android-bt') btAddresses.push(p.address);
      if (p.type === 'network') netPrinters.push({ host: p.host, port: p.port });
      if (p.type === 'android-usb') usbTargets.push({ vendorId: p.vendorId, productId: p.productId, serialNumber: p.serialNumber || undefined });
      if (p.type === 'android-transport') transportTargets.push({ connectionType: p.connectionType, target: p.target });
    }

    if (isNativeAndroid()) {
      if (!btAddresses.length && !netPrinters.length && !usbTargets.length && !transportTargets.length) {
        const singleBt = typeof window !== 'undefined' ? (localStorage.getItem('BT_PRINTER_ADDR_KOT') || localStorage.getItem('BT_PRINTER_ADDR')) : null;
        if (singleBt) btAddresses.push(singleBt);
      }
      winPrinterNames.length = 0;
    }

    try {
      for (const np of netPrinters) {
        await printUniversal({
          text,
          jobKind: 'kot',
          orderId: order.id ? String(order.id) : undefined,
          orderNo: order.order_no,
          offlineOperationId: opts?.offlineOperationId,
          jobId: opts?.jobId ? `${opts.jobId}-${stationId ?? 'default'}-net-${np.host}` : undefined,
          ip: np.host,
          port: np.port,
          printTarget: stationId ?? 'default',
        });
      }
      if (winPrinterNames.length || btAddresses.length || usbTargets.length || transportTargets.length || !netPrinters.length) {
        await printUniversal({
          text,
          jobKind: 'kot',
          orderId: order.id ? String(order.id) : undefined,
          orderNo: order.order_no,
          offlineOperationId: opts?.offlineOperationId,
          jobId: opts?.jobId ? `${opts.jobId}-${stationId ?? 'default'}` : undefined,
          winPrinterNames: winPrinterNames.length ? winPrinterNames : undefined,
          btAddresses: btAddresses.length ? btAddresses : undefined,
          usbTargets: usbTargets.length ? usbTargets : undefined,
          transportTargets: transportTargets.length ? transportTargets : undefined,
          printTarget: stationId ?? 'default',
        });
      }
      results.push({ stationId, stationName, itemCount: bucket.items.length, status: 'sent' });
    } catch (err: any) {
      results.push({ stationId, stationName, itemCount: bucket.items.length, status: 'failed', error: err?.message || String(err) });
    }
  }

  return results;
}
