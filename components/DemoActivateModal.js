import React from 'react';
import { trackMetaPixel } from '../utils/metaPixel';

const ACTIVATE_URL = 'https://www.cafeqr.in/#pricing';
const WHATSAPP_URL =
  'https://wa.me/917012120844?text=Hi%20CafeQR!%20I%20just%20created%20a%20bill%20in%20the%20live%20demo%20and%20want%20to%20activate%20my%20shop.';

const PLANS = [
  { name: 'Software Only (Year 1)', price: '₹2,499', note: 'Base Plan · Renewal ₹999/yr' },
  { name: '58mm (2-in) Printer Kit', price: '₹4,999', note: 'Bluetooth + LAN / USB + 1-yr Base Plan' },
  { name: '80mm (3-in) Pro Printer Kit', price: '₹7,999', note: 'Bluetooth + LAN / USB, Auto-cutter + 1-yr Base Plan' },
];

export default function DemoActivateModal({ open, onClose }) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: 10050,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '440px',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#ffffff',
          borderRadius: '18px',
          padding: '24px',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
          color: '#0f172a',
        }}
      >
        <div style={{ fontSize: '12px', fontWeight: 700, color: '#ea580c', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          Live Demo Complete
        </div>
        <h2 style={{ margin: '6px 0 8px', fontSize: '20px', fontWeight: 800, lineHeight: 1.25 }}>
          You just created your first bill in seconds!
        </h2>
        <p style={{ margin: '0 0 16px', fontSize: '13px', color: '#475569', lineHeight: 1.5 }}>
          Ready to run this in your own shop? Activate today with free menu onboarding &amp; built-in Table QR generation in Table Management.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '14px' }}>
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
              }}
            >
              <div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{plan.name}</div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>{plan.note}</div>
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#ea580c' }}>{plan.price}</div>
            </div>
          ))}
        </div>

        <p style={{ margin: '0 0 16px', fontSize: '11px', color: '#64748b', lineHeight: 1.45 }}>
          All plans include 1-yr Base Plan (Billing, Digital Menu, QR Ordering &amp; Online Delivery) &middot; Renewal ₹999/yr. Optional add-ons: KOT ₹499/yr &middot; Credit Ledger ₹499/yr &middot; CRM, Loyalty &amp; WhatsApp Bill ₹999/yr &middot; Barcode Labels ₹999/yr &middot; Inventory &amp; Stock ₹1,999/yr. Hardware kits are sourced on-demand after payment.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <a
            href={ACTIVATE_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackMetaPixel('InitiateCheckout', {
                content_name: 'demo_first_order_modal',
                content_type: 'product',
                value: 2499,
                currency: 'INR',
              })
            }
            style={{
              display: 'block',
              textAlign: 'center',
              background: '#f97316',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '14px',
              padding: '12px 16px',
              borderRadius: '10px',
              textDecoration: 'none',
            }}
          >
            Activate My Shop
          </a>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                flex: 1,
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#334155',
                fontWeight: 600,
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              Keep Exploring
            </button>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                flex: 1,
                textAlign: 'center',
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#059669',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '13px',
                textDecoration: 'none',
              }}
            >
              Ask on WhatsApp
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
