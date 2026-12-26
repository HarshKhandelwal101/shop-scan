# Shop Scan

A mobile-first app for grocery inventory and bill history.

- The default **Retail** scan mode reads UPC and EAN. Use **Other codes** for internal Code 128 or QR labels. Aim at one barcode and hold the phone steady. On a box with multiple codes, use the code marked UPC or EAN for the shared product.
- Capture or choose a product photo and review the suggested name, brand, pack size, and category. English OCR runs in the browser. The optional private server can use AI vision to interpret packaging and leaves uncertain fields for review.
- Import a supplier catalog you have permission to use. Search by name or match an exact retail barcode, then edit any suggestion before saving it as an item.
- Open **Bills** to capture a handwritten bill or load a JSON draft. Review the item names, quantities, rates, and line totals. The app flags discrepancies against the written total. Hindi text is kept in the saved bill. Automatic transcription requires the private vision server.
- GitHub Pages stores items, product photos, catalogs, and bills in IndexedDB on that browser. The [private server](server/README.md) supports local SQLite or shared PostgreSQL on Render and Neon. Use **Download backup** and **Import backup** to transfer saved inventory, product photos, and bills to the shared server.

## Catalog CSV

Use these columns. Only `name` is required. Preserve leading zeroes in barcode values.

```csv
name,sku,barcode,brand,pack_size,category
Assam Tea,TEA-250,,Example Brand,250 g,Tea
```

## Local development

For local development, run `python3 -m http.server 8090` in this directory and open `http://localhost:8090/`. Mobile camera access requires serving the app over HTTPS. A static host can publish the repository root. Keep the `vendor/` directory alongside `index.html`.

## Bundled components

- ZXing Browser 0.1.5 from npm
- Tesseract.js 6.0.1 and Tesseract.js Core 6.0.0 from npm
- Tesseract.js English model from the `4.0.0_best_int` directory of [naptha/tessdata](https://github.com/naptha/tessdata)

See `vendor/` for the upstream licenses.
