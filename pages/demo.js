import React, { useCallback, useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { trackMetaPixel } from '../utils/metaPixel';

const PRICING_URL = 'https://www.cafeqr.in/#pricing';
const WHATSAPP_URL =
  'https://wa.me/917012120844?text=Hi%20CafeQR!%20I%20want%20to%20try%20the%20live%20demo%20of%20Cafe%20QR%20POS.';

export default function DemoEntryPage() {
  const router = useRouter();
  const { login } = useAuth();
  const startedRef = useRef(false);
  const [error, setError] = useState('');

  const launchDemo = useCallback(async () => {
    setError('');
    try {
      if (typeof window !== 'undefined' && router.query) {
        const attr = {};
        for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'fbclid']) {
          if (router.query[key]) attr[key] = String(router.query[key]);
        }
        if (Object.keys(attr).length > 0) {
          window.sessionStorage.setItem('cafeqr_demo_attribution', JSON.stringify(attr));
        }
        window.sessionStorage.removeItem('cafeqr_demo_order_cta_shown');
      }

      const res = await api.post('/api/v1/auth/demo-session', null, { skipAuthRedirect: true });
      const payload = res?.data?.data;
      if (!res?.data?.success || !payload?.accessToken) {
        throw new Error(res?.data?.message || 'Unable to start live demo session.');
      }

      login(payload);
      trackMetaPixel('DemoEntered', { source: 'self_serve_demo' }, true);
      router.replace('/owner/pos-sales');
    } catch (err) {
      const status = err?.response?.status;
      if (status === 429) {
        setError('Too many demo requests right now. Please wait a minute and tap Retry.');
      } else {
        setError(err?.response?.data?.message || err?.message || 'Live demo is temporarily unavailable.');
      }
    }
  }, [login, router]);

  useEffect(() => {
    if (!router.isReady || startedRef.current) return;
    startedRef.current = true;
    launchDemo();
  }, [router.isReady, launchDemo]);

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0f172a',
        color: '#f8fafc',
        padding: '24px',
        fontFamily: 'Inter, system-ui, sans-serif',
      }}
    >
      <Head>
        <title>Live Interactive Demo | Cafe QR POS</title>
      </Head>

      <div
        style={{
          width: '100%',
          maxWidth: '400px',
          background: '#1e293b',
          border: '1px solid #334155',
          borderRadius: '18px',
          padding: '28px 24px',
          textAlign: 'center',
        }}
      >
        {!error ? (
          <>
            <div
              style={{
                width: '36px',
                height: '36px',
                border: '3px solid #334155',
                borderTopColor: '#f97316',
                borderRadius: '50%',
                margin: '0 auto 16px',
                animation: 'cafeqrDemoSpin 0.8s linear infinite',
              }}
            />
            <h1 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 700 }}>
              Launching your live Cafe QR demo...
            </h1>
            <p style={{ margin: 0, fontSize: '13px', color: '#94a3b8', lineHeight: 1.5 }}>
              Opening the POS billing screen with no login required.
            </p>
            <style jsx>{`
              @keyframes cafeqrDemoSpin {
                to { transform: rotate(360deg); }
              }
            `}</style>
          </>
        ) : (
          <>
            <h1 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 700 }}>
              Could not open the live demo
            </h1>
            <p style={{ margin: '0 0 20px', fontSize: '13px', color: '#cbd5e1', lineHeight: 1.5 }}>
              {error}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                type="button"
                onClick={launchDemo}
                style={{
                  background: '#f97316',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '11px 16px',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Retry Demo
              </button>
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'block',
                  background: '#059669',
                  color: '#ffffff',
                  borderRadius: '10px',
                  padding: '11px 16px',
                  fontSize: '13px',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                Chat on WhatsApp
              </a>
              <a
                href={PRICING_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: '12px',
                  color: '#94a3b8',
                  textDecoration: 'underline',
                  marginTop: '4px',
                }}
              >
                View Pricing Plans
              </a>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
