import {addItem, exportInventory, listItems} from "./inventory.js";
import {barcodeScanner, readBarcode, readLabel, suggestDetails} from "./recognize.js";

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
const scanStatus = byId("scan-status");
const saveStatus = byId("save-status");
const search = byId("search");
const exportButton = byId("export");

let stream;
let scanTimer;
let photoBlob;
let photoURL;
let items = [];
let itemURLs = [];
let autoSku = "";
let processing = false;
let saving = false;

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
    camera.textContent = "Start camera";
    state.textContent = photoBlob ? "Photo ready" : "Camera off";
    byId("scan-target").hidden = Boolean(photoBlob);
    byId("frame-hint").hidden = Boolean(photoBlob);
}

function applyBarcode(value) {
    if (!value || value.length > barcode.maxLength) return false;
    if (barcode.value && barcode.value !== value) return false;
    barcode.value = value;
    if (!sku.value && value.length <= sku.maxLength) {
        sku.value = value;
        autoSku = value;
    }
    return true;
}

function makeFrame(image, width, height, limit) {
    const ratio = Math.min(1, limit / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
}

async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
        status(scanStatus, "Live camera requires HTTPS and a supported browser. You can still choose a photo.", true);
        return;
    }
    camera.disabled = true;
    status(scanStatus, "Opening camera…");
    let opened;
    try {
        opened = await navigator.mediaDevices.getUserMedia({
            video: {facingMode: {ideal: "environment"}, width: {ideal: 1280}}, audio: false,
        });
        if (document.hidden) {
            opened.getTracks().forEach((track) => track.stop());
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
        byId("scan-target").hidden = false;
        byId("frame-hint").hidden = true;
        status(scanStatus, "Hold the barcode steady or capture the label for text recognition.");
        try {
            const reader = await barcodeScanner();
            if (stream !== opened) return;
            scanTimer = setInterval(() => {
                if (!video.videoWidth || video.readyState < 2) return;
                try {
                    const frame = makeFrame(video, video.videoWidth, video.videoHeight, 1050);
                    const result = readBarcode(reader, frame);
                    if (!result) return;
                    clearInterval(scanTimer);
                    if (applyBarcode(result)) {
                        status(scanStatus, "Barcode found. Capture the label for the product name, or enter it below.");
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
    form.querySelector("button").disabled = true;
    const enteredSku = sku.value;
    const enteredName = name.value;
    status(scanStatus, "Reading label text…");
    try {
        const canvas = await getFrame();
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
        if (!blob) throw new Error("The photo could not be prepared.");
        stopCamera();
        showPhoto(blob);
        const photoBarcode = await barcodeScanner().then((reader) => readBarcode(reader, canvas)).catch(() => "");
        const foundBarcode = applyBarcode(photoBarcode);
        let recognized;
        try {
            recognized = await readLabel(canvas, (progress) => status(scanStatus, "Reading label text… " + progress + "%"));
        } catch {
            status(scanStatus, foundBarcode
                ? "Barcode found. Label text could not be read. Enter the product name to continue."
                : "Label text could not be read. Try a sharper photo or enter the details.", true);
            return;
        }
        const draft = suggestDetails(recognized);
        if (draft.sku && (!sku.value || (sku.value === autoSku && (!enteredSku || enteredSku === autoSku)))) {
            sku.value = draft.sku.slice(0, sku.maxLength);
            autoSku = "";
        }
        if (draft.name && !enteredName && !name.value) name.value = draft.name.slice(0, name.maxLength);
        status(scanStatus, draft.sku || draft.name || foundBarcode
            ? "Suggestions are ready. Review item details before saving."
            : "No readable details found. Try a sharper photo or enter the fields.");
    } catch (error) {
        status(scanStatus, error.message || "The photo could not be opened.", true);
    } finally {
        processing = false;
        capture.disabled = false;
        camera.disabled = false;
        photo.disabled = false;
        form.querySelector("button").disabled = false;
    }
}

async function frameFromFile(file) {
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return makeFrame(image, image.naturalWidth, image.naturalHeight, 1600);
    } catch {
        throw new Error("This photo could not be opened. Try a JPEG, PNG, or a new camera photo.");
    } finally {
        URL.revokeObjectURL(url);
    }
}

camera.addEventListener("click", () => stream ? stopCamera() : startCamera());
capture.addEventListener("click", () => {
    if (video.videoWidth) captureLabel(() => makeFrame(video, video.videoWidth, video.videoHeight, 1600));
});
photo.addEventListener("change", () => {
    const file = photo.files[0];
    photo.value = "";
    if (file) captureLabel(() => frameFromFile(file));
});
sku.addEventListener("input", () => { autoSku = ""; });
document.addEventListener("visibilitychange", () => { if (document.hidden) stopCamera(); });
window.addEventListener("pagehide", stopCamera);

function renderItems() {
    const needle = search.value.trim().toLowerCase();
    const filtered = items.filter((item) => [item.sku, item.name, item.barcode]
        .some((field) => (field ?? "").toLowerCase().includes(needle)));
    itemURLs.forEach((url) => URL.revokeObjectURL(url));
    itemURLs = [];

    const rows = document.createDocumentFragment();
    for (const item of filtered) {
        const row = document.createElement("li");
        row.className = "item-row";
        const image = document.createElement(item.photo ? "img" : "span");
        image.className = item.photo ? "thumb" : "thumb-placeholder";
        if (item.photo) {
            image.alt = "";
            image.src = URL.createObjectURL(item.photo);
            itemURLs.push(image.src);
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
    if (photoBlob) item.photo = photoBlob;
    saving = true;
    const save = form.querySelector("button");
    save.disabled = true;
    try {
        await addItem(item);
    } catch (error) {
        status(saveStatus, error?.name === "ConstraintError"
            ? "This SKU or barcode is already in your inventory."
            : "This browser could not save the item. Check its storage permissions or available space.", true);
        return;
    } finally {
        saving = false;
        save.disabled = false;
    }
    form.reset();
    autoSku = "";
    photoBlob = undefined;
    if (photoURL) URL.revokeObjectURL(photoURL);
    photoURL = undefined;
    preview.removeAttribute("src");
    preview.hidden = true;
    stopCamera();
    status(scanStatus, "Ready for the next item.");
    status(saveStatus, item.sku + " saved.");
    search.value = "";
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
reloadItems().catch(() => status(saveStatus, "Inventory storage is unavailable in this browser.", true));
