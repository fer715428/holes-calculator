# Holes Calculator

A mobile-first, lightweight calculator for drilling or cutting jobs. It lets a team increase or decrease the quantity of each work type and keeps quantities and changes in a Google Sheet.

The app is plain HTML, CSS, and JavaScript: it has no build step and can be hosted by GitHub Pages or any static web server.

## Features

- Mobile-friendly quantity controls
- Automatic total calculation
- Currency and language display configuration
- Google Sheets data source
- Change history by date and work type
- Plain configuration file for business-specific branding and defaults
- MIT-licensed source

## Which file is current?

Use [`index.html`](index.html). It is the application entry point for GitHub Pages.

The earlier experiments are preserved under [`archive/`](archive/) for reference:

- `archive/counter-v2.html` - added calculator and history tabs
- `archive/counter.html` - initial quantity calculator

## Use it on a phone

### With GitHub Pages

1. Open the repository on GitHub.
2. Go to **Settings > Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**.
4. Select the `main` branch and `/ (root)` folder, then save.
5. Open the Pages URL shown in the settings. It is usually:

   `https://fer715428.github.io/holes-calculator/`

6. In mobile Safari or Chrome, open the URL and use **Add to Home Screen** to create an app-like shortcut.

### Directly

Open `index.html` in a browser or upload the repository to a static host.

Google Apps Script must allow the web app to be called from outside the Apps Script editor.

## Configure it for another business

Edit [`app-config.js`](app-config.js):

```javascript
window.HOLE_CALCULATOR_CONFIG = {
    title: "My Construction Calculator",
    totalLabel: "TOTAL WITH VAT",
    currencyCode: "USD",
    currencySymbol: "$",
    locale: "en-US",
    unitLabel: "piece",
    scriptUrl: "YOUR_GOOGLE_APPS_SCRIPT_EXEC_URL",
    fallbackItems: []
};
```

- `title`: heading shown at the top
- `totalLabel`: label for the calculated total
- `currencyCode`: machine-readable currency code
- `currencySymbol`: symbol or text shown beside numbers
- `locale`: browser locale used for number formatting
- `unitLabel`: text shown after the unit price
- `scriptUrl`: deployed Google Apps Script URL
- `fallbackItems`: reserved offline data, for example `{ name: "Hole", price: 100, count: 0, total: 0 }`

For a more complex adaptation, move additional business rules into the config, such as VAT mode, minimum quantity, discount rules, or multiple services.

## Google Sheets integration

The current app expects two sheets:

### `prices`

Use this header row:

| name | price | count | total |
|---|---:|---:|---:|
| 20 mm hole | 25000 | 0 | 0 |
| 30 mm hole | 35000 | 0 | 0 |

- Column A: `name`
- Column B: `price`
- Column C: `count`
- Column D: `total`
- Each subsequent row is one calculator item.

The price comes from the sheet, while the browser calculates `count * price` locally.

### `history`

Use this header row:

| name | date | count | delta |
|---|---|---:|---:|

The Apps Script example below updates the total and appends a history entry whenever `+` or `-` is pressed.

## Google Apps Script setup

1. Create or open a Google Sheet.
2. Create sheets named exactly `prices` and `history`.
3. Add the `prices` and `history` headers described above.
4. Open **Extensions > Apps Script**.
5. Replace the sample code with:

```javascript
const PRICES_SHEET = "prices";
const HISTORY_SHEET = "history";

function doGet(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  if (e && e.parameter && e.parameter.type === "history") {
    const sheet = ss.getSheetByName(HISTORY_SHEET);
    if (!sheet) {
      return json([]);
    }
    const values = sheet.getDataRange().getValues();
    values.shift();
    const history = values
      .filter(row => row[0])
      .reverse()
      .slice(0, 100)
      .map(row => ({
        name: row[0],
        date: row[1],
        count: Number(row[2]) || 0,
        delta: Number(row[3]) || 0
      }));
    return json(history);
  }

  const sheet = ss.getSheetByName(PRICES_SHEET);
  if (!sheet) {
    return json([]);
  }
  const values = sheet.getDataRange().getValues();
  values.shift();
  const items = values
    .filter(row => row[0])
    .map(row => ({
      name: row[0],
      price: Number(row[1]) || 0,
      count: Number(row[2]) || 0,
      total: (Number(row[2]) || 0) * (Number(row[1]) || 0)
    }));
  return json(items);
}

function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PRICES_SHEET);
  const row = Number(body.row);
  const count = Number(body.count);
  const delta = Number(body.delta);

  sheet.getRange(row, 3).setValue(count);
  sheet.getRange(row, 4).setValue(count * Number(sheet.getRange(row, 2).getValue()));

  const history = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HISTORY_SHEET);
  history.appendRow([
    sheet.getRange(row, 1).getValue(),
    new Date(),
    count,
    delta
  ]);

  return json({ ok: true });
}

function json(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
```

6. Deploy with **Deploy > New deployment**.
7. Choose **Web app**.
8. Set **Execute as** to your Google account.
9. Set **Who has access** to **Anyone** if the calculator is public. For a private calculator, use a deployment and access model suitable for your organization.
10. Copy the `.../exec` URL and set `scriptUrl` in `app-config.js`.

Spreadsheet links and business numbers can expose information: be cautious about exposing customer or pricing data publicly.

## Local testing

From the repository directory:

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080` on a computer. On the same Wi-Fi network, open `http://<computer-ip>:8080` on a phone.

## Security and privacy

- Anyone with the deployed Apps Script URL may be able to read or modify the data, depending on Google permissions.
- For sensitive business information, require authentication or place the app behind a private service.
- Do not store passwords or access tokens in HTML or JavaScript.
- The repository should not contain private Sheets URLs or personal data.

## License

Released under the [MIT License](LICENSE).
