// First-time user guide content, keyed by route.
// Add a screen by adding an entry to GUIDES. `match` is tested against router.pathname.
// Keep text short and task-oriented: what the screen is for, then the 3-5 things to do first.

export const GUIDES = [
  {
    id: 'sales-history',
    match: /^\/owner\/sales-history\/?$/,
    title: 'Sales History',
    steps: [
      { heading: 'What this screen is for', body: 'Review every sale and order in one place: completed, cancelled, and (where enabled) live table, takeaway and delivery orders.' },
      { heading: 'Switch the segment', body: 'Use the segment tabs at the top (for example Completed or Cancelled) to narrow the list to the type of order you want.' },
      { heading: 'Table or Board view', body: 'Use the view toggle to switch between a detailed table and a card board. Pick whichever is easier on your device.' },
      { heading: 'Print a bill', body: 'Use Print on an order to reprint its bill. Choose the print type if more than one is offered.' },
      { heading: 'Cancel an order', body: 'Use Cancel on an order and enter a reason. The reason is kept so the cancellation can be reviewed later.' },
    ],
  },
  {
    id: 'product-management',
    match: /^\/owner\/product-management\/?$/,
    title: 'Product Management',
    steps: [
      { heading: 'What this screen is for', body: 'Create and maintain everything you sell: products, categories, units of measure and variants.' },
      { heading: 'Start with the tabs', body: 'Products, Categories, UOMs and Variants are separate tabs. Set up categories and units first, then add products to them.' },
      { heading: 'Find products quickly', body: 'Use the search box, the category filter and the status filter (Active by default) to find what you need.' },
      { heading: 'Add or edit a product', body: 'Open the product form. Fill in the Basic tab first, then Pricing (sales and purchase prices), then Variants and Upsells if you use them.' },
      { heading: 'Keep the menu clean', body: 'Set unused products to inactive rather than deleting them, so past sales keep their history.' },
    ],
  },
  {
    id: 'purchase-orders',
    match: /^\/owner\/(purchase-orders|purchases)\/?$/,
    title: 'Purchase Orders',
    steps: [
      { heading: 'What this screen is for', body: 'Order stock from your vendors and record it when it arrives.' },
      { heading: 'Create a purchase order', body: 'Click New PO, choose the vendor, add the products and quantities, and save.' },
      { heading: 'Receive stock', body: 'When goods arrive, use Receive on the order (or select several orders and receive them together). Receiving updates warehouse stock.' },
      { heading: 'Void a mistake', body: 'Orders entered by mistake can be voided. Received orders cannot be received twice.' },
      { heading: 'Check the reports', body: 'Use Purchase Reports to review what you have bought and from whom.' },
    ],
  },
  {
    id: 'main-menu',
    match: /^\/owner\/main-menu\/?$/,
    title: 'Business Suite',
    steps: [
      { heading: 'Your starting point', body: 'The Business Suite lists every area you have access to. Tap a tile to open it.' },
      { heading: 'Search', body: 'Use the search box to jump straight to a screen by name.' },
      { heading: 'Missing something?', body: 'You only see screens your role is allowed to use, and modules switched on in Configuration. Ask the owner if you need more access.' },
    ],
  },
  {
    id: 'configurations',
    match: /^\/owner\/configurations\/?$/,
    title: 'System Configuration',
    steps: [
      { heading: 'What this screen is for', body: 'Turn modules on or off and set business rules such as tax, round-off, print templates and hardware.' },
      { heading: 'Modules', body: 'The Configuration tab holds switches for each module. First-Time User Guide is here and is off by default.' },
      { heading: 'Save your changes', body: 'Changes apply only after you save. Staff may need to refresh to see them.' },
    ],
  },
  {
    id: 'pos-sales',
    match: /^\/owner\/(pos-sales|sales)\/?$/,
    title: 'Point of Sale',
    steps: [
      { heading: 'Ring up a sale', body: 'Pick products to add them to the current order, adjusting quantity as needed.' },
      { heading: 'Choose the order type', body: 'Select dine-in, takeaway or delivery before you settle, where those options are enabled.' },
      { heading: 'Take payment', body: 'Open payment, choose the payment type (or split), and complete the sale. A bill can then be printed.' },
    ],
  },
  {
    id: 'orders',
    match: /^\/owner\/orders\/?$/,
    title: 'Orders',
    steps: [
      { heading: 'Live and past orders', body: 'See orders as they come in and track them through to completion.' },
      { heading: 'Standard or Board view', body: 'Switch views to suit your screen. Board view groups orders as cards.' },
      { heading: 'Act on an order', body: 'Open an order to change its table, print it, or download its PDF invoice.' },
    ],
  },
  {
    id: 'stock',
    match: /^\/owner\/(stock-|stock$)/,
    title: 'Stock',
    steps: [
      { heading: 'What this area is for', body: 'Keep an accurate count of what you hold: adjustments, transfers between warehouses and valuation.' },
      { heading: 'Adjust or transfer', body: 'Record an adjustment to correct a count, or a transfer to move stock between locations. Both leave an audit trail.' },
      { heading: 'Review with reports', body: 'Use the reports to check adjustments, transfers and stock value over a period.' },
    ],
  },
  {
    id: 'expenses',
    match: /^\/owner\/expenses\/?$/,
    title: 'Expenses',
    steps: [
      { heading: 'Record spending', body: 'Add each expense with its date, category and amount so profit reports stay accurate.' },
      { heading: 'Filter and export', body: 'Filter by date or category and export the list when you need it for your accountant.' },
    ],
  },
  {
    id: 'partners',
    match: /^\/owner\/partners\/?$/,
    title: 'Partners',
    steps: [
      { heading: 'Customers and vendors', body: 'Keep the people and companies you trade with in one directory.' },
      { heading: 'Add and edit', body: 'Add a partner, or edit or delete an existing one. Vendors are used on purchase orders.' },
      { heading: 'Export contacts', body: 'Export as CSV or vCard to import into your phone or WhatsApp contacts.' },
    ],
  },
  {
    id: 'reports',
    match: /^\/owner\/(reports|tax-reports|gst-returns|purchase-reports|product-cost-report)\/?$/,
    title: 'Reports',
    steps: [
      { heading: 'Choose a period', body: 'Set the date range first. Every figure on the page follows it.' },
      { heading: 'Read and export', body: 'Review the totals, then export or print the report if you need a copy.' },
    ],
  },
  {
    id: 'hr',
    match: /^\/owner\/hr(\/|$)/,
    title: 'Payroll & HR',
    steps: [
      { heading: 'What this area is for', body: 'Manage employees, timesheets, leaves, advances and payroll.' },
      { heading: 'Set up first', body: 'Add employees and review the HR settings and salary components before you process payroll.' },
      { heading: 'Process payroll', body: 'Once timesheets and leaves are up to date, use Payroll to review and process each period.' },
    ],
  },
  {
    id: 'admin',
    match: /^\/admin\//,
    title: 'Administration',
    steps: [
      { heading: 'What this area is for', body: 'Manage users, organisations, warehouses, terminals and devices.' },
      { heading: 'Be careful with access', body: 'Changes here affect who can sign in and what they can see. Review before you save.' },
    ],
  },
];

// Used when a screen has no dedicated guide yet.
export function genericGuide(pageTitle) {
  const name = pageTitle || 'this screen';
  return {
    id: 'generic',
    title: name,
    steps: [
      { heading: `Welcome to ${name}`, body: 'Use the menu on the left to move between screens. Your role decides which ones you can see.' },
      { heading: 'Search and filter', body: 'Where a list is shown, use the search box and filters at the top to find records quickly.' },
      { heading: 'Need this again?', body: 'Tap the ? button at the bottom right at any time to reopen this guide.' },
    ],
  };
}

export function findGuide(pathname, pageTitle) {
  const hit = GUIDES.find((g) => g.match.test(pathname || ''));
  return hit || genericGuide(pageTitle);
}
