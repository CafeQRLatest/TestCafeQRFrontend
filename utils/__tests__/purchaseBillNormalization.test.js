import { normalizeBillResult } from '../../pages/api/ai/parse-purchase-bill';

describe('normalizeBillResult — Source PDF FTX-B2B/94 exact ground truth', () => {
  it('reconciles invoice-level discount (-617.40), CGST+SGST (277.96), roundOff (0.02), grandTotal (5836.94), and vendor details', () => {
    const rawFromAi = {
      supplierName: 'FRUITEX AGRO PRIVATE LIMITED 2025-26',
      supplierContactPerson: '',
      supplierPhone: '9745637363',
      supplierEmail: 'yasinvp@gmail.com',
      supplierAddress: 'KSIDC Industrial Growth Centre, KSIDC Mega Food Park, Pallippuram, Alappuzha, Kerala - 688541, India',
      supplierGstin: '32AAECF9793L1Z1',
      invoiceNumber: 'FTX-B2B/94',
      invoiceDate: '2026-12-21',
      taxMode: 'EXCLUSIVE',
      items: [
        { name: 'JUEASY CUP-GRAPE 100G', quantity: 12, unitOfMeasure: 'NOS', unitPrice: 23.62, taxRate: 5, taxAmount: 0, lineTotal: 283.44 },
        { name: 'JUEASY CUP-PASSIONFRUIT 100G', quantity: 12, unitOfMeasure: 'NOS', unitPrice: 23.62, taxRate: 5, taxAmount: 0, lineTotal: 283.44 },
        { name: 'JUEASY CUP-PINEAPPLE 100G', quantity: 12, unitOfMeasure: 'NOS', unitPrice: 23.62, taxRate: 5, taxAmount: 0, lineTotal: 283.44 },
        { name: 'JUEASY SPOUTED POUCH-MANGO 300G', quantity: 10, unitOfMeasure: 'NOS', unitPrice: 59.05, taxRate: 5, taxAmount: 0, lineTotal: 590.50 },
        { name: 'JUEASY SPOUTED POUCH-PASSIONFRUIT 300G', quantity: 10, unitOfMeasure: 'NOS', unitPrice: 59.05, taxRate: 5, taxAmount: 0, lineTotal: 590.50 },
        { name: 'JUEASY SPOUTED POUCH-GRAPE 300G', quantity: 10, unitOfMeasure: 'NOS', unitPrice: 53.14, taxRate: 5, taxAmount: 0, lineTotal: 531.40 },
        { name: 'JUEASY SPOUTED POUCH-WATERMELON 300G', quantity: 10, unitOfMeasure: 'NOS', unitPrice: 53.14, taxRate: 5, taxAmount: 0, lineTotal: 531.40 },
        { name: 'JUEASY SPOUTED POUCH-GINGERLEMON 300G', quantity: 10, unitOfMeasure: 'NOS', unitPrice: 53.14, taxRate: 5, taxAmount: 0, lineTotal: 531.40 },
        { name: 'JUEASY SPOUTED POUCH-STRAWBERRY 300G', quantity: 10, unitOfMeasure: 'NOS', unitPrice: 64.95, taxRate: 5, taxAmount: 0, lineTotal: 649.50 },
        { name: 'JUEASY TUB-MANGO 1050G', quantity: 2, unitOfMeasure: 'NOS', unitPrice: 177.14, taxRate: 5, taxAmount: 0, lineTotal: 354.28 },
        { name: 'JUEASY TUB-PASSIONFRUIT 1050G', quantity: 2, unitOfMeasure: 'NOS', unitPrice: 177.14, taxRate: 5, taxAmount: 0, lineTotal: 354.28 },
        { name: 'JUEASY TUB-PINEAPPLE 1050G', quantity: 2, unitOfMeasure: 'NOS', unitPrice: 135.81, taxRate: 5, taxAmount: 0, lineTotal: 271.62 },
        { name: 'JUEASY TUB-GRAPE 1050G', quantity: 2, unitOfMeasure: 'NOS', unitPrice: 135.81, taxRate: 5, taxAmount: 0, lineTotal: 271.62 },
        { name: 'JUAESY TUB-GINGERLEMON 1050 G', quantity: 2, unitOfMeasure: 'NOS', unitPrice: 118.10, taxRate: 5, taxAmount: 0, lineTotal: 236.20 },
        { name: 'JUEASY TUB-STRAWBERRY 1050G', quantity: 2, unitOfMeasure: 'NOS', unitPrice: 206.67, taxRate: 5, taxAmount: 0, lineTotal: 413.34 },
      ],
      subtotal: 6176.36,
      discountTotal: 617.40,
      cgstTotal: 138.98,
      sgstTotal: 138.98,
      igstTotal: 0,
      taxTotal: 277.96,
      roundOff: 0.02,
      grandTotal: 5836.94,
    };

    const res = normalizeBillResult(rawFromAi);
    expect(res.supplierName).toBe('FRUITEX AGRO PRIVATE LIMITED 2025-26');
    expect(res.supplierPhone).toBe('9745637363');
    expect(res.supplierEmail).toBe('yasinvp@gmail.com');
    expect(res.supplierGstin).toBe('32AAECF9793L1Z1');
    expect(res.supplierAddress).toContain('Pallippuram');

    expect(res.subtotal).toBe(6176.36);
    expect(res.discountTotal).toBe(617.40);
    expect(res.taxableTotal).toBe(5558.96);
    expect(res.taxTotal).toBe(277.96);
    expect(res.roundOff).toBe(0.02);
    expect(res.grandTotal).toBe(5836.94);

    // Exact sum of allocated line fields equals the exact printed invoice totals
    const sumDisc = Math.round(res.items.reduce((s, it) => s + it.discountAmount, 0) * 100) / 100;
    const sumTax = Math.round(res.items.reduce((s, it) => s + it.taxAmount, 0) * 100) / 100;
    const sumLines = Math.round(res.items.reduce((s, it) => s + it.lineTotal, 0) * 100) / 100;
    expect(sumDisc).toBe(617.40);
    expect(sumTax).toBe(277.96);
    expect(Math.round((sumLines + res.roundOff) * 100) / 100).toBe(5836.94);
  });

  it('auto-derives roundOff (+0.02) when AI omits roundOff field but grandTotal is printed verbatim', () => {
    const res = normalizeBillResult({
      items: [{ name: 'Item A', quantity: 1, unitPrice: 100, taxRate: 5, lineTotal: 100 }],
      cgstTotal: 2.5,
      sgstTotal: 2.5,
      grandTotal: 105.02,
    });
    expect(res.taxTotal).toBe(5);
    expect(res.roundOff).toBe(0.02);
    expect(res.grandTotal).toBe(105.02);
  });
});
