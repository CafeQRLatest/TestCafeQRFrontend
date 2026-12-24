import { TextEncoder, TextDecoder } from 'util';
import {
  readPurchaseWorkbook,
  extractSheetTable,
  autoMapColumns,
  parseMappedRows,
  recalculateImportedLine,
  matchVendorName,
  matchPurchaseCatalogProduct,
  buildBulkProductRequests,
  groupRowsIntoPurchaseOrders,
  buildPurchaseTemplateCsv,
  buildPurchaseTemplateWorkbook,
} from '../purchaseImportParser';

if (typeof global.TextEncoder === 'undefined') global.TextEncoder = TextEncoder;
if (typeof global.TextDecoder === 'undefined') global.TextDecoder = TextDecoder;

const SAMPLE_CATALOG = [
  { id: 'p-1', name: 'Lighter', productCode: 'LTR-OLD', taxCode: '853690', isIngredient: false },
  { id: 'p-2', name: 'Performance Tail Lamp AS-INV16-LX', productCode: 'AS-INV16-LX', taxCode: '85122010', isIngredient: false },
  { id: 'p-3', name: 'Amul Butter 500g', productCode: '', taxCode: '0405', isIngredient: true },
];

const SAMPLE_VENDORS = [
  { id: 'v-1', name: 'Asiatick Auto Pvt. Ltd.' },
  { id: 'v-2', name: 'Auto Connections Enterprises Pvt Ltd' },
];

describe('purchaseImportParser — CSV / XLSX ingestion & mapping', () => {
  it('parses UTF-8 BOM, quoted commas, embedded quotes, leading-zero numeric/SKU strings, and skips footer totals', () => {
    const csv = '\uFEFF' + [
      'Company Purchase Export',
      'Product Name,Category,HSN Code,Part No.,Qty,Unit,GST Rate (%),Purchase Rate (Excl. GST),Purchase Rate (Incl. GST),Discount (%),Taxable Amount,Tax Amount,Total Amount (Incl. GST),Supplier,Invoice No.,Notes',
      'Lighter,"Car Chargers, Cables & Lighters",853690,,20,PCS,18,37.7,44.49,0,754.0,135.73,889.8,Asiatick Auto Pvt Ltd,,',
      '"CAR FAN 6""",Interior Accessories & Comfort,8414,,10,PCS,18,135.59,160.0,0,1355.9,244.07,1600.0,Asiatick Auto Pvt Ltd,,',
      'HEAD LIGHT + BULB,Lighting & Bulbs,85122090,,20,PCS,18,0.0,0.0,0,0.0,0.0,0.0,Asiatick Auto Pvt Ltd,,Zero-priced on invoice; verify cost',
      'ASIA440 Holder,Mobile Holders,,,1,PCS,18,297.0,350.46,0,297.0,53.46,350.46,Asiatick Auto Pvt Ltd,,HSN blank on invoice',
      'AUTO GLANZ WIPER WASH,Car Care & Cleaning,34029099,,14,NOS,18,55.08,65.0,0,771.18,138.82,910.0,Motobizz,MB/26-27/4912,',
      'AUTO GLANZ WIPER WASH,Car Care & Cleaning,34029099,,2,NOS,18,55.08,58.5,10,99.16,17.84,117.0,Motobizz,MB/26-27/4912,10% discount applied on Rs.65 base rate',
      'Grand Total,,,,,,,,,,3277.24,589.92,3867.26,,,',
    ].join('\r\n');

    const bytes = new TextEncoder().encode(csv);
    const wb = readPurchaseWorkbook(bytes, 'sample.csv');
    const { headerRowIndex, headers, rows } = extractSheetTable(wb.Sheets[wb.SheetNames[0]]);
    expect(headerRowIndex).toBe(1);

    const mapping = autoMapColumns(headers);
    expect(mapping.productName).toBe('Product Name');
    expect(mapping.hsnCode).toBe('HSN Code');
    expect(mapping.productCode).toBe('Part No.');
    expect(mapping.rateExcl).toBe('Purchase Rate (Excl. GST)');
    expect(mapping.rateIncl).toBe('Purchase Rate (Incl. GST)');
    expect(mapping.discountPct).toBe('Discount (%)');
    expect(mapping.invoiceNo).toBe('Invoice No.');

    const parsed = parseMappedRows(rows, mapping, { products: SAMPLE_CATALOG });
    // Footer row "Grand Total" is cleanly excluded -> 6 real line items
    expect(parsed).toHaveLength(6);

    // Embedded quotes preserved & matched/typed cleanly
    expect(parsed[1].productName).toBe('CAR FAN 6"');
    expect(parsed[1].category).toBe('Interior Accessories & Comfort');

    // Zero cost warning
    expect(parsed[2].unitPrice).toBe(0);
    expect(parsed[2].warnings).toContain('ZERO_COST');

    // Blank HSN warning
    expect(parsed[3].hsnCode).toBe('');
    expect(parsed[3].warnings).toContain('MISSING_HSN');

    // Discount % + post-discount Incl rate reconciliation (AUTO GLANZ WIPER WASH 10% disc)
    const discRow = parsed[5];
    expect(discRow.quantity).toBe(2);
    expect(discRow.unitPrice).toBe(55.08);
    expect(discRow.discountAmount).toBe(11.0); // 2 * 55.08 - 99.16 = 11.00
    expect(discRow.taxAmount).toBe(17.84);
    expect(discRow.lineTotal).toBe(117.0);
    expect(discRow.warnings).not.toContain('MATH_MISMATCH');
  });

  it('round-trips generated CSV and XLSX templates cleanly', () => {
    const csv = buildPurchaseTemplateCsv();
    const wbCsv = readPurchaseWorkbook(new TextEncoder().encode(csv), 'template.csv');
    const csvTable = extractSheetTable(wbCsv.Sheets[wbCsv.SheetNames[0]]);
    expect(csvTable.rows).toHaveLength(2);

    const xlsxBytes = buildPurchaseTemplateWorkbook();
    const wbXlsx = readPurchaseWorkbook(xlsxBytes, 'template.xlsx');
    const xlsxTable = extractSheetTable(wbXlsx.Sheets[wbXlsx.SheetNames[0]]);
    const mapping = autoMapColumns(xlsxTable.headers);
    const items = parseMappedRows(xlsxTable.rows, mapping);
    expect(items).toHaveLength(2);
    expect(items[0].productCode).toBe('LTR-8536');
    expect(items[1].discountAmount).toBe(11.0);
  });
});

describe('purchaseImportParser — ERP aliases, math fallback & recalculation', () => {
  it('supports generic Rate with CGST/SGST and back-calculates inclusive rates', () => {
    const mapping = autoMapColumns(['Particulars', 'Qty', 'Basic Rate', 'CGST %', 'SGST %']);
    expect(mapping.productName).toBe('Particulars');
    expect(mapping.rateExcl).toBe('Basic Rate');
    expect(mapping.cgstRate).toBe('CGST %');
    expect(mapping.sgstRate).toBe('SGST %');

    const [item] = parseMappedRows(
      [{ Particulars: 'Engine Oil 1L', Qty: 4, 'Basic Rate': 250, 'CGST %': 9, 'SGST %': 9 }],
      mapping
    );
    expect(item.taxRate).toBe(18);
    expect(item.unitPrice).toBe(250);
    expect(item.taxAmount).toBe(180);
    expect(item.lineTotal).toBe(1180);
  });

  it('flags math mismatches > Rs. 1.00 and recalculates live edits', () => {
    const mapping = autoMapColumns(['Product Name', 'Qty', 'GST Rate (%)', 'Purchase Rate (Excl. GST)', 'Total Amount (Incl. GST)']);
    const [item] = parseMappedRows(
      [{
        'Product Name': 'Brake Pad',
        Qty: 2,
        'GST Rate (%)': 18,
        'Purchase Rate (Excl. GST)': 500,
        'Total Amount (Incl. GST)': 1500, // computed = 1180 => delta 320
      }],
      mapping
    );
    expect(item.warnings).toContain('MATH_MISMATCH');

    const edited = recalculateImportedLine(item, 'discountPct', 10);
    expect(edited.discountAmount).toBe(100);
    expect(edited.taxAmount).toBe(162);
    expect(edited.lineTotal).toBe(1062);
  });
});

describe('purchaseImportParser — Vendor matching, SKU dedupe & Multi-PO grouping', () => {
  it('normalizes Pvt Ltd / Pvt. Ltd. vendor variants and matches SKU before name', () => {
    expect(matchVendorName('Asiatick Auto Pvt Ltd', SAMPLE_VENDORS)?.id).toBe('v-1');
    expect(matchVendorName('Auto Connections Enterprises Pvt. Ltd.', SAMPLE_VENDORS)?.id).toBe('v-2');

    const skuMatch = matchPurchaseCatalogProduct(
      { productName: 'Tail Lamp Variant Renamed', productCode: 'AS-INV16-LX' },
      SAMPLE_CATALOG
    );
    expect(skuMatch.matchedProduct?.id).toBe('p-2');
    expect(skuMatch.confidence).toBe('SKU');
  });

  it('deduplicates repeated product names and empty/colliding SKUs before /api/v1/products/bulk', () => {
    const mapping = autoMapColumns(['Product Name', 'Part No.', 'HSN Code', 'Qty', 'Unit', 'GST Rate (%)', 'Purchase Rate (Excl. GST)']);
    const parsed = parseMappedRows([
      { 'Product Name': 'Car Charger', 'Part No.': '', 'HSN Code': '8518', Qty: 20, Unit: 'PCS', 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 25 },
      { 'Product Name': 'Car Charger', 'Part No.': '', 'HSN Code': '85044090', Qty: 20, Unit: 'PCS', 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 22 },
      { 'Product Name': 'Front Grill', 'Part No.': 'DUP-SKU', 'HSN Code': '87089900', Qty: 5, Unit: 'PCS', 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 1000 },
      { 'Product Name': 'Rear Grill', 'Part No.': 'DUP-SKU', 'HSN Code': '87089900', Qty: 3, Unit: 'PCS', 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 800 },
    ], mapping, { products: SAMPLE_CATALOG });

    const { payload } = buildBulkProductRequests(parsed, { existingProducts: SAMPLE_CATALOG, markupPct: 10 });
    expect(payload).toHaveLength(3); // Car Charger deduplicated to 1 product
    expect(payload[0].productCode).toBeNull(); // Never ""
    expect(payload[0].purchaseTaxRate).toBe(18);
    expect(payload[0].taxCode).toBe('8518');
    expect(payload[1].productCode).toBe('DUP-SKU');
    expect(payload[2].productCode).toBeNull(); // Second distinct product sharing colliding SKU avoids 400 error
    expect(payload[1].price).toBeCloseTo(1298, 2); // 1000 * 1.18 * 1.10
  });

  it('groups lines cleanly by (Supplier, Invoice No.) and detects duplicate received invoice', () => {
    const mapping = autoMapColumns([
      'Product Name', 'Qty', 'GST Rate (%)', 'Purchase Rate (Excl. GST)', 'Discount (%)',
      'Taxable Amount', 'Tax Amount', 'Total Amount (Incl. GST)', 'Supplier', 'Invoice No.', 'Notes',
    ]);
    const lines = parseMappedRows([
      { 'Product Name': 'Lighter', Qty: 10, 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 40, Supplier: 'Asiatick Auto Pvt Ltd', 'Invoice No.': '' },
      { 'Product Name': 'Grill', Qty: 1, 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 100, Supplier: 'Paras Car Accessories', 'Invoice No.': 'PCA/0713/26-27' },
      { 'Product Name': 'Basstube', Qty: 1, 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 200, Supplier: 'Paras Car Accessories', 'Invoice No.': 'PCA/0717/26-27' },
      { 'Product Name': 'AUTO GLANZ WIPER WASH', Qty: 2, 'GST Rate (%)': 18, 'Purchase Rate (Excl. GST)': 55.08, 'Discount (%)': 10, 'Taxable Amount': 99.16, 'Tax Amount': 17.84, 'Total Amount (Incl. GST)': 117.0, Supplier: 'Motobizz', 'Invoice No.': 'MB/26-27/4912' },
    ], mapping, { vendors: SAMPLE_VENDORS });

    const groups = groupRowsIntoPurchaseOrders(lines, {
      groupingMode: 'BY_INVOICE',
      vendors: SAMPLE_VENDORS,
      existingHistory: [{ vendorId: 'v-1', reference: '', isReceived: true, orderNo: 'PO-1' }],
    });

    expect(groups).toHaveLength(4);
    expect(groups[0].vendorId).toBe('v-1');
    expect(groups[1].invoiceNo).toBe('PCA/0713/26-27');
    expect(groups[2].invoiceNo).toBe('PCA/0717/26-27');
    expect(groups[3].totalAmount).toBe(110.16);
    expect(groups[3].totalDiscountAmount).toBe(11.0);
    expect(groups[3].totalTaxAmount).toBe(17.84);
    expect(groups[3].grandTotal).toBe(117.0);
  });
});

describe('purchaseImportParser — FTX-B2B/94 CSV, 4dp precision, selling price & vendor/UOM helpers', () => {
  it('reclassifies pre-tax Amount to taxableAmount, avoids false Math Delta, and never fabricates Selling Price', () => {
    const csv = [
      'SI No,Invoice No,Invoice Date,Product Category,Product Name,Weight/Size,HSN/SAC,Quantity,Unit,Rate,Amount,GST Rate (%),CGST Rate (%),SGST Rate (%)',
      '1,FTX-B2B/94,21-Dec-26,JUEASY CUP,JUEASY CUP-GRAPE 100G,100G,08119010,12,NOS,23.62,283.44,5,2.5,2.5',
      '14,FTX-B2B/94,21-Dec-26,JUEASY TUB,JUAESY TUB-GINGERLEMON 1050G,1050G,08119010,2,NOS,118.1,236.2,5,2.5,2.5',
      '15,FTX-B2B/94,21-Dec-26,JUEASY TUB,JUEASY TUB-STRAWBERRY 1050G,1050G,08119010,2,NOS,206.67,413.34,5,2.5,2.5',
    ].join('\r\n');
    const wb = readPurchaseWorkbook(new TextEncoder().encode(csv), 'eskimo_invoice_FTX-B2B-94.csv');
    const { headers, rows } = extractSheetTable(wb.Sheets[wb.SheetNames[0]]);
    const mapping = autoMapColumns(headers, rows);
    expect(mapping.taxableAmount).toBe('Amount');
    expect(mapping.totalAmount).toBeUndefined();

    const parsed = parseMappedRows(rows, mapping, { rateAssumption: 'EXCLUSIVE' });
    expect(parsed).toHaveLength(3);
    expect(parsed[0].unitPrice).toBe(23.62);
    expect(parsed[0].rawTaxableAmount).toBe(283.44);
    expect(parsed[0].taxAmount).toBe(14.17);
    expect(parsed[0].lineTotal).toBe(297.61);
    expect(parsed[0].mathDelta).toBe(0);
    expect(parsed[0].warnings).not.toContain('MATH_MISMATCH');
    expect(parsed[0].sellingPrice).toBe(''); // Not fabricated when absent!

    const { payload } = buildBulkProductRequests(parsed, { existingProducts: [], markupPct: 0 });
    expect(payload[0].price).toBe(0);
    expect(payload[0].mrp).toBe(0);
    expect(payload[0].purchaseTaxRate).toBe(5);
  });

  it('keeps 4dp ex-tax unitPrice in Tax-Inclusive mode so 23.62 / 1.05 * 12 stays 283.44 (not 283.50)', () => {
    const mapping = autoMapColumns(['Product Name', 'Qty', 'Rate', 'GST Rate (%)']);
    const [row] = parseMappedRows(
      [{ 'Product Name': 'JUEASY CUP-GRAPE 100G', Qty: 12, Rate: 23.62, 'GST Rate (%)': 5 }],
      mapping,
      { rateAssumption: 'INCLUSIVE' }
    );
    expect(row.unitPrice).toBe(22.4952);
    expect(row.rawTaxableAmount).toBe(269.94);
    expect(row.taxAmount).toBe(13.5);
    expect(row.lineTotal).toBe(283.44);
    expect(row.sellingPrice).toBe('');
  });

  it('sums split CGST/SGST amount columns and keeps exact non-standard tax rate without snapping', () => {
    const mapping = autoMapColumns(['Product Name', 'Qty', 'Taxable Value', 'CGST Amount', 'SGST Amount']);
    const [row] = parseMappedRows(
      [{ 'Product Name': 'Specialty Syrup', Qty: 1, 'Taxable Value': 100, 'CGST Amount': 2.55, 'SGST Amount': 2.55 }],
      mapping
    );
    expect(row.taxAmount).toBe(5.1);
    expect(row.taxRate).toBe(5.1); // Exact, NOT snapped to 5.0
    expect(row.lineTotal).toBe(105.1);
  });

  it('extracts supplier contact fields and merges non-destructively with clampVendorPayload and inferUomPrecision', () => {
    const { inferUomPrecision, clampVendorPayload } = require('../billScanMatching');
    expect(inferUomPrecision([12, 10, 2])).toBe(0);
    expect(inferUomPrecision([1.25, 2])).toBe(2);
    expect(inferUomPrecision([0.123456])).toBe(4);

    const existing = {
      id: 'v-9',
      name: 'FRUITEX AGRO PRIVATE LIMITED 2025-26',
      phone: '',
      email: '',
      gstin: '',
      openingBalance: 1500,
      creditLimit: 50000,
      pricelistId: 'pl-1',
      isactive: 'Y',
    };
    const merged = clampVendorPayload({
      name: 'FRUITEX AGRO PRIVATE LIMITED 2025-26',
      phone: '9745637363',
      email: 'yasinvp@gmail.com',
      gstin: '32AAECF9793L1Z1',
    }, existing);
    expect(merged.openingBalance).toBe(1500);
    expect(merged.creditLimit).toBe(50000);
    expect(merged.pricelistId).toBe('pl-1');
    expect(merged.phone).toBe('9745637363');
    expect(merged.email).toBe('yasinvp@gmail.com');
    expect(merged.gstin).toBe('32AAECF9793L1Z1');
  });
});
