# Shop Scan

A mobile-first SKU intake app. Scan a barcode with the rear camera, capture or choose a product photo, then review the SKU and product name before saving.

- The default **Retail** scan mode reads UPC and EAN. Use **Other codes** for internal Code 128 or QR labels. Aim at one barcode and hold the phone steady. On a box with multiple codes, use the code marked UPC or EAN for the shared product.
- Tesseract runs English OCR inside the browser. The app checks the full label and can re-read the small print. It suggests the product name, brand, pack size, and category from recognized text. Review suggestions and fill any missing details before saving. Camera images stay on the device.
- IndexedDB stores the items and photos on that browser. Duplicate SKUs and barcodes are rejected. CSV export contains item details and excludes photos.

For local development, run `python3 -m http.server 8090` in this directory and open `http://localhost:8090/`. Mobile camera access requires serving the app over HTTPS. A static host can publish the repository root. Keep the `vendor/` directory alongside `index.html`.

## Bundled components

- ZXing Browser 0.1.5 from npm
- Tesseract.js 6.0.1 and Tesseract.js Core 6.0.0 from npm
- Tesseract.js English model from the `4.0.0_best_int` directory of [naptha/tessdata](https://github.com/naptha/tessdata)

See `vendor/` for the upstream licenses.
