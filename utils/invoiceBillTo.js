// The "Bill To" block of the invoice PDF: one line per customer detail, wrapped to the column.

const STYLES = {
  heading: { size: 9, weight: 'bold', color: [15, 23, 42], lineHeight: 3.8 },
  normal: { size: 7.5, weight: 'normal', color: [71, 85, 105], lineHeight: 3.5 },
  tax: { size: 7.5, weight: 'bold', color: [234, 99, 16], lineHeight: 3.5 },
};
const ROW_GAP = 0.4;

export function billToRows(customer = {}, { taxIdLabel = 'Tax ID', loyaltyPoints = null } = {}) {
  const { name, phone, address, gstin, email } = customer;
  const rows = [];
  const add = (text, style = 'normal') => rows.push({ text: String(text).trim(), style });
  if (name) add(name, 'heading');
  if (phone) add(name ? `Ph: ${phone}` : phone, name ? 'normal' : 'heading');
  if (address) add(address);
  if (email) add(`Email: ${email}`);
  if (gstin) add(`${taxIdLabel}: ${gstin}`, 'tax');
  if (loyaltyPoints !== null && loyaltyPoints !== undefined) add(`Loyalty Points: ${loyaltyPoints} pts`, 'tax');
  return rows;
}

// Draws the rows downwards from (x, y) and returns the height used. With draw: false it only measures.
export function drawBillTo(doc, rows, x, y, width, { draw = true } = {}) {
  let lineY = y;
  for (const row of rows) {
    const style = STYLES[row.style];
    doc.setFont('Roboto', style.weight);
    doc.setFontSize(style.size);
    const lines = doc.splitTextToSize(row.text, width);
    if (draw) {
      doc.setTextColor(...style.color);
      // one call per wrapped line keeps the spacing equal to lineHeight
      if (lines.length === 1) doc.text(lines, x, lineY);
      else doc.text(lines, x, lineY, { lineHeightFactor: (style.lineHeight * 72) / (25.4 * style.size) });
    }
    lineY += lines.length * style.lineHeight + ROW_GAP;
  }
  return lineY - y;
}
