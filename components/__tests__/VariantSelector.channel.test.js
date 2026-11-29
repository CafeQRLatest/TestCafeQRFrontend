import React from 'react';
import { render, screen } from '@testing-library/react';
import VariantSelector from '../VariantSelector';

jest.mock('../../hooks/useCurrencyConfig', () => ({ useCurrencyDecimals: () => 2 }));
jest.mock('../../hooks/useCurrencySymbol', () => ({ useCurrencySymbol: () => '$' }));

const PRODUCT = {
  id: 'p1',
  name: 'Burger',
  price: 10,
  upsells: [
    { id: 'u1', isActive: true, upsellProduct: { id: 'c1', name: 'Fries', price: 2, hiddenChannels: ['TABLE'] } },
    { id: 'u2', isActive: true, upsellProduct: { id: 'c2', name: 'Cola', price: 1 } },
  ],
};

describe('VariantSelector upsells by channel', () => {
  test('an upsell hidden on the current channel is not offered', () => {
    render(<VariantSelector product={PRODUCT} channel="TABLE" onClose={() => {}} />);
    expect(screen.getByText('Cola')).toBeInTheDocument();
    expect(screen.queryByText('Fries')).not.toBeInTheDocument();
  });

  test('the same upsell is offered on a channel it is not hidden on', () => {
    render(<VariantSelector product={PRODUCT} channel="TAKEAWAY" onClose={() => {}} />);
    expect(screen.getByText('Fries')).toBeInTheDocument();
    expect(screen.getByText('Cola')).toBeInTheDocument();
  });

  test('without a channel (non-sale screens) every active upsell is offered', () => {
    render(<VariantSelector product={PRODUCT} onClose={() => {}} />);
    expect(screen.getByText('Fries')).toBeInTheDocument();
  });
});
