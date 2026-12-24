/* Easy Invoice: where the app's server is, and the firm it belongs to. Nothing here is secret: the key is Supabase's
   "publishable" one, which only lets the app ask. What anyone may see or do is decided on the server. */
window.TRADESLIP = {
  url: 'https://lrmmjkyaueyguwfqgmhk.supabase.co',
  key: 'sb_publishable_0h0MWcuL9suH0KRojXY5-Q_JV5Q_RQM',
  firm: 'Parkers Accountancy',
  collectorDomain: 'invoices.parkersaccountancy.co.uk',
  moved: { from: '/TradeSlip/', to: '/easyinvoice/' },   // the address changed with the name: see TS.movedOn in api.js
};
