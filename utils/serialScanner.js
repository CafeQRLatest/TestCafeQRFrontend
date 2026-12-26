/**
 * Desktop Web Serial Barcode Scanner helper (Chrome/Edge).
 * Uses module-level pub/sub so POS screens receive scans even after leaving Settings.
 */

const scanListeners = new Set();

let activePort = null;
let activeReader = null;
let activeBaudRate = null;
let lastError = null;
let readLoopRunning = false;
let isDisconnecting = false;
let lineBuffer = '';
let idleTimer = null;
let activeDisconnectHandler = null;

export function isWebSerialSupported() {
  return typeof navigator !== 'undefined' && 'serial' in navigator && Boolean(navigator.serial);
}

export function subscribeSerialScans(cb) {
  if (typeof cb !== 'function') return () => {};
  scanListeners.add(cb);
  return () => {
    scanListeners.delete(cb);
  };
}

export function getSerialScannerStatus() {
  return {
    supported: isWebSerialSupported(),
    connected: Boolean(activePort && readLoopRunning),
    baudRate: activeBaudRate,
    lastError,
  };
}

function broadcastScan(rawCode, onScan) {
  const code = String(rawCode || '').trim();
  if (!code) return;
  if (typeof onScan === 'function') {
    try {
      onScan(code);
    } catch {
      // Isolate caller callback errors
    }
  }
  scanListeners.forEach((cb) => {
    try {
      cb(code);
    } catch {
      // Isolate subscriber errors
    }
  });
}

function clearIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function flushLineBuffer(onScan) {
  clearIdleTimer();
  const pending = lineBuffer;
  lineBuffer = '';
  if (pending && pending.trim()) {
    broadcastScan(pending, onScan);
  }
}

function handleIncomingText(text, onScan) {
  clearIdleTimer();
  lineBuffer += text;
  if (lineBuffer.length > 4096) {
    lineBuffer = lineBuffer.slice(-4096);
  }

  const parts = lineBuffer.split(/[\r\n]+/);
  if (parts.length > 1) {
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (parts[i] && parts[i].trim()) {
        broadcastScan(parts[i], onScan);
      }
    }
    lineBuffer = parts[parts.length - 1];
  }

  if (lineBuffer.length > 0) {
    idleTimer = setTimeout(() => {
      flushLineBuffer(onScan);
    }, 50);
  }
}

function decodeChunk(decoder, chunk) {
  if (decoder) {
    return decoder.decode(chunk, { stream: true });
  }
  let out = '';
  for (let i = 0; i < chunk.length; i += 1) {
    out += String.fromCharCode(chunk[i]);
  }
  return out;
}

function startReadLoop(port, { baudRate = 9600, onScan, onError, onDisconnect } = {}) {
  activePort = port;
  activeBaudRate = baudRate;
  lastError = null;
  readLoopRunning = true;
  isDisconnecting = false;
  lineBuffer = '';
  clearIdleTimer();

  const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  const onPortDisconnect = () => {
    if (activePort === port) {
      readLoopRunning = false;
      activePort = null;
      activeReader = null;
      activeBaudRate = null;
      clearIdleTimer();
      lineBuffer = '';
      if (typeof onDisconnect === 'function') {
        try {
          onDisconnect();
        } catch {
          // Ignore callback error
        }
      }
    }
  };

  if (typeof port.addEventListener === 'function') {
    activeDisconnectHandler = onPortDisconnect;
    port.addEventListener('disconnect', onPortDisconnect);
  } else {
    activeDisconnectHandler = null;
  }

  (async () => {
    try {
      while (readLoopRunning && port.readable) {
        const reader = port.readable.getReader();
        activeReader = reader;
        try {
          while (readLoopRunning) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value && value.length) {
              const text = decodeChunk(decoder, value);
              if (text) {
                handleIncomingText(text, onScan);
              }
            }
          }
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // Ignore releaseLock errors
          }
          if (activeReader === reader) {
            activeReader = null;
          }
        }
        break;
      }
    } catch (err) {
      if (!isDisconnecting) {
        lastError = err?.message || String(err);
        if (typeof onError === 'function') {
          try {
            onError(err);
          } catch {
            // Ignore callback error
          }
        }
      }
    } finally {
      flushLineBuffer(onScan);
      if (typeof port.removeEventListener === 'function' && activeDisconnectHandler === onPortDisconnect) {
        try {
          port.removeEventListener('disconnect', onPortDisconnect);
        } catch {
          // Ignore listener cleanup errors
        }
        activeDisconnectHandler = null;
      }
      if (activePort === port) {
        readLoopRunning = false;
        activeReader = null;
        activePort = null;
        activeBaudRate = null;
        if (typeof onDisconnect === 'function') {
          try {
            onDisconnect();
          } catch {
            // Ignore callback error
          }
        }
      }
    }
  })();
}

export async function disconnectSerialScanner() {
  isDisconnecting = true;
  readLoopRunning = false;
  clearIdleTimer();
  lineBuffer = '';

  const reader = activeReader;
  const port = activePort;
  const disconnectHandler = activeDisconnectHandler;

  activeReader = null;
  activePort = null;
  activeBaudRate = null;
  activeDisconnectHandler = null;

  if (port && disconnectHandler && typeof port.removeEventListener === 'function') {
    try {
      port.removeEventListener('disconnect', disconnectHandler);
    } catch {
      // Ignore listener removal errors
    }
  }

  if (reader) {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors
    }
  }

  if (port) {
    try {
      await port.close();
    } catch {
      // Ignore close errors
    }
  }

  isDisconnecting = false;
}

export async function connectSerialScanner({ baudRate = 9600, onScan, onError, onDisconnect } = {}) {
  if (!isWebSerialSupported()) {
    const err = new Error('Web Serial API is not supported in this browser.');
    lastError = err.message;
    throw err;
  }

  if (activePort) {
    await disconnectSerialScanner();
  }

  const normalizedBaud = Number(baudRate) > 0 ? Number(baudRate) : 9600;
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate: normalizedBaud });
  startReadLoop(port, { baudRate: normalizedBaud, onScan, onError, onDisconnect });

  return {
    port,
    close: disconnectSerialScanner,
  };
}

export async function resumeAuthorizedSerialScanner({ baudRate = 9600 } = {}) {
  if (!isWebSerialSupported() || typeof navigator.serial.getPorts !== 'function') {
    return null;
  }

  if (activePort && readLoopRunning) {
    return {
      port: activePort,
      close: disconnectSerialScanner,
    };
  }

  const ports = await navigator.serial.getPorts();
  if (!Array.isArray(ports) || ports.length === 0) {
    return null;
  }

  const port = ports[0];
  const normalizedBaud = Number(baudRate) > 0 ? Number(baudRate) : 9600;
  try {
    await port.open({ baudRate: normalizedBaud });
  } catch (err) {
    if (!port.readable) {
      throw err;
    }
  }
  startReadLoop(port, { baudRate: normalizedBaud });

  return {
    port,
    close: disconnectSerialScanner,
  };
}
