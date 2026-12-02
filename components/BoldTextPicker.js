import { BOLD_OPTIONS, isBold } from '../utils/printBoldOptions';


// Order of the print, top to bottom. Each option key belongs to one section.
const SECTIONS = {
  kot: [
    ['Top of ticket', ['boldRestaurantName', 'boldHeader', 'boldEditedBanner']],
    ['Order details', ['boldDateTime', 'boldOrderNo', 'boldStaff', 'boldCustomerCount', 'boldCustomer', 'boldInstructions', 'boldDailyBillNo', 'boldTable']],
    ['Items', ['boldItemHeader', 'boldItems', 'boldItemNotes', 'boldRemovedTitle', 'boldRemovedItems']],
    ['Bottom of ticket', ['boldFooter']],
  ],
  receipt: [
    ['Shop details', ['boldRestaurantName', 'boldAddress', 'boldPhone', 'boldFssai', 'boldTaxId']],
    ['Bill details', ['boldDateTime', 'boldInvoiceNo', 'boldOrderType', 'boldCustomer', 'boldRemarks', 'boldDailyBillNo', 'boldHeader']],
    ['Items', ['boldItemHeader', 'boldItems']],
    ['Totals', ['boldGrossTotal', 'boldDiscount', 'boldSubtotal', 'boldTax', 'boldRoundOff', 'boldGrandTotal']],
    ['Bottom of bill', ['boldUpiLabel', 'boldFooter', 'boldBillFooter', 'boldPoweredBy']],
  ],
};

const CSS = `
.btp{margin:8px 0 14px;font-family:inherit}
.btp-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;margin-bottom:6px}
.btp-title{font-size:13px;font-weight:700;color:#334155}
.btp-hint{font-size:12px;color:#94a3b8}
.btp-box{border:1px solid #eef2f6;border-radius:12px;background:#fff;padding:2px 14px}
.btp-row{display:grid;grid-template-columns:150px 1fr;gap:4px 10px;align-items:start;padding:8px 0;border-top:1px solid #f1f5f9}
.btp-row:first-of-type{border-top:0}
.btp-group{display:flex;align-items:baseline;gap:6px;white-space:nowrap;border:0;background:transparent;padding:2px 0 0;cursor:pointer;text-align:left;font-family:inherit;color:#64748b}
.btp-group-name{font-size:13px;font-weight:800;color:#1e293b}
.btp-group-count{font-size:11px;font-weight:600;color:#94a3b8}
.btp-group:hover .btp-group-name{color:#f97316}
.btp-chips{display:flex;flex-wrap:wrap;gap:5px}
.btp-chip{padding:3px 9px;border-radius:6px;border:1px solid #f1f5f9;background:#fff;color:#475569;font-family:inherit;font-size:11.5px;line-height:1.4;font-weight:500;cursor:pointer;transition:background .12s,border-color .12s,color .12s}
.btp-chip:hover{border-color:#fdba74;color:#c2410c}
.btp-chip:focus-visible,.btp-group:focus-visible{outline:2px solid #fdba74;outline-offset:2px}
.btp-chip.on{border-color:#fed7aa;background:#fff8f1;color:#9a3412;font-weight:600}
@media (max-width:640px){
  .btp-head{margin-bottom:8px}
  .btp-hint{flex-basis:100%;font-size:11.5px}
  .btp-box{border:0;border-radius:0;padding:0;background:transparent}
  .btp-row{grid-template-columns:1fr;gap:8px;padding:12px 0}
  .btp-group{justify-content:space-between;padding:0;width:100%}
  .btp-group-name{font-size:14px}
  .btp-group-count{font-size:12px}
  .btp-chips{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .btp-chip{min-height:38px;padding:6px 10px;font-size:12.5px;border-radius:8px;text-align:center;border-color:#e2e8f0}
  .btp-chip.on{border-color:#fdba74}
}
`;

// Bold control: every part of the print, grouped in the order it prints. Tap a chip to toggle bold.
// `onChange` receives an object of template fields to merge.
export default function BoldTextPicker({ kind, template, onChange }) {
  const options = Object.fromEntries(BOLD_OPTIONS[kind].map((o) => [o.key, o]));

  return (
    <div className="btp">
      <style>{CSS}</style>
      <div className="btp-head">
        <span className="btp-title">Bold text</span>
        <span className="btp-hint">Tap a line to print it in bold. Tap a group name to select or clear all.</span>
      </div>
      <div className="btp-box">
        {SECTIONS[kind].map(([title, keys]) => {
          const list = keys.map((k) => options[k]).filter(Boolean);
          const onCount = list.filter((o) => isBold(template, kind, o.key)).length;
          const allOn = onCount === list.length;
          const setAll = (value) => onChange(Object.fromEntries(list.map((o) => [o.key, value])));
          return (
            <div className="btp-row" key={title}>
              <button type="button" className="btp-group" onClick={() => setAll(!allOn)}>
                <span className="btp-group-name">{title}</span>
                <span className="btp-group-count">{onCount}/{list.length}</span>
              </button>
              <div className="btp-chips">
                {list.map((opt) => {
                  const on = isBold(template, kind, opt.key);
                  return (
                    <button
                      type="button"
                      key={opt.key}
                      aria-pressed={on}
                      className={`btp-chip${on ? ' on' : ''}`}
                      onClick={() => onChange({ [opt.key]: !on })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
