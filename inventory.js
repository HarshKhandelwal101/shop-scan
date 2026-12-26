const STORE = "items";

function openInventory() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("shop-scan-inventory", 1);
        request.onupgradeneeded = () => {
            const items = request.result.createObjectStore(STORE, {keyPath: "key"});
            items.createIndex("barcode", "barcode", {unique: true});
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export async function addItem(item) {
    const db = await openInventory();
    try {
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE, "readwrite");
            transaction.oncomplete = resolve;
            transaction.onabort = () => reject(transaction.error);
            transaction.objectStore(STORE).add(item);
        });
    } finally {
        db.close();
    }
}

export async function listItems() {
    const db = await openInventory();
    try {
        return await new Promise((resolve, reject) => {
            const request = db.transaction(STORE).objectStore(STORE).getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    } finally {
        db.close();
    }
}

export function exportInventory(items) {
    const csvCell = (value) => {
        let text = String(value ?? "");
        if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
        return '"' + text.replaceAll('"', '""') + '"';
    };
    const rows = items.map(({sku, name, barcode, brand, packSize, category, addedAt}) =>
        [sku, name, barcode, brand, packSize, category, addedAt].map(csvCell).join(","));
    return ["SKU,Product name,Barcode,Brand,Pack size,Category,Added at", ...rows].join("\r\n");
}
