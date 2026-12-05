# RUMI Café POS

A simple, friendly point-of-sale app for **RUMI Café**, Mawaleh South Marina, Seeb, Muscat.

**Open it:** https://subtainsaeed.github.io/rumi-pos/

- Works on a 10–11" tablet in landscape (also on desktop and phone).
- Works **offline** once opened. Install it: Chrome menu → *Install app* / *Add to Home screen*.
- All data is saved **on the device** (no server). Download a backup every day.
- Money is stored in baisa (1 OMR = 1000 baisa), so totals are always exact.

![Sell screen](docs/screenshots/1-sell.png)

| Payment | Receipt (80 mm) |
|---|---|
| ![Payment](docs/screenshots/2-payment.png) | ![Receipt](docs/screenshots/3-receipt.png) |

| Kitchen display | Reports |
|---|---|
| ![Kitchen](docs/screenshots/4-kitchen.png) | ![Reports](docs/screenshots/5-reports.png) |

---

## How to use: a guide for staff

### First time (manager)
1. Open the app and tap **Admin**. Type PIN **1234**.
2. The app makes you choose a new PIN straight away. Don't use 1234, and keep the new PIN private.
3. Go to **Settings → Staff & PINs → + Add staff** and add each cashier. You type a starting PIN for them; they choose their own PIN the first time they log in.
4. In the Chrome menu choose **Install app**, so the POS opens full screen like a normal app.

### Start of the day
1. Tap your name and type your PIN.
2. **Open shift**: count the cash in the drawer and type it in, e.g. `20.000`.

### Taking an order
1. Tap items on the left. Use the category tabs or the 🔍 search.
2. Burgers ask for a **sauce** (required) and can be made a **meal** (+0.500, fries and a Kinza; pick the drink). Add a kitchen note like "no onions" if needed.
3. On the right, choose **Dine-in** (type the table no.), **Takeaway** (name optional) or **Delivery** (name, phone, address).
4. Use **+ / −** to change quantity. Tap an item's name to change its options or remove it.
5. **Discount**: needs an admin PIN. Choose % or an amount.

### Taking payment
- Tap **Pay**.
- **Cash**: tap the money given, either with the quick buttons (Exact, 1, 5, 10, 20) or the keypad. The app shows the **change due** in green. Tap **Complete**.
- **Card**: run the card on the machine. When it's approved, tap **Complete**.
- **Cash + Card**: type the cash part. The rest goes on the card.
- Then tap **Print receipt** for the customer and **Kitchen ticket** for the kitchen.

### Hold an order (customer still deciding, table still eating)
- Tap **Hold**. The order keeps its number. Later tap **Held** → **Recall**, then add items or pay.

### Kitchen screen
- Open **Kitchen** on the kitchen tablet (or a second browser tab). New paid orders appear by themselves.
- Tap **Start preparing → Mark ready → Served**. The timer turns orange at 10 minutes and red at 15.

### Mistakes and refunds
- **Orders** → tap the order → **Void** (wrong order) or **Refund** (customer refunded). Both need an admin PIN and a reason.
- You can also **reprint** a receipt or kitchen ticket here.

### End of the day
1. **Reports → Today → Print Z report** and keep the slip.
2. **Shift → Close shift**: count all the cash in the drawer, including the float, and type it in. The app shows **expected vs counted**. A difference in red means the drawer is short.
3. Tap **Download backup** (it is on the shift-closed screen, and in **Settings**) and move the file into the **RUMI POS Backups** folder on Google Drive.

### Keeping one year of records
- The app keeps **every order forever** on the tablet. Nothing is deleted automatically, and after you install the app Chrome marks the storage as protected (Settings shows "Storage: protected").
- Each backup file contains **all** history up to that day, so even one recent file is enough to restore everything.
- Keep the daily files in a Google Drive folder for at least a year. To restore on a new tablet: **Settings → Restore backup** and pick the newest file.
- An admin who logs in when the last backup is over a day old gets a reminder.

### Manager tools
- **Menu**: add, edit or delete items, prices, categories and modifiers. Use the switch to mark an item **sold out** for the day.
- **Settings**: café info and receipt footer, VAT (off by default; Oman VAT is 5%; you choose whether prices include it), staff and PINs, backup / restore, reset.

### Printing on an 80 mm thermal printer
Set the printer as the default in Android/Windows. In the print dialog choose paper **80 mm** (or "Receipt"), margins **None**, and turn off headers and footers.

> ⚠️ Data lives in this browser on this tablet. Clearing the browser data deletes it, so **download a backup every day**.

---

## For developers
Static site: `index.html`, `css/`, `js/` (vanilla ES modules), `sw.js` (offline), `manifest.webmanifest`. No build step.

```bash
npm install
npx playwright install chromium
npm test        # end-to-end tests (also refreshes docs/screenshots)
npm run serve   # http://localhost:4173/
```
