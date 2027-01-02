import { buildReceiptText } from '../printUtils';

// Strip ESC/GS control sequences so we can inspect the printed text rows.
const plain = (s) => String(s).replace(/\x1b[\s\S]/g, '').replace(/\x1d!/g, '').replace(/\x00/g, '');
const rows = (text) => plain(text).split(/\r?\n/).map((l) => l.trimEnd());

const order = { items: [{ name: 'Cheese Pav Bhaji', price: 190, quantity: 1 }] };
const bill = { grandTotal: 190, totalAmount: 190 };
const build = (cols = 32) => rows(buildReceiptText(order, bill, { receipt_cols: cols, currency_decimals: 2 }));

describe('bill item name on its own line', () => {
  afterEach(() => localStorage.clear());

  it('keeps name and amounts on one line unless switched on', () => {
    expect(build().find((l) => l.includes('Cheese'))).toMatch(/190\.00$/);
  });

  it.each([32, 48])('prints the name, then quantity, rate and total below it (%i columns)', (cols) => {
    localStorage.setItem('PRINT_RECEIPT_ITEM_NAME_OWN_LINE', '1');
    const lines = build(cols);
    const at = lines.findIndex((l) => l.includes('Cheese Pav Bhaji'));

    expect(lines[at].trim()).toBe('Cheese Pav Bhaji');
    expect(lines[at + 1].trim()).toMatch(/^1\s+190(\.00)?\s+190\.00$/);
    expect(lines[at + 1].length).toBeLessThanOrEqual(cols);
    // The amounts still end under the TOTAL heading.
    expect(lines[at + 1].length).toBe(lines.find((l) => /ITEM.*TOTAL/.test(l)).length);
  });
});
