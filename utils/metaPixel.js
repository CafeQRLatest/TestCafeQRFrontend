const META_PIXEL_ID_PATTERN = /^\d{5,25}$/;

export function initMetaPixel() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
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
  try {
    window.fbq(isCustom ? 'trackCustom' : 'track', eventName, params);
  } catch {
    // Non-critical telemetry must never interrupt POS workflows.
  }
}
