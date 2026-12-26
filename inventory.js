const STORE = "items";

function openInventory() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("shop-scan-inventory", 2);
        request.onupgradeneeded = ({oldVersion}) => {
            if (oldVersion < 1) {
                const items = request.result.createObjectStore(STORE, {keyPath: "key"});
                items.createIndex("barcode", "barcode", {unique: true});
            }
            request.result.createObjectStore("bills", {keyPath: "id"});
            request.result.createObjectStore("catalog", {keyPath: "key"});
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Close other Shop Scan tabs and refresh."));
    });
}

export async function dbOperation(collection, mode, operation) {
    const db = await openInventory();
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction(collection, mode);
            transaction.onabort = () => reject(transaction.error);
            const request = operation(transaction.objectStore(collection));
            transaction.oncomplete = () => resolve(request?.result);
        });
    } finally {
        db.close();
    }
}

export function addItem(item) {
    return dbOperation(STORE, "readwrite", (store) => store.add(item));
}

export function listItems() {
    return dbOperation(STORE, "readonly", (store) => store.getAll());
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
