import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ProductChannelSelector from '../ProductChannelSelector';

const OPTIONS = [
  { key: 'QR_SCAN', label: 'QR Scan' },
  { key: 'TABLE', label: 'Table Ordering' },
];

const setup = (props = {}) => {
  const onChange = jest.fn();
  render(<ProductChannelSelector options={OPTIONS} hiddenChannels={[]} onChange={onChange} {...props} />);
  return onChange;
};

describe('ProductChannelSelector', () => {
  it('shows All on when nothing is hidden', () => {
    setup();
    expect(screen.getByRole('switch', { name: 'All' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'QR Scan' })).toHaveAttribute('aria-checked', 'true');
  });

  it('hides a single channel when toggled off', () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole('switch', { name: 'QR Scan' }));
    expect(onChange).toHaveBeenCalledWith(['QR_SCAN']);
  });

  it('shows All off when something is hidden, and toggling a hidden channel on unhides it', () => {
    const onChange = setup({ hiddenChannels: ['QR_SCAN', 'TABLE'] });
    expect(screen.getByRole('switch', { name: 'All' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByRole('switch', { name: 'QR Scan' }));
    expect(onChange).toHaveBeenCalledWith(['TABLE']);
  });

  it('toggling All off hides every listed channel', () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole('switch', { name: 'All' }));
    expect(onChange).toHaveBeenCalledWith(['QR_SCAN', 'TABLE']);
  });

  it('toggling All on clears the hidden list', () => {
    const onChange = setup({ hiddenChannels: ['QR_SCAN'] });
    fireEvent.click(screen.getByRole('switch', { name: 'All' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('preserves hidden keys that are not among the options', () => {
    const onChange = setup({ hiddenChannels: ['DELIVERY'] });
    expect(screen.getByRole('switch', { name: 'All' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch', { name: 'Table Ordering' }));
    expect(onChange).toHaveBeenLastCalledWith(['DELIVERY', 'TABLE']);
    fireEvent.click(screen.getByRole('switch', { name: 'All' }));
    expect(onChange).toHaveBeenLastCalledWith(['DELIVERY', 'QR_SCAN', 'TABLE']);
  });

  it('preserves out-of-options hidden keys when All is switched on', () => {
    const onChange = setup({ hiddenChannels: ['DELIVERY', 'TABLE'] });
    fireEvent.click(screen.getByRole('switch', { name: 'All' }));
    expect(onChange).toHaveBeenCalledWith(['DELIVERY']);
  });

  it('never emits TAKEAWAY, even when given as a hidden key', () => {
    const onChange = setup({ hiddenChannels: ['TAKEAWAY', 'TABLE'] });
    fireEvent.click(screen.getByRole('switch', { name: 'QR Scan' }));
    expect(onChange).toHaveBeenLastCalledWith(['TABLE', 'QR_SCAN']);
    fireEvent.click(screen.getByRole('switch', { name: 'All' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('does nothing when disabled', () => {
    const onChange = setup({ disabled: true });
    fireEvent.click(screen.getByRole('switch', { name: 'QR Scan' }));
    fireEvent.click(screen.getByRole('switch', { name: 'All' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
