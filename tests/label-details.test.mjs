import assert from "node:assert/strict";
import test from "node:test";
import {suggestDetails, validRetailBarcode} from "../label-details.js";
import {exportInventory} from "../inventory.js";

const readable = (...lines) => lines.map((text) => ({text, confidence: 90}));

test("a phone label uses UPC and model details without treating storage or regulatory data as pack size", () => {
    const details = suggestDetails(readable(
        "SAR value 1 g",
        "iPhone 15, Black",
        "iPhone 15, Black, 128GB",
        "IMEI 000000000000000",
        "UPC 0 36000 29145 2",
    ));
    assert.deepEqual(details, {
        sku: "", name: "iPhone 15, Black, 128 GB", brand: "Apple",
        packSize: "", category: "Mobile phones", barcode: "036000291452",
    });
    assert.equal(validRetailBarcode("036000291453"), false);
});

test("a grocery label suggests the explicit brand and pack quantity", () => {
    assert.deepEqual(suggestDetails(readable(
        "Product: Assam Tea", "SKU: TEA-250", "Brand: Sample Brand",
        "Net Weight: 6 × 250 g", "Per serving 100 g",
    )), {
        sku: "TEA-250", name: "Assam Tea", brand: "Sample Brand",
        packSize: "6 × 250 g", category: "Beverages", barcode: "",
    });
});

test("poor text and conflicting quantities leave uncertain fields empty", () => {
    assert.equal(suggestDetails([{text: "unreliable words", confidence: 55}]).name, "");
    assert.equal(suggestDetails(readable("Assam Tea", "Net 100 g", "Net 200 g")).packSize, "");
});

test("CSV includes reviewed attributes and existing rows without attributes", () => {
    const csv = exportInventory([
        {sku: "001", name: "Assam Tea", brand: "Tea Co", packSize: "250 g", category: "Beverages"},
        {sku: "002", name: "Existing item"},
    ]);
    assert.match(csv, /"001","Assam Tea","","Tea Co","250 g","Beverages",""/);
    assert.match(csv, /"002","Existing item","","","","",""/);
});
