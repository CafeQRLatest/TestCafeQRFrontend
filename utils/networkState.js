let connectionLost = false;
let lastReason = null;

const isBrowser = () => typeof window !== 'undefined';

const browserReportsOffline = () => {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
};

const emitNetworkState = () => {
  if (!isBrowser()) return;

  window.dispatchEvent(
    new CustomEvent('cafeqr-network-state', {
      detail: getNetworkStatus(),
    })
  );
};

export const getOfflineReasonFromError = (error) => {
  if (!error || error.response) return null;

  const code = String(error.code || '').toUpperCase();
  const message = String(error.message || '').toLowerCase();
  const requestStatus = String(error.request?.statusText || '').toLowerCase();

  if (code === 'ERR_NETWORK' || code === 'ECONNABORTED' || code === 'ETIMEDOUT') {
    return code;
  }

  if (
    message.includes('network error') ||
    message.includes('timeout') ||
    message.includes('failed to fetch') ||
    message.includes('err_connection_closed') ||
    message.includes('connection_closed') ||
    message.includes('err_insufficient_resources') ||
    message.includes('insufficient_resources') ||
    message.includes('insufficient resources') ||
    message.includes('err_name_not_resolved') ||
    message.includes('name_not_resolved') ||
    requestStatus.includes('connection_closed') ||
    requestStatus.includes('insufficient_resources') ||
    requestStatus.includes('insufficient resources') ||
    requestStatus.includes('name_not_resolved')
  ) {
    return error.code || error.message || 'network-error';
  }

  return null;
};

export const markConnectionLost = (reason = 'network-error') => {
  if (!isBrowser()) return;

  // Never transition to offline state when offline sync is disabled.
  // This prevents server timeouts on busy backends (e.g. Render cold starts)
  // from accidentally routing orders into the offline IndexedDB queue.
  if (!isOfflineSyncConfigEnabled()) return;

  connectionLost = true;
  lastReason = reason;
  emitNetworkState();
};

export const markConnectionOnline = () => {
  if (!isBrowser()) return;
  if (browserReportsOffline()) return;

  connectionLost = false;
  lastReason = null;
  emitNetworkState();
};

export const isOfflineSyncConfigEnabled = () => {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem('cafeqr_offline_config');
    if (saved) {
      const parsed = JSON.parse(saved);
      return parsed?.autoSyncEnabled === true;
    }
  } catch (e) {}
  // Default to false — offline sync must be explicitly enabled via backend
  // configurations. This prevents orders from being silently queued offline
  // before the config API response has been received.
  return false;
};

export const isKnownOffline = () => {
  if (!isOfflineSyncConfigEnabled()) return false;
  if (browserReportsOffline()) return true;
  if (!isBrowser()) return false;

  return connectionLost;
};

export const canAttemptNetworkProbe = () => {
  return !browserReportsOffline();
};

export const getNetworkStatus = () => {
  if (!isOfflineSyncConfigEnabled()) {
    return {
      offline: false,
      browserOffline: false,
      reason: null,
      retryAfter: 0,
    };
  }
  const browserOffline = browserReportsOffline();

  return {
    offline: browserOffline || isKnownOffline(),
    browserOffline,
    reason: browserOffline ? 'browser-offline' : lastReason,
    retryAfter: 0,
  };
};

// Every successful request announces "online", so screens that refresh when the connection returns
// must react to the change from offline, not to the announcement: refreshing would announce it again.
export const createReconnectListener = ({ initiallyOffline, onLost, onReconnect }) => {
  let offline = Boolean(initiallyOffline);
  return (event) => {
    const now = Boolean(event?.detail?.offline);
    if (now) onLost();
    else if (offline) onReconnect();
    offline = now;
  };
};

if (isBrowser()) {
  window.addEventListener('offline', () => {
    if (isOfflineSyncConfigEnabled()) {
      markConnectionLost('browser-offline');
    }
  });
  window.addEventListener('online', emitNetworkState);
}
