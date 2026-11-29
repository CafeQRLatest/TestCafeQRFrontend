import React from 'react';
import { isFilterableChannel } from '../utils/productChannels';

/**
 * "Available on" selector: an All switch plus one switch per channel.
 * hiddenChannels lists the channel keys the product is HIDDEN on. Keys that are not in
 * `options` (channel switched off in Configurations) are kept untouched in onChange output.
 * TAKEAWAY is never filterable: it is dropped from the input and never emitted.
 */
export default function ProductChannelSelector({ options = [], hiddenChannels = [], onChange, disabled = false }) {
  const hidden = (Array.isArray(hiddenChannels) ? hiddenChannels : []).filter(isFilterableChannel);
  const optionKeys = options.map(o => o.key);
  const preserved = hidden.filter(k => !optionKeys.includes(k));
  const allOn = optionKeys.every(k => !hidden.includes(k));

  const emit = (shownHidden) => {
    if (disabled || !onChange) return;
    onChange([...preserved, ...shownHidden]);
  };

  const toggleAll = () => emit(allOn ? optionKeys : []);
  const toggleOne = (key) => {
    const shownHidden = optionKeys.filter(k => hidden.includes(k));
    emit(shownHidden.includes(key) ? shownHidden.filter(k => k !== key) : [...shownHidden, key]);
  };

  const row = (key, label, on, onToggle) => (
    <div key={key} className="control-row" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <label style={{ margin: 0, whiteSpace: 'nowrap' }}>{label}</label>
      <div
        role="switch"
        aria-checked={on}
        aria-label={label}
        className={`erp-switch ${on ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
        onClick={onToggle}
      >
        <div className="switch-knob"></div>
      </div>
    </div>
  );

  return (
    <div className="channel-availability" style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
      <label style={{ margin: 0, whiteSpace: 'nowrap', fontWeight: 600 }}>Available on</label>
      {row('ALL', 'All', allOn, toggleAll)}
      {options.map(o => row(o.key, o.label, !hidden.includes(o.key), () => toggleOne(o.key)))}
    </div>
  );
}
