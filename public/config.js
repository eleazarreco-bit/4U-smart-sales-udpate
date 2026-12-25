// Settings you may want to change later. Edit, save and deploy the folder to Netlify again.
window.CONFIG = {
  // Stores are matched on the number at the start of "Location Name" in the PDR.
  districts: [
    { name: 'District 1', stores: [[105, 'Preston'], [107, 'Spencer'], [108, 'Southmore'], [111, 'Main'], [112, 'Shaver']] },
    { name: 'District 2', stores: [[113, 'Tidwell'], [114, 'West Mount']] }
  ],
  // Minimum accessory profit, in dollars, for a PPP win.
  pppMinimumProfit: 150,
  // Product Name in the PDR that marks a PPP transaction, and the short label shown on the page.
  pppProducts: { 'Bread Financial': 'Bread Financial', 'Progressive Lease Vendor Rebate': 'Progressive Lease' },
  // Counted as "Cricket internet" and taken out of Acts, as in the Excel template.
  internetProduct: 'Cricket Gateway 8GB Cool Gray'
};
