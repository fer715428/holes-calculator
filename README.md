# Holes Calculator

A mobile-first hole and work calculator that can run as a Telegram Mini App or a standalone GitHub Pages site. It supports independent job locations, a shared editable price list, local storage, calculation receipts, and optional Google Sheets synchronization.

The app uses plain HTML, CSS, and JavaScript with no build step. Its Telegram integration is optional, so the same GitHub Pages URL also works in a normal mobile browser.

## Features

- Telegram theme adaptation and haptic feedback, with a browser fallback
- Separate active/archive locations, notes, quantities, and totals
- Editable shared price list, saved on the device and optionally in Google Sheets
- Searchable work list, calculation summary, local history, and copyable receipt
- PDF receipt delivery to the Telegram bot from the receipt dialog
- Responsive touch controls and a sticky total panel
- Google Sheets data source and legacy calculator API compatibility
- Plain configuration file for business-specific branding and defaults
- MIT-licensed source

## Which file is current?

Use [`index.html`](index.html). It loads [`styles.css`](styles.css), [`app.js`](app.js), and [`app-config.js`](app-config.js) and is the GitHub Pages entry point.

The earlier experiments are preserved under [`archive/`](archive/) for reference:

- `archive/counter-v2.html` - added calculator and history tabs
- `archive/counter.html` - initial quantity calculator

## Use it on a phone

### With GitHub Pages

1. Merge or push the app files to `main`.
2. In the repository's **Actions** tab, approve and wait for **Deploy static content to Pages** to succeed.
3. Open the Pages URL. For this repository it is:

   `https://fer715428.github.io/holes-calculator/`

4. Open the URL in Telegram or a mobile browser. In Safari/Chrome, use **Add to Home Screen** for an app-like shortcut.

### Directly

Open `index.html` in a browser or upload the repository to a static host.

Google Sheets sync is optional. Without it, objects, quantities, notes, price settings, and history are stored in that browser's `localStorage`.

### Open it from a Telegram bot

1. Publish the site at an HTTPS URL, such as the GitHub Pages URL above.
2. Open [@BotFather](https://t.me/BotFather), send `/mybots`, select your bot, then open **Bot Settings > Menu Button > Configure menu button**.
3. Choose a button title and paste the HTTPS site URL. You can also configure a bot's Main Mini App from its BotFather settings.
4. Open the bot in Telegram and launch the app from its menu button.

The app does not need the bot token. Never put a bot token or Google credentials in `app-config.js`.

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
- `fallbackItems`: optional starter items for local/offline use, for example `{ name: "Hole", price: 100, count: 0 }`

For a more complex adaptation, move additional business rules into the config, such as VAT mode, minimum quantity, discount rules, or multiple services.

## Google Sheets integration

The app works without a network connection to Sheets and keeps its state locally. The configured Apps Script endpoint is requested with `?type=app` and returns `{ ok, action: "state", catalog, objects, history }`. Catalog rows use `id`, `name`, `unit`, and `price`; object rows use `id`, `name`, `note`, `archived`, `items` (an ID-to-quantity map), and `updatedAt`; history rows use `date`, `object`, `name`, `change`, and `total` (the resulting quantity). For this API, server catalog and objects replace cached lists on refresh, so stale local entries do not reappear. A catalog row named `Итого` is ignored. The app also accepts the older `apiVersion: 2` response and legacy array response.

On user changes, writes are sent as `action: "saveState"` with `catalog` and `objects` arrays in the same shape, plus an optional `historyEntry` using `date`, `object`, `name`, `change`, and `total`. Object entries also include `status` (`Активный` or `Архив`) and the `archived` flag. The endpoint must implement this POST contract to sync changes; loading data does not trigger a write.

The configured endpoint requires an access key. The app prompts for it on first launch, stores it in the browser's `localStorage` (separate from calculator data), sends it as the `key` query parameter for GET requests and as the `key` property for POST requests, and offers **Сменить ключ** in the header. Do not put the secret key in `app-config.js` or commit it.

When opened as a Telegram Mini App with a bot user ID, the receipt dialog can send the selected object's nonzero-quantity items to the Apps Script using the `sendReceipt` action. The script must accept that action and deliver the generated PDF to the supplied `chatId`. Outside Telegram, the app explains that bot delivery is unavailable.

The spreadsheet uses the tabs `Прайс` (`ID`, `Наименование работ`, `Ед.`, `Цена с НДС 12%`), `Объекты` (`ID объекта`, `Название`, `Заметка`, `Статус`, `Позиции (JSON)`, `Обновлено`), and `История` (`Дата`, `Объект`, `Наименование`, `Изменение`, `Итоговое кол-во`). The endpoint translates these columns into the JSON fields above. Keep the endpoint URL in `app-config.js`; opening its `?type=app` URL should return JSON with `ok: true` and the three arrays.

The following sample is an alternative standalone v2 Apps Script for a separate spreadsheet using its own English-named tabs and schema. It does not match the configured Russian-tab endpoint above.

```javascript
const DEFAULT_OBJECT_ID = 'default-object';
const OBJECT_HEADERS = ['id', 'name', 'note', 'archived', 'updatedAt'];
const CATALOG_HEADERS = ['id', 'name', 'price', 'updatedAt'];
const PRICE_HEADERS = ['name', 'price', 'count', 'total', 'object', 'objectId', 'itemId', 'note', 'updatedAt'];
const HISTORY_HEADERS = ['name', 'date', 'count', 'delta', 'object', 'objectId', 'itemId', 'entryId'];

function doGet(e) {
  const db = readDatabase();
  const type = e && e.parameter && e.parameter.type;
  if (type === 'app') {
    return json({ apiVersion: 2, items: db.items, projects: db.projects, history: db.history.slice(-100) });
  }
  if (type === 'history') {
    const project = db.projects.find(item => item.id === DEFAULT_OBJECT_ID);
    return json(db.history.filter(item => !project || item.objectId === project.id).slice(-100).reverse()
      .map(item => ({ name: item.name, date: item.date, count: item.count, delta: item.delta })));
  }
  const project = db.projects.find(item => item.id === DEFAULT_OBJECT_ID) || db.projects[0];
  return json(db.items.map(item => {
    const count = project ? Number(project.counts[item.id]) || 0 : 0;
    return { name: item.name, price: item.price, count, total: count * item.price };
  }));
}

function doPost(e) {
  const body = JSON.parse(e.postData.contents || '{}');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const db = readDatabase();
    if (body.action === 'saveState' && body.apiVersion === 2) {
      const items = normalizeItems(body.items);
      const projects = normalizeProjects(body.projects);
      writeState(items, projects);
      if (body.historyEntry) appendHistory(body.historyEntry);
      return json({ ok: true });
    }

    // Compatibility for the original calculator's row-based update request.
    const index = Number(body.row) - 2;
    const item = db.items[index];
    const project = db.projects.find(value => value.id === DEFAULT_OBJECT_ID) || db.projects[0];
    if (!item || !project) throw new Error('Legacy calculator row was not found');
    const count = Math.max(0, Math.floor(Number(body.count) || 0));
    project.counts[item.id] = count;
    project.updatedAt = new Date().toISOString();
    writeState(db.items, db.projects);
    appendHistory({
      id: Utilities.getUuid(),
      name: item.name,
      itemId: item.id,
      objectId: project.id,
      objectName: project.name,
      date: new Date().toISOString(),
      count,
      delta: Number(body.delta) || 0
    });
    return json({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function readDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const objects = ensureSheet(ss, 'objects', OBJECT_HEADERS);
  const catalog = ensureSheet(ss, 'catalog', CATALOG_HEADERS);
  const prices = ensureSheet(ss, 'prices', PRICE_HEADERS);
  const history = ensureSheet(ss, 'history', HISTORY_HEADERS);

  migrateLegacyPrices(prices, objects, catalog);
  migrateLegacyHistory(history, objects, catalog);

  let objectRows = rowsAfterHeader(objects);
  if (!objectRows.length) {
    objectRows = [[DEFAULT_OBJECT_ID, 'Объект А', '', false, new Date().toISOString()]];
    objects.getRange(2, 1, 1, OBJECT_HEADERS.length).setValues(objectRows);
  }
  let catalogRows = rowsAfterHeader(catalog);
  if (!catalogRows.length) {
    const found = new Map();
    rowsAfterHeader(prices).forEach(row => {
      const id = String(row[6] || '');
      const name = String(row[0] || '').trim();
      if (id && name && !found.has(id)) found.set(id, [id, name, Number(row[1]) || 0, String(row[8] || '')]);
    });
    catalogRows = Array.from(found.values());
    if (catalogRows.length) catalog.getRange(2, 1, catalogRows.length, CATALOG_HEADERS.length).setValues(catalogRows);
  }

  const items = rowsAfterHeader(catalog).filter(row => row[0] && row[1]).map(row => ({
    id: String(row[0]), name: String(row[1]), price: Number(row[2]) || 0, updatedAt: iso(row[3])
  }));
  const projects = objectRows.filter(row => row[0] && row[1]).map(row => ({
    id: String(row[0]), name: String(row[1]), note: String(row[2] || ''),
    archived: row[3] === true || String(row[3]).toLowerCase() === 'true',
    updatedAt: iso(row[4]), counts: {}
  }));
  const byId = new Map(projects.map(project => [project.id, project]));
  rowsAfterHeader(prices).forEach(row => {
    const project = byId.get(String(row[5] || DEFAULT_OBJECT_ID));
    const itemId = String(row[6] || '');
    if (project && itemId) project.counts[itemId] = Math.max(0, Math.floor(Number(row[2]) || 0));
  });
  const historyRows = rowsAfterHeader(history);
  const historyItems = historyRows.filter(row => row[0]).map(row => ({
    name: String(row[0]), date: iso(row[1]), count: Number(row[2]) || 0, delta: Number(row[3]) || 0,
    objectName: String(row[4] || 'Объект А'), objectId: String(row[5] || DEFAULT_OBJECT_ID),
    itemId: String(row[6] || ''), id: String(row[7] || Utilities.getUuid())
  }));
  return { items, projects, history: historyItems };
}

function writeState(items, projects) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const objects = ensureSheet(ss, 'objects', OBJECT_HEADERS);
  const catalog = ensureSheet(ss, 'catalog', CATALOG_HEADERS);
  const prices = ensureSheet(ss, 'prices', PRICE_HEADERS);
  writeRows(objects, OBJECT_HEADERS, projects.map(project => [
    project.id, project.name, project.note || '', Boolean(project.archived), project.updatedAt || new Date().toISOString()
  ]));
  writeRows(catalog, CATALOG_HEADERS, items.map(item => [
    item.id, item.name, Number(item.price) || 0, item.updatedAt || new Date().toISOString()
  ]));
  const priceRows = [];
  projects.forEach(project => items.forEach(item => {
    const count = Math.max(0, Math.floor(Number(project.counts && project.counts[item.id]) || 0));
    priceRows.push([
      item.name, Number(item.price) || 0, count, count * (Number(item.price) || 0),
      project.name, project.id, item.id, project.note || '', project.updatedAt || new Date().toISOString()
    ]);
  }));
  writeRows(prices, PRICE_HEADERS, priceRows);
}

function normalizeItems(values) {
  if (!Array.isArray(values)) throw new Error('Items must be an array');
  return values.filter(item => item && String(item.name || '').trim()).map(item => ({
    id: String(item.id || Utilities.getUuid()),
    name: String(item.name).trim().slice(0, 100),
    price: Math.max(0, Number(item.price) || 0),
    updatedAt: String(item.updatedAt || new Date().toISOString())
  }));
}

function normalizeProjects(values) {
  if (!Array.isArray(values)) throw new Error('Projects must be an array');
  return values.filter(project => project && String(project.name || '').trim()).map(project => {
    const counts = {};
    if (project.counts && typeof project.counts === 'object') {
      Object.keys(project.counts).forEach(id => counts[id] = Math.max(0, Math.floor(Number(project.counts[id]) || 0)));
    }
    return {
      id: String(project.id || Utilities.getUuid()),
      name: String(project.name).trim().slice(0, 100),
      note: String(project.note || '').slice(0, 1000),
      archived: Boolean(project.archived),
      updatedAt: String(project.updatedAt || new Date().toISOString()),
      counts
    };
  });
}

function migrateLegacyPrices(prices, objects, catalog) {
  const header = prices.getRange(1, 1, 1, PRICE_HEADERS.length).getValues()[0];
  const alreadyExtended = header[5] === 'objectId' && header[6] === 'itemId';
  if (alreadyExtended) return;
  const oldRows = prices.getLastRow() > 1 ? prices.getRange(2, 1, prices.getLastRow() - 1, 4).getValues() : [];
  prices.getRange(1, 1, 1, PRICE_HEADERS.length).setValues([PRICE_HEADERS]);
  const objectName = 'Объект А';
  const projectRows = rowsAfterHeader(objects);
  if (!projectRows.length) objects.getRange(2, 1, 1, OBJECT_HEADERS.length)
    .setValues([[DEFAULT_OBJECT_ID, objectName, '', false, new Date().toISOString()]]);
  const priceRows = oldRows.filter(row => String(row[0] || '').trim()).map((row, index) => [
    row[0], Number(row[1]) || 0, Math.max(0, Number(row[2]) || 0), Number(row[3]) || 0,
    objectName, DEFAULT_OBJECT_ID, `item-${index + 2}`, '', new Date().toISOString()
  ]);
  writeRows(prices, PRICE_HEADERS, priceRows);
  if (!rowsAfterHeader(catalog).length && priceRows.length) {
    writeRows(catalog, CATALOG_HEADERS, priceRows.map(row => [row[6], row[0], row[1], row[8]]));
  }
}

function migrateLegacyHistory(history, objects, catalog) {
  const header = history.getRange(1, 1, 1, HISTORY_HEADERS.length).getValues()[0];
  if (header[7] === 'entryId') return;
  const oldRows = history.getLastRow() > 1 ? history.getRange(2, 1, history.getLastRow() - 1, 4).getValues() : [];
  history.getRange(1, 1, 1, HISTORY_HEADERS.length).setValues([HISTORY_HEADERS]);
  const migrated = oldRows.filter(row => row[0]).map((row, index) => {
    const item = rowsAfterHeader(catalog).find(value => String(value[1]) === String(row[0]));
    return [row[0], row[1], row[2], row[3], 'Объект А', DEFAULT_OBJECT_ID, item ? item[0] : '', `legacy-${index + 1}`];
  });
  writeRows(history, HISTORY_HEADERS, migrated);
}

function appendHistory(entry) {
  if (!entry || !entry.name) return;
  const sheet = ensureSheet(SpreadsheetApp.getActiveSpreadsheet(), 'history', HISTORY_HEADERS);
  sheet.appendRow([
    String(entry.name), entry.date || new Date().toISOString(), Number(entry.count) || 0,
    Number(entry.delta) || 0, String(entry.objectName || ''), String(entry.objectId || ''),
    String(entry.itemId || ''), String(entry.id || Utilities.getUuid())
  ]);
}

function ensureSheet(ss, name, headers) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  return sheet;
}

function rowsAfterHeader(sheet) {
  const lastRow = sheet.getLastRow();
  return lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues() : [];
}

function writeRows(sheet, headers, rows) {
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const oldCount = sheet.getLastRow() - 1;
  if (oldCount > 0) sheet.getRange(2, 1, oldCount, headers.length).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}

function iso(value) {
  if (value instanceof Date) return value.toISOString();
  return value ? String(value) : '';
}

function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
```

The `prices` tab keeps the original first four columns (`name`, `price`, `count`, `total`) and adds `object`, `objectId`, `itemId`, `note`, and `updatedAt`. A separate `objects` tab stores object notes/archive state, `catalog` stores the shared price list, and `history` records the object with each change.

If Sheets sync is unavailable, the Mini App still works with local storage; check the web-app access setting and redeploy the latest script version. A public Apps Script URL can expose and modify the linked spreadsheet, so do not use public deployment for confidential business data.

## Local testing

From the repository directory:

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080` on a computer. On the same Wi-Fi network, open `http://<computer-ip>:8080` on a phone.

## Security and privacy

- Anyone with the deployed Apps Script URL may be able to read or modify the data, depending on Google permissions.
- Local data is stored in the current browser profile and does not automatically move to another device until the new Sheets API is deployed.
- For sensitive business information, require authentication or place the app behind a private service.
- Do not store passwords or access tokens in HTML or JavaScript.
- The repository should not contain private Sheets URLs or personal data.

## License

Released under the [MIT License](LICENSE).
