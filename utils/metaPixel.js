const META_PIXEL_ID_PATTERN = /^\d{5,25}$/;
const PROD_PIXEL_HOSTS = new Set([
  'cafeqr.in',
  'www.cafeqr.in',
  'pos.cafeqr.in',
  'cafeqr-frontend.pages.dev',
]);

function isProductionPixelHost() {
  if (typeof window === 'undefined') return false;
  return PROD_PIXEL_HOSTS.has(window.location.hostname.toLowerCase());
}

function isDemoContext() {
  if (typeof window === 'undefined') return false;
  const pathname = (window.location.pathname || '').toLowerCase();
  if (pathname === '/demo' || pathname.startsWith('/demo/')) return true;
  if (typeof document !== 'undefined') {
    const cookieMatch = document.cookie.match(/(?:^|;\s*)isDemo=([^;]+)/);
    if (cookieMatch) return cookieMatch[1] === 'true';
  }
  try {
    return window.localStorage.getItem('isDemo') === 'true';
  } catch {
    return false;
  }
}

export function initMetaPixel() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!isProductionPixelHost() && process.env.NEXT_PUBLIC_ENABLE_PIXEL !== 'true') return;
  if (!isDemoContext()) return;
  const pixelId = (process.env.NEXT_PUBLIC_META_PIXEL_ID || '').trim();
  if (!pixelId || !META_PIXEL_ID_PATTERN.test(pixelId)) return;
  if (window.__cafeqrPosPixelInit) return;

  if (!window.fbq) {
    const fbqStub = function () {
      if (fbqStub.callMethod) {
        fbqStub.callMethod.apply(fbqStub, arguments);
      } else {
        fbqStub.queue.push(arguments);
      }
    };
    fbqStub.push = fbqStub;
    fbqStub.loaded = true;
    fbqStub.version = '2.0';
    fbqStub.queue = [];
    window.fbq = fbqStub;
    if (!window._fbq) window._fbq = fbqStub;
  }

  window.fbq('init', pixelId);
  window.fbq('track', 'PageView');

  if (!document.getElementById('cafeqr-meta-pixel-script')) {
    const script = document.createElement('script');
    script.id = 'cafeqr-meta-pixel-script';
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
  }
  window.__cafeqrPosPixelInit = true;
}

export function trackMetaPixel(eventName, params = {}, isCustom = false) {
  if (typeof window === 'undefined' || typeof window.fbq !== 'function') return;
  if (!isProductionPixelHost() && process.env.NEXT_PUBLIC_ENABLE_PIXEL !== 'true') return;
  if (!isDemoContext()) return;
  try {
    window.fbq(isCustom ? 'trackCustom' : 'track', eventName, params);
  } catch {
    // Non-critical telemetry must never interrupt POS workflows.
  }
}
