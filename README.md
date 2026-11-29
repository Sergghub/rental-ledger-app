# Rental Ledger for iPhone

This is the phone version of Rental Ledger. It is a small web page that you add to your iPhone's Home Screen, and after that it opens like an app.

It reads and saves the **same ledger files** as the desktop app, in your **private** GitHub repository `rental-ledger-data`. That means anything you add on the phone shows up on the desktop, and anything added on the desktop shows up on the phone. Nothing has to be converted.

**This repository only holds the app's code. Your data never goes in here.** The app talks straight from your iPhone to your private repository, using an access token that is stored only on your iPhone.

---

## One-time setup (about 15 minutes)

Before you start: make sure the desktop app has synced at least once. Your private `rental-ledger-data` repository should already have a `transactions.csv` file in it.

### 1. Make a public repository for the app

1. Sign in at **github.com**.
2. Click the **+** at the top right, then **New repository**.
3. Fill it in like this:
   - **Repository name:** `rental-ledger-app`
   - Choose **Public**. GitHub Pages is only free for public repositories. This repository holds code only, never your data.
   - Tick **Add a README file**.
4. Click **Create repository**.

### 2. Upload the app files

1. Unzip `rental-ledger-mobile.zip` on your computer. It contains a folder called `rental-ledger-app`.
2. On your new repository's page, click **Add file**, then **Upload files**.
3. Open the `rental-ledger-app` folder. Select **all the files inside it**: `index.html`, `app.js`, `core.js`, `sw.js`, `manifest.webmanifest`, the three `.png` icons, and this `README.md`. Drag them onto the GitHub page.
4. Click **Commit changes**. If GitHub asks whether to replace the existing README, say yes.

### 3. Turn on GitHub Pages

1. In the repository, click **Settings**, then **Pages** in the left menu.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Set **Branch** to `main` and the folder to `/ (root)`, then click **Save**.
4. Wait a minute or two, then refresh the page. It will show your app's address:
   **https://sergghub.github.io/rental-ledger-app/**

### 4. Make an access token just for the phone

The phone needs a separate token from the desktop. If you ever lose the phone, you can then cancel the phone's token without touching the desktop.

1. On GitHub, click your picture at the top right, then **Settings**. Go to **Developer settings**, then **Personal access tokens**, then **Fine-grained tokens**, then **Generate new token**.
2. Fill it in like this:
   - **Token name:** `Rental Ledger iPhone`
   - **Expiration:** choose **Custom** and pick a date **1 year** from today. "No expiration" was refused before, so don't use it.
   - **Repository access:** choose **Only select repositories**, then pick `rental-ledger-data`. Pick only that one.
   - **Permissions → Repository permissions → Contents:** set it to **Read and write**. Leave everything else as it is. GitHub adds "Metadata: Read-only" by itself, and that's fine.
3. Click **Generate token**. Copy the token (it starts with `github_pat_`). Keep the page open until step 5 is done, because GitHub shows the token only once.

### 5. Put it on your iPhone

1. Open **Safari** on the iPhone (it has to be Safari) and go to **https://sergghub.github.io/rental-ledger-app/**
2. Tap the **Share** button (the square with an arrow), then **Add to Home Screen**, then **Add**.
3. Open **Rental Ledger** from your Home Screen.
4. The owner (`Sergghub`) and repository (`rental-ledger-data`) are already filled in. Paste the token and tap **Connect**.

That's it. The token is saved only on this iPhone. You can remove it any time from **More, then Settings, then Remove token from this iPhone**.

---

## Using it

- **＋ (Add):** enter an expense or income.
  - Start typing a vendor and the category fills in from your past choices, the same as on the desktop.
  - Attach a receipt with **Take photo** or **Choose photo**. The photo is shrunk before uploading and saved in `receipts/`, just like on the desktop.
  - **Read the receipt** (optional) fills in the amount, date and vendor from the photo. The first time, it downloads about 5 MB. Always check what it filled in. If it can't read a photo, type the details yourself; the desktop can rescan the receipt later.
  - Before saving, it warns you about possible duplicates and missing details.
- **Home:** income, expenses, profit and cash-on-cash for each year and property, a monthly chart, and the P&L.
- **Activity:** every entry. Search it, and tap an entry to edit or delete it.
- **Rent:** a month-by-month grid for each lease. Tap a month to mark it paid, which records the rent as income for that month.
- **More:** the mileage log, security deposits, data checks (duplicates, missing property, deposits recorded as income) and Settings.

### Phone and desktop together

- Every save goes **straight to GitHub**.
- If the ledger changed somewhere else since you opened it, the phone **refuses to save** instead of overwriting anything. It then loads the latest copy, and you tap Save again.
- The desktop works the same way. If the desktop was already open while you saved on the phone, its next save is refused once. It then refreshes automatically, and you re-enter that one change. Nothing is lost or overwritten.
- To be safe, click **Refresh** on the desktop (or restart it) after using the phone.
- The phone never keeps a copy of your data. With no internet connection it shows "You're offline" instead of old numbers.

### Done on the desktop only

These stay on the desktop:
- property details (purchase price, cash invested and so on)
- mileage rates and home-office settings
- depreciation, the year-end tax package and Excel exports
- bulk receipt import

The phone does show their results.

## Updating the app later

Upload the new files over the old ones (**Add file**, then **Upload files**, then **Commit**). Your iPhone picks up the new version the next time you open the app with internet, sometimes after opening it a second time. Your data is never affected.

## Renewing the token (once a year)

GitHub emails you before the token expires. To renew:
1. Make a new token as in step 4.
2. On the phone, open **More, then Settings**, paste the new token and tap **Save & reload**.

## If you lose your phone

1. On GitHub, go to **Settings, then Developer settings, then Fine-grained tokens**.
2. Delete **Rental Ledger iPhone**.

The phone can no longer reach your ledger, and the desktop keeps working.
