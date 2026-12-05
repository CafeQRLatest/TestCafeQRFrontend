import {
  getModels,
  normalizeItems,
  normalizeVariants,
} from '../pages/api/ai/parse-menu';
import {
  normalizeImportedItem,
  normalizeImportedVariants,
} from '../components/import/MenuImageImport';

describe('AI Menu & Product Import - Variant Extraction & Non-Regression', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GEMINI_MODELS;
    delete process.env.GEMINI_MODEL;
    delete process.env.AI_MODEL_NAME;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test('orders default Gemini models by highest free-tier request capacity first', () => {
    expect(getModels()).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash-lite',
      'gemini-4-hydrogen',
    ]);
  });

  test('preserves AI-extracted Q/H/F portion variants cleanly', () => {
    const items = normalizeItems({
      items: [
        {
          name: 'Mandi Arabiyat',
          category: 'Al-Faham Mandi',
          price: 220,
          priceText: '₹ Q 220/H 400/F 800',
          isPackagedGood: false,
          variants: [
            {
              template: 'Size',
              required: true,
              options: [
                { name: 'Q', price: 220 },
                { name: 'H', price: 400 },
                { name: 'F', price: 800 },
              ],
            },
          ],
        },
        {
          name: 'Mandi Dragon',
          category: 'Al-Faham Mandi',
          price: 0,
          priceText: '₹ H 560/F 1000',
          isPackagedGood: false,
          variants: [
            {
              template: 'Size',
              required: true,
              options: [
                { name: 'Half', price: 560 },
                { name: 'Full', price: 1000 },
              ],
            },
          ],
        },
      ],
    });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      name: 'Mandi Arabiyat',
      category: 'Al-Faham Mandi',
      price: 220,
      isPackagedGood: false,
      variants: [
        {
          template: 'Size',
          required: true,
          options: [
            { name: 'QUARTER', price: 220 },
            { name: 'HALF', price: 400 },
            { name: 'FULL', price: 800 },
          ],
        },
      ],
    });

    expect(items[1]).toMatchObject({
      name: 'Mandi Dragon',
      price: 560,
      variants: [
        {
          template: 'Size',
          required: true,
          options: [
            { name: 'HALF', price: 560 },
            { name: 'FULL', price: 1000 },
          ],
        },
      ],
    });
  });

  test('recovers Q/H/F and H/F variants from priceText when AI omits variants array', () => {
    const items = normalizeItems({
      items: [
        {
          name: 'Arabiyat Faham',
          category: 'Al Faham',
          price: 140,
          priceText: '₹ Q 140/H 270/F 500',
          isPackagedGood: false,
          variants: [],
        },
        {
          name: 'Dragon BBQ',
          category: 'Al Faham',
          price: 390,
          priceText: '₹ H 390/F 700',
          isPackagedGood: false,
          variants: [],
        },
      ],
    });

    expect(items[0].variants).toEqual([
      {
        template: 'Size',
        required: true,
        options: [
          { name: 'QUARTER', price: 140 },
          { name: 'HALF', price: 270 },
          { name: 'FULL', price: 500 },
        ],
      },
    ]);
    expect(items[1].variants).toEqual([
      {
        template: 'Size',
        required: true,
        options: [
          { name: 'HALF', price: 390 },
          { name: 'FULL', price: 700 },
        ],
      },
    ]);
  });

  test('recovers variants when AI embeds portion prices inside printedName or name', () => {
    const items = normalizeItems({
      items: [
        {
          name: 'Mandi Pepper Heat ₹ Q 240/H 420/F 820',
          printedName: 'Mandi Pepper Heat ₹ Q 240/H 420/F 820',
          category: 'Al-Faham Mandi',
          price: 240,
          isPackagedGood: false,
          variants: [],
        },
      ],
    });

    expect(items[0].name).toBe('Mandi Pepper Heat');
    expect(items[0].price).toBe(240);
    expect(items[0].variants).toEqual([
      {
        template: 'Size',
        required: true,
        options: [
          { name: 'QUARTER', price: 240 },
          { name: 'HALF', price: 420 },
          { name: 'FULL', price: 820 },
        ],
      },
    ]);
  });

  test('consolidates split size sibling rows without affecting standalone items', () => {
    const items = normalizeItems({
      items: [
        { name: 'Mandi Arabiyat (Q)', category: 'Al-Faham Mandi', price: 220, isPackagedGood: false },
        { name: 'Mandi Arabiyat (H)', category: 'Al-Faham Mandi', price: 400, isPackagedGood: false },
        { name: 'Mandi Arabiyat (F)', category: 'Al-Faham Mandi', price: 800, isPackagedGood: false },
        { name: 'Half Fry', category: 'Breakfast', price: 90, isPackagedGood: false },
      ],
    });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      name: 'Mandi Arabiyat',
      price: 220,
      variants: [
        {
          template: 'Size',
          required: true,
          options: [
            { name: 'QUARTER', price: 220 },
            { name: 'HALF', price: 400 },
            { name: 'FULL', price: 800 },
          ],
        },
      ],
    });
    expect(items[1]).toMatchObject({
      name: 'Half Fry',
      price: 90,
      variants: [],
    });
  });

  test('preserves existing protein slash variant extraction unchanged', () => {
    const items = normalizeItems({
      items: [
        {
          name: 'PANEER / CHICKEN BUTTER MASALA RS 200/220',
          category: 'Main Course',
          price: 200,
          isPackagedGood: false,
        },
      ],
    });

    expect(items[0]).toMatchObject({
      name: 'BUTTER MASALA',
      price: 200,
      variants: [
        {
          template: 'Protein',
          required: true,
          options: [
            { name: 'PANEER', price: 200 },
            { name: 'CHICKEN', price: 220 },
          ],
        },
      ],
    });
  });

  test('does not disrupt retail GST / HSN / SKU extraction or trigger false variants', () => {
    const items = normalizeItems({
      items: [
        {
          name: 'Portronics Konnect X 2M Type C POR 2141',
          productCode: 'POR 2141',
          category: 'Cables',
          price: 170,
          costPrice: 144.06,
          hsnCode: '85444999',
          taxRate: 18,
          isPackagedGood: true,
          uom: 'Pcs',
          variants: [],
        },
        {
          name: 'itel a661L 64+2 A100',
          category: 'Smartphones',
          amount: 6600,
          taxableAmount: 5593.22,
          totalGst: 1006.78,
          hsn_sac: '85171300',
        },
        {
          name: 'portronics luxcell b12 p/b 10k por2253',
          category: 'Power Banks',
          price: 700,
          costPrice: 593.22,
          hsnCode: '85078000',
          taxRate: 18,
          priceText: 'H 593.22 / F 700',
          isPackagedGood: true,
        },
      ],
    });

    expect(items[0]).toMatchObject({
      name: 'Portronics Konnect X 2M Type C POR 2141',
      productCode: 'POR 2141',
      price: 170,
      costPrice: 144.06,
      hsnCode: '85444999',
      taxRate: 18,
      isPackagedGood: true,
      uom: 'Pcs',
      variants: [],
    });

    expect(items[1]).toMatchObject({
      name: 'itel a661L 64+2 A100',
      price: 6600,
      costPrice: 5593.22,
      hsnCode: '85171300',
      taxRate: 18,
      isPackagedGood: true,
      variants: [],
    });

    expect(items[2]).toMatchObject({
      name: 'portronics luxcell b12 p/b 10k por2253',
      price: 700,
      hsnCode: '85078000',
      variants: [],
    });
  });

  test('supports alternate schema-less variant shapes on server and client', () => {
    expect(
      normalizeVariants([
        { name: 'Size', choices: [{ name: 'Q', price: 220 }, { name: 'F', price: 800 }] },
      ])
    ).toEqual([
      {
        template: 'Size',
        required: true,
        options: [
          { name: 'QUARTER', price: 220 },
          { name: 'FULL', price: 800 },
        ],
      },
    ]);

    expect(
      normalizeImportedVariants({ Quarter: 220, Half: 400, Full: 800 })
    ).toEqual([
      {
        template: 'Size',
        required: true,
        options: [
          { name: 'Quarter', price: 220 },
          { name: 'Half', price: 400 },
          { name: 'Full', price: 800 },
        ],
      },
    ]);

    const item = normalizeImportedItem({
      name: 'Arabiyat Faham',
      variants: [{ template: 'Size', choices: ['Quarter - 140', 'Half: 270', 'Full ₹500'] }],
    });
    expect(item.price).toBe(140);
    expect(item.variants[0].options).toEqual([
      { name: 'Quarter', price: 140 },
      { name: 'Half', price: 270 },
      { name: 'Full', price: 500 },
    ]);
  });
});
