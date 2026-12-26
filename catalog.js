import {importCatalog, listCatalog} from "./data.js?v=3";

const MAX_ROWS = 5000;
const FIELD_NAMES = {
    name: ["name", "product", "productname", "item", "itemname", "title"],
    sku: ["sku", "itemcode", "productcode"],
    barcode: ["barcode", "ean", "upc", "gtin"],
    brand: ["brand"],
    packSize: ["packsize", "size", "netquantity", "netweight"],
    category: ["category", "department"],
};
const LIMIT = {name: 150, sku: 80, barcode: 128, brand: 80, packSize: 50, category: 80};
const clean = (text) => text.normalize("NFKC").toLowerCase().trim();
const words = (text) => new Set(clean(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
const barcodeKey = (text) => /^\d{8}$|^\d{12,14}$/.test(text) ? text.padStart(14, "0") : text.toLowerCase();

function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    let closed = false;
    text = text.replace(/^\uFEFF/, "");
    for (let i = 0; i <= text.length; i++) {
        const char = text[i] ?? "\n";
        if (quoted) {
            if (char === '"' && text[i + 1] === '"') {
                field += '"';
                i++;
            } else if (char === '"') {
                quoted = false;
                closed = true;
            } else {
                field += char;
            }
        } else if (char === "," || char === "\n" || char === "\r") {
            row.push(field.trim());
            field = "";
            closed = false;
            if (char !== ",") {
                if (char === "\r" && text[i + 1] === "\n") i++;
                if (row.some(Boolean)) rows.push(row);
                row = [];
            }
        } else if (char === '"' && !field && !closed) {
            quoted = true;
        } else if (char === '"' || closed) {
            throw new Error("This CSV has a malformed quoted field.");
        } else {
            field += char;
        }
    }
    if (quoted) throw new Error("This CSV has an unclosed quoted field.");
    return rows;
}

export function catalogFromCsv(text, source) {
    const [head = [], ...rows] = parseCsv(text);
    const headers = head.map((column) => clean(column).replace(/[^a-z0-9]/g, ""));
    const columns = Object.fromEntries(Object.entries(FIELD_NAMES).map(([key, aliases]) =>
        [key, headers.findIndex((header) => aliases.includes(header))]));
    if (columns.name < 0 || rows.length === 0 || rows.length > MAX_ROWS) {
        throw new Error("Use a CSV with a name column and 1 to 5,000 product rows.");
    }
    const catalog = new Map();
    for (const row of rows) {
        const item = Object.fromEntries(Object.entries(columns).map(([key, index]) =>
            [key, (row[index] ?? "").slice(0, LIMIT[key])]));
        if (!item.name) continue;
        item.source = source.slice(0, 120);
        // Keep variants with the same name distinct by pack size.
        item.key = [item.source, item.barcode || item.sku || item.name, item.brand, item.packSize]
            .map(clean).join("\u001f");
        catalog.set(item.key, item);
    }
    if (!catalog.size) throw new Error("No product names were found in the CSV.");
    return [...catalog.values()];
}

export function rankCatalog(items, query) {
    const exact = barcodeKey(clean(query.barcode ?? ""));
    const tokens = words([query.name, query.brand, query.packSize].filter(Boolean).join(" "));
    const sameBarcode = exact ? items.filter((item) => item.barcode && barcodeKey(clean(item.barcode)) === exact) : [];
    if (sameBarcode.length) return sameBarcode.slice(0, 5).map((item) => ({item, exact: true}));
    if (!tokens.size) return [];

    return items.map((item) => {
        const candidate = words([item.name, item.brand, item.packSize].filter(Boolean).join(" "));
        const overlap = [...tokens].filter((word) => candidate.has(word)).length;
        const name = clean(query.name ?? "");
        const nameBoost = name.length >= 4 && clean(item.name).includes(name) ? 0.4 : 0;
        return {item, exact: false, score: overlap / (tokens.size + candidate.size - overlap) + nameBoost};
    }).filter(({score}) => score >= 0.33)
        .sort((a, b) => b.score - a.score).slice(0, 5);
}

export function setupCatalog({currentItem, onPick}) {
    const form = document.querySelector("#catalog-search");
    const upload = document.querySelector("#catalog-csv");
    const status = document.querySelector("#catalog-status");
    const list = document.querySelector("#catalog-results");
    const summary = document.querySelector("#catalog-count");
    let items = [];

    function render(query) {
        list.replaceChildren();
        for (const {item, exact} of rankCatalog(items, query)) {
            const li = document.createElement("li");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "button secondary catalog-result";
            const title = document.createElement("strong");
            title.textContent = item.name;
            const details = document.createElement("span");
            details.textContent = [exact ? "Exact barcode" : "", item.brand, item.packSize, item.source]
                .filter(Boolean).join(" · ");
            button.append(title, details);
            button.addEventListener("click", () => {
                onPick(item);
                status.textContent = "Catalog suggestion copied into Item details. Review it before saving.";
            });
            li.append(button);
            list.append(li);
        }
    }

    async function refresh() {
        items = await listCatalog();
        summary.textContent = items.length + " catalog items";
        render(currentItem());
    }
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const text = form.elements.catalogQuery.value.trim();
        render(text ? {name: text} : currentItem());
        status.textContent = list.children.length
            ? "Select a result to use it as a draft."
            : "No matching products in the imported catalogs.";
    });
    upload.addEventListener("change", async () => {
        const file = upload.files[0];
        upload.value = "";
        if (!file) return;
        upload.disabled = true;
        try {
            if (file.size > 2_000_000) throw new Error("Use a catalog CSV under 2 MB.");
            const rows = catalogFromCsv(await file.text(), file.name.replace(/\.csv$/i, ""));
            const uniqueKeys = new Set(items.map(({key}) => key));
            rows.forEach(({key}) => uniqueKeys.add(key));
            if (uniqueKeys.size > MAX_ROWS) throw new Error("This app supports up to 5,000 catalog entries total.");
            await importCatalog(rows);
            await refresh();
            status.textContent = "Imported " + rows.length + " catalog entries.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            upload.disabled = false;
        }
    });
    refresh().catch(() => { status.textContent = "Catalog storage is unavailable."; });
    return () => render(currentItem());
}
