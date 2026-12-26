import {addItem as browserAddItem, listItems as browserListItems, dbOperation} from "./inventory.js?v=3";

async function api(path, payload) {
    const options = payload === undefined ? {} : {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload),
    };
    const response = await fetch("./api/" + path, {...options, cache: "no-store"});
    if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw new Error(details.error ?? "Shop Scan server could not complete this request.", {cause: response.status});
    }
    return response.json();
}

export const capabilities = api("status").catch((error) => {
    if (error.cause === 404) return {storage: "browser", vision: false};
    throw error;
});

export function jpegData(canvas) {
    return canvas.toDataURL("image/jpeg", 0.86);
}

export function blobData(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export async function addItem(item) {
    if ((await capabilities).storage === "browser") return browserAddItem(item);
    return api("items", {...item, photo: item.photo ? await blobData(item.photo) : undefined});
}

export async function listItems() {
    return (await capabilities).storage === "browser" ? browserListItems() : api("items");
}

export async function addBill(bill) {
    if ((await capabilities).storage !== "browser") return api("bills", bill);
    return dbOperation("bills", "readwrite", (store) => store.add(bill));
}

export async function listBills() {
    if ((await capabilities).storage !== "browser") return api("bills");
    return dbOperation("bills", "readonly", (store) => store.getAll());
}

export async function makeBackup() {
    const [items, bills] = await Promise.all([browserListItems(), listBills()]);
    const records = await Promise.all(items.map(async ({photo, ...item}) => ({
        ...item, photo: photo ? await blobData(photo) : undefined,
    })));
    return {format: "shop-scan-backup", version: 1, items: records, bills};
}

export async function restoreBackup(data, report) {
    if (data?.format !== "shop-scan-backup" || data.version !== 1
        || !Array.isArray(data.items) || !Array.isArray(data.bills)
        || [...data.items, ...data.bills].some((record) => !record || typeof record !== "object")
        || data.bills.some((bill) => typeof bill.id !== "string" || !bill.id)) {
        throw new Error("Choose a valid Shop Scan backup.");
    }
    let added = 0;
    let skipped = 0;
    const total = data.items.length + data.bills.length;
    for (const collection of ["items", "bills"]) {
        for (const record of data[collection]) {
            try {
                await api(collection, record);
                added++;
            } catch (error) {
                if (error.cause !== 409) {
                    throw new Error(`Import stopped after ${added} added and ${skipped} already saved. ${error.message}`);
                }
                skipped++;
            }
            report(added + skipped, total);
        }
    }
    return {added, skipped};
}

export async function importCatalog(items) {
    if ((await capabilities).storage !== "browser") return api("catalog", {items});
    return dbOperation("catalog", "readwrite", (store) => {
        for (const item of items) store.put(item);
    });
}

export async function listCatalog() {
    if ((await capabilities).storage !== "browser") return api("catalog");
    return dbOperation("catalog", "readonly", (store) => store.getAll());
}

export async function analyzePhoto(kind, image) {
    if (!(await capabilities).vision) throw new Error("Vision is available on a Shop Scan server with an API key.");
    return api("vision/" + kind, {photo: image, sendToCloudflare: true});
}
