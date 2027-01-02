// Item list with kitchen ready state, shared by the Kitchen tab, order popups and the kitchen display.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { FaCheckCircle, FaRegCircle } from 'react-icons/fa';
import { activeLines, minutesTaken, summarizeKitchen } from '../utils/kitchenStatus';
import { formatTzDate } from '../utils/timezoneUtils';

const STATE_COLORS = { PENDING: '#64748b', PARTIALLY_READY: '#b45309', READY: '#15803d' };

// Order cards pass this so every card keeps one height and long orders scroll inside it.
export const CARD_LIST_HEIGHT = 112;

// A light tick-list row. Rows that can be tapped stay tall enough for a finger.
const rowStyle = (tappable) => ({
  flexShrink: 0,
  boxSizing: 'border-box',
  display: 'flex', alignItems: 'center', gap: 8,
  width: '100%', minHeight: tappable ? 28 : 24, padding: '1px 2px', textAlign: 'left',
  border: 0, background: 'transparent',
  cursor: tappable ? 'pointer' : 'default', font: 'inherit', fontSize: 13, color: '#0f172a',
});

const itemText = (line) => {
  const name = line.lineName || line.productName || 'Item';
  const variant = line.variantName && !name.includes(`(${line.variantName})`) ? ` (${line.variantName})` : '';
  return `${Number(line.quantity) || 1} × ${name}${variant}`;
};

const dialogButton = { flex: 1, minHeight: 44, borderRadius: 10, font: 'inherit', fontWeight: 700, cursor: 'pointer' };

// Drawn on the page body: a card clips and transforms its children, which would trap the popup inside it.
function ConfirmUndo({ text, onCancel, onConfirm }) {
  const title = 'Undo ready?';
  // React passes clicks in a portal up to the card, which would open the order.
  const only = (action) => (event) => {
    event.stopPropagation();
    action?.();
  };
  return createPortal(
    <div
      onClick={only(onCancel)}
      onKeyDown={(event) => event.key === 'Escape' && only(onCancel)(event)}
      style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10100, background: 'rgba(15, 23, 42, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={only()}
        style={{ width: '100%', maxWidth: 320, background: '#fff', borderRadius: 14, padding: 18, color: '#0f172a' }}
      >
        <div style={{ fontSize: 16, fontWeight: 700 }}>{title}</div>
        <div style={{ margin: '6px 0 16px', fontSize: 14, color: '#475569' }}>{text}</div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" autoFocus onClick={only(onCancel)} style={{ ...dialogButton, border: '1px solid #e2e8f0', background: '#fff', color: '#475569' }}>
            Cancel
          </button>
          <button type="button" onClick={only(onConfirm)} style={{ ...dialogButton, border: 0, background: '#ea580c', color: '#fff' }}>
            Undo ready
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function KitchenItems({ order, timezone, readOnly = false, onMark, amountOf, listHeight }) {
  const [asking, setAsking] = useState(null);
  const { state, label, ready, total } = summarizeKitchen(order);
  // Cards pass a height and stay compact: a short ready time and no price. The popup shows both in full.
  const onCard = Boolean(listHeight);
  if (!state) return null;

  // The server returns lines in no fixed order, and a row must not move when it is tapped.
  const place = (line) => `${line.kitchenSentAt || ''}|${line.lineName || line.productName || ''}|${line.kitchenKey || ''}`;
  const lines = [...activeLines(order)].sort((a, b) => place(a).localeCompare(place(b)));
  const pendingKeys = lines.filter((line) => !line.readyAt && line.kitchenKey).map((line) => line.kitchenKey);
  // The card around this list usually opens the order on click.
  // Marking ready is one tap. Undoing asks first, so a finished item is not reopened by a stray tap.
  const markReady = (keys) => (event) => {
    event.stopPropagation();
    onMark?.(keys, true);
  };
  const askUndo = (key, text) => (event) => {
    event.stopPropagation();
    setAsking({ keys: [key], text });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span style={{ color: STATE_COLORS[state], fontWeight: 600 }}>Kitchen: {label}</span>
        <span style={{ color: '#64748b' }}>{ready}/{total}</span>
        {!readOnly && pendingKeys.length > 0 && (
          <button
            type="button"
            onClick={markReady(pendingKeys)}
            style={{ marginLeft: 'auto', minHeight: 24, padding: '0 6px', border: 0, background: 'transparent', color: '#15803d', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}
          >
            Mark all ready
          </button>
        )}
      </div>
      <div style={{ height: 3, borderRadius: 3, background: '#f1f5f9' }}>
        <div style={{ height: 3, borderRadius: 3, background: '#22c55e', width: `${total ? (ready / total) * 100 : 0}%` }} />
      </div>
      <div
        data-testid="kitchen-item-list"
        style={{ display: 'flex', flexDirection: 'column', ...(listHeight ? { height: listHeight, overflowY: 'auto', paddingRight: 4, scrollbarWidth: 'thin' } : {}) }}
      >
        {lines.map((line, index) => {
          const isReady = Boolean(line.readyAt);
          const tappable = !readOnly && Boolean(line.kitchenKey);
          const minutes = minutesTaken(line.kitchenSentAt, line.readyAt);
          const Row = tappable ? 'button' : 'div';
          return (
            <Row
              key={line.kitchenKey || line.id || index}
              style={rowStyle(tappable)}
              {...(tappable ? { type: 'button', 'aria-pressed': isReady, onClick: isReady ? askUndo(line.kitchenKey, itemText(line)) : markReady([line.kitchenKey]) } : {})}
            >
              {isReady
                ? <FaCheckCircle size={16} color="#22c55e" role="img" aria-label="Ready" style={{ flexShrink: 0 }} />
                : <FaRegCircle size={16} color="#cbd5e1" role="img" aria-label="Pending" style={{ flexShrink: 0 }} />}
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', color: isReady ? '#94a3b8' : '#0f172a' }}>
                <span>{itemText(line)}</span>
                {line.description && <span style={{ fontSize: 11, color: '#64748b' }}>{line.description}</span>}
              </span>
              {isReady && (
                <span style={{ fontSize: 11, whiteSpace: 'nowrap', color: '#15803d' }}>
                  {`${onCard ? '' : 'Ready '}${formatTzDate(line.readyAt, timezone, { format: 'time' })}${minutes === null ? '' : ` · ${minutes} min`}`}
                </span>
              )}
              {!onCard && amountOf && <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{amountOf(line)}</span>}
          </Row>
          );
        })}
      </div>
      {asking && (
        <ConfirmUndo
          text={asking.text}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            onMark?.(asking.keys, false);
          }}
        />
      )}
    </div>
  );
}
