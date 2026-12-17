/**
 * BillAsBusy — Busy-style GST billing & accounting
 * Node.js + Express + SQLite (better-sqlite3). Deploy-ready for Render.
 */
const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'billing.db'));
db.pragma('journal_mode = WAL');

/* ----------------------------- schema ----------------------------- */
db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company_name TEXT DEFAULT 'My Company',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  pincode TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  invoice_prefix TEXT DEFAULT 'INV',
  bank_name TEXT DEFAULT '',
  bank_account TEXT DEFAULT '',
  bank_ifsc TEXT DEFAULT '',
  upi_id TEXT DEFAULT '',
  terms TEXT DEFAULT '1. Goods once sold will not be taken back.
2. Interest @18% p.a. will be charged on overdue bills.',
  admin_username TEXT DEFAULT 'admin',
  admin_password_hash TEXT
);
CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'customer',
  gstin TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  pincode TEXT DEFAULT '',
  opening_balance REAL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  hsn TEXT DEFAULT '',
  unit TEXT DEFAULT 'PCS',
  gst_rate REAL DEFAULT 18,
  sale_price REAL DEFAULT 0,
  purchase_price REAL DEFAULT 0,
  opening_stock REAL DEFAULT 0,
  reorder_level REAL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT UNIQUE NOT NULL,
  type TEXT DEFAULT 'sale',
  party_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  subtotal REAL DEFAULT 0,
  discount_total REAL DEFAULT 0,
  cgst REAL DEFAULT 0,
  sgst REAL DEFAULT 0,
  igst REAL DEFAULT 0,
  round_off REAL DEFAULT 0,
  total REAL DEFAULT 0,
  paid_amount REAL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  item_id INTEGER,
  name TEXT NOT NULL,
  hsn TEXT DEFAULT '',
  unit TEXT DEFAULT 'PCS',
  qty REAL DEFAULT 0,
  rate REAL DEFAULT 0,
  discount_pct REAL DEFAULT 0,
  taxable REAL DEFAULT 0,
  gst_rate REAL DEFAULT 0,
  cgst REAL DEFAULT 0,
  sgst REAL DEFAULT 0,
  igst REAL DEFAULT 0,
  total REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  party_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  mode TEXT DEFAULT 'Cash',
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
`);

/* ----------------------------- helpers ----------------------------- */
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function getSettings() {
  const s = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  if (!s) throw new Error('Settings row missing');
  return s;
}

/* default settings row (admin / busy@123) */
if (!db.prepare('SELECT id FROM settings WHERE id = 1').get()) {
  db.prepare('INSERT INTO settings (id, admin_password_hash) VALUES (1, ?)').run(sha256('busy@123'));
}

/* today's date in IST (en-CA gives YYYY-MM-DD) */
function istToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

/* Indian financial year (Apr-Mar) e.g. "25-26" */
function fyOf(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return String(start).slice(2) + '-' + String(start + 1).slice(2);
}

/* auto voucher numbering: INV/25-26/0001 (sale) or PUR/25-26/0001 (purchase) */
function nextNumber(type, dateStr) {
  const s = getSettings();
  const prefix = type === 'purchase' ? 'PUR' : ((s.invoice_prefix || 'INV').trim() || 'INV');
  const fy = fyOf(dateStr);
  const rows = db.prepare('SELECT number FROM invoices WHERE number LIKE ?').all(prefix + '/' + fy + '/%');
  let max = 0;
  for (const r of rows) {
    const n = parseInt(String(r.number).split('/').pop(), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return prefix + '/' + fy + '/' + String(max + 1).padStart(4, '0');
}

/* amount in words — Indian numbering (Lakh / Crore) */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n) {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const o = ONES[n % 10];
  return o ? t + ' ' + o : t;
}
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  let s = '';
  if (h) s += ONES[h] + ' Hundred';
  if (r) s += (s ? ' ' : '') + twoDigits(r);
  return s;
}
function numToWords(n) {
  n = Math.floor(n);
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  const parts = [];
  if (crore) parts.push(numToWords(crore) + ' Crore');
  if (lakh) parts.push(twoDigits(lakh) + ' Lakh');
  if (thousand) parts.push(twoDigits(thousand) + ' Thousand');
  if (n) parts.push(threeDigits(n));
  return parts.join(' ');
}
function amountWords(x) {
  x = money(x);
  const rup = Math.floor(x);
  const pai = Math.round((x - rup) * 100);
  let s = numToWords(rup) + ' Rupees';
  if (pai > 0) s += ' and ' + twoDigits(pai) + ' Paise';
  return s + ' Only';
}

/* GST computation — same state => CGST+SGST, different state => IGST */
function isSameState(settings, partyState) {
  const cs = (settings.state || '').trim().toLowerCase();
  const ps = (partyState || '').trim().toLowerCase();
  return !ps || !cs || ps === cs;
}
function computeInvoice(rawItems, settings, party) {
  const intra = isSameState(settings, party.state);
  let subtotal = 0, discount_total = 0, cgst = 0, sgst = 0, igst = 0;
  const lines = rawItems.map((it) => {
    const qty = Number(it.qty) || 0;
    const rate = Number(it.rate) || 0;
    const disc = Math.min(Math.max(Number(it.discount_pct) || 0, 0), 100);
    const gross = money(qty * rate);
    const taxable = money(gross * (1 - disc / 100));
    const gstRate = Number(it.gst_rate) || 0;
    let c = 0, s = 0, i = 0;
    if (gstRate > 0) {
      if (intra) { c = money(taxable * gstRate / 200); s = money(taxable * gstRate / 200); }
      else { i = money(taxable * gstRate / 100); }
    }
    const total = money(taxable + c + s + i);
    subtotal += gross;
    discount_total += money(gross - taxable);
    cgst += c; sgst += s; igst += i;
    return {
      item_id: it.item_id || null,
      name: String(it.name), hsn: String(it.hsn || ''), unit: String(it.unit || 'PCS'),
      qty, rate, discount_pct: disc, taxable, gst_rate: gstRate, cgst: c, sgst: s, igst: i, total
    };
  });
  const beforeRound = subtotal - discount_total + cgst + sgst + igst;
  const grand = Math.round(beforeRound);
  return {
    lines,
    subtotal: money(subtotal),
    discount_total: money(discount_total),
    cgst: money(cgst), sgst: money(sgst), igst: money(igst),
    round_off: money(grand - beforeRound),
    total: grand
  };
}

function getInvoice(id) {
  const inv = db.prepare(`SELECT i.*,
      p.name AS party_name, p.gstin AS party_gstin, p.phone AS party_phone,
      p.address AS party_address, p.city AS party_city, p.state AS party_state, p.pincode AS party_pincode
    FROM invoices i JOIN parties p ON p.id = i.party_id WHERE i.id = ?`).get(id);
  if (!inv) return null;
  inv.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(id);
  return inv;
}

/* ----------------------------- app setup ----------------------------- */
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '2mb' }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'billasbusy-dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 7 * 24 * 3600 * 1000 }
}));

app.get('/healthz', (req, res) => res.json({ ok: true }));

/* ----------------------------- auth ----------------------------- */
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const s = getSettings();
  if (username === s.admin_username && sha256(password || '') === (s.admin_password_hash || '')) {
    req.session.user = username;
    return res.json({ ok: true, user: username });
  }
  res.status(401).json({ error: 'Invalid username or password' });
});

const requireAuth = (req, res, next) => {
  if (req.session && req.session.user) return next();
  res.status(401).json({ error: 'Not logged in' });
};
app.use('/api', requireAuth);

app.post('/api/logout', (req, res) => { req.session.destroy(() => res.json({ ok: true })); });
app.get('/api/me', (req, res) => res.json({ user: req.session.user }));

/* ----------------------------- settings ----------------------------- */
app.get('/api/settings', (req, res) => {
  const s = getSettings();
  delete s.admin_password_hash;
  res.json(s);
});
app.put('/api/settings', (req, res) => {
  const b = req.body || {};
  const allowed = ['company_name', 'address', 'city', 'state', 'pincode', 'gstin', 'phone', 'email',
    'invoice_prefix', 'bank_name', 'bank_account', 'bank_ifsc', 'upi_id', 'terms', 'admin_username'];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (k in b) { sets.push(k + ' = ?'); vals.push(String(b[k] == null ? '' : b[k])); }
  }
  if (b.new_password) {
    if (String(b.new_password).length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' });
    sets.push('admin_password_hash = ?');
    vals.push(sha256(b.new_password));
  }
  if (sets.length) {
    vals.push(1);
    db.prepare('UPDATE settings SET ' + sets.join(', ') + ' WHERE id = ?').run(...vals);
  }
  const out = getSettings();
  delete out.admin_password_hash;
  res.json(out);
});

/* ----------------------------- parties ----------------------------- */
const partyWithBalance = `
  SELECT p.*,
    COALESCE((SELECT SUM(total) FROM invoices i WHERE i.party_id = p.id AND i.type = 'sale'), 0) AS billed,
    COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.party_id = p.id), 0) AS received
  FROM parties p`;

app.get('/api/parties', (req, res) => {
  const rows = db.prepare(partyWithBalance + ' ORDER BY p.name COLLATE NOCASE').all();
  rows.forEach((r) => { r.balance = money(r.opening_balance + r.billed - r.received); });
  res.json(rows);
});
app.post('/api/parties', (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Party name is required' });
  const info = db.prepare(`INSERT INTO parties (name, type, gstin, phone, address, city, state, pincode, opening_balance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(String(b.name).trim(), b.type || 'customer', b.gstin || '', b.phone || '', b.address || '',
      b.city || '', b.state || '', b.pincode || '', money(b.opening_balance));
  res.json(db.prepare('SELECT * FROM parties WHERE id = ?').get(info.lastInsertRowid));
});
app.put('/api/parties/:id', (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Party name is required' });
  const info = db.prepare(`UPDATE parties SET name = ?, type = ?, gstin = ?, phone = ?, address = ?,
    city = ?, state = ?, pincode = ?, opening_balance = ? WHERE id = ?`)
    .run(String(b.name).trim(), b.type || 'customer', b.gstin || '', b.phone || '', b.address || '',
      b.city || '', b.state || '', b.pincode || '', money(b.opening_balance), req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Party not found' });
  res.json(db.prepare('SELECT * FROM parties WHERE id = ?').get(req.params.id));
});
app.delete('/api/parties/:id', (req, res) => {
  const inv = db.prepare('SELECT COUNT(*) c FROM invoices WHERE party_id = ?').get(req.params.id).c;
  const pay = db.prepare('SELECT COUNT(*) c FROM payments WHERE party_id = ?').get(req.params.id).c;
  if (inv || pay) return res.status(400).json({ error: 'Cannot delete: this party has invoices or payments. Delete them first.' });
  const info = db.prepare('DELETE FROM parties WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Party not found' });
  res.json({ ok: true });
});
/* party ledger — sale invoices (debit) and payments received (credit) */
app.get('/api/parties/:id/ledger', (req, res) => {
  const party = db.prepare('SELECT * FROM parties WHERE id = ?').get(req.params.id);
  if (!party) return res.status(404).json({ error: 'Party not found' });
  const invoices = db.prepare(`SELECT number, date, total FROM invoices WHERE party_id = ? AND type = 'sale' ORDER BY date, id`).all(party.id);
  const pays = db.prepare('SELECT date, amount, mode FROM payments WHERE party_id = ? ORDER BY date, id').all(party.id);
  const entries = [
    ...invoices.map((i) => ({ date: i.date, particulars: 'Sale Invoice', ref: i.number, debit: money(i.total), credit: 0 })),
    ...pays.map((p) => ({ date: p.date, particulars: 'Payment Received' + (p.mode ? ' (' + p.mode + ')' : ''), ref: '', debit: 0, credit: money(p.amount) }))
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let bal = money(party.opening_balance);
  const ledger = [{ date: '', particulars: 'Opening Balance', ref: '', debit: '', credit: '', balance: bal }];
  for (const e of entries) { bal = money(bal + e.debit - e.credit); ledger.push(Object.assign({}, e, { balance: bal })); }
  res.json({ party, ledger, closing: bal });
});

/* ----------------------------- items ----------------------------- */
const itemWithStock = `
  SELECT i.*,
    COALESCE((SELECT SUM(ii.qty) FROM invoice_items ii JOIN invoices inv ON inv.id = ii.invoice_id WHERE ii.item_id = i.id AND inv.type = 'sale'), 0) AS sold,
    COALESCE((SELECT SUM(ii.qty) FROM invoice_items ii JOIN invoices inv ON inv.id = ii.invoice_id WHERE ii.item_id = i.id AND inv.type = 'purchase'), 0) AS purchased
  FROM items i`;

app.get('/api/items', (req, res) => {
  const rows = db.prepare(itemWithStock + ' ORDER BY i.name COLLATE NOCASE').all();
  rows.forEach((r) => { r.stock = money(r.opening_stock + r.purchased - r.sold); });
  res.json(rows);
});
function itemBody(b) {
  return [String(b.name).trim(), b.hsn || '', b.unit || 'PCS', Number(b.gst_rate) || 0,
    money(b.sale_price), money(b.purchase_price), money(b.opening_stock), money(b.reorder_level)];
}
app.post('/api/items', (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Item name is required' });
  const info = db.prepare(`INSERT INTO items (name, hsn, unit, gst_rate, sale_price, purchase_price, opening_stock, reorder_level)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(...itemBody(b));
  res.json(db.prepare('SELECT * FROM items WHERE id = ?').get(info.lastInsertRowid));
});
app.put('/api/items/:id', (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Item name is required' });
  const info = db.prepare(`UPDATE items SET name = ?, hsn = ?, unit = ?, gst_rate = ?, sale_price = ?,
    purchase_price = ?, opening_stock = ?, reorder_level = ? WHERE id = ?`).run(...itemBody(b), req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Item not found' });
  res.json(db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id));
});
app.delete('/api/items/:id', (req, res) => {
  const used = db.prepare('SELECT COUNT(*) c FROM invoice_items WHERE item_id = ?').get(req.params.id).c;
  if (used) return res.status(400).json({ error: 'Cannot delete: item is used in invoices' });
  const info = db.prepare('DELETE FROM items WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Item not found' });
  res.json({ ok: true });
});

/* ----------------------------- invoices ----------------------------- */
app.get('/api/invoices', (req, res) => {
  const { type, from, to, party_id } = req.query;
  let sql = `SELECT i.*, p.name AS party_name FROM invoices i JOIN parties p ON p.id = i.party_id WHERE 1 = 1`;
  const vals = [];
  if (type) { sql += ' AND i.type = ?'; vals.push(type); }
  if (from) { sql += ' AND i.date >= ?'; vals.push(from); }
  if (to) { sql += ' AND i.date <= ?'; vals.push(to); }
  if (party_id) { sql += ' AND i.party_id = ?'; vals.push(party_id); }
  sql += ' ORDER BY i.date DESC, i.id DESC LIMIT 500';
  res.json(db.prepare(sql).all(...vals));
});

app.post('/api/invoices', (req, res) => {
  const b = req.body || {};
  const type = b.type === 'purchase' ? 'purchase' : 'sale';
  const party = db.prepare('SELECT * FROM parties WHERE id = ?').get(b.party_id);
  if (!party) return res.status(400).json({ error: 'Select a valid party' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : istToday();
  if (!Array.isArray(b.items) || !b.items.length) return res.status(400).json({ error: 'Add at least one item' });
  for (const it of b.items) {
    if (!it.name || !(Number(it.qty) > 0)) return res.status(400).json({ error: 'Each item needs a name and quantity > 0' });
  }
  const settings = getSettings();
  const calc = computeInvoice(b.items, settings, party);
  const paid = Math.max(0, money(b.paid_amount));
  const number = nextNumber(type, date);
  const insert = db.transaction(() => {
    const info = db.prepare(`INSERT INTO invoices
      (number, type, party_id, date, subtotal, discount_total, cgst, sgst, igst, round_off, total, paid_amount, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(number, type, party.id, date, calc.subtotal, calc.discount_total, calc.cgst, calc.sgst, calc.igst,
        calc.round_off, calc.total, paid, String(b.notes || ''));
    const invId = info.lastInsertRowid;
    const insItem = db.prepare(`INSERT INTO invoice_items
      (invoice_id, item_id, name, hsn, unit, qty, rate, discount_pct, taxable, gst_rate, cgst, sgst, igst, total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const l of calc.lines) {
      insItem.run(invId, l.item_id, l.name, l.hsn, l.unit, l.qty, l.rate, l.discount_pct, l.taxable,
        l.gst_rate, l.cgst, l.sgst, l.igst, l.total);
    }
    return invId;
  });
  const id = insert();
  res.json(getInvoice(id));
});

app.get('/api/invoices/:id', (req, res) => {
  const inv = getInvoice(req.params.id);
  if (!inv) return res.status(404).json({ error: 'Invoice not found' });
  res.json(inv);
});
app.delete('/api/invoices/:id', (req, res) => {
  db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(req.params.id);
  const info = db.prepare('DELETE FROM invoices WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Invoice not found' });
  res.json({ ok: true });
});

/* ----------------------------- payments ----------------------------- */
app.get('/api/payments', (req, res) => {
  let sql = 'SELECT pay.*, p.name AS party_name FROM payments pay JOIN parties p ON p.id = pay.party_id';
  const vals = [];
  if (req.query.party_id) { sql += ' WHERE pay.party_id = ?'; vals.push(req.query.party_id); }
  sql += ' ORDER BY pay.date DESC, pay.id DESC LIMIT 300';
  res.json(db.prepare(sql).all(...vals));
});
app.post('/api/payments', (req, res) => {
  const b = req.body || {};
  const party = db.prepare('SELECT id FROM parties WHERE id = ?').get(b.party_id);
  if (!party) return res.status(400).json({ error: 'Select a valid party' });
  if (!(Number(b.amount) > 0)) return res.status(400).json({ error: 'Amount must be greater than 0' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : istToday();
  const info = db.prepare('INSERT INTO payments (party_id, date, amount, mode, notes) VALUES (?, ?, ?, ?, ?)')
    .run(party.id, date, money(b.amount), String(b.mode || 'Cash'), String(b.notes || ''));
  res.json(db.prepare('SELECT * FROM payments WHERE id = ?').get(info.lastInsertRowid));
});
app.delete('/api/payments/:id', (req, res) => {
  const info = db.prepare('DELETE FROM payments WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Payment not found' });
  res.json({ ok: true });
});

/* ----------------------------- reports ----------------------------- */
app.get('/api/reports/sales', (req, res) => {
  const from = req.query.from || '1900-01-01';
  const to = req.query.to || '2999-12-31';
  const rows = db.prepare(`SELECT i.*, p.name AS party_name FROM invoices i JOIN parties p ON p.id = i.party_id
    WHERE i.type = 'sale' AND i.date >= ? AND i.date <= ? ORDER BY i.date, i.id`).all(from, to);
  const summary = rows.reduce((a, r) => ({
    count: a.count + 1,
    taxable: a.taxable + r.subtotal - r.discount_total,
    cgst: a.cgst + r.cgst, sgst: a.sgst + r.sgst, igst: a.igst + r.igst,
    total: a.total + r.total
  }), { count: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });
  ['taxable', 'cgst', 'sgst', 'igst', 'total'].forEach((k) => { summary[k] = money(summary[k]); });
  res.json({ rows, summary });
});
app.get('/api/reports/gst', (req, res) => {
  const from = req.query.from || '1900-01-01';
  const to = req.query.to || '2999-12-31';
  const rows = db.prepare(`SELECT ii.gst_rate AS rate, SUM(ii.taxable) AS taxable, SUM(ii.cgst) AS cgst,
    SUM(ii.sgst) AS sgst, SUM(ii.igst) AS igst
    FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
    WHERE i.type = 'sale' AND i.date >= ? AND i.date <= ?
    GROUP BY ii.gst_rate ORDER BY ii.gst_rate`).all(from, to);
  rows.forEach((r) => {
    r.rate = Number(r.rate);
    r.taxable = money(r.taxable); r.cgst = money(r.cgst); r.sgst = money(r.sgst); r.igst = money(r.igst);
  });
  res.json(rows);
});
app.get('/api/reports/stock', (req, res) => {
  const rows = db.prepare(itemWithStock + ' ORDER BY i.name COLLATE NOCASE').all();
  const out = rows.map((r) => {
    const stock = money(r.opening_stock + r.purchased - r.sold);
    const cost = r.purchase_price > 0 ? r.purchase_price : r.sale_price;
    return Object.assign({}, r, {
      stock,
      value: money(stock * cost),
      status: stock <= 0 ? 'Out of Stock' : (r.reorder_level > 0 && stock <= r.reorder_level ? 'Low' : 'OK')
    });
  });
  res.json(out);
});

/* ----------------------------- dashboard ----------------------------- */
app.get('/api/dashboard', (req, res) => {
  const today = istToday();
  const month = today.slice(0, 7);
  const todaySale = db.prepare(`SELECT COALESCE(SUM(total), 0) v FROM invoices WHERE type = 'sale' AND date = ?`).get(today).v;
  const monthSale = db.prepare(`SELECT COALESCE(SUM(total), 0) v FROM invoices WHERE type = 'sale' AND date LIKE ?`).get(month + '%').v;
  const parties = db.prepare(partyWithBalance).all();
  const receivable = money(parties.reduce((a, p) => a + Math.max(0, p.opening_balance + p.billed - p.received), 0));
  const items = db.prepare(itemWithStock).all().map((r) => Object.assign({}, r, { stock: money(r.opening_stock + r.purchased - r.sold) }));
  const stockValue = money(items.reduce((a, r) => a + r.stock * (r.purchase_price > 0 ? r.purchase_price : r.sale_price), 0));
  const lowStock = items
    .filter((r) => r.stock <= 0 || (r.reorder_level > 0 && r.stock <= r.reorder_level))
    .slice(0, 8);
  const recent = db.prepare(`SELECT i.id, i.number, i.date, i.total, i.type, p.name AS party_name
    FROM invoices i JOIN parties p ON p.id = i.party_id ORDER BY i.id DESC LIMIT 8`).all();
  res.json({
    today: { sale: money(todaySale) },
    month: { sale: money(monthSale) },
    receivable, stockValue, lowStock, recent,
    counts: { parties: parties.length, items: items.length }
  });
});

/* ----------------------------- sample data ----------------------------- */
app.post('/api/seed-sample', (req, res) => {
  const c = db.prepare('SELECT COUNT(*) c FROM items').get().c + db.prepare('SELECT COUNT(*) c FROM parties').get().c;
  if (c > 0) return res.status(400).json({ error: 'Sample data can only be loaded when Parties and Items are empty' });
  const insP = db.prepare('INSERT INTO parties (name, type, gstin, phone, address, city, state, pincode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insP.run('Sharma Traders (Sample)', 'customer', '19ABCDE1234F1Z5', '9830011223', '12 MG Road', 'Kolkata', 'West Bengal', '700001');
  insP.run('Verma Enterprises (Sample)', 'customer', '07AACCV1234K1Z2', '9811044556', '45 Karol Bagh', 'New Delhi', 'Delhi', '110005');
  insP.run('Global Suppliers (Sample)', 'supplier', '27AABCG5678M1Z9', '9820077889', 'Plot 8 MIDC', 'Pune', 'Maharashtra', '411019');
  const insI = db.prepare('INSERT INTO items (name, hsn, unit, gst_rate, sale_price, purchase_price, opening_stock, reorder_level) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insI.run('LED Bulb 9W (Sample)', '85395000', 'PCS', 12, 120, 90, 50, 10);
  insI.run('Cement OPC 53 Grade (Sample)', '25232930', 'BAG', 28, 380, 350, 100, 20);
  insI.run('TMT Steel Bar 12mm (Sample)', '72142000', 'KG', 18, 65, 58, 500, 100);
  res.json({ ok: true });
});

/* ----------------------------- printable invoice ----------------------------- */
const pageAuth = (req, res, next) => {
  if (req.session && req.session.user) return next();
  res.status(401).send('Please login from the app first, then open the print page.');
};
app.get('/print/invoice/:id', pageAuth, (req, res) => {
  const inv = getInvoice(req.params.id);
  if (!inv) return res.status(404).send('Invoice not found');
  const settings = getSettings();
  const intra = isSameState(settings, inv.party_state);
  const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  res.render('print-invoice', { inv, settings, intra, words: amountWords(inv.total), fmt });
});

/* ----------------------------- 404 + errors ----------------------------- */
app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

app.listen(PORT, '0.0.0.0', () => console.log('BillAsBusy running on http://0.0.0.0:' + PORT));
