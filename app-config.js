// Copy this file to your own deployment and change only the values below.
// Use the deployed Apps Script URL to synchronize objects, prices, and counts with Google Sheets.
window.HOLE_CALCULATOR_CONFIG = {
    title: "Калькулятор отверстий",
    totalLabel: "Итого по объекту",
    currencyCode: "UZS",
    currencySymbol: "sum",
    locale: "ru-UZ",
    unitLabel: "шт.",

    // Replace this with the /exec URL of your Google Apps Script web app.
    scriptUrl: "https://script.google.com/macros/s/AKfycbz3djqg9ltQw0XYPyi3JJsvgwRayg7vtMBLu9gcLGpqARHNFutsDSqtFz3bTkZcAx_fYg/exec",

    // Optional offline fallback used when the sheet/API is unavailable.
    fallbackItems: []
};
