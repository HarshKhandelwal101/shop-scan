import {exportInventory} from "./inventory.js?v=3";
import {addItem, analyzePhoto, blobData, capabilities, listItems, makeBackup, restoreBackup} from "./data.js?v=5";
import {setupCatalog} from "./catalog.js?v=5";
import {barcodeScanner, makeFrame, readBarcode, readLabel, readPhotoBarcode} from "./recognize.js?v=3";

const byId = (id) => document.getElementById(id);
const video = byId("video");
const preview = byId("preview");
const camera = byId("camera");
const capture = byId("capture");
const photo = byId("photo");
const state = byId("capture-state");
const form = byId("item-form");
const sku = byId("sku");
const name = byId("name");
const barcode = byId("barcode");
const barcodeMode = byId("barcode-mode");
const brand = byId("brand");
const packSize = byId("pack-size");
const category = byId("category");
const scanStatus = byId("scan-status");
const saveStatus = byId("save-status");
const search = byId("search");
const exportButton = byId("export");
const visionButton = byId("read-product");

let stream;
let scanTimer;
let photoBlob;
let photoURL;
let items = [];
let itemURLs = [];
let autoSku = "";
const photoSuggestions = new Map();
let processing = false;
let saving = false;
let visionAvailable = false;

const updateCatalog = setupCatalog({
    currentItem: () => ({name: name.value, brand: brand.value, barcode: barcode.value, packSize: packSize.value}),
    onPick: (item) => {
        for (const [field, value] of [
            [name, item.name], [brand, item.brand], [packSize, item.packSize], [category, item.category],
        ]) {
            if (!value) continue;
            field.value = value;
            photoSuggestions.delete(field);
        }
        if (item.sku && (!sku.value || sku.value === autoSku)) {
            sku.value = item.sku;
            autoSku = "";
            photoSuggestions.delete(sku);
        }
        if (!barcode.value && item.barcode) barcode.value = item.barcode;
    },
});

function status(element, message, error = false) {
    element.textContent = message;
    element.dataset.error = String(error);
}

function stopCamera() {
    clearInterval(scanTimer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.srcObject = null;
    video.hidden = true;
    preview.hidden = !photoBlob;
    capture.hidden = true;
    barcodeMode.disabled = processing;
    camera.textContent = "Start camera";
    state.textContent = photoBlob ? "Photo ready" : "Camera off";
    byId("scan-target").hidden = Boolean(photoBlob);
    byId("frame-hint").hidden = Boolean(photoBlob);
}

function applyBarcode(value, fromPhoto = false) {
    if (!value || value.length > barcode.maxLength) return false;
    if (barcode.value && barcode.value !== value) return false;
    if (!barcode.value && fromPhoto) photoSuggestions.set(barcode, value);
    barcode.value = value;
    if (!sku.value && value.length <= sku.maxLength) {
        sku.value = value;
        autoSku = value;
        if (fromPhoto) photoSuggestions.set(sku, value);
    }
    return true;
}

function suggest(field, value) {
    if (field.value || !value) return false;
    const clipped = value.slice(0, field.maxLength);
    field.value = clipped;
    photoSuggestions.set(field, clipped);
    return true;
}

async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
        status(scanStatus, "Live camera requires HTTPS and a supported browser. You can still choose a photo.", true);
        return;
    }
    camera.disabled = true;
    barcodeMode.disabled = true;
    const mode = barcodeMode.value;
    status(scanStatus, "Opening camera…");
    let opened;
    try {
        opened = await navigator.mediaDevices.getUserMedia({
            video: {facingMode: {ideal: "environment"}, width: {ideal: 1920}, height: {ideal: 1080}}, audio: false,
        });
        if (document.hidden) {
            opened.getTracks().forEach((track) => track.stop());
            barcodeMode.disabled = false;
            status(scanStatus, "Return to this tab and start the camera again.");
            return;
        }
        stream = opened;
        video.srcObject = opened;
        video.hidden = false;
        preview.hidden = true;
        await video.play();
        if (stream !== opened) return;
        capture.hidden = false;
        camera.textContent = "Stop camera";
        state.textContent = "Camera on";
        const track = opened.getVideoTracks()[0];
        if (track?.getCapabilities?.().focusMode?.includes("continuous")) {
            track.applyConstraints({advanced: [{focusMode: "continuous"}]}).catch(() => {});
        }
        byId("scan-target").hidden = false;
        byId("frame-hint").hidden = true;
        status(scanStatus, "Hold the barcode steady or capture the label for text recognition.");
        try {
            const reader = await barcodeScanner(mode);
            if (stream !== opened) return;
            let previous = "";
            let frameNumber = 0;
            scanTimer = setInterval(() => {
                if (!video.videoWidth || video.readyState < 2) return;
                try {
                    const region = ++frameNumber % 4 === 0 ? undefined : [0.12, 0.24, 0.88, 0.76];
                    const frame = makeFrame(video, video.videoWidth, video.videoHeight, 1400, region);
                    const result = readBarcode(reader, frame, mode);
                    if (!result) return;
                    if (result !== previous) {
                        previous = result;
                        return;
                    }
                    clearInterval(scanTimer);
                    if (applyBarcode(result)) {
                        status(scanStatus, "Barcode found. Capture the label for the product name, or enter it below.");
                        updateCatalog();
                    } else {
                        status(scanStatus, "A different barcode was found. Clear the barcode field to scan it.");
                    }
                } catch {
                    clearInterval(scanTimer);
                    status(scanStatus, "Live barcode reading stopped. Capture a label or enter the barcode.");
                }
            }, 280);
        } catch {
            status(scanStatus, "Live barcode reading is unavailable. Capture a label or enter the barcode.");
        }
    } catch (error) {
        stopCamera();
        status(scanStatus, error.name === "NotAllowedError"
            ? "Camera access was denied. Allow it in browser settings or choose a photo."
            : "The camera could not open. Choose a photo instead.", true);
    } finally {
        camera.disabled = false;
    }
}

function showPhoto(blob) {
    if (photoURL) URL.revokeObjectURL(photoURL);
    photoBlob = blob;
    photoURL = URL.createObjectURL(blob);
    preview.src = photoURL;
    preview.hidden = false;
    byId("scan-target").hidden = true;
    byId("frame-hint").hidden = true;
    state.textContent = "Photo ready";
}

async function captureLabel(getFrame) {
    if (processing || saving) return;
    processing = true;
    capture.disabled = true;
    camera.disabled = true;
    photo.disabled = true;
    barcodeMode.disabled = true;
    const mode = barcodeMode.value;
    form.querySelector("button").disabled = true;
    status(scanStatus, "Reading label text…");
    try {
        const canvas = await getFrame();
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
        if (!blob) throw new Error("The photo could not be prepared.");
        stopCamera();
        showPhoto(blob);
        for (const [field, value] of photoSuggestions) {
            if (field.value === value) {
                field.value = "";
                if (field === sku) autoSku = "";
            }
        }
        photoSuggestions.clear();
        const photoBarcode = await readPhotoBarcode(canvas, mode).catch(() => "");
        let foundBarcode = applyBarcode(photoBarcode, true);
        let draft;
        try {
            draft = await readLabel(canvas, (message) => status(scanStatus, message));
        } catch {
            status(scanStatus, foundBarcode
                ? "Barcode found. Label text could not be read. Enter the product name to continue."
                : "Label text could not be read. Try a sharper photo or enter the details.", true);
            return;
        }
        if (mode === "retail" && !photoBarcode) foundBarcode = applyBarcode(draft.barcode, true);
        if (draft.sku && sku.value === autoSku) sku.value = "";
        if (suggest(sku, draft.sku)) {
            autoSku = "";
        }
        const suggested = [
            suggest(name, draft.name), suggest(brand, draft.brand),
            suggest(packSize, draft.packSize), suggest(category, draft.category),
        ].some(Boolean);
        status(scanStatus, draft.sku || suggested || foundBarcode
            ? "Suggestions are ready. Review item details before saving."
            : "No reliable details found. Crop to the printed label and try again, or enter the fields.");
    } catch (error) {
        status(scanStatus, error.message || "The photo could not be opened.", true);
    } finally {
        processing = false;
        capture.disabled = false;
        camera.disabled = false;
        photo.disabled = false;
        barcodeMode.disabled = Boolean(stream);
        form.querySelector("button").disabled = false;
        visionButton.disabled = !visionAvailable || !photoBlob;
        updateCatalog();
    }
}

visionButton.addEventListener("click", async () => {
    if (!photoBlob || !visionAvailable || processing || saving) return;
    if (!window.confirm("Send this product photo to Cloudflare Workers AI for an editable suggestion?")) return;
    processing = true;
    visionButton.disabled = true;
    photo.disabled = true;
    capture.disabled = true;
    form.querySelector("button").disabled = true;
    status(scanStatus, "Looking at the packaging…");
    try {
        const draft = await analyzePhoto("product", await blobData(photoBlob));
        let changed = false;
        for (const [field, value] of [
            [name, draft.name], [brand, draft.brand], [packSize, draft.packSize], [category, draft.category],
        ]) {
            if (field.value === photoSuggestions.get(field)) {
                field.value = "";
                photoSuggestions.delete(field);
            }
            if (typeof value !== "string" || !value.trim()) continue;
            if (suggest(field, value.trim())) changed = true;
        }
        const message = changed ? "Review the vision suggestions before saving." : "Vision could not confirm more details. Fill any missing fields.";
        status(scanStatus, [message, draft.notes].filter(Boolean).join(" "));
    } catch (error) {
        status(scanStatus, error.message, true);
    } finally {
        processing = false;
        visionButton.disabled = false;
        photo.disabled = false;
        capture.disabled = false;
        form.querySelector("button").disabled = false;
        updateCatalog();
    }
});

async function frameFromFile(file) {
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return makeFrame(image, image.naturalWidth, image.naturalHeight, 2200);
    } catch {
        throw new Error("This photo could not be opened. Try a JPEG, PNG, or a new camera photo.");
    } finally {
        URL.revokeObjectURL(url);
    }
}

camera.addEventListener("click", () => stream ? stopCamera() : startCamera());
capture.addEventListener("click", () => {
    if (video.videoWidth) captureLabel(() => makeFrame(video, video.videoWidth, video.videoHeight, 2200));
});
photo.addEventListener("change", () => {
    const file = photo.files[0];
    photo.value = "";
    if (file) captureLabel(() => frameFromFile(file));
});
for (const field of [sku, name, barcode, brand, packSize, category]) {
    field.addEventListener("input", () => {
        photoSuggestions.delete(field);
        if (field === sku) autoSku = "";
        if (field === barcode) updateCatalog();
    });
}
document.addEventListener("visibilitychange", () => { if (document.hidden) stopCamera(); });
window.addEventListener("pagehide", stopCamera);

function renderItems() {
    const needle = search.value.trim().toLowerCase();
    const filtered = items.filter((item) => [item.sku, item.name, item.barcode, item.brand, item.packSize, item.category]
        .some((field) => (field ?? "").toLowerCase().includes(needle)));
    itemURLs.forEach((url) => URL.revokeObjectURL(url));
    itemURLs = [];

    const rows = document.createDocumentFragment();
    for (const item of filtered) {
        const row = document.createElement("li");
        row.className = "item-row";
        const hasPhoto = item.photo || item.photoUrl;
        const image = document.createElement(hasPhoto ? "img" : "span");
        image.className = hasPhoto ? "thumb" : "thumb-placeholder";
        if (hasPhoto) {
            image.alt = "";
            image.loading = "lazy";
            image.src = item.photoUrl ?? URL.createObjectURL(item.photo);
            if (item.photo) itemURLs.push(image.src);
        } else {
            image.setAttribute("aria-hidden", "true");
            image.textContent = "▥";
        }
        const details = document.createElement("div");
        details.className = "item-text";
        const title = document.createElement("span");
        title.className = "item-name";
        title.textContent = item.name;
        const codes = document.createElement("span");
        codes.className = "item-codes";
        codes.textContent = "SKU " + item.sku
            + (item.barcode && item.barcode !== item.sku ? " · Barcode " + item.barcode : "");
        details.append(title, codes);
        const metadata = [item.brand, item.packSize, item.category].filter(Boolean);
        if (metadata.length) {
            const extra = document.createElement("span");
            extra.className = "item-meta";
            extra.textContent = metadata.join(" · ");
            details.append(extra);
        }
        row.append(image, details);
        rows.append(row);
    }
    byId("item-list").replaceChildren(rows);
    byId("nav-count").textContent = items.length;
    byId("empty").hidden = Boolean(filtered.length);
    byId("empty").textContent = items.length ? "No matching items." : "Scan or add your first item to start the inventory.";
    exportButton.disabled = !items.length;
}

async function reloadItems() {
    items = (await listItems()).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    renderItems();
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || processing) return;
    const item = {
        key: sku.value.trim().normalize("NFKC").toLowerCase(),
        sku: sku.value.trim(),
        name: name.value.trim(),
        addedAt: new Date().toISOString(),
    };
    if (!item.sku || !item.name) {
        status(saveStatus, "Enter a SKU and product name.", true);
        return;
    }
    if (barcode.value.trim()) item.barcode = barcode.value.trim();
    for (const field of [brand, packSize, category]) {
        if (field.value.trim()) item[field.name] = field.value.trim();
    }
    if (photoBlob) item.photo = photoBlob;
    saving = true;
    const save = form.querySelector("button");
    save.disabled = true;
    try {
        await addItem(item);
    } catch (error) {
        status(saveStatus, error?.name === "ConstraintError" || error?.cause === 409
            ? "This SKU or barcode is already in your inventory."
            : error?.message || "Could not save the item. Check your storage connection.", true);
        return;
    } finally {
        saving = false;
        save.disabled = false;
    }
    form.reset();
    autoSku = "";
    photoSuggestions.clear();
    photoBlob = undefined;
    visionButton.disabled = true;
    if (photoURL) URL.revokeObjectURL(photoURL);
    photoURL = undefined;
    preview.removeAttribute("src");
    preview.hidden = true;
    stopCamera();
    status(scanStatus, "Ready for the next item.");
    status(saveStatus, item.sku + " saved.");
    search.value = "";
    updateCatalog();
    await reloadItems().catch(() => status(saveStatus, "Item saved. Refresh the page to see it.", true));
});

search.addEventListener("input", renderItems);
exportButton.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob(["\uFEFF", exportInventory(items)], {type: "text/csv;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "shop-scan-inventory.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});
capabilities.then(({storage, vision}) => {
    visionAvailable = vision;
    visionButton.hidden = !vision;
    const messages = {
        browser: "Items, catalogs, and bills are saved in this browser on this device.",
        sqlite: "Items, catalogs, and reviewed bills are saved in the shop database.",
        postgres: "Items, catalogs, and bills are saved to your shared shop database.",
    };
    byId("storage-mode").textContent = messages[storage];
    byId("data-transfer").hidden = false;
    byId("export-backup").hidden = storage !== "browser";
    byId("import-backup").hidden = storage === "browser";
}).catch(() => { byId("storage-mode").textContent = "Storage connection unavailable."; });

const backupFile = byId("backup-file");
const transferStatus = byId("transfer-status");
byId("export-backup").addEventListener("click", async () => {
    try {
        const data = await makeBackup();
        const url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type: "application/json"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = "shop-scan-backup.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        transferStatus.textContent = "Backup includes saved items, product photos, and bills.";
    } catch (error) {
        transferStatus.textContent = error.message || "Could not download the backup.";
    }
});
byId("import-backup").addEventListener("click", () => backupFile.click());
backupFile.addEventListener("change", async () => {
    const [file] = backupFile.files;
    if (!file) return;
    const button = byId("import-backup");
    button.disabled = true;
    try {
        const backup = JSON.parse(await file.text());
        const result = await restoreBackup(backup, (current, total) => {
            transferStatus.textContent = `Importing ${current} of ${total} records…`;
        });
        transferStatus.textContent = `Imported ${result.added}. Skipped ${result.skipped} already saved.`;
    } catch (error) {
        transferStatus.textContent = error.message || "Could not import the backup.";
    } finally {
        button.disabled = false;
        backupFile.value = "";
        await reloadItems().catch(() => status(saveStatus, "Refresh to see imported items.", true));
        document.dispatchEvent(new Event("shop-scan:refresh-bills"));
    }
});
reloadItems().catch(() => status(saveStatus, "Inventory storage is unavailable.", true));
