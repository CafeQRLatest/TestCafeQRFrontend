import { useEffect, useRef, useCallback, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { findProductByBarcode } from '../domain/products';
import { fetchProductDetails } from '../services/counterSaleApi';
import { isProductVisibleOnChannel } from '../../../utils/productChannels';
import { subscribeSerialScans, resumeAuthorizedSerialScanner } from '../../../utils/serialScanner';

const SCANNER_CONFIG_STORAGE_KEY = 'SCANNER_CONFIG_V1';
const SCANNER_CONFIG_EVENT = 'cafeqr-scanner-config-changed';

export const DEFAULT_SCANNER_CONFIG = {
  terminators: ['Enter'],
  maxIntervalMs: 80,
  minLength: 3,
  prefix: '',
  suffix: '',
  allowInInputs: false,
  idleFlushMs: 0,
  intentEnabled: false,
  intentPreset: 'ZEBRA',
  intentAction: '',
  intentExtra: '',
  btSppEnabled: false,
  btSppAddress: '',
  btSppName: '',
  webSerialEnabled: false,
  webSerialBaudRate: 9600,
};

function normalizeScannerConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const terminators = Array.isArray(src.terminators) && src.terminators.length > 0
    ? src.terminators.map((t) => String(t)).filter(Boolean)
    : [...DEFAULT_SCANNER_CONFIG.terminators];

  const maxIntervalMs = Number(src.maxIntervalMs);
  const minLength = Number(src.minLength);
  const idleFlushMs = Number(src.idleFlushMs);
  const webSerialBaudRate = Number(src.webSerialBaudRate);

  return {
    ...DEFAULT_SCANNER_CONFIG,
    ...src,
    terminators: terminators.length > 0 ? terminators : [...DEFAULT_SCANNER_CONFIG.terminators],
    maxIntervalMs: Number.isFinite(maxIntervalMs) && maxIntervalMs > 0 ? maxIntervalMs : DEFAULT_SCANNER_CONFIG.maxIntervalMs,
    minLength: Number.isFinite(minLength) && minLength > 0 ? Math.floor(minLength) : DEFAULT_SCANNER_CONFIG.minLength,
    prefix: typeof src.prefix === 'string' ? src.prefix : DEFAULT_SCANNER_CONFIG.prefix,
    suffix: typeof src.suffix === 'string' ? src.suffix : DEFAULT_SCANNER_CONFIG.suffix,
    allowInInputs: Boolean(src.allowInInputs),
    idleFlushMs: Number.isFinite(idleFlushMs) && idleFlushMs >= 0 ? idleFlushMs : DEFAULT_SCANNER_CONFIG.idleFlushMs,
    intentEnabled: Boolean(src.intentEnabled),
    intentPreset: typeof src.intentPreset === 'string' && src.intentPreset ? src.intentPreset : DEFAULT_SCANNER_CONFIG.intentPreset,
    intentAction: typeof src.intentAction === 'string' ? src.intentAction : DEFAULT_SCANNER_CONFIG.intentAction,
    intentExtra: typeof src.intentExtra === 'string' ? src.intentExtra : DEFAULT_SCANNER_CONFIG.intentExtra,
    btSppEnabled: Boolean(src.btSppEnabled),
    btSppAddress: typeof src.btSppAddress === 'string' ? src.btSppAddress.trim() : DEFAULT_SCANNER_CONFIG.btSppAddress,
    btSppName: typeof src.btSppName === 'string' ? src.btSppName : DEFAULT_SCANNER_CONFIG.btSppName,
    webSerialEnabled: Boolean(src.webSerialEnabled),
    webSerialBaudRate: Number.isFinite(webSerialBaudRate) && webSerialBaudRate > 0 ? webSerialBaudRate : DEFAULT_SCANNER_CONFIG.webSerialBaudRate,
  };
}

export function getScannerConfig() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_SCANNER_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(SCANNER_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SCANNER_CONFIG };
    const parsed = JSON.parse(raw);
    return normalizeScannerConfig(parsed);
  } catch {
    return { ...DEFAULT_SCANNER_CONFIG };
  }
}

export function saveScannerConfig(cfg) {
  const merged = normalizeScannerConfig(cfg);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(SCANNER_CONFIG_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage errors
    }
    if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
      try {
        window.dispatchEvent(new Event(SCANNER_CONFIG_EVENT));
      } catch {
        // Ignore dispatch errors
      }
    }
  }
  return merged;
}

function normalizeScannedCode(raw, cfg) {
  let code = String(raw || '').trim();
  if (!code) return '';
  const prefix = cfg?.prefix ? String(cfg.prefix) : '';
  const suffix = cfg?.suffix ? String(cfg.suffix) : '';
  if (prefix && code.startsWith(prefix)) {
    code = code.slice(prefix.length);
  }
  if (suffix && code.endsWith(suffix)) {
    code = code.slice(0, code.length - suffix.length);
  }
  return code.trim();
}

function getCapacitorPlatform() {
  const winCap = typeof window !== 'undefined' ? window.Capacitor : null;
  const isNative = winCap && typeof winCap.isNativePlatform === 'function'
    ? winCap.isNativePlatform()
    : (typeof Capacitor?.isNativePlatform === 'function' ? Capacitor.isNativePlatform() : false);
  const platform = winCap && typeof winCap.getPlatform === 'function'
    ? winCap.getPlatform()
    : (typeof Capacitor?.getPlatform === 'function' ? Capacitor.getPlatform() : 'web');
  return { isNative: Boolean(isNative), platform };
}

function getDeviceScannerPlugin() {
  if (typeof window !== 'undefined' && window.Capacitor?.Plugins?.DeviceScanner) {
    return window.Capacitor.Plugins.DeviceScanner;
  }
  return Capacitor?.Plugins?.DeviceScanner || null;
}

/**
 * Plays an audio beep using Web Audio API (Zero external assets required).
 */
function playScanBeep(success = true) {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = success ? 'sine' : 'sawtooth';
    osc.frequency.setValueAtTime(success ? 1800 : 300, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (success ? 0.12 : 0.25));

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + (success ? 0.12 : 0.25));
  } catch (e) {
    // Ignore audio context autoplay restriction warnings
  }
}

export default function useBarcodeScanner({
  products,
  addToCart,
  notify,
  search,
  setSearch,
  onUnknownBarcode,
  isEnabled = true,
  // POS product channel; a server match hidden on it is treated as not found.
  channel = null
}) {
  const bufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const keyIntervalsRef = useRef([]);
  const idleTimerRef = useRef(null);
  const [scannerConfig, setScannerConfig] = useState(() => getScannerConfig());
  const scannerConfigRef = useRef(scannerConfig);
  scannerConfigRef.current = scannerConfig;

  const isEnabledRef = useRef(isEnabled);
  isEnabledRef.current = isEnabled;

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const reloadConfig = () => {
      setScannerConfig(getScannerConfig());
    };
    const handleStorage = (e) => {
      if (!e || !e.key || e.key === SCANNER_CONFIG_STORAGE_KEY) {
        reloadConfig();
      }
    };
    window.addEventListener(SCANNER_CONFIG_EVENT, reloadConfig);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(SCANNER_CONFIG_EVENT, reloadConfig);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const processBarcode = useCallback(async (scannedCode) => {
    const code = String(scannedCode || '').trim();
    if (!code) return;

    // 1. Try local in-memory lookup first (Instant O(1))
    const localMatch = findProductByBarcode(products, code);
    if (localMatch) {
      playScanBeep(true);
      await addToCart(localMatch);
      if (notify) notify('success', `Scanned: ${localMatch.name}`);
      if (setSearch) setSearch('');
      return;
    }

    // 2. Fallback to Backend API lookup
    try {
      const response = await fetch(`/api/v1/products/barcode/${encodeURIComponent(code)}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token') || ''}`
        }
      });
      if (response.ok) {
        const json = await response.json();
        const product = json?.data || json;
        if (product && product.id && (!channel || isProductVisibleOnChannel(product, channel))) {
          playScanBeep(true);
          await addToCart(product);
          if (notify) notify('success', `Scanned: ${product.name}`);
          if (setSearch) setSearch('');
          return;
        }
      }
    } catch (err) {
      console.warn('Barcode API lookup failed:', err);
    }

    // 3. Not found anywhere
    playScanBeep(false);
    if (onUnknownBarcode) {
      onUnknownBarcode(code);
    } else if (notify) {
      notify('warning', `No product found for barcode: ${code}`);
    }
  }, [products, addToCart, notify, setSearch, onUnknownBarcode, channel]);

  const processBarcodeRef = useRef(processBarcode);
  processBarcodeRef.current = processBarcode;

  useEffect(() => {
    if (!isEnabled) {
      clearIdleTimer();
      bufferRef.current = '';
      keyIntervalsRef.current = [];
      return undefined;
    }

    const handleKeyDown = (e) => {
      const cfg = scannerConfigRef.current;
      const target = e.target;
      const tagName = target?.tagName?.toUpperCase();
      const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA' || target?.isContentEditable;

      // Allow barcode scanning directly inside the search input box, or anywhere when allowInInputs is enabled
      const isSearchInput = isInput && (target.placeholder?.toLowerCase().includes('search') || target.name === 'search');
      if (isInput && !isSearchInput && !cfg.allowInInputs) {
        return;
      }

      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      const terminators = Array.isArray(cfg.terminators) ? cfg.terminators : ['Enter'];
      const maxIntervalMs = cfg.maxIntervalMs || 80;
      const minLength = cfg.minLength || 3;
      const idleFlushMs = cfg.idleFlushMs || 0;
      const gapResetMs = Math.max(120, maxIntervalMs * 1.5);

      // Configured terminator key marks end of barcode sequence
      if (e.key !== 'IDLE' && terminators.includes(e.key)) {
        clearIdleTimer();
        const buffer = bufferRef.current.trim();
        const intervals = keyIntervalsRef.current;
        const avgInterval = intervals.length > 0
          ? intervals.reduce((a, b) => a + b, 0) / intervals.length
          : 999;

        // Scanners typically type at < maxIntervalMs (default 80ms) per keypress
        const isScannerPattern = buffer.length >= minLength && (avgInterval < maxIntervalMs || isSearchInput);

        if (buffer && isScannerPattern) {
          e.preventDefault();
          e.stopPropagation();
          const cleaned = normalizeScannedCode(buffer, cfg);
          if (cleaned) {
            processBarcodeRef.current(cleaned);
          }
        }

        bufferRef.current = '';
        keyIntervalsRef.current = [];
        return;
      }

      // Record printable single characters
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (elapsed < gapResetMs) {
          keyIntervalsRef.current.push(elapsed);
        } else {
          // Reset buffer if keypress delay was too long (human typing)
          bufferRef.current = '';
          keyIntervalsRef.current = [];
        }

        bufferRef.current += e.key;

        // Keep buffer trimmed
        if (bufferRef.current.length > 60) {
          bufferRef.current = bufferRef.current.slice(-60);
        }

        if (idleFlushMs > 0) {
          clearIdleTimer();
          idleTimerRef.current = setTimeout(() => {
            idleTimerRef.current = null;
            if (!isEnabledRef.current) {
              bufferRef.current = '';
              keyIntervalsRef.current = [];
              return;
            }
            const activeCfg = scannerConfigRef.current;
            const buf = bufferRef.current.trim();
            const ivs = keyIntervalsRef.current;
            const avg = ivs.length > 0
              ? ivs.reduce((a, b) => a + b, 0) / ivs.length
              : 999;
            const ok = buf.length >= (activeCfg.minLength || 3)
              && (avg < (activeCfg.maxIntervalMs || 80) || isSearchInput);
            bufferRef.current = '';
            keyIntervalsRef.current = [];
            if (buf && ok) {
              const cleaned = normalizeScannedCode(buf, activeCfg);
              if (cleaned) {
                processBarcodeRef.current(cleaned);
              }
            }
          }, idleFlushMs);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      clearIdleTimer();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isEnabled, scannerConfig, clearIdleTimer]);

  // Android DeviceScanner (Intent + BT SPP) & Desktop Web Serial lifecycle
  // Intentionally NOT keyed on isEnabled so modal toggles do not tear down BT/Serial sockets.
  useEffect(() => {
    const { isNative, platform } = getCapacitorPlatform();

    if (isNative && platform === 'android') {
      const wantsIntent = Boolean(scannerConfig.intentEnabled);
      const wantsBtSpp = Boolean(scannerConfig.btSppEnabled && scannerConfig.btSppAddress);
      if (!wantsIntent && !wantsBtSpp) {
        return undefined;
      }

      const deviceScanner = getDeviceScannerPlugin();
      if (!deviceScanner) {
        return undefined;
      }

      let disposed = false;
      let listenerHandle = null;

      if (typeof deviceScanner.addListener === 'function') {
        const maybeHandle = deviceScanner.addListener('hardwareScan', (event) => {
          if (disposed || !isEnabledRef.current) return;
          const rawCode = event?.code ?? event?.value ?? (typeof event === 'string' ? event : '');
          const cleaned = normalizeScannedCode(rawCode, scannerConfigRef.current);
          if (cleaned) {
            processBarcodeRef.current(cleaned);
          }
        });
        if (maybeHandle && typeof maybeHandle.remove === 'function') {
          listenerHandle = maybeHandle;
        } else if (maybeHandle && typeof maybeHandle.then === 'function') {
          maybeHandle.then((handle) => {
            if (disposed) {
              handle?.remove?.();
            } else {
              listenerHandle = handle;
            }
          }).catch(() => {});
        }
      }

      if (wantsIntent && typeof deviceScanner.startIntentListener === 'function') {
        const intentOpts = {
          preset: scannerConfig.intentPreset || 'ZEBRA',
        };
        if (scannerConfig.intentAction && scannerConfig.intentAction.trim()) {
          intentOpts.actions = [scannerConfig.intentAction.trim()];
        }
        if (scannerConfig.intentExtra && scannerConfig.intentExtra.trim()) {
          intentOpts.dataExtras = [scannerConfig.intentExtra.trim()];
        }
        Promise.resolve(deviceScanner.startIntentListener(intentOpts)).catch(() => {});
      }

      if (wantsBtSpp && typeof deviceScanner.connectBtScanner === 'function') {
        Promise.resolve(
          deviceScanner.connectBtScanner({ address: scannerConfig.btSppAddress })
        ).catch(() => {});
      }

      return () => {
        disposed = true;
        try {
          listenerHandle?.remove?.();
        } catch {
          // Ignore listener removal errors
        }
        if (wantsIntent && typeof deviceScanner.stopIntentListener === 'function') {
          Promise.resolve(deviceScanner.stopIntentListener()).catch(() => {});
        }
        if (wantsBtSpp && typeof deviceScanner.disconnectBtScanner === 'function') {
          Promise.resolve(deviceScanner.disconnectBtScanner()).catch(() => {});
        }
      };
    }

    if (!isNative && scannerConfig.webSerialEnabled) {
      const unsubscribe = subscribeSerialScans((rawCode) => {
        if (!isEnabledRef.current) return;
        const cleaned = normalizeScannedCode(rawCode, scannerConfigRef.current);
        if (cleaned) {
          processBarcodeRef.current(cleaned);
        }
      });

      resumeAuthorizedSerialScanner({
        baudRate: scannerConfig.webSerialBaudRate || 9600,
      }).catch(() => {});

      return () => {
        unsubscribe();
      };
    }

    return undefined;
  }, [
    scannerConfig.intentEnabled,
    scannerConfig.intentPreset,
    scannerConfig.intentAction,
    scannerConfig.intentExtra,
    scannerConfig.btSppEnabled,
    scannerConfig.btSppAddress,
    scannerConfig.webSerialEnabled,
    scannerConfig.webSerialBaudRate,
  ]);

  return { processBarcode };
}
