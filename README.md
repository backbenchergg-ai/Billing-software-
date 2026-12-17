# BillAsBusy — Busy-style GST Billing & Accounting

A lightweight, **Busy-style billing and accounting web app** for small businesses (India GST ready).
Built with **Node.js + Express + SQLite**. No external database needed — deploy free on [Render](https://render.com).

## Features

- Dashboard — today's sale, monthly sale, receivables, stock value
- Sale & Purchase invoices with automatic GST (CGST/SGST for same-state, IGST for inter-state)
- Auto invoice numbering by financial year (e.g. `INV/25-26/0001`)
- Parties (customers/suppliers) with GSTIN, outstanding balance & ledger
- Items with HSN, GST rate, unit, prices, live stock tracking & reorder alerts
- Payment received entries against party balances
- Reports: Sales Register, GST rate-wise Summary, Stock Summary
- Printable A4 **GST Tax Invoice** with amount in words, bank details & terms
- Simple login (changeable), company/bank/invoice-prefix settings, sample data loader

## Default login

Username `admin` — Password `busy@123`
**Change it in Settings right after first login.**

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

## Deploy on Render (free)

1. Push this repo to your GitHub (or use this repo directly).
2. On [Render Dashboard](https://dashboard.render.com) → **New → Web Service** → connect your GitHub account → select this repo.
3. Render auto-detects `render.yaml` / Node settings:
   - Build command: `npm install`
   - Start command: `npm start`
4. Click **Create Web Service**. In ~2 minutes your billing app is live at `https://<your-service>.onrender.com`.

### বাংলায় Render ডেপ্লয় গাইড

1. [render.com](https://render.com) এ গিয়ে GitHub দিয়ে sign up / login করুন।
2. **New → Web Service** → এই GitHub repo টি select করুন।
3. **Create Web Service** click করুন — বাকি সব settings auto (repo-তে `render.yaml` আছে)।
4. ২ মিনিটে আপনার billing software লাইভ হয়ে যাবে: `https://<service-name>.onrender.com`
5. প্রথম login: `admin / busy@123` — Settings থেকে **সাথে সাথে password change করুন** এবং Company Details (নাম, ঠিকানা, GSTIN, **State**) দিন। State ঠিক দিলে CGST/SGST vs IGST অটো হিসাব হবে।

### Data persistence (important)

The Render **free plan has an ephemeral disk** — data resets when the service redeploys or restarts.
To keep data permanently:

- Upgrade to a paid plan, add a **Disk** mounted at `/data`
- Set environment variable `DATA_DIR=/data`

## Configuration (optional env vars)

| Var | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Server port (Render sets it automatically) |
| `DATA_DIR` | `./data` | Where the SQLite database is stored |
| `SESSION_SECRET` | random | Session signing secret (render.yaml generates one) |

## How GST is calculated

- If the party's **State** equals your company's **State** (both set in Settings/Party) → **CGST + SGST** (rate ÷ 2 each)
- If different → **IGST** (full rate)
- Invoice numbers auto-increment per financial year: `INV/25-26/0001` (sale), `PUR/25-26/0001` (purchase)

## Tech stack

Node.js, Express, better-sqlite3 (embedded SQLite), EJS, vanilla JavaScript frontend.
