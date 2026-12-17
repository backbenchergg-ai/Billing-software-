/* BillAsBusy — frontend logic (vanilla JS) */
let me = null;
let settings = {};
let parties = [];
let items = [];
let invRows = [];
let editingPartyId = null;
let editingItemId = null;
let currentReport = 'sales';

const $ = (id) => document.getElementById(id);
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const monthStartIST = () => todayIST().slice(0, 8) + '01';

async function api(path, opts = {}) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts, { body: opts.body ? JSON.stringify(opts.body) : undefined }));
  let data = {};
  try { data = await res.json(); } catch (e) { /* no body */ }
  if (res.status === 401 && !path.includes('/api/login')) { showLogin(); throw new Error(data.error || 'Not logged in'); }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function showLogin() {
  $('loginView').style.display = 'flex';
  $('appView').classList.remove('active');
}
function showApp() {
  $('loginView').style.display = 'none';
  $('appView').classList.add('active');
}

async function init() {
  try { me = await api('/api/me'); } catch (e) { return; }
  showApp();
  $('userTag').textContent = 'Hi, ' + me.user;
  await loadCore();
  go('dashboard');
}

async function loadCore() {
  [settings, parties, items] = await Promise.all([api('/api/settings'), api('/api/parties'), api('/api/items')]);
  $('companyTag').textContent = settings.company_name ? '— ' + settings.company_name : '';
  fillPartySelects();
}

function showErr(id, msg) {
  const el = $(id);
  if (!msg) { el.style.display = 'none'; el.textContent = ''; return; }
  el.textContent = msg;
  el.style.display = 'block';
}

function tableHTML(headers, rows, numCols) {
  numCols = numCols || [];
  const th = headers.map((h, i) => `<th class="${numCols.includes(i) ? 'num' : ''}">${h}</th>`).join('');
  const trs = rows.map((r) => '<tr>' + r.map((c, i) => `<td class="${numCols.includes(i) ? 'num' : ''}">${c}</td>`).join('') + '</tr>').join('');
  return `<table class="grid"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
}

/* ---------------- navigation ---------------- */
function go(view) {
  document.querySelectorAll('nav.sidebar button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  if (view === 'dashboard') renderDashboard();
  if (view === 'invoice') initInvoiceForm();
  if (view === 'invoices') loadInvoiceList();
  if (view === 'parties') renderParties();
  if (view === 'items') renderItems();
  if (view === 'payments') { fillPartySelects(); loadPayments(); }
  if (view === 'reports') loadReport(currentReport);
  if (view === 'settings') fillSettings();
}

/* ---------------- dashboard ---------------- */
async function renderDashboard() {
  const d = await api('/api/dashboard');
  $('dToday').textContent = inr(d.today.sale);
  $('dMonth').textContent = inr(d.month.sale);
  $('dReceivable').textContent = inr(d.receivable);
  $('dStock').textContent = inr(d.stockValue);
  $('dCounts').textContent = d.counts.parties + ' parties • ' + d.counts.items + ' items';
  $('dRecent').innerHTML = d.recent.length
    ? tableHTML(['Invoice No', 'Date', 'Party', 'Type', 'Amount', ''],
        d.recent.map((r) => [esc(r.number), r.date, esc(r.party_name), r.type === 'sale' ? 'Sale' : 'Purchase', inr(r.total),
          r.type === 'sale' ? `<button class="btn small" onclick="printInvoice(${r.id})">Print</button>` : '']), [4])
    : '<p class="muted">No invoices yet — create your first Sale Invoice from the left menu.</p>';
  $('dLowPanel').style.display = d.lowStock.length ? 'block' : 'none';
  $('dLow').innerHTML = tableHTML(['Item', 'Current Stock', 'Reorder Level', 'Status'],
    d.lowStock.map((r) => [esc(r.name), r.stock, r.reorder_level,
      `<span class="badge ${r.stock <= 0 ? 'out' : 'low'}">${r.stock <= 0 ? 'Out of Stock' : 'Low'}</span>`]), [1, 2]);
}

/* ---------------- party selects ---------------- */
function fillPartySelects() {
  $('payParty').innerHTML = '<option value="">— Select Party —</option>' + parties
    .filter((p) => p.type === 'customer' || p.type === 'both')
    .map((p) => `<option value="${p.id}">${esc(p.name)}${p.state ? ' — ' + esc(p.state) : ''}</option>`).join('');
  fillInvoicePartySelect();
}
function fillInvoicePartySelect() {
  const filter = $('invType').value === 'purchase' ? 'supplier' : 'customer';
  const prev = $('invParty').value;
  $('invParty').innerHTML = '<option value="">— Select Party —</option>' + parties
    .filter((p) => p.type === filter || p.type === 'both')
    .map((p) => `<option value="${p.id}">${esc(p.name)}${p.state ? ' — ' + esc(p.state) : ''}</option>`).join('');
  if (prev && [...$('invParty').options].some((o) => o.value === prev)) $('invParty').value = prev;
  recalcInvoice();
}

/* ---------------- invoice builder ---------------- */
function initInvoiceForm() {
  $('invDate').value = todayIST();
  fillInvoicePartySelect();
  if (!invRows.length) addInvRow(); else renderInvRows();
}
function addInvRow(data) {
  invRows.push(data || {});
  renderInvRows();
}
function renderInvRows() {
  const body = $('invItemsBody');
  body.innerHTML = invRows.map((r, i) => {
    const itemOpts = '<option value="">— Select Item —</option>' + items
      .map((it) => `<option value="${it.id}" ${r.item_id == it.id ? 'selected' : ''}>${esc(it.name)}</option>`).join('');
    return `<tr>
      <td><select onchange="pickItem(${i}, this.value)">${itemOpts}</select></td>
      <td><input value="${esc(r.hsn || '')}" onchange="setRow(${i}, 'hsn', this.value)"></td>
      <td><input type="number" step="0.01" min="0" value="${r.qty == null ? '' : r.qty}" onchange="setRow(${i}, 'qty', this.value)"></td>
      <td><input value="${esc(r.unit || '')}" onchange="setRow(${i}, 'unit', this.value)"></td>
      <td><input type="number" step="0.01" min="0" value="${r.rate == null ? '' : r.rate}" onchange="setRow(${i}, 'rate', this.value)"></td>
      <td><input type="number" step="0.01" min="0" value="${r.discount_pct == null ? 0 : r.discount_pct}" onchange="setRow(${i}, 'discount_pct', this.value)"></td>
      <td><select onchange="setRow(${i}, 'gst_rate', this.value)">${[0, 5, 12, 18, 28].map((g) => `<option ${Number(r.gst_rate) === g ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td class="num" id="amt-${i}">₹0.00</td>
      <td><button class="btn danger small" onclick="removeRow(${i})">X</button></td>
    </tr>`;
  }).join('');
  recalcInvoice();
}
function pickItem(i, itemId) {
  const it = items.find((x) => x.id == itemId);
  const r = invRows[i];
  if (it) {
    const isPurchase = $('invType').value === 'purchase';
    Object.assign(r, { item_id: it.id, hsn: it.hsn, unit: it.unit, gst_rate: it.gst_rate, rate: isPurchase ? it.purchase_price : it.sale_price });
  } else {
    Object.assign(r, { item_id: null, hsn: '', unit: '', rate: '' });
  }
  renderInvRows();
}
function setRow(i, k, v) { invRows[i][k] = v; recalcInvoice(); }
function removeRow(i) { invRows.splice(i, 1); renderInvRows(); }

function invoiceCalc() {
  const party = parties.find((p) => p.id == $('invParty').value);
  const cs = (settings.state || '').trim().toLowerCase();
  const ps = party ? ((party.state || '') + '').trim().toLowerCase() : '';
  const intra = !ps || !cs || ps === cs;
  let sub = 0, disc = 0, cg = 0, sg = 0, ig = 0;
  const lines = invRows.map((r) => {
    const qty = Number(r.qty) || 0;
    const rate = Number(r.rate) || 0;
    const d = Number(r.discount_pct) || 0;
    const g = Number(r.gst_rate) || 0;
    const it = items.find((x) => x.id == r.item_id);
    const name = r.name || (it ? it.name : '');
    const gross = round2(qty * rate);
    const taxable = round2(gross * (1 - d / 100));
    let c = 0, s = 0, ig2 = 0;
    if (g > 0) {
      if (intra) { c = round2(taxable * g / 200); s = round2(taxable * g / 200); }
      else { ig2 = round2(taxable * g / 100); }
    }
    sub += gross; disc += gross - taxable; cg += c; sg += s; ig += ig2;
    return { item_id: r.item_id || null, name, hsn: r.hsn || '', unit: r.unit || '', qty, rate, discount_pct: d, gst_rate: g, taxable, cgst: c, sgst: s, igst: ig2, total: round2(taxable + c + s + ig2) };
  });
  const beforeRound = sub - disc + cg + sg + ig;
  const grand = Math.round(beforeRound);
  return { lines, intra, subtotal: round2(sub), discount_total: round2(disc), taxable: round2(sub - disc), cgst: round2(cg), sgst: round2(sg), igst: round2(ig), round_off: round2(grand - beforeRound), total: grand };
}

function recalcInvoice() {
  const c = invoiceCalc();
  $('tSub').textContent = inr(c.subtotal);
  $('tDisc').textContent = '- ' + inr(c.discount_total);
  $('tTaxable').textContent = inr(c.taxable);
  $('tCgst').textContent = inr(c.cgst);
  $('tSgst').textContent = inr(c.sgst);
  $('tIgst').textContent = inr(c.igst);
  $('tCgstRow').style.display = c.intra ? 'flex' : 'none';
  $('tSgstRow').style.display = c.intra ? 'flex' : 'none';
  $('tIgstRow').style.display = c.intra ? 'none' : 'flex';
  $('tRound').textContent = (c.round_off < 0 ? '- ' : '+ ') + inr(Math.abs(c.round_off));
  $('tGrand').textContent = inr(c.total);
  c.lines.forEach((l, i) => { const el = $('amt-' + i); if (el) el.textContent = inr(l.total); });
}

async function saveInvoice(print) {
  const c = invoiceCalc();
  const lines = c.lines.filter((l) => l.name && Number(l.qty) > 0);
  if (!$('invParty').value) return showErr('invErr', 'Select a party');
  if (!lines.length) return showErr('invErr', 'Add at least one item with quantity');
  try {
    const inv = await api('/api/invoices', {
      method: 'POST',
      body: {
        type: $('invType').value,
        party_id: Number($('invParty').value),
        date: $('invDate').value || todayIST(),
        items: lines,
        notes: $('invNotes').value,
        paid_amount: Number($('invPaid').value) || 0
      }
    });
    showErr('invErr', '');
    invRows = [];
    addInvRow();
    $('invPaid').value = 0;
    $('invNotes').value = '';
    await loadCore();
    if (print) printInvoice(inv.id);
    else alert('Invoice ' + inv.number + ' saved. Total: ' + inr(inv.total));
  } catch (e) { showErr('invErr', e.message); }
}

function printInvoice(id) { window.open('/print/invoice/' + id, '_blank'); }

/* ---------------- invoice list ---------------- */
async function loadInvoiceList() {
  const q = new URLSearchParams();
  if ($('fltType').value) q.set('type', $('fltType').value);
  if ($('fltFrom').value) q.set('from', $('fltFrom').value);
  if ($('fltTo').value) q.set('to', $('fltTo').value);
  const rows = await api('/api/invoices?' + q.toString());
  $('invList').innerHTML = rows.length
    ? tableHTML(['Invoice No', 'Date', 'Party', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Balance', 'Actions'],
        rows.map((r) => [esc(r.number), r.date, esc(r.party_name), inr(r.subtotal - r.discount_total), inr(r.cgst), inr(r.sgst), inr(r.igst), inr(r.total), inr(r.total - r.paid_amount),
          `<div class="row-actions">${r.type === 'sale' ? `<button class="btn small" onclick="printInvoice(${r.id})">Print</button>` : ''}<button class="btn danger small" onclick="delInvoice(${r.id})">Delete</button></div>`]),
        [3, 4, 5, 6, 7, 8])
    : '<p class="muted">No invoices found.</p>';
}
async function delInvoice(id) {
  if (!confirm('Delete this invoice? Stock and party balance will be recalculated.')) return;
  await api('/api/invoices/' + id, { method: 'DELETE' });
  await loadCore();
  loadInvoiceList();
}

/* ---------------- parties ---------------- */
function renderParties() {
  $('partyList').innerHTML = parties.length
    ? tableHTML(['Name', 'Type', 'GSTIN', 'Phone', 'State', 'Balance', 'Actions'],
        parties.map((p) => [esc(p.name), p.type, esc(p.gstin), esc(p.phone), esc(p.state), inr(p.balance),
          `<div class="row-actions">
            <button class="btn small secondary" onclick="openLedger(${p.id})">Ledger</button>
            <button class="btn small secondary" onclick="editParty(${p.id})">Edit</button>
            <button class="btn danger small" onclick="delParty(${p.id})">Del</button>
          </div>`]), [5])
    : '<p class="muted">No parties yet. Click "+ New Party".</p>';
}
function editParty(id) {
  const p = parties.find((x) => x.id == id);
  if (!p) return;
  editingPartyId = id;
  $('partyModalTitle').textContent = 'Edit Party — ' + p.name;
  $('pName').value = p.name;
  $('pType').value = p.type;
  $('pGstin').value = p.gstin;
  $('pPhone').value = p.phone;
  $('pAddress').value = p.address;
  $('pCity').value = p.city;
  $('pState').value = p.state;
  $('pPin').value = p.pincode;
  $('pOpening').value = p.opening_balance;
  openModal('partyModal');
}
async function delParty(id) {
  if (!confirm('Delete this party?')) return;
  try {
    await api('/api/parties/' + id, { method: 'DELETE' });
    await loadCore();
    renderParties();
  } catch (e) { alert(e.message); }
}
async function openLedger(id) {
  const d = await api('/api/parties/' + id + '/ledger');
  $('ledgerTitle').textContent = 'Ledger — ' + d.party.name;
  $('ledgerBody').innerHTML = tableHTML(['Date', 'Particulars', 'Ref / Vch No', 'Debit', 'Credit', 'Balance'],
    d.ledger.map((e) => [e.date, esc(e.particulars), esc(e.ref), e.debit === '' ? '' : inr(e.debit), e.credit === '' ? '' : inr(e.credit), inr(e.balance)]), [3, 4, 5]) +
    `<p style="margin-top:10px"><b>Closing Balance: ${inr(d.closing)}${d.closing > 0 ? ' (Receivable)' : d.closing < 0 ? ' (Advance)' : ''}</b></p>`;
  openModal('ledgerModal');
}

/* ---------------- items ---------------- */
function renderItems() {
  $('itemList').innerHTML = items.length
    ? tableHTML(['Item Name', 'HSN', 'Unit', 'GST %', 'Sale Price', 'Purchase Price', 'Stock', 'Status', 'Actions'],
        items.map((r) => {
          const st = r.stock <= 0 ? 'out' : (r.reorder_level > 0 && r.stock <= r.reorder_level ? 'low' : 'ok');
          const stTxt = r.stock <= 0 ? 'Out' : (r.reorder_level > 0 && r.stock <= r.reorder_level ? 'Low' : 'OK');
          return [esc(r.name), esc(r.hsn), esc(r.unit), r.gst_rate + '%', inr(r.sale_price), inr(r.purchase_price), r.stock,
            `<span class="badge ${st}">${stTxt}</span>`,
            `<div class="row-actions"><button class="btn small secondary" onclick="editItem(${r.id})">Edit</button><button class="btn danger small" onclick="delItem(${r.id})">Del</button></div>`];
        }), [4, 5, 6])
    : '<p class="muted">No items yet. Click "+ New Item".</p>';
}
function editItem(id) {
  const r = items.find((x) => x.id == id);
  if (!r) return;
  editingItemId = id;
  $('itemModalTitle').textContent = 'Edit Item — ' + r.name;
  $('iName').value = r.name;
  $('iHsn').value = r.hsn;
  $('iUnit').value = r.unit;
  $('iGst').value = String(r.gst_rate);
  $('iSale').value = r.sale_price;
  $('iPurchase').value = r.purchase_price;
  $('iOpening').value = r.opening_stock;
  $('iReorder').value = r.reorder_level;
  openModal('itemModal');
}
async function delItem(id) {
  if (!confirm('Delete this item?')) return;
  try {
    await api('/api/items/' + id, { method: 'DELETE' });
    await loadCore();
    renderItems();
  } catch (e) { alert(e.message); }
}

/* ---------------- payments ---------------- */
async function savePayment() {
  if (!$('payParty').value) return alert('Select a party');
  if (!(Number($('payAmount').value) > 0)) return alert('Enter amount');
  try {
    await api('/api/payments', {
      method: 'POST',
      body: { party_id: Number($('payParty').value), date: $('payDate').value || todayIST(), amount: Number($('payAmount').value), mode: $('payMode').value, notes: $('payNotes').value }
    });
    $('payAmount').value = '';
    $('payNotes').value = '';
    await loadCore();
    loadPayments();
  } catch (e) { alert(e.message); }
}
async function loadPayments() {
  const rows = await api('/api/payments');
  $('payList').innerHTML = rows.length
    ? tableHTML(['Date', 'Party', 'Mode', 'Amount', 'Notes', ''],
        rows.map((r) => [r.date, esc(r.party_name), esc(r.mode), inr(r.amount), esc(r.notes || ''),
          `<button class="btn danger small" onclick="delPay(${r.id})">Delete</button>`]), [3])
    : '<p class="muted">No payments recorded.</p>';
}
async function delPay(id) {
  if (!confirm('Delete this payment entry?')) return;
  await api('/api/payments/' + id, { method: 'DELETE' });
  await loadCore();
  loadPayments();
}

/* ---------------- reports ---------------- */
async function loadReport(kind) {
  const from = $('repFrom').value || monthStartIST();
  const to = $('repTo').value || todayIST();
  if (kind === 'sales') {
    const d = await api(`/api/reports/sales?from=${from}&to=${to}`);
    $('reportOut').innerHTML = d.rows.length
      ? tableHTML(['Invoice No', 'Date', 'Party', 'Taxable', 'CGST', 'SGST', 'IGST', 'Round Off', 'Total'],
          d.rows.map((r) => [esc(r.number), r.date, esc(r.party_name), inr(r.subtotal - r.discount_total), inr(r.cgst), inr(r.sgst), inr(r.igst), inr(r.round_off), inr(r.total)]), [3, 4, 5, 6, 7, 8]) +
        `<div class="panel" style="margin-top:12px"><b>Summary:</b> ${d.summary.count} invoices — Taxable ${inr(d.summary.taxable)}, CGST ${inr(d.summary.cgst)}, SGST ${inr(d.summary.sgst)}, IGST ${inr(d.summary.igst)}, Total ${inr(d.summary.total)}</div>`
      : '<p class="muted">No sales in this period.</p>';
  } else if (kind === 'gst') {
    const rows = await api(`/api/reports/gst?from=${from}&to=${to}`);
    $('reportOut').innerHTML = rows.length
      ? tableHTML(['GST Rate %', 'Taxable Value', 'CGST', 'SGST', 'IGST'],
          rows.map((r) => [r.rate + '%', inr(r.taxable), inr(r.cgst), inr(r.sgst), inr(r.igst)]), [1, 2, 3, 4])
      : '<p class="muted">No data for this period.</p>';
  } else {
    const rows = await api('/api/reports/stock');
    $('reportOut').innerHTML = rows.length
      ? tableHTML(['Item', 'HSN', 'Unit', 'Opening', 'Purchased', 'Sold', 'Current Stock', 'Status', 'Stock Value'],
          rows.map((r) => [esc(r.name), esc(r.hsn), esc(r.unit), r.opening_stock, r.purchased, r.sold, r.stock,
            `<span class="badge ${r.status === 'OK' ? 'ok' : r.status === 'Low' ? 'low' : 'out'}">${r.status}</span>`, inr(r.value)]), [3, 4, 5, 6, 8])
      : '<p class="muted">No items yet.</p>';
  }
}

/* ---------------- settings ---------------- */
function fillSettings() {
  $('setName').value = settings.company_name || '';
  $('setGstin').value = settings.gstin || '';
  $('setPhone').value = settings.phone || '';
  $('setEmail').value = settings.email || '';
  $('setAddress').value = settings.address || '';
  $('setCity').value = settings.city || '';
  $('setState').value = settings.state || '';
  $('setPin').value = settings.pincode || '';
  $('setPrefix').value = settings.invoice_prefix || 'INV';
  $('setBank').value = settings.bank_name || '';
  $('setAc').value = settings.bank_account || '';
  $('setIfsc').value = settings.bank_ifsc || '';
  $('setUpi').value = settings.upi_id || '';
  $('setTerms').value = settings.terms || '';
  $('setUser').value = settings.admin_username || 'admin';
  $('setPass').value = '';
  $('setPass2').value = '';
}

/* ---------------- modals ---------------- */
function openModal(id) { $(id).classList.add('open'); }
function closeModal(id) { $(id).classList.remove('open'); }

/* ---------------- event wiring ---------------- */
document.querySelectorAll('nav.sidebar button').forEach((b) => (b.onclick = () => go(b.dataset.view)));
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
  currentReport = b.dataset.report;
  $('repDates').style.display = currentReport === 'stock' ? 'none' : 'flex';
  loadReport(currentReport);
}));
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => closeModal(b.dataset.close)));
document.querySelectorAll('.modal-backdrop').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('open'); }));

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showErr('loginErr', '');
  try {
    await api('/api/login', { method: 'POST', body: { username: $('loginUser').value, password: $('loginPass').value } });
    await init();
  } catch (err) { showErr('loginErr', err.message); }
});
$('logoutBtn').onclick = async () => { try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ } location.reload(); };

$('fltBtn').onclick = loadInvoiceList;
$('addRowBtn').onclick = () => addInvRow();
$('saveInvoiceBtn').onclick = () => saveInvoice(false);
$('saveInvoicePrintBtn').onclick = () => saveInvoice(true);
$('invType').onchange = fillInvoicePartySelect;
$('invParty').onchange = recalcInvoice;

$('newPartyBtn').onclick = () => {
  editingPartyId = null;
  $('partyModalTitle').textContent = 'New Party';
  ['pName', 'pGstin', 'pPhone', 'pAddress', 'pCity', 'pState', 'pPin'].forEach((i) => ($(i).value = ''));
  $('pType').value = 'customer';
  $('pOpening').value = 0;
  openModal('partyModal');
};
$('savePartyBtn').onclick = async () => {
  const body = {
    name: $('pName').value, type: $('pType').value, gstin: $('pGstin').value, phone: $('pPhone').value,
    address: $('pAddress').value, city: $('pCity').value, state: $('pState').value, pincode: $('pPin').value,
    opening_balance: Number($('pOpening').value) || 0
  };
  try {
    if (editingPartyId) await api('/api/parties/' + editingPartyId, { method: 'PUT', body });
    else await api('/api/parties', { method: 'POST', body });
    closeModal('partyModal');
    await loadCore();
    renderParties();
  } catch (e) { alert(e.message); }
};

$('newItemBtn').onclick = () => {
  editingItemId = null;
  $('itemModalTitle').textContent = 'New Item';
  $('iName').value = '';
  $('iHsn').value = '';
  $('iUnit').value = 'PCS';
  $('iGst').value = '18';
  $('iSale').value = 0;
  $('iPurchase').value = 0;
  $('iOpening').value = 0;
  $('iReorder').value = 0;
  openModal('itemModal');
};
$('saveItemBtn').onclick = async () => {
  const body = {
    name: $('iName').value, hsn: $('iHsn').value, unit: $('iUnit').value, gst_rate: Number($('iGst').value),
    sale_price: Number($('iSale').value) || 0, purchase_price: Number($('iPurchase').value) || 0,
    opening_stock: Number($('iOpening').value) || 0, reorder_level: Number($('iReorder').value) || 0
  };
  try {
    if (editingItemId) await api('/api/items/' + editingItemId, { method: 'PUT', body });
    else await api('/api/items', { method: 'POST', body });
    closeModal('itemModal');
    await loadCore();
    renderItems();
  } catch (e) { alert(e.message); }
};

$('savePayBtn').onclick = savePayment;
$('repBtn').onclick = () => loadReport(currentReport);

$('saveSettingsBtn').onclick = async () => {
  try {
    settings = await api('/api/settings', {
      method: 'PUT',
      body: {
        company_name: $('setName').value, gstin: $('setGstin').value, phone: $('setPhone').value, email: $('setEmail').value,
        address: $('setAddress').value, city: $('setCity').value, state: $('setState').value, pincode: $('setPin').value,
        invoice_prefix: $('setPrefix').value, bank_name: $('setBank').value, bank_account: $('setAc').value,
        bank_ifsc: $('setIfsc').value, upi_id: $('setUpi').value, terms: $('setTerms').value
      }
    });
    $('companyTag').textContent = settings.company_name ? '— ' + settings.company_name : '';
    alert('Settings saved.');
  } catch (e) { alert(e.message); }
};
$('saveLoginBtn').onclick = async () => {
  if ($('setPass').value && $('setPass').value !== $('setPass2').value) return alert('Passwords do not match');
  try {
    const body = { admin_username: $('setUser').value };
    if ($('setPass').value) body.new_password = $('setPass').value;
    settings = await api('/api/settings', { method: 'PUT', body });
    alert('Login updated. Use the new credentials from next login.');
  } catch (e) { alert(e.message); }
};
$('seedBtn').onclick = async () => {
  try {
    await api('/api/seed-sample', { method: 'POST' });
    await loadCore();
    alert('Sample data loaded.');
  } catch (e) { alert(e.message); }
};

/* defaults + boot */
$('repFrom').value = monthStartIST();
$('repTo').value = todayIST();
$('fltFrom').value = monthStartIST();
$('fltTo').value = todayIST();
$('payDate').value = todayIST();
init();
