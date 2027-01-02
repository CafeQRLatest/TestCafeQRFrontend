import React, { useState, useMemo } from 'react';
import { useCurrencySymbol } from '../hooks/useCurrencySymbol';
import { FaPrint, FaUtensils, FaReceipt, FaBarcode } from 'react-icons/fa';
import { bitmapToPngBase64 } from '../utils/logoBitmap';
import { UpiQrCodeSvg, buildUpiUri } from '../utils/upiQrGenerator';
import { buildTaxBreakdown } from '../utils/taxSplit';
import { isBold } from '../utils/printBoldOptions';

export default function PrintLivePreview({ config, activeDoc, onDocChange }) {
  const currencySymbol = useCurrencySymbol();
  const [internalPreview, setInternalPreview] = useState('receipt'); // 'receipt', 'kot', 'regular', 'label'
  const activePreview = activeDoc || internalPreview;

  const handleTabChange = (key) => {
    setInternalPreview(key);
    if (onDocChange) onDocChange(key);
  };

  const receiptTemplate = config?.receiptTemplate || config?.thermalTemplate || {};
  const kotTemplate = config?.kotTemplate || config?.thermalTemplate || {};
  const regularTemplate = config?.regularTemplate || {};

  // Sample tax lines for the preview, using the configured default rule and its split components.
  const previewTaxRows = (sampleTax) => {
    const label = String(config?.tax_label_global || config?.taxLabelGlobal || 'GST').toUpperCase();
    const rates = config?.tax_rates || config?.taxRates || [];
    const defaultId = config?.tax_default_id || config?.taxDefaultId;
    const rule = rates.find(r => r?.id === defaultId) || rates[0];
    const rate = Number(rule?.value) > 0 ? Number(rule.value) : 5;
    const breakdown = buildTaxBreakdown({
      lines: [{ taxRate: rate, taxAmount: sampleTax }],
      taxRates: rates,
      splitEnabled: (config?.tax_split_enabled ?? config?.taxSplitEnabled) === true,
      taxLabel: label,
    });
    return breakdown.isSplit ? breakdown.summaryLines : [{ label: `${label} (${rate}%)`, amount: sampleTax }];
  };
  const receiptHeader = receiptTemplate.header ?? receiptTemplate.receiptHeader;
  const receiptFooter = receiptTemplate.footer ?? receiptTemplate.receiptFooter;
  const kotHeader = kotTemplate.header ?? kotTemplate.kotHeader;
  const kotFooter = kotTemplate.footer ?? kotTemplate.kotFooter;
  const receiptTitleFont = receiptTemplate.titleFontSize || 'DOUBLE';
  const receiptBodyFont = receiptTemplate.fontSize || 'NORMAL';
  const receiptDbFont = receiptTemplate.dailyBillNoFontSize || 'NORMAL';
  const kotTitleFont = kotTemplate.titleFontSize || kotTemplate.kotTitleFontSize || 'DOUBLE';
  const kotBodyFont = kotTemplate.fontSize || kotTemplate.kotFontSize || 'NORMAL';
  const receiptRemarksFont = receiptTemplate.remarksFontSize || 'NORMAL';
  const kotRemarksFont = kotTemplate.remarksFontSize || 'NORMAL';
  const kotDbFont = kotTemplate.dailyBillNoFontSize || kotTemplate.kotDailyBillNoFontSize || 'NORMAL';
  const kb = (key) => ({ fontWeight: isBold(kotTemplate, 'kot', key) ? 700 : 400 });
  const rb = (key) => ({ fontWeight: isBold(receiptTemplate, 'receipt', key) ? 700 : 400 });
  const activeThermalTemplate = activePreview === 'kot' ? kotTemplate : receiptTemplate;
  const paperWidthMm = Number(activeThermalTemplate.widthMm || 58);
  const paperMaxWidth = `${Math.max(230, Math.min(360, Math.round((paperWidthMm / 80) * 310)))}px`;

  // Convert logo bitmap to image data URL if present
  const logoSrc = useMemo(() => {
    if (config?.print_logo_bitmap && config?.print_logo_cols && config?.print_logo_rows) {
      return bitmapToPngBase64(config.print_logo_bitmap, config.print_logo_cols, config.print_logo_rows);
    }
    return null;
  }, [config?.print_logo_bitmap, config?.print_logo_cols, config?.print_logo_rows]);

  // CSS mappings for ESC/POS font sizes in HTML preview
  const getFontClass = (font) => {
    switch (font) {
      case 'DOUBLE':
        return 'font-double';
      case 'DOUBLE_HEIGHT':
        return 'font-double-height';
      case 'ONE_HALF':
        return 'font-one-half';
      case 'DOUBLE_WIDTH':
        return 'font-double-width';
      case 'NORMAL':
      default:
        return 'font-normal';
    }
  };

  return (
    <div className={`preview-container ${activePreview === 'regular' ? 'is-regular' : ''}`}>
      {/* Selector Tabs */}
      <div className="preview-tabs">
        <button
          className={`preview-tab-btn ${activePreview === 'receipt' ? 'active' : ''}`}
          onClick={() => handleTabChange('receipt')}
        >
          <FaReceipt /> Receipt
        </button>
        <button
          className={`preview-tab-btn ${activePreview === 'kot' ? 'active' : ''}`}
          onClick={() => handleTabChange('kot')}
        >
          <FaUtensils /> KOT
        </button>
        <button
          className={`preview-tab-btn ${activePreview === 'label' ? 'active' : ''}`}
          onClick={() => handleTabChange('label')}
        >
          <FaBarcode /> Label
        </button>
        <button
          className={`preview-tab-btn ${activePreview === 'regular' ? 'active' : ''}`}
          onClick={() => handleTabChange('regular')}
        >
          <FaPrint /> A4 Invoice
        </button>
      </div>

      {/* Simulated Viewport */}
      <div className={`paper-viewport ${activePreview === 'regular' ? 'viewport-regular' : ''}`}>
        <div
          className={`paper-strip ${activePreview === 'regular' ? 'regular-page-strip' : ''} ${activePreview === 'regular' && regularTemplate.orientation === 'LANDSCAPE' ? 'landscape' : ''}`}
          style={activePreview === 'regular' ? undefined : { maxWidth: paperMaxWidth }}
        >
          {activePreview !== 'regular' && <div className="paper-edge-top"></div>}

          <div className="paper-content">
            {activePreview === 'receipt' && (
              /* ================= RECEIPT VIEW ================= */
              <div className="receipt-view">

                {/* Logo */}
                {logoSrc && (
                  <div className="receipt-logo-container">
                    <img src={logoSrc} alt="Restaurant Logo" className="receipt-logo" />
                  </div>
                )}

                {/* Restaurant Name */}
                {receiptTemplate.showRestaurantName !== false && (
                  <div className={`restaurant-name ${getFontClass(receiptTitleFont)}`} style={rb('boldRestaurantName')}>
                    MY CAFE RESTAURANT
                  </div>
                )}

                {/* Restaurant Address & License Info */}
                <div className="restaurant-details text-center font-small">
                  <div style={rb('boldAddress')}>123 Gourmet Boulevard, Food District</div>
                  <div style={rb('boldPhone')}>Phone: +91 98765 43210</div>
                  {receiptTemplate.showFssai !== false && (
                    <div className="license-info" style={rb('boldFssai')}>FSSAI: 12345678901234</div>
                  )}
                  {receiptTemplate.showGstBreakdown !== false && (() => {
                    const taxLabel = String(config?.tax_label_global || config?.taxLabelGlobal || 'GST').toUpperCase();
                    const taxIdLabel = taxLabel === 'GST' ? 'GSTIN' : taxLabel === 'VAT' ? 'VAT No.' : `${taxLabel} ID`;
                    return <div className="license-info" style={rb('boldTaxId')}>{taxIdLabel}: 29AAAAA1111A1Z1</div>;
                  })()}
                </div>

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* Order Details */}
                <div className="order-meta text-left font-small">
                  <div style={rb('boldDateTime')}>Date: 16/06/2026 02:45 PM</div>
                  <div style={rb('boldInvoiceNo')}>Invoice: INV-2026-0842</div>
                  <div style={rb('boldInvoiceNo')}>Bill No: B-941</div>
                  {receiptTemplate.showTableLabel !== false && (
                    <div className="highlight-line" style={rb('boldOrderType')}>Order Type: Dine in (Table 5)</div>
                  )}
                  {receiptTemplate.showCustomerDetails !== false && (
                    <div className="customer-info" style={rb('boldCustomer')}>
                      Customer: John Doe (+91 99999 88888)
                    </div>
                  )}
                  {receiptTemplate.showRemarks !== false && (
                    <div className={`remarks-info ${getFontClass(receiptRemarksFont)}`} style={{ color: '#0f172a', ...rb('boldRemarks') }}>
                      Remarks: Less spicy, pack extra mint chutney
                    </div>
                  )}
                </div>

                {receiptTemplate.showDailyBillNo !== false && (
                  <>
                    <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>
                    <div className={`text-left highlight-line ${getFontClass(receiptDbFont)}`} style={rb('boldDailyBillNo')}>
                      Daily Bill No: #042
                    </div>
                  </>
                )}

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* Header Custom Text */}
                {receiptHeader && (
                  <div className="custom-header-text text-center" style={rb('boldHeader')}>
                    {receiptHeader}
                  </div>
                )}

                {receiptHeader && (
                  <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>
                )}

                {/* Items Table Header */}
                <div className="items-table header font-small" style={rb('boldItemHeader')}>
                  <span className="col-item text-left">ITEM</span>
                  <span className="col-qty text-right">QTY</span>
                  <span className="col-rate text-right">RATE</span>
                  <span className="col-total text-right">TOTAL</span>
                </div>
                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* Items Table Body */}
                <div className={`items-list ${getFontClass(receiptBodyFont)}`} style={rb('boldItems')}>
                  <div className={`items-row ${receiptTemplate.itemNameOwnLine ? 'name-own-line' : ''}`}>
                    <div className="col-item text-left">
                      Chicken Biryani
                      <span className="item-variant">Double Masala</span>
                    </div>
                    <span className="col-qty text-right">1</span>
                    <span className="col-rate text-right">250.00</span>
                    <span className="col-total text-right">250.00</span>
                  </div>

                  <div className={`items-row ${receiptTemplate.itemNameOwnLine ? 'name-own-line' : ''}`}>
                    <div className="col-item text-left">
                      Paneer Butter Masala
                    </div>
                    <span className="col-qty text-right">2</span>
                    <span className="col-rate text-right">180.00</span>
                    <span className="col-total text-right">360.00</span>
                  </div>

                  <div className={`items-row ${receiptTemplate.itemNameOwnLine ? 'name-own-line' : ''}`}>
                    <div className="col-item text-left">
                      Garlic Naan
                      <span className="item-variant">Butter</span>
                    </div>
                    <span className="col-qty text-right">4</span>
                    <span className="col-rate text-right">40.00</span>
                    <span className="col-total text-right">160.00</span>
                  </div>
                </div>

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* Pricing Calculation Summary */}
                <div className="totals-summary font-small">
                  <div className="total-row" style={rb('boldGrossTotal')}>
                    <span>Gross Total:</span>
                    <span>770.00</span>
                  </div>
                  <div className="total-row" style={rb('boldDiscount')}>
                    <span>Discount:</span>
                    <span>-77.00</span>
                  </div>
                  <div className="total-row" style={rb('boldSubtotal')}>
                    <span>Subtotal:</span>
                    <span>693.00</span>
                  </div>

                  {receiptTemplate.showGstBreakdown !== false && previewTaxRows(34.66).map(t => (
                    <div className="total-row" key={t.label} style={rb('boldTax')}>
                      <span>{t.label}:</span>
                      <span>{t.amount.toFixed(2)}</span>
                    </div>
                  ))}

                  <div className="total-row" style={rb('boldRoundOff')}>
                    <span>Round Off:</span>
                    <span>+0.34</span>
                  </div>

                  <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                  <div className="grand-total-row" style={rb('boldGrandTotal')}>
                    <span>TOTAL:</span>
                    <span>{currencySymbol}728.00</span>
                  </div>
                </div>

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {receiptTemplate.showUpiQr !== false && (
                  <div className="upi-qr-preview-section text-center" style={{ margin: '4px 0 2px 0' }}>
                    {config?.upiId && String(config.upiId).includes('@') ? (
                      <>
                        <div style={{ fontSize: '11px', ...rb('boldUpiLabel'), letterSpacing: '0.5px', marginBottom: '3px' }}>
                          SCAN & PAY VIA UPI
                        </div>
                        <div style={{ display: 'inline-block', padding: '3px', background: '#ffffff', border: '1px solid #000000' }}>
                          <UpiQrCodeSvg
                            value={buildUpiUri({
                              upiId: config.upiId,
                              payeeName: config?.upiPayeeName || config?.restaurantName || 'Cafe QR',
                              amount: 728.00,
                              billRef: '1042',
                              currencyCode: config?.currencyCode,
                              currencyDecimals: config?.currencyDecimalPlaces,
                            })}
                            size={84}
                            margin={1}
                          />
                        </div>
                        <div className="receipt-divider" style={{ marginTop: '3px' }}>- - - - - - - - - - - - - - - - - - - -</div>
                      </>
                    ) : (
                      <div style={{ fontSize: '10px', color: '#64748b', padding: '4px 6px', border: '1px dashed #cbd5e1', borderRadius: '4px' }}>
                        No UPI ID configured in Branch Management — QR code will not print on bills.
                      </div>
                    )}
                  </div>
                )}

                {/* Footer Custom Texts */}
                {receiptFooter && (
                  <div className="custom-footer-text text-center" style={rb('boldFooter')}>
                    {receiptFooter}
                  </div>
                )}

                {config.bill_footer && (
                  <div className="bill-footer-msg text-center font-small" style={rb('boldBillFooter')}>
                    {config.bill_footer}
                  </div>
                )}

                <div className="powered-by text-center font-small" style={rb('boldPoweredBy')}>
                  Powered by Cafe QR POS
                </div>

              </div>
            )}

            {activePreview === 'kot' && (
              /* ================= KOT VIEW ================= */
              <div className="kot-view">

                {/* Restaurant Name on KOT */}
                {kotTemplate.showRestaurantName !== false && (
                  <div className={`restaurant-name ${getFontClass(kotTitleFont)}`} style={kb('boldRestaurantName')}>
                    MY CAFE RESTAURANT
                  </div>
                )}

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* KOT Custom Header */}
                {kotHeader && (
                  <div className="custom-header-text text-center" style={kb('boldHeader')}>
                    {kotHeader}
                  </div>
                )}

                {kotHeader && (
                  <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>
                )}

                {/* KOT Meta Info */}
                <div className="order-meta text-left font-small">
                  <div style={kb('boldDateTime')}>Date: 16/06/2026 02:45 PM</div>
                  <div style={kb('boldOrderNo')}>Sale Order No: SO-2026-0000348</div>
                  {kotTemplate.showCreatedBy === true && (
                    <div style={kb('boldStaff')}>Created: Cashier Sam</div>
                  )}
                  <div style={kb('boldCustomerCount')}>No. of Customers: 2</div>
                  {kotTemplate.showCustomerDetails !== false && (
                    <div className="customer-info" style={kb('boldCustomer')}>
                      Customer: John Doe
                    </div>
                  )}
                </div>

                {/* Special Instructions */}
                {kotTemplate.showInstructions !== false && (
                  <>
                    <div className={`special-instructions text-left ${getFontClass(kotRemarksFont)}`} style={kb('boldInstructions')}>
                      <div className="inst-label" style={kb('boldInstructions')}>Instructions:</div>
                      <div className="inst-content" style={kb('boldInstructions')}>Make Paneer Butter Masala extra spicy. Naan should be crisp.</div>
                    </div>
                    <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>
                  </>
                )}

                {kotTemplate.showDailyBillNo !== false && (
                  <>
                    <div className={`text-left highlight-line ${getFontClass(kotDbFont)}`} style={kb('boldDailyBillNo')}>
                      Daily Bill No: #042
                    </div>
                    <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>
                  </>
                )}

                {/* Table Highlight (KOT Title Font) */}
                {kotTemplate.showTableLabel !== false && (
                  <div className={`kot-table-label text-center ${getFontClass(kotTitleFont)}`} style={kb('boldTable')}>
                    TABLE: 5
                  </div>
                )}

                {kotTemplate.showTableLabel !== false && (
                  <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>
                )}

                {/* KOT Items List Header */}
                <div className="kot-table-header font-small" style={kb('boldItemHeader')}>
                  <span className="col-item text-left">ITEM</span>
                  <span className="col-qty text-right">QTY</span>
                </div>

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* KOT Items Table Body */}
                <div className={`kot-items-list ${getFontClass(kotBodyFont)}`} style={kb('boldItems')}>
                  <div className="items-row" style={{ fontWeight: 'inherit' }}>
                    <div className="col-item text-left">
                      Chicken Biryani
                      <span className="item-variant">Double Masala</span>
                    </div>
                    <span className="col-qty text-right">1</span>
                  </div>

                  <div className="items-row" style={{ fontWeight: 'inherit' }}>
                    <div className="col-item text-left">
                      Paneer Butter Masala
                    </div>
                    <span className="col-qty text-right">2</span>
                  </div>

                  <div className="items-row" style={{ fontWeight: 'inherit' }}>
                    <div className="col-item text-left">
                      Garlic Naan
                      <span className="item-variant">Butter</span>
                    </div>
                    <span className="col-qty text-right">4</span>
                  </div>
                </div>

                <div className="receipt-divider">- - - - - - - - - - - - - - - - - - - -</div>

                {/* KOT Custom Footer */}
                {kotFooter && (
                  <div className="custom-footer-text text-center" style={kb('boldFooter')}>
                    {kotFooter}
                  </div>
                )}

              </div>
            )}

            {activePreview === 'regular' && (
              /* ================= REGULAR (A4) VIEW ================= */
              <div className="regular-view">
                <div className="regular-header">
                  {regularTemplate.showLogo && logoSrc && (
                    <img src={logoSrc} alt="Logo" className="regular-logo" />
                  )}
                  <div className="regular-restaurant-info">
                    <div className="regular-restaurant-name">MY CAFE RESTAURANT</div>
                    <div className="regular-restaurant-sub">123 Gourmet Boulevard, Food District</div>
                    <div className="regular-restaurant-sub">Phone: +91 98765 43210</div>
                  </div>
                </div>

                <div className="regular-title">TAX INVOICE</div>

                <div className="regular-meta-grid">
                  <div>
                    <strong>Invoice To:</strong>
                    {regularTemplate.showCustomer ? (
                      <div>John Doe (+91 99999 88888)</div>
                    ) : (
                      <div>Walk-in Customer</div>
                    )}
                  </div>
                  <div className="text-right">
                    <div><strong>Invoice No:</strong> INV-2026-0842</div>
                    <div><strong>Date:</strong> 16 Jun 2026</div>
                  </div>
                </div>

                <div className="regular-table-container">
                  <table className="regular-items-table">
                    <thead>
                      <tr>
                        <th>Sl.</th>
                        <th className="text-left">Item Description</th>
                        {regularTemplate.showHsnSac && <th>HSN/SAC</th>}
                        {regularTemplate.showUnits && <th>Unit</th>}
                        <th className="text-right">Qty</th>
                        <th className="text-right">Rate</th>
                        {regularTemplate.showDiscounts && <th className="text-right">Disc</th>}
                        {regularTemplate.showTax && <th className="text-right">{String(config?.tax_label_global || config?.taxLabelGlobal || 'GST').toUpperCase()}</th>}
                        <th className="text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>1</td>
                        <td className="text-left">Chicken Biryani (Double Masala)</td>
                        {regularTemplate.showHsnSac && <td>9963</td>}
                        {regularTemplate.showUnits && <td>Pcs</td>}
                        <td className="text-right">1</td>
                        <td className="text-right">250.00</td>
                        {regularTemplate.showDiscounts && <td className="text-right">25.00</td>}
                        {regularTemplate.showTax && <td className="text-right">5.63</td>}
                        <td className="text-right">250.00</td>
                      </tr>
                      <tr>
                        <td>2</td>
                        <td className="text-left">Paneer Butter Masala</td>
                        {regularTemplate.showHsnSac && <td>9963</td>}
                        {regularTemplate.showUnits && <td>Pcs</td>}
                        <td className="text-right">2</td>
                        <td className="text-right">180.00</td>
                        {regularTemplate.showDiscounts && <td className="text-right">36.00</td>}
                        {regularTemplate.showTax && <td className="text-right">8.10</td>}
                        <td className="text-right">360.00</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="regular-totals-section">
                  <div className="regular-totals-left">
                    {regularTemplate.showTerms && (
                      <div className="regular-terms">
                        <strong>Terms & Conditions:</strong>
                        <div className="terms-pre">{regularTemplate.terms || '1. Goods once sold will not be taken back.\n2. Pay upon receipt.'}</div>
                      </div>
                    )}
                  </div>
                  <div className="regular-totals-right">
                    <div className="regular-total-row">
                      <span>Subtotal:</span>
                      <span>610.00</span>
                    </div>
                    {regularTemplate.showDiscounts && (
                      <div className="regular-total-row">
                        <span>Discount:</span>
                        <span>-61.00</span>
                      </div>
                    )}
                    {regularTemplate.showTax && previewTaxRows(27.46).map(t => (
                      <div className="regular-total-row" key={t.label}>
                        <span>{t.label}:</span>
                        <span>{t.amount.toFixed(2)}</span>
                      </div>
                    ))}
                    <div className="regular-total-row grand">
                      <span>Grand Total:</span>
                      <span>{currencySymbol}576.46</span>
                    </div>
                    {regularTemplate.showAmountInWords && (
                      <div className="amount-words">Rupees Five Hundred Seventy-Six and Forty-Six Paise Only</div>
                    )}
                  </div>
                </div>

                {regularTemplate.showSignature && (
                  <div className="regular-signature">
                    <div className="sig-line">Authorized Signatory</div>
                  </div>
                )}

                {regularTemplate.showFooter && (
                  <div className="regular-footer">
                    {regularTemplate.footer || 'Thank you for your business.'}
                  </div>
                )}
              </div>
            )}

            {activePreview === 'label' && (() => {
              const labelTpl = config?.labelTemplate || {};
              const showName = labelTpl.showName !== false;
              const showPrice = labelTpl.showPrice !== false;
              const showMrp = labelTpl.showMrp !== false;
              const widthMm = labelTpl.widthMm || 50;
              const heightMm = labelTpl.heightMm || 25;

              return (
                <div className="label-view" style={{
                  width: '100%',
                  maxWidth: `${Math.min(300, widthMm * 5)}px`,
                  minHeight: `${Math.max(100, heightMm * 4)}px`,
                  background: 'white',
                  border: '1.5px dashed #cbd5e1',
                  borderRadius: '6px',
                  padding: '10px 12px',
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  margin: '10px auto',
                  color: 'black',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
                }}>
                  {showName && (
                    <div style={{ fontWeight: 800, fontSize: '12px', textAlign: 'center', lineHeight: 1.2, color: '#0f172a' }}>
                      Kurkure Masala Munch 90g
                    </div>
                  )}

                  <div style={{ textAlign: 'center', margin: '6px 0' }}>
                    <svg viewBox="0 0 160 50" style={{ width: '140px', height: '36px' }}>
                      <rect x="0" y="0" width="3" height="35" fill="black" />
                      <rect x="5" y="0" width="1" height="35" fill="black" />
                      <rect x="8" y="0" width="2" height="35" fill="black" />
                      <rect x="13" y="0" width="4" height="35" fill="black" />
                      <rect x="20" y="0" width="1" height="35" fill="black" />
                      <rect x="24" y="0" width="3" height="35" fill="black" />
                      <rect x="30" y="0" width="2" height="35" fill="black" />
                      <rect x="35" y="0" width="1" height="35" fill="black" />
                      <rect x="38" y="0" width="4" height="35" fill="black" />
                      <rect x="45" y="0" width="2" height="35" fill="black" />
                      <rect x="50" y="0" width="1" height="35" fill="black" />
                      <rect x="54" y="0" width="3" height="35" fill="black" />
                      <rect x="60" y="0" width="2" height="35" fill="black" />
                      <rect x="65" y="0" width="4" height="35" fill="black" />
                      <rect x="72" y="0" width="1" height="35" fill="black" />
                      <rect x="76" y="0" width="2" height="35" fill="black" />
                      <rect x="80" y="0" width="3" height="35" fill="black" />
                      <rect x="85" y="0" width="1" height="35" fill="black" />
                      <rect x="88" y="0" width="4" height="35" fill="black" />
                      <rect x="95" y="0" width="2" height="35" fill="black" />
                      <rect x="100" y="0" width="1" height="35" fill="black" />
                      <rect x="104" y="0" width="3" height="35" fill="black" />
                      <rect x="110" y="0" width="2" height="35" fill="black" />
                      <rect x="115" y="0" width="4" height="35" fill="black" />
                      <rect x="122" y="0" width="1" height="35" fill="black" />
                      <rect x="126" y="0" width="3" height="35" fill="black" />
                      <rect x="132" y="0" width="2" height="35" fill="black" />
                      <rect x="137" y="0" width="1" height="35" fill="black" />
                      <rect x="140" y="0" width="4" height="35" fill="black" />
                      <rect x="148" y="0" width="2" height="35" fill="black" />
                      <text x="80" y="47" textAnchor="middle" fontSize="10" fontFamily="monospace" fontWeight="bold">8901491361026</text>
                    </svg>
                  </div>

                  {(showPrice || showMrp) && (
                    <div style={{ fontWeight: 700, fontSize: '11px', textAlign: 'center', color: '#0f172a' }}>
                      {showMrp && showPrice ? `MRP: ${currencySymbol}30.00  PRICE: ${currencySymbol}25.00` : showPrice ? `PRICE: ${currencySymbol}25.00` : `MRP: ${currencySymbol}30.00`}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {activePreview !== 'regular' && <div className="paper-edge-bottom"></div>}
        </div>
      </div>

      <style jsx>{`
        .preview-container {
          background: #0f172a;
          border-radius: 24px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          padding: 20px 16px;
          box-shadow: 0 20px 40px rgba(0, 0, 0, 0.3);
          color: white;
          width: 100%;
          max-width: 440px;
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          gap: 16px;
          transition: max-width 0.3s ease;
          box-sizing: border-box;
        }

        .preview-container.is-regular {
          max-width: 540px;
        }

        .preview-tabs {
          display: flex;
          background: rgba(255, 255, 255, 0.05);
          padding: 4px;
          border-radius: 12px;
          gap: 4px;
        }

        .preview-tab-btn {
          flex: 1;
          background: transparent;
          border: none;
          padding: 10px;
          border-radius: 8px;
          color: #94a3b8;
          font-weight: 700;
          font-size: 11.5px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          transition: all 0.2s ease;
        }

        .preview-tab-btn:hover {
          color: white;
          background: rgba(255, 255, 255, 0.02);
        }

        .preview-tab-btn.active {
          background: #f97316;
          color: white;
          box-shadow: 0 4px 12px rgba(249, 115, 22, 0.25);
        }

        .paper-viewport {
          display: flex;
          justify-content: center;
          align-items: flex-start;
          max-height: 600px;
          overflow-y: auto;
          overflow-x: auto;
          padding: 16px 8px;
          border-radius: 16px;
          background: rgba(0, 0, 0, 0.35);
          box-shadow: inset 0 2px 10px rgba(0, 0, 0, 0.4);
          transition: all 0.3s ease;
          width: 100%;
          box-sizing: border-box;
        }

        .paper-viewport.viewport-regular {
          max-height: 640px;
          padding: 16px 8px;
        }

        /* Customize Scrollbar for Paper Viewport */
        .paper-viewport::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .paper-viewport::-webkit-scrollbar-track {
          background: transparent;
        }
        .paper-viewport::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.15);
          border-radius: 99px;
        }

        .paper-strip {
          background: #ffffff !important;
          color: #0f172a;
          width: 100%;
          max-width: 310px;
          height: auto;
          min-height: min-content;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.2);
          font-family: 'Courier New', Courier, monospace;
          font-size: 13px;
          line-height: 1.4;
          position: relative;
          padding: 20px 14px;
          display: flex;
          flex-direction: column;
          border-radius: 4px;
          box-sizing: border-box;
          margin: 0 auto;
          flex-shrink: 0;
          transition: all 0.3s ease;
        }

        .paper-strip.regular-page-strip {
          max-width: 100%;
          width: 100%;
          font-family: 'Inter', -apple-system, sans-serif;
          font-size: 11px;
          line-height: 1.4;
          padding: 20px 16px;
          border-radius: 6px;
          box-shadow: 0 12px 35px rgba(0, 0, 0, 0.5);
        }

        .paper-content {
          width: 100%;
          color: #0f172a;
        }

        .text-center { text-align: center; }
        .text-left { text-align: left; }
        .text-right { text-align: right; }
        .font-bold { font-weight: bold; }
        .font-small { font-size: 11px; }

        .receipt-divider {
          color: #64748b;
          text-align: center;
          margin: 6px 0;
          letter-spacing: 1px;
          user-select: none;
          font-weight: bold;
        }

        /* Logo image styling */
        .receipt-logo-container {
          display: flex;
          justify-content: center;
          margin-bottom: 12px;
        }
        .receipt-logo {
          max-width: 100px;
          max-height: 50px;
          object-fit: contain;
          filter: grayscale(100%) contrast(200%);
        }

        .restaurant-name {
          text-transform: uppercase;
          text-align: center;
          margin-bottom: 4px;
        }

        .restaurant-details {
          color: #475569;
          margin-bottom: 4px;
        }

        .license-info {
          margin-top: 2px;
        }

        .order-meta {
          color: #334155;
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        .highlight-line {
          font-weight: bold;
        }

        .customer-info {
          margin-top: 2px;
          font-style: italic;
        }

        .custom-header-text, .custom-footer-text {
          font-weight: bold;
        }

        /* Items table styling */
        .items-table, .kot-table-header {
          display: grid;
          font-weight: bold;
          color: #0f172a;
        }
        .items-table {
          grid-template-columns: 2fr 30px 55px 60px;
          gap: 4px;
        }
        .kot-table-header {
          grid-template-columns: 1fr 50px;
          gap: 8px;
        }

        .items-list, .kot-items-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .items-row {
          display: grid;
          align-items: start;
        }
        .items-list .items-row {
          grid-template-columns: 2fr 30px 55px 60px;
          gap: 4px;
        }
        .items-list .items-row.name-own-line > .col-item {
          grid-column: 1 / -1;
        }

        .items-list .items-row.name-own-line > .col-qty {
          grid-column-start: 2;
        }

        .kot-items-list .items-row {
          grid-template-columns: 1fr 50px;
          gap: 8px;
        }

        .item-variant {
          display: block;
          font-size: 10px;
          color: #475569;
          margin-top: 1px;
        }

        .special-instructions {
          background: #f1f5f9;
          border-left: 3px solid #dc2626;
          padding: 6px 10px;
          margin: 10px 0;
          border-radius: 2px 4px 4px 2px;
        }
        .inst-label {
          font-weight: bold;
          color: #dc2626;
          margin-bottom: 2px;
        }
        .inst-content {
          color: #334155;
          font-style: italic;
        }

        .kot-table-label {
          font-weight: bold;
          margin: 6px 0;
        }

        .totals-summary {
          display: flex;
          flex-direction: column;
          gap: 4px;
          color: #334155;
        }

        .total-row {
          display: flex;
          justify-content: space-between;
        }

        .grand-total-row {
          display: flex;
          justify-content: space-between;
          font-size: 16px;
          font-weight: bold;
          color: #000000;
        }

        .bill-footer-msg {
          color: #475569;
          margin-top: 8px;
          white-space: pre-wrap;
        }

        .powered-by {
          color: #94a3b8;
          margin-top: 12px;
          font-size: 9.5px;
          letter-spacing: 0.5px;
        }

        /* ---------------------------------
         ESC/POS Font Styling Simulations
        ---------------------------------- */
        .font-normal {
          font-size: 13px;
        }

        .font-double {
          font-size: 17px;
          font-weight: bold;
          letter-spacing: 0.5px;
        }

        .font-one-half {
          font-size: 19px;
          font-weight: bold;
        }

        .font-double-height {
          font-size: 13px;
          font-weight: bold;
          display: inline-block;
          transform: scaleY(1.4);
          transform-origin: center top;
          margin-bottom: 4px;
        }

        .font-double-width {
          font-size: 13px;
          font-weight: bold;
          display: inline-block;
          transform: scaleX(1.3);
          transform-origin: center top;
        }

        /* ---------------------------------
         REGULAR A4 SIMULATED STYLING
        ---------------------------------- */
        .regular-view {
          display: flex;
          flex-direction: column;
          gap: 14px;
          background: white;
          color: #1e293b;
        }
        
        .regular-header {
          display: flex;
          align-items: center;
          gap: 16px;
          border-bottom: 2px solid #e2e8f0;
          padding-bottom: 12px;
        }

        .regular-logo {
          max-width: 60px;
          max-height: 40px;
          object-fit: contain;
        }

        .regular-restaurant-info {
          flex: 1;
          text-align: left;
        }

        .regular-restaurant-name {
          font-size: 14px;
          font-weight: 800;
          color: #0f172a;
          text-transform: uppercase;
        }

        .regular-restaurant-sub {
          font-size: 10px;
          color: #64748b;
        }

        .regular-title {
          font-size: 16px;
          font-weight: 800;
          letter-spacing: 1px;
          text-align: center;
          color: #0f172a;
          margin: 4px 0;
        }

        .regular-meta-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
          font-size: 10px;
          text-align: left;
          background: #f8fafc;
          padding: 8px 12px;
          border-radius: 6px;
        }

        .regular-table-container {
          width: 100%;
          overflow-x: auto;
          margin: 10px 0;
          -webkit-overflow-scrolling: touch;
        }

        .regular-items-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 9px;
          min-width: 320px;
        }

        .regular-items-table th {
          background: #f1f5f9;
          font-weight: 700;
          color: #334155;
          padding: 5px 6px;
          border-bottom: 1px solid #cbd5e1;
          text-align: center;
          font-size: 8.5px;
          white-space: nowrap;
        }

        .regular-items-table td {
          padding: 5px 6px;
          border-bottom: 1px solid #e2e8f0;
          text-align: center;
          font-size: 9px;
        }

        .regular-items-table th.text-left, .regular-items-table td.text-left {
          text-align: left;
        }

        .regular-items-table th.text-right, .regular-items-table td.text-right {
          text-align: right;
        }

        .regular-totals-section {
          display: grid;
          grid-template-columns: 1fr 1.2fr;
          gap: 16px;
          text-align: left;
          margin-top: 8px;
        }

        .regular-terms {
          font-size: 9px;
          color: #64748b;
          border: 1px solid #e2e8f0;
          padding: 8px;
          border-radius: 6px;
        }

        .terms-pre {
          white-space: pre-wrap;
          margin-top: 4px;
        }

        .regular-totals-right {
          display: flex;
          flex-direction: column;
          gap: 4px;
          font-size: 10px;
        }

        .regular-total-row {
          display: flex;
          justify-content: space-between;
          color: #475569;
        }

        .regular-total-row.grand {
          font-size: 12px;
          font-weight: 800;
          color: #0f172a;
          border-top: 1.5px solid #cbd5e1;
          padding-top: 4px;
          margin-top: 2px;
        }

        .amount-words {
          font-size: 8px;
          font-style: italic;
          color: #64748b;
          text-align: right;
          margin-top: 2px;
        }

        .regular-signature {
          align-self: flex-end;
          margin-top: 20px;
          text-align: right;
          width: 150px;
        }

        .sig-line {
          border-top: 1px solid #cbd5e1;
          font-size: 9px;
          font-weight: 600;
          color: #475569;
          padding-top: 4px;
          margin-top: 20px;
          text-align: center;
        }

        .regular-footer {
          margin-top: 16px;
          border-top: 1px dashed #e2e8f0;
          padding-top: 8px;
          font-size: 9px;
          color: #64748b;
          text-align: center;
        }
      `}</style>
    </div>
  );
}
