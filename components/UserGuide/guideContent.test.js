import { findGuide, GUIDES } from './guideContent';

describe('guideContent', () => {
  test.each([
    ['/owner/sales-history', 'sales-history'],
    ['/owner/product-management', 'product-management'],
    ['/owner/purchase-orders', 'purchase-orders'],
    ['/owner/hr/payroll', 'hr'],
  ])('%s resolves to %s', (path, id) => {
    expect(findGuide(path, 'X').id).toBe(id);
  });

  test('unknown screens fall back to a generic guide titled after the page', () => {
    const g = findGuide('/owner/unknown', 'Widgets');
    expect(g.id).toBe('generic');
    expect(g.title).toBe('Widgets');
    expect(g.steps.length).toBeGreaterThan(0);
  });

  test('every guide has unique id and non-empty steps', () => {
    const ids = GUIDES.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    GUIDES.forEach((g) => g.steps.forEach((s) => {
      expect(s.heading).toBeTruthy();
      expect(s.body).toBeTruthy();
    }));
  });
});
