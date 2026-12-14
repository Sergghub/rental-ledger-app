# Rental Ledger (web app)

This is the browser version of Rental Ledger. It works on an iPhone (added to the Home Screen) and in any modern browser on a Mac or PC. It has the same bookkeeping features as the desktop app, and it reads and saves the **same ledger files** in your **private** GitHub repository `rental-ledger-data`. Anything you add here shows up on the other, and nothing has to be converted.

**This repository only holds the app's code. Your data never goes in here.** The app talks straight from your browser to your private repository, using an access token that is stored only on that device (or in that browser).

---

## If the app is already on your iPhone (updating)

You only need to replace the files on GitHub. You do not need a new token or a new repository.

1. Unzip `rental-ledger-mobile.zip`. It contains a folder called `rental-ledger-app`.
2. On GitHub, open your public `rental-ledger-app` repository.
3. Click **Add file**, then **Upload files**.
4. Open the `rental-ledger-app` folder and select **all the files inside it** (including the new `.js` library files: `exceljs.min.js`, `jszip.min.js`, `pdf.min.js`, `pdf.worker.min.js`). Drag them onto the GitHub page.
5. GitHub will ask whether to replace the existing files. Say yes, then **Commit changes**.
6. Wait a minute for GitHub Pages to publish.
7. On the iPhone, open Rental Ledger from the Home Screen (with internet). If you still see the old version, close it completely and open it a second time. The token you already pasted is kept.

On a computer, go to **https://sergghub.github.io/rental-ledger-app/** and refresh the page.

---

## First-time setup (if you have not published the app yet)

### 1. Make a public repository for the app

1. Sign in at **github.com**.
2. Click the **+** at the top right, then **New repository**.
3. Name it `rental-ledger-app`, choose **Public**, tick **Add a README file**, and click **Create repository**. GitHub Pages is free for public repositories. This one holds code only, never your data.

### 2. Upload the app files

1. Unzip `rental-ledger-mobile.zip`. It contains a folder called `rental-ledger-app`.
2. On the repository page, click **Add file**, then **Upload files**.
3. Select **all the files inside** `rental-ledger-app` and drag them onto the GitHub page, then **Commit changes**.

### 3. Turn on GitHub Pages

1. In the repository, click **Settings**, then **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**, branch `main`, folder `/ (root)`, then **Save**.
3. After a minute or two the address is **https://sergghub.github.io/rental-ledger-app/**

### 4. Make an access token

The phone and each computer browser need a token. You can paste the same token in more than one place, or make a separate one for the phone so you can cancel it if the phone is lost.

1. On GitHub: your picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Fill it in like this:
   - **Token name:** `Rental Ledger web` (or `Rental Ledger iPhone`)
   - **Expiration:** **Custom**, a date **1 year** from today. "No expiration" was refused before, so don't use it.
   - **Repository access:** **Only select repositories** → `rental-ledger-data` only.
   - **Permissions → Repository permissions → Contents:** **Read and write**. Leave everything else as it is.
3. Click **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once.

### 5. Open the app and paste the token

**On an iPhone:** open the address in **Safari**, tap **Share** → **Add to Home Screen**, then open **Rental Ledger** from the Home Screen. The owner (`Sergghub`) and repository (`rental-ledger-data`) are already filled in. Paste the token and tap **Connect**.

**On a Mac or PC:** open **https://sergghub.github.io/rental-ledger-app/** in Chrome, Edge, Firefox or Safari. Paste the token and click **Connect**. For a more app-like window you can also use the browser's "Install" or "Add to Dock / taskbar" option if it offers one.

The desktop app must have synced its ledger to GitHub at least once (`transactions.csv` should already be in the private repository).

The token is saved only in **that browser** on **that device**. Your iPhone and your PC are separate: paste the token once in each. You can remove it any time from **Settings**.

---

## Using it

The layout changes with the screen: on a phone you get a bottom tab bar; on a wide computer window you get a side menu, wider tables and two-column forms.

- **＋ (Add):** income or expense, with category autofill from your past vendor choices.
  - Attach a receipt with **Take photo**, **Choose photo**, or **PDF**. Photos are shrunk before upload. PDFs are stored as PDFs; if the PDF has a text layer, amount, date and vendor are filled in for you to check.
  - **Read the receipt** (optional, photos) uses on-device text recognition. The first time it downloads about 5 MB. Always check what it filled in.
  - Before saving, it warns you about possible duplicates and missing details.
- **Home:** income, expenses, profit, cash-on-cash, a monthly chart, the P&L, and depreciation / property-tax estimates.
- **Activity:** every entry. Search it, and tap a row to edit or delete it. On a computer this is a full table.
- **Recurring (More ▸ Recurring):** rent, HOA, mortgage, insurance and anything else that repeats (monthly, quarterly, yearly, with an optional end date). On the Add form, switch on **Make recurring** to repeat the entry you are saving. When entries are due, Home and the Recurring page show a banner with **Post all due**; open the list to **Post** or **Skip** each one. Pause, resume, edit or delete an entry any time. It is stored in `recurring.json` in your data repository, and a date can't be posted twice. The due banner also shows on **Activity** (2.0.13). If you tick **Make recurring** on an entry dated in the past, **Also post due entries through today** (ticked by default, with a hint like *6 entries: Jul 1 – Dec 1*) posts that entry's missed periods in the same save; untick it to leave them in the due banner. Other recurring entries are not posted by it.
- **Utility invoices (More ▸ Utility invoices, 2.0.14):** a monthly invoice for the tenant's utilities above the allowance (default $200). Turn on *Utility billing* for a property under Properties ▸ Edit (allowance and default bill types: electric, gas, water). Pick a property and month, adjust the ticked bills and their types (SDG&E = electric + gas; trash, other and Telecom start unticked), and tap **Create invoice & download PDF** (or the ZIP with receipts). Mark it sent or paid in the list; marking paid adds one "Utility reimbursement" income row. A Home banner reminds you when a month's invoice hasn't been created.
- **Gas / electric split (2.0.15):** under an SDG&E bill, type the Gas amount (Electric = bill − gas) or tap **Read from attached bill** to fill both from the bill's *Summary of Current Charges* (Gas; Electric = Electric Delivery + CCA Electric Generation). If the bill amounts differ from the expense, choose which to use. Each part can be ticked separately. The split is saved in `utility_invoices.json` and syncs. The invoice groups lines into **Electric** (SDG&E electric part + separate SDCP bills), **Gas** and **Water** subtotals, and warns about a possible duplicate when a separate SDCP bill and the SDG&E electric part (with CCA generation) are both included.
- **Renters and Leases (More ▸ Renters / Leases, 2.0.16):** add each renter once (name, email, phone, mailing address, notes). A lease can have several renters: in the lease form tap **+ New renter** or pick an existing one, and use **Make primary** to choose who is first. Leases show Active / Upcoming / Ended, and a banner on Home and the Leases page says "Lease ending in N days" 60 days ahead. Deleting a renter who is on a lease warns first. In **Utility invoices**, the Bill to block fills in the renters' email, phone and mailing address from the property's active lease, and the PDF prints it. Data: `renters.json` plus an optional `Renter IDs` column in `leases.csv`; update every device before using it.
- **2.0.17:** Leases is listed before Renters (Records in the wide side menu, and on the More page); on a wide screen the **Add** item is indented so it stands apart from Activity. Phone numbers are shown and saved as `+1 619 555-1234` (formatted when you leave the field; unreadable input stays as typed with a hint). All money amounts show thousands separators (`$12,345.67`), and amount fields accept typed commas.
- **2.0.18:** each property can have an optional **Street address** (Properties → Edit; several lines allowed). It shows under the property name and next to the property on leases. Utility invoices show "Property: <name>, <address>" in the builder and on the PDF, and keep the address they were created with. Stored as `address` in `properties.json` only when filled in.
- **Rent:** a month-by-month grid for each lease. Tap a month to mark it paid.
- **Properties:** names, purchase price and date, land value, cash invested, and mortgage details. These drive depreciation, property-tax estimates and cash-on-cash.
- **Mileage & office:** trips, IRS mileage rates, and the home-office deduction (simplified or actual).
- **Scan receipts:** several photos or PDFs at once, reviewed, then saved together.
- **Data checks:** duplicates, missing property, and income that looks like a security deposit.
- **Export & tax:**
  - **Tax package:** a zip with a Schedule E-style summary per property (Excel + PDF), the year's transactions, deposits, mileage, estimates, and receipts sorted into folders with an index.
  - **Excel workbook:** download, edit in Excel, upload to merge back (matched by ID). Optional "treat as the complete ledger" replaces rows that you deleted in Excel.
  - **Full backup:** a zip of every ledger file plus receipts, because this app has no local data folder.
- **Settings:** GitHub connection, token, default property, and mileage rates.

### Phone, computer and desktop app together

- Every save goes **straight to GitHub**.
- If the ledger changed somewhere else since you opened it, the app **refuses to save** instead of overwriting anything. It then loads the latest copy, and you tap Save again.
- The desktop app works the same way. If it was already open while you saved here, its next save is refused once, then it refreshes. Click **Refresh** on the desktop after using the web app (or restart it).
- This app never keeps a copy of your data. With no internet it shows "You're offline" instead of old numbers.

## Renewing the token (once a year)

GitHub emails you before the token expires. Make a new token as in step 4, then open **Settings**, paste it and tap **Save & reload**. Do that in each browser where you use the app.

## If you lose your phone

On GitHub: **Settings → Developer settings → Fine-grained tokens**, and delete the phone's token. That phone can no longer reach your ledger. Your computer and the desktop app keep working.
