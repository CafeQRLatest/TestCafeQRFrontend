import React from 'react';
import { useAuth } from '../context/AuthContext';
import { trackMetaPixel } from '../utils/metaPixel';

const ACTIVATE_URL = 'https://www.cafeqr.in/#pricing';

export default function DemoBanner() {
  const { isDemo, logout } = useAuth();
  if (!isDemo) return null;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '6px 12px',
        background: '#0f172a',
        color: '#f8fafc',
        fontSize: '12px',
        lineHeight: 1.3,
        flexWrap: 'wrap',
        zIndex: 40,
      }}
    >
      <span style={{ fontWeight: 500 }}>
        Live Demo Mode &middot; Test orders reset nightly at 3 AM IST
      </span>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <a
          href={ACTIVATE_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() =>
            trackMetaPixel('InitiateCheckout', {
              content_name: 'demo_banner_activate',
              content_type: 'product',
              value: 2499,
              currency: 'INR',
            })
          }
          style={{
            background: '#f97316',
            color: '#ffffff',
            fontWeight: 700,
            fontSize: '11px',
            padding: '4px 10px',
            borderRadius: '999px',
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          Activate &mdash; &#8377;2,499
        </a>
        <button
          type="button"
          onClick={logout}
          style={{
            background: 'transparent',
            border: '1px solid #475569',
            color: '#cbd5e1',
            fontSize: '11px',
            fontWeight: 600,
            padding: '3px 8px',
            borderRadius: '6px',
            cursor: 'pointer',
          }}
        >
          Exit
        </button>
      </div>
    </div>
  );
}
