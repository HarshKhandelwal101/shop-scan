# Shop Scan

A mobile-first SKU intake app. Scan a barcode with the rear camera, capture or choose a product photo, then review the SKU and product name before saving.

- ZXing reads barcodes, including common UPC, EAN, Code 128, and QR formats. Review whether a scanned code is the shop's SKU or a separate retail barcode.
- Tesseract runs English OCR inside the browser. It looks for a printed SKU or item code and suggests a product name from the label. Scanning, OCR, and photos stay on the device.
- IndexedDB stores the items and photos on that browser. Duplicate SKUs and barcodes are rejected. CSV export contains item details and excludes photos.

For local development, run `python3 -m http.server 8090` in this directory and open `http://localhost:8090/`. Mobile camera access requires serving the app over HTTPS. A static host can publish the repository root. Keep the `vendor/` directory alongside `index.html`.

## Bundled components

- ZXing Browser 0.1.5 from npm
- Tesseract.js 6.0.1 and Tesseract.js Core 6.0.0 from npm
- Tesseract.js English model from the `4.0.0_best_int` directory of [naptha/tessdata](https://github.com/naptha/tessdata)

See `vendor/` for the upstream licenses.
