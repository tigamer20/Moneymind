# MoneyMind

MoneyMind is a personal budget app that you host yourself, for free. It tracks:

- your **accounts** (chequing, cash), **credit cards** and **savings**, with live balances and net worth
- **transactions**, where a credit card payment counts as a transfer, not an expense
- **monthly budgets** per category
- a **buy timer**: a cooling-off wait before buying something you want, plus how much you saved by skipping
- the **hours of work** each purchase costs you

It runs on [Render](https://render.com) (free web hosting) with a [Neon](https://neon.tech) database (free PostgreSQL). Only you can get in: the app is protected by a password that you choose.

![Dashboard](docs/dashboard.jpg)

<p align="center"><img src="docs/phone.jpg" alt="MoneyMind on a phone" width="300"></p>

---

## Contents

1. [What you need](#1-what-you-need)
2. [Run it on your computer](#2-run-it-on-your-computer)
3. [Create the free database (Neon)](#3-create-the-free-database-neon)
4. [Put the code on GitHub](#4-put-the-code-on-github)
5. [Put the app online (Render Blueprint)](#5-put-the-app-online-render-blueprint)
6. [First login and setup](#6-first-login-and-setup)
7. [Feature guide](#7-feature-guide)
8. [Backups](#8-backups)
9. [Updating the app](#9-updating-the-app)
10. [Free plan: sleeping and cold starts](#10-free-plan-sleeping-and-cold-starts)
11. [Troubleshooting](#11-troubleshooting)
12. [For the curious: how it works](#12-for-the-curious-how-it-works)

---

## 1. What you need

| Tool | Why | Where |
|---|---|---|
| **Node.js 24** or newer | runs the app | <https://nodejs.org> (download the "LTS" version) |
| **Git** | sends your code to GitHub | <https://git-scm.com/downloads> |
| A **GitHub** account | stores your code; Render deploys from it | <https://github.com> |
| A **Neon** account | free online database | <https://neon.tech> |
| A **Render** account | free online hosting | <https://render.com> (sign up with GitHub: it is simpler) |

Everything is free. You do not need a credit card for Neon or for Render's free plan.

To check that Node.js is installed, open a terminal (on Windows: *PowerShell*; on Mac: *Terminal*) and type:

```bash
node --version
```

You should see `v24.` followed by more numbers, or a higher version.

---

## 2. Run it on your computer

Trying the app on your own computer first takes two minutes. Nothing is online yet.

1. **Get the code.** If it is already on your computer, skip this step. Otherwise:

   ```bash
   git clone https://github.com/YOUR-GITHUB-NAME/Moneymind.git
   ```

2. **Go into the folder:**

   ```bash
   cd Moneymind
   ```

3. **Install the one dependency** (`pg`, the PostgreSQL driver):

   ```bash
   npm install
   ```

4. **Start the app:**

   ```bash
   npm run dev
   ```

5. Open **<http://localhost:3000>** in your browser.

What happens locally:

- Your data goes in a file on your computer, `data/moneymind.db` (a SQLite database). Git ignores it, so it is never uploaded.
- There is **no password** locally, and the app only accepts connections from your own computer. The terminal prints a warning about this; that is expected. The header shows a "Local mode" badge.
- `npm run dev` restarts the server whenever you edit a file. Press `Ctrl + C` in the terminal to stop it.
- You may see `ExperimentalWarning: SQLite is an experimental feature`. It is harmless.

**Optional settings.** To try the login screen locally, copy `.env.example` to a new file named `.env` and fill in `APP_PASSWORD`. `npm run dev` reads `.env` automatically. Never commit `.env`: Git already ignores it.

**Run the tests:**

```bash
npm test
```

---

## 3. Create the free database (Neon)

Why Neon? Render's free plan erases its disk every time the app restarts, so a database file would lose your data. Render's own free PostgreSQL is deleted after 30 days. Neon's free PostgreSQL has no time limit.

1. Go to <https://neon.tech> and sign up (signing in with GitHub works).
2. Create a **project**:
   - **Name:** `moneymind`
   - **Postgres version:** the default
   - **Region:** **AWS US East 2 (Ohio)**. The Render service in `render.yaml` runs in Ohio too, and keeping them close makes the app faster.
3. On the project dashboard, click **Connect** (or open **Connection details**).
4. Copy the **connection string**. It looks like this:

   ```
   postgresql://neondb_owner:AbC123xyz@ep-cool-name-123456.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```

   Neon may offer a "pooled" connection (the host contains `-pooler`). Both versions work.
5. Keep it somewhere safe for a few minutes, such as a password manager, because you will paste it into Render in step 5.

> 🔒 The connection string contains your database password. Never put it in a file in the repository, in an email or in a chat.

MoneyMind creates its tables by itself on first start. You do not have to run any SQL.

---

## 4. Put the code on GitHub

Render deploys straight from a GitHub repository. Every time you push to the `main` branch, Render updates the app.

**If the code is already on GitHub** (for example in your `Moneymind` repository), you are done with this step.

**Otherwise:**

1. On GitHub, click **New repository**. Name it `Moneymind` and choose **Private**: it is your personal app. Do *not* add a README, `.gitignore` or license, because the project already has them. Click **Create repository**.
2. In the terminal, in the project folder, run these commands one after the other. Replace `YOUR-GITHUB-NAME` with your GitHub username.

   ```bash
   git init
   ```

   ```bash
   git add .
   ```

   ```bash
   git commit -m "MoneyMind"
   ```

   ```bash
   git branch -M main
   ```

   ```bash
   git remote add origin https://github.com/YOUR-GITHUB-NAME/Moneymind.git
   ```

   ```bash
   git push -u origin main
   ```

   (Skip `git init` and `git remote add` if the folder is already a Git repository connected to GitHub.)

3. Refresh the GitHub page. You should see `server.js`, `render.yaml`, `public/` and the other files.

> The repository contains **no secrets**. Your password and database address live only in Render's settings.

---

## 5. Put the app online (Render Blueprint)

A *Blueprint* is the `render.yaml` file in this project. It tells Render exactly how to build and run the app, so most of the setup is automatic.

1. Go to <https://dashboard.render.com>, then **New +** → **Blueprint**.
2. Connect your GitHub account if asked. Give Render access to the **Moneymind** repository: choosing "Only select repositories" is fine.
3. Select the **Moneymind** repository. Render reads `render.yaml` and shows one service: **moneymind** (a free Node web service).
4. Render asks for two values (the ones marked `sync: false` in the Blueprint):

   | Variable | What to enter |
   |---|---|
   | `DATABASE_URL` | The Neon connection string from step 3 |
   | `APP_PASSWORD` | The password you will use to log in. **Choose a strong one**: at least 12 characters, or 4 random words such as `maple-orbit-canoe-violet`. Anyone with this password can see your finances. |

   You do not need to touch the others:
   - `SESSION_SECRET` is generated automatically (a long random value that signs your login cookie).
   - `NODE_ENV=production` and `NODE_VERSION=24` are already set.
5. Click **Apply** (or **Deploy Blueprint**). Render installs everything (`npm ci`) and starts the app (`npm start`). The first deploy takes a few minutes. Watch the **Logs** tab: when you see `MoneyMind is running on ...` and the deploy shows **Live**, it is ready.
6. Your app's address is at the top of the service page, something like `https://moneymind-xxxx.onrender.com`. Bookmark it.

**To change a variable later:** Render → your **moneymind** service → **Environment** → edit → **Save changes**. Render redeploys automatically.

**On your phone:** open the address in your browser and choose **Add to Home Screen**. MoneyMind then opens like an app.

---

## 6. First login and setup

1. Open your Render address. You see the MoneyMind login screen.
2. Enter your `APP_PASSWORD`. You stay logged in for **30 days** on that device.
3. Go to **Settings** and fill in:
   - **Hourly wage (after tax)**: what you really take home per hour. If you are paid a salary, divide your monthly take-home pay by the hours you work in a month (about 4.33 × your weekly hours).
   - **Hours worked per week**: 37.5 or 40, for example.
   - **Monthly income**: optional. If you leave it empty, MoneyMind estimates it from your wage.
   - **Buy timer default**: 48 hours to start with.
   - **Currency**: CAD by default.
4. Go to **Accounts** → **Add account** and add each account with **what it holds today**:
   - your chequing account (type *Chequing*)
   - your credit card (type *Credit card*): enter the **amount you owe** today, the **credit limit**, the **interest rate (APR)** and the **payment due day**
   - your savings account (type *Savings*): add a **goal** and a **date** if you are saving for something
   - cash in your wallet, if you track it (type *Cash*)
5. From now on, add your transactions as they happen. The home screen's quick buttons make it quick.

> **If you tried the app locally first** and want to keep that data: on your computer go to **Settings → Download backup**, then online go to **Settings → Restore a backup** and pick the file.

---

## 7. Feature guide

### Home (dashboard)

- **Net worth** (top): everything you own minus everything you owe. **Assets** are accounts with money in them; **Debts** are mostly credit card balances; **Cash** is your chequing and cash accounts together.
- **Quick actions**: *Expense*, *Income*, *Transfer*, *Pay a card* and *Buy timer* each open the right form directly.
- **My accounts**: chequing and cash balances. Tap an account to see its transactions.
- **Credit cards**: for each card,
  - the **amount owed**
  - **utilization**: the share of your limit you are using. The bar is green under 30 %, orange under 70 % and red above. Staying under 30 % is good for your credit score.
  - the **next due date** and how many days are left
  - an **interest estimate**: roughly what one month of interest would cost if you did not pay the card in full (amount owed × APR ÷ 12).
- **Savings**: balance, **goal progress**, and the **amount to save each month** to reach the goal by its date.
- **This month**: money in, money out, what is left over, and your top budgets.
- **Buy timer**: items whose timer has ended, with **Buy** and **Skip** buttons.
- **Recent transactions**: the latest six. Tap one to edit it.

### Accounts

All accounts grouped by type, with balances. The pencil icon edits an account.

- **Balance** = balance when added + income − expenses − transfers out + transfers in.
- **Archive** an account you closed: it disappears from lists but its history (and any money left in it) is kept. **Delete** removes the account *and all its transactions* forever.
- On a credit card a negative balance means money owed. MoneyMind shows it as a positive "owed" amount.

### Transactions

- A bank-statement-style list grouped by day. Use the arrows to change month and the menu to filter by account.
- **Expense**: money leaving an account. Buying with your credit card is an expense *on the card*.
- **Income**: money coming in, such as your pay or a refund.
- **Transfer**: money moving between two of your accounts. It is neither income nor spending. **Paying your credit card is a transfer** from chequing to the card: your chequing balance goes down and the amount you owe goes down by the same amount. That way your purchases are not counted twice.
- Each expense shows its **hours of work** in orange: what it cost in your working time.
- **Categories** drive budgets. Type your own or pick a suggestion.

### Budgets

- Set a **monthly limit** per category, for example Groceries $600.
- Each bar turns orange at 85 % and red when you go over.
- **Spending without a budget** lists categories you spent on without a limit. Click **Set budget** to add one.
- Change the month with the arrows to look back.

### Buy timer

The rule: when you want to buy something you do not *need*, add it here first and wait.

1. **Add item**: name, price, optional link and reason, and how long to wait (48 h by default).
2. A **live countdown** shows the time left, with what the item costs **in hours and days of work**.
3. When the timer ends, decide:
   - **Buy**: records an expense on the account you choose. You can correct the price you actually paid.
   - **Skip**: you no longer want it. The price is added to **money saved by skipping**, shown at the top along with the hours of work you avoided.
4. **Buy early** is possible but asks for confirmation, so you buy on impulse knowingly.

### Hours calculator

Type any price and see at once:

- **hours of work** it takes to earn it
- **days of work** (your weekly hours ÷ 5 = one day)
- **weeks of work**
- **% of your monthly income**

Then **Start a buy timer** if you still want it.

### Settings

Your wage, hours, income, default buy timer, currency, backup and logout.

---

## 8. Backups

Neon keeps your data safe, but a copy of your own costs nothing. **Download a backup once a month.**

- **Download:** **Settings → Download backup**. You get a file named `moneymind-backup-YYYY-MM-DD.json` with all your accounts, transactions, budgets, buy-timer items and settings. Keep it in a cloud drive or on a USB key. It contains your financial history, so keep it private.
- **Restore:** **Settings → Restore a backup** → choose the file → confirm. ⚠️ This **replaces everything** currently in the app with the contents of the file.
- **Move data** between your computer and the online app: download on one, restore on the other.
- Neon also keeps a short history of changes on its side (see *Restore* / *Branches* in the Neon console), which can help after a mistake.

Backups of up to 10 MB can be restored, which is many years of transactions.

---

## 9. Updating the app

Any change pushed to the `main` branch on GitHub is deployed by Render automatically.

```bash
git pull
```

Make your changes, test them locally with `npm run dev` and `npm test`, then:

```bash
git add .
```

```bash
git commit -m "Describe your change"
```

```bash
git push
```

Watch **Render → moneymind → Events / Logs**. The new version is live in a few minutes. If a deploy fails, Render keeps the previous version running.

Your data is in Neon, so it is untouched by updates and redeploys.

---

## 10. Free plan: sleeping and cold starts

- Render's free web services **go to sleep after about 15 minutes without visits**. The next visit wakes the app, which takes **up to about a minute**: the page loads slowly once, then everything is fast again. This is normal and costs nothing.
- Neon's free database also pauses when unused and wakes in a second or so.
- Render's free plan includes 750 hours a month, enough to run one service all month.
- If the first page shows "Cannot reach the server", wait a few seconds and reload.
- Want no sleep at all? Upgrading the Render service to a paid instance removes it. That is optional and not needed.

---

## 11. Troubleshooting

**The Render deploy fails and the log says `Refusing to start: APP_PASSWORD is not set`.**
Render → moneymind → **Environment** → add `APP_PASSWORD` → Save. Production refuses to run without a password, on purpose.

**The log says `DATABASE_URL is not a postgres:// connection string`.**
`DATABASE_URL` is empty or wrong. Paste the full Neon connection string, which starts with `postgresql://`. Production refuses to use a local database file because Render would erase it.

**The deploy goes "Live" and then fails, or the health check fails.**
The app could not reach the database. Check that:
- the connection string was copied whole (from `postgresql://` to the end of `channel_binding=require`)
- the Neon project still exists and its password was not reset (if it was, copy the new string into Render)

Open `https://YOUR-APP.onrender.com/api/health`: `{"ok":true,...}` means the database answers.

**"Wrong password".**
The password is case-sensitive. To change it, edit `APP_PASSWORD` in Render → Environment. Saving it logs out every device.

**"Too many wrong passwords. Try again in N minute(s)."**
After 10 failed attempts, login is blocked for 15 minutes. That protects you against password guessing. Wait, then try again.

**I was logged out before 30 days.**
That happens when `APP_PASSWORD` or `SESSION_SECRET` changes, when you clear your browser's cookies, or when you use another browser or a private window.

**"Request blocked: it did not come from this site".**
The app only accepts changes made from its own pages, to protect you from malicious websites. Use the normal Render address. Behind a custom domain or a proxy, the proxy must pass on the original `Host` header.

**The app is slow to open.**
It was asleep: see [cold starts](#10-free-plan-sleeping-and-cold-starts).

**Locally: `node: bad option: --env-file-if-exists`, or `Cannot find module 'node:sqlite'`.**
Your Node.js is too old. Install Node 24 from <https://nodejs.org>.

**Locally: `EADDRINUSE` (port already in use).**
Another program uses port 3000. Run `PORT=3001 npm run dev` on Mac or Linux, or `$env:PORT=3001; npm run dev` in Windows PowerShell, and open <http://localhost:3001>.

**Locally: I want to start over with no data.**
Stop the app and delete the `data` folder in the project.

**Hours of work do not show.**
Set your hourly wage in **Settings**.

**A balance looks wrong.**
Open the account (tap it) to see every transaction that changes it. Common causes:
- a card payment entered as an *expense* instead of a *transfer*
- a wrong opening balance (edit the account to fix it)

---

## 12. For the curious: how it works

```
server.js            starts everything: reads environment variables, opens the database, listens on PORT
src/app.js           HTTP layer: security headers, static files, login, cookies, origin checks
src/api.js           the JSON API: accounts, transactions, budgets, buy timer, summary, backup
src/auth.js          password check, signed session cookie, login rate limiting
src/finance.js       money and date maths (balances, due dates, goals, interest)
src/db.js            PostgreSQL (Neon) or SQLite (local), same SQL for both
src/validate.js      input checks
public/              the web app (plain HTML, CSS and JavaScript; no build step)
test/                automated tests (npm test)
render.yaml          the Render Blueprint
```

- **No framework**: only Node.js built-ins plus the `pg` database driver.
- **Money is stored in cents** (whole numbers), so there are no rounding errors.
- **Security**:
  - The password is compared in constant time.
  - The session cookie is signed with HMAC-SHA256 and is `HttpOnly`, `SameSite=Strict` and `Secure` online.
  - Failed logins are rate-limited per IP and overall.
  - Changes must come from the app's own origin and be sent as JSON.
  - A strict Content Security Policy blocks inline and outside scripts; the page cannot be framed (`X-Frame-Options: DENY`); MIME sniffing is off.
  - Request bodies are limited to 1 MB.
  - Static file paths cannot escape `public/`.
  - The interface never inserts your text as HTML.
- **Tests:** `npm test` runs the whole API against an in-memory SQLite database. To run the same tests against an *empty* PostgreSQL database (all its tables are dropped first!), use `TEST_DATABASE_URL=postgres://... npm run test:pg`.

### Environment variables

| Name | Needed | Meaning |
|---|---|---|
| `DATABASE_URL` | online | PostgreSQL connection string (Neon). Empty locally: SQLite file `data/moneymind.db`. |
| `APP_PASSWORD` | online | Login password. Empty locally: login off, listens on 127.0.0.1 only. |
| `SESSION_SECRET` | online | Signs the session cookie. Render generates it. |
| `NODE_ENV` | online | `production` turns on secure cookies, HSTS and the safety checks. |
| `PORT` | no | Port to listen on (Render sets it; 3000 locally). |
| `HOST` | no | Address to listen on (default: `0.0.0.0` with a password, `127.0.0.1` without). |

### API

All endpoints are under `/api` and use JSON. Amounts are in cents.

| Method and path | What it does |
|---|---|
| `GET /api/health` | Checks the database (public). |
| `GET /api/session`, `POST /api/login`, `POST /api/logout` | Login session. |
| `GET` / `PUT /api/settings` | Wage, hours, income, buy timer, currency. |
| `GET` / `POST /api/accounts`, `GET` / `PUT` / `DELETE /api/accounts/:id` | Accounts with computed balance. |
| `GET /api/transactions?month=YYYY-MM&account=ID`, `POST`, `PUT` / `DELETE /api/transactions/:id` | Transactions. |
| `GET` / `PUT /api/budgets`, `DELETE /api/budgets/:category` | Budgets. |
| `GET` / `POST /api/wishlist`, `PUT` / `DELETE /api/wishlist/:id` | Buy timer items. |
| `POST /api/wishlist/:id/buy`, `POST /api/wishlist/:id/skip` | Buy (`force: true` before the timer ends) or skip. |
| `GET /api/summary?month=YYYY-MM` | Income, expenses and spending by category against budget. |
| `GET /api/export`, `POST /api/import` | Download or restore a JSON backup. |
