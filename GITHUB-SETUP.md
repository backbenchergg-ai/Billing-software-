# GitHub Setup & Push Guide (bill-as-busy)

The full code is already pushed to GitHub — repo **`Billing-software-`** (branch `main`).
The sections below remain useful if you ever want to mirror this code into another repo
from your own local clone.

Tip: GitHub repo names cannot contain spaces — "bill as busy" therefore lives as the
repo name `Billing-software-` (you can rename it any time in repo **Settings**).

---

## Option A — Via GitHub website (easiest, no token needed)

1. Create the repo: [github.com/new](https://github.com/new)
   - Repository name: `bill-as-busy`
   - Description: `Busy-style GST billing & accounting software — deployable on Render`
   - Keep it **Private** or **Public** as you prefer
   - Do **NOT** tick "Add a README" / ".gitignore" / "license" (repo must start empty)
2. Then run these 2 commands from inside the `bill-as-busy` folder:

```bash
git remote add origin https://github.com/<YOUR-USERNAME>/bill-as-busy.git
git push -u origin main
```

(Git will ask your GitHub username + a Personal Access Token — GitHub no longer accepts
account passwords for pushes. Create a token at [github.com/settings/tokens](https://github.com/settings/tokens)
→ "Generate new token (classic)" → tick the **repo** scope.)

---

## Option B — Fully from the command line (if you have `gh` CLI installed)

```bash
gh auth login
gh repo create bill-as-busy --private --source=. --remote=origin --push
```

---

## After pushing → Deploy on Render (free)

1. Go to [dashboard.render.com](https://dashboard.render.com) → **New → Web Service**
2. Connect your GitHub account → select the **bill-as-busy** repo
3. Render auto-reads `render.yaml`:
   - Runtime: Node · Build: `npm install` · Start: `npm start`
   - `SESSION_SECRET` auto-generated
4. Click **Create Web Service** → live in ~2 minutes at `https://bill-as-busy.onrender.com`
5. First login: `admin / busy@123` → **change the password and fill Company Details
   (name, address, GSTIN, State) in Settings immediately.** The State decides
   CGST+SGST vs IGST automatically.

### বাংলায় সংক্ষেপ

1. [github.com/new](https://github.com/new) এ গিয়ে খালি repo তৈরি করুন — নাম **`bill-as-busy`** (README/.gitignore কিছুই add করবেন না)।
2. `bill-as-busy` ফোল্ডারে গিয়ে চালান:
   ```bash
   git remote add origin https://github.com/<আপনার-ইউজারনেম>/bill-as-busy.git
   git push -u origin main
   ```
   Push এর সময় password এর জায়গায় GitHub **Personal Access Token** লাগবে (Settings → Developer settings → Tokens → `repo` scope)।
3. [dashboard.render.com](https://dashboard.render.com) → **New → Web Service** → GitHub connect → এই repo select → **Create Web Service** — ব্যস, লাইভ!

---

## What's inside the repo (10 files)

| File | Purpose |
| --- | --- |
| `server.js` | Express API + SQLite schema + GST engine + auth |
| `public/` | SPA frontend (dashboard, invoices, parties, items, payments, reports, settings) |
| `views/print-invoice.ejs` | Printable A4 GST Tax Invoice |
| `render.yaml` | Render blueprint (auto build/start config) |
| `package.json` | Dependencies (express, better-sqlite3, ejs, express-session) |
| `README.md` | Feature list + deploy guide |

## Verified before delivery

End-to-end tested locally: login ✓, settings ✓, party/item CRUD ✓, intra-state invoice
(CGST 15 + SGST 15 = ₹630 on ₹600 @ 5%) ✓, inter-state invoice (IGST 15 = ₹315) ✓,
purchase invoice (₹693, PUR numbering) ✓, stock 10 − 3 sold + 3 purchased = 10 ✓,
GST rate-wise report ✓, sales report with summary ✓, dashboard totals ✓,
print page (TAX INVOICE, HSN, GSTIN, amount-in-words "Six Hundred Thirty") ✓.
