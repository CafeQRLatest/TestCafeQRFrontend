import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import KitchenItems from '../KitchenItems';

const ORDER = {
  id: 'o1',
  lines: [
    { id: 'l1', kitchenKey: 'a', productName: 'Masala Tea', quantity: 2, description: 'no sugar' },
    {
      id: 'l2', kitchenKey: 'b', productName: 'Bun', quantity: 1,
      kitchenSentAt: '2027-01-01T10:00:00Z', readyAt: '2027-01-01T10:12:59Z',
    },
  ],
};

const setup = (props = {}) => {
  const onMark = jest.fn();
  const view = render(<KitchenItems order={ORDER} timezone="UTC" onMark={onMark} {...props} />);
  return { onMark, ...view };
};

const confirm = (name) => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));

describe('KitchenItems', () => {
  it('shows the status, count, note and time taken', () => {
    setup();
    expect(screen.getByText('Kitchen: Partially Ready')).toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.getByText('no sugar')).toBeInTheDocument();
    expect(screen.getByText(/^Ready \d{1,2}:\d{2}\s?[ap]m$/i)).toBeInTheDocument();
    expect(screen.queryByText(/ min$/)).not.toBeInTheDocument();
  });

  it('marks a pending item ready', () => {
    const { onMark } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Masala Tea/ }));
    expect(onMark).toHaveBeenCalledWith(['a'], true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('undoes a ready item', () => {
    const { onMark } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Bun/ }));
    expect(onMark).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent('1 × Bun');
    confirm('Undo ready');
    expect(onMark).toHaveBeenCalledWith(['b'], false);
  });

  it('marks only the pending items when marking all', () => {
    const { onMark } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all ready' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onMark).toHaveBeenCalledWith(['a'], true);
  });

  // A card must keep one height however many items the order has.
  it('scrolls the items inside a fixed height on a card', () => {
    setup({ listHeight: 170 });
    const list = screen.getByTestId('kitchen-item-list');
    expect(list).toHaveStyle({ height: '170px', overflowY: 'auto' });
    expect(list).toContainElement(screen.getByText(/Masala Tea/));
    expect(list).not.toContainElement(screen.getByRole('button', { name: 'Mark all ready' }));
  });

  it('shows the whole list when no height is given', () => {
    setup();
    expect(screen.getByTestId('kitchen-item-list').style.height).toBe('');
  });

  // A card says what is left and when each item was finished; prices stay in the order popup.
  it('shows the ready time on a card line, without the price', () => {
    setup({ listHeight: 170, amountOf: () => 'Rs10.00' });
    expect(screen.queryByText('Rs10.00')).not.toBeInTheDocument();
    expect(screen.getByText(/^\d{1,2}:\d{2}\s?[ap]m$/i)).toBeInTheDocument();
    expect(screen.queryByText(/ min$/)).not.toBeInTheDocument();
    expect(screen.getAllByLabelText('Ready')).toHaveLength(1);
    expect(screen.getAllByLabelText('Pending')).toHaveLength(1);
  });

  it('keeps price and ready time outside a card', () => {
    setup({ amountOf: () => 'Rs10.00' });
    expect(screen.getAllByText('Rs10.00')).toHaveLength(2);
    expect(screen.getByText(/^Ready \d{1,2}:\d{2}\s?[ap]m$/i)).toBeInTheDocument();
  });

  it('changes nothing when the confirmation is cancelled', () => {
    const { onMark } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Bun/ }));
    confirm('Cancel');
    expect(onMark).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // The popup is drawn outside the card, but React still passes its clicks up to the card.
  it('does not open the card when answering the confirmation', () => {
    const onCard = jest.fn();
    render(<div onClick={onCard}><KitchenItems order={ORDER} timezone="UTC" onMark={jest.fn()} /></div>);
    fireEvent.click(screen.getByRole('button', { name: /Bun/ }));
    confirm('Undo ready');
    expect(onCard).not.toHaveBeenCalled();
  });

  it('has no buttons when read only', () => {
    setup({ readOnly: true });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('cannot tap a line the server has no key for', () => {
    setup({ order: { lines: [{ id: 'l3', productName: 'Old item', quantity: 1 }] } });
    expect(screen.getByText(/Old item/)).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('does not open the card behind it when tapped', () => {
    const onCard = jest.fn();
    render(<div onClick={onCard}><KitchenItems order={ORDER} timezone="UTC" onMark={jest.fn()} /></div>);
    fireEvent.click(screen.getByRole('button', { name: /Masala Tea/ }));
    expect(onCard).not.toHaveBeenCalled();
  });

  it('shows nothing for an order without items', () => {
    const { container } = setup({ order: { lines: [] } });
    expect(container).toBeEmptyDOMElement();
  });
});

describe('KitchenItems amounts', () => {
  it('shows each line amount where the screen also takes payment', () => {
    setup({ amountOf: (line) => `amt ${line.productName}` });
    expect(screen.getByText('amt Masala Tea')).toBeInTheDocument();
    expect(screen.getByText('amt Bun')).toBeInTheDocument();
  });
});

describe('KitchenItems order', () => {
  it('keeps items in the same place however the server returns them', () => {
    const names = (lines) => {
      const { container, unmount } = render(<KitchenItems order={{ lines }} timezone="UTC" readOnly />);
      const text = container.textContent;
      unmount();
      return ['Tea', 'Bun'].sort((a, b) => text.indexOf(a) - text.indexOf(b));
    };
    const tea = { kitchenKey: 'a', productName: 'Tea', kitchenSentAt: '2027-01-01T10:00:00Z' };
    const bun = { kitchenKey: 'b', productName: 'Bun', kitchenSentAt: '2027-01-01T10:05:00Z' };

    expect(names([bun, tea])).toEqual(['Tea', 'Bun']);
    expect(names([tea, bun])).toEqual(['Tea', 'Bun']);
  });
});

describe('KitchenItems variants', () => {
  it('names the variant the kitchen has to make', () => {
    const lines = [
      { kitchenKey: 'a', productName: 'Tea', variantName: 'Large' },
      { kitchenKey: 'b', productName: 'Bun (Small)', variantName: 'Small' },
    ];
    render(<KitchenItems order={{ lines }} timezone="UTC" readOnly />);
    expect(screen.getByText('1 × Tea (Large)')).toBeInTheDocument();
    expect(screen.getByText('1 × Bun (Small)')).toBeInTheDocument();
  });
});
