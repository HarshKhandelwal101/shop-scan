import {addBill, analyzePhoto, capabilities, jpegData, listBills} from "./data.js?v=5";
import {makeFrame} from "./recognize.js?v=3";

const form = document.querySelector("#bill-form");
const lines = document.querySelector("#bill-lines");
const history = document.querySelector("#bill-history");
const status = document.querySelector("#bill-status");
const totalCheck = document.querySelector("#bill-total-check");
const photo = document.querySelector("#bill-photo");
const cameraPhoto = document.querySelector("#bill-camera-photo");
const draftFile = document.querySelector("#bill-draft");
const preview = document.querySelector("#bill-photo-preview");
const scan = document.querySelector("#read-bill");
const recheck = document.querySelector("#recheck-bill-names");
const save = document.querySelector("#save-bill");
const date = document.querySelector("#bill-date");
const localDate = () => {
    const today = new Date();
    return [today.getFullYear(), today.getMonth() + 1, today.getDate()]
        .map((part) => String(part).padStart(2, "0")).join("-");
};
const money = new Intl.NumberFormat("en-IN", {style: "currency", currency: "INR"});
let draftImage;
let previewUrl;
let busy = false;
let visionAvailable = false;
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let activeSpeech;
document.querySelector("#bill-voice-help").hidden = !SpeechRecognition;

export function normalizeNumber(text) {
    return (text ?? "").trim().replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966));
}

function setStatus(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
}

function toggleBusy(value) {
    busy = value;
    scan.disabled = value || !visionAvailable || !draftImage;
    recheck.disabled = scan.disabled || !readLines().length;
    photo.disabled = value;
    cameraPhoto.disabled = value;
    draftFile.disabled = value;
    save.disabled = value;
}

const lineFields = [
    ["name", "Item name", 160, ""], ["quantity", "Qty", 20, "decimal"],
    ["unit", "Unit", 30, ""], ["unitPrice", "Rate ₹", 20, "decimal"], ["amount", "Amount ₹", 20, "decimal"],
];

function dictationButton(input) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button secondary small";
    button.textContent = "Dictate Hindi";
    button.addEventListener("click", () => {
        if (activeSpeech?.button === button) {
            activeSpeech.recognition.stop();
            return;
        }
        if (busy || activeSpeech) return;
        const recognition = new SpeechRecognition();
        recognition.lang = "hi-IN";
        recognition.interimResults = false;
        recognition.onresult = ({results}) => {
            const spoken = results[0]?.[0]?.transcript?.trim();
            if (!input.isConnected || !spoken || busy) return;
            input.value = spoken.slice(0, input.maxLength);
            setStatus("Review the dictated item name before saving.");
        };
        recognition.onerror = () => setStatus("Hindi dictation is unavailable. Check microphone access or type the item name.", true);
        recognition.onend = () => {
            activeSpeech = undefined;
            button.textContent = "Dictate Hindi";
        };
        try {
            recognition.start();
            activeSpeech = {recognition, button};
            button.textContent = "Stop dictation";
            setStatus("Listening for the Hindi item name…");
        } catch {
            setStatus("Could not start dictation. You can type the item name.", true);
        }
    });
    return button;
}

function addLine(values = {}) {
    if (lines.children.length >= 100) return;
    const row = document.createElement("fieldset");
    row.className = "bill-row";
    const legend = document.createElement("legend");
    legend.textContent = "Bill item";
    row.append(legend);
    for (const [key, title, limit, mode] of lineFields) {
        const label = document.createElement("label");
        label.textContent = title;
        const input = document.createElement("input");
        input.dataset.field = key;
        input.maxLength = limit;
        input.value = String(values[key] ?? "").slice(0, limit);
        input.autocomplete = "off";
        if (mode) input.inputMode = mode;
        label.append(input);
        if (key === "name") {
            const nameField = document.createElement("div");
            nameField.className = "bill-name";
            nameField.append(label);
            if (SpeechRecognition) nameField.append(dictationButton(input));
            row.append(nameField);
        } else {
            row.append(label);
        }
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button secondary small";
    remove.textContent = "Remove line";
    remove.addEventListener("click", () => {
        row.remove();
        if (!lines.children.length) addLine();
        checkTotal();
    });
    row.append(remove);
    lines.append(row);
}

function readLines() {
    return [...lines.querySelectorAll(".bill-row")].map((row) =>
        Object.fromEntries([...row.querySelectorAll("input")].map((field) => [
            field.dataset.field, field.inputMode === "decimal" ? normalizeNumber(field.value) : field.value.trim(),
        ]))).filter((row) => Object.values(row).some(Boolean));
}

const decimal = (value, digits = 2) => new RegExp("^\\d+(?:\\.\\d{1," + digits + "})?$").test(value)
    && Number(value) <= 99_999_999;
const paise = (value) => Math.round(Number(value) * 100);

function checkTotal() {
    const amounts = readLines().map((row) => row.amount);
    recheck.disabled = busy || !visionAvailable || !draftImage || !amounts.length;
    if (!amounts.length || !amounts.every((value) => decimal(value))) {
        totalCheck.textContent = "";
        return;
    }
    const sum = amounts.reduce((total, value) => total + paise(value), 0);
    const entered = normalizeNumber(form.elements.total.value);
    const mismatch = decimal(entered) && paise(entered) !== sum;
    totalCheck.textContent = "Line items total " + money.format(sum / 100)
        + (mismatch ? ". This differs from the bill total. Check both before saving." : ".");
    totalCheck.dataset.error = String(mismatch);
}

async function selectPhoto(file) {
    if (!file || busy) return;
    toggleBusy(true);
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = makeFrame(image, image.naturalWidth, image.naturalHeight, 2400);
        draftImage = jpegData(canvas);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = url;
        preview.src = url;
        preview.hidden = false;
        setStatus(visionAvailable ? "Photo ready. Review the image before sending it for transcription."
            : "Photo ready. Enter its line items below. AI transcription requires a configured private server.");
    } catch {
        URL.revokeObjectURL(url);
        setStatus("Could not open this photo. Try a sharper JPEG or PNG.", true);
    } finally {
        toggleBusy(false);
    }
}

for (const field of [photo, cameraPhoto]) {
    field.addEventListener("change", () => {
        const file = field.files[0];
        field.value = "";
        selectPhoto(file);
    });
}

function hasUnsavedBill() {
    return readLines().length || ["vendor", "reference", "total", "notes"]
        .some((field) => form.elements[field].value.trim()) || date.value !== localDate();
}

function applyDraft(result) {
    if (!result || !Array.isArray(result.lines)
            || result.lines.length > 100
            || result.lines.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
        throw new Error("This file does not contain a recognizable bill draft.");
    }
    date.value = typeof result.date === "string" ? result.date : "";
    for (const field of ["vendor", "reference", "total", "notes"]) {
        const input = form.elements[field];
        input.value = typeof result[field] === "string" ? result[field].slice(0, input.maxLength) : "";
    }
    lines.replaceChildren();
    result.lines.forEach(addLine);
    if (!result.lines.length) addLine();
    checkTotal();
    setStatus("Draft loaded. Check each item, quantity, and amount before saving.");
}

draftFile.addEventListener("change", async () => {
    const file = draftFile.files[0];
    draftFile.value = "";
    if (!file || busy) return;
    if (hasUnsavedBill() && !window.confirm("Replace the current unsaved bill draft?")) return;
    try {
        if (file.size > 100_000) throw new Error("Choose a bill draft JSON under 100 KB.");
        applyDraft(JSON.parse(await file.text()));
    } catch (error) {
        setStatus(error instanceof SyntaxError ? "This file is not valid JSON." : error.message, true);
    }
});

scan.addEventListener("click", async () => {
    if (busy || !draftImage || !visionAvailable) return;
    const confirmation = "Send this bill image to Cloudflare Workers AI for an editable draft? Cover any customer or payment information first."
        + (hasUnsavedBill() ? " This will replace the current unsaved draft." : "");
    if (!window.confirm(confirmation)) return;
    toggleBusy(true);
    setStatus("Reading handwritten bill…");
    try {
        const result = await analyzePhoto("bill", draftImage);
        applyDraft(result);
        setStatus(result.notes ? "Review required. " + result.notes
            : "Draft ready. Check each item and amount before saving.");
    } catch (error) {
        setStatus(error.message, true);
    } finally {
        toggleBusy(false);
    }
});

recheck.addEventListener("click", async () => {
    if (busy || !draftImage || !visionAvailable) return;
    if (!window.confirm("Send this bill image to Cloudflare again to recheck item names?")) return;
    const rows = [...lines.querySelectorAll(".bill-row")];
    toggleBusy(true);
    setStatus("Rechecking the handwritten item names…");
    try {
        const result = await analyzePhoto("bill-names", draftImage);
        let suggestions = 0;
        rows.forEach((row, index) => {
            row.querySelector(".bill-name-suggestion")?.remove();
            const name = row.querySelector('[data-field="name"]');
            const amount = normalizeNumber(row.querySelector('[data-field="amount"]').value);
            const candidate = result.lines?.[index];
            const candidateAmount = normalizeNumber(candidate?.amount);
            if (result.lines?.length !== rows.length || !decimal(amount) || !decimal(candidateAmount)
                || paise(amount) !== paise(candidateAmount) || typeof candidate.name !== "string"
                || !candidate.name.trim() || candidate.name.trim() === name.value.trim()) return;
            const option = document.createElement("button");
            option.type = "button";
            option.className = "button secondary small bill-name-suggestion";
            option.textContent = `Use ${candidate.name.trim().slice(0, name.maxLength)}`;
            option.addEventListener("click", () => {
                name.value = candidate.name.trim().slice(0, name.maxLength);
                option.remove();
                name.focus();
            });
            row.querySelector(".bill-name").append(option);
            suggestions++;
        });
        setStatus(suggestions ? "Review the suggested names beside each item." : "No different names could be matched to the current lines.");
    } catch (error) {
        setStatus(error.message, true);
    } finally {
        toggleBusy(false);
    }
});

function renderBill(bill) {
    const entry = document.createElement("li");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = [
        bill.date || "Undated", bill.vendor, bill.reference,
        bill.total ? money.format(Number(bill.total)) : "", bill.lines.length + " items",
    ].filter(Boolean).join(" · ");
    const list = document.createElement("ul");
    for (const row of bill.lines) {
        const item = document.createElement("li");
        item.textContent = [
            row.name, [row.quantity, row.unit].filter(Boolean).join(" "),
            row.unitPrice ? "Rate " + money.format(Number(row.unitPrice)) : "",
            row.amount ? money.format(Number(row.amount)) : "",
        ].filter(Boolean).join(" · ");
        list.append(item);
    }
    details.append(summary, list);
    if (bill.notes) {
        const notes = document.createElement("p");
        notes.textContent = bill.notes;
        details.append(notes);
    }
    entry.append(details);
    return entry;
}

async function refreshBills() {
    const bills = (await listBills()).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    history.replaceChildren(...bills.map(renderBill));
    document.querySelector("#bill-empty").hidden = bills.length > 0;
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const picked = readLines();
    const total = normalizeNumber(form.elements.total.value);
    if (!picked.length || picked.some(({name}) => !name)) {
        setStatus("Enter an item name for every line you want to save.", true);
        return;
    }
    if ((total && !decimal(total)) || picked.some((row) =>
        (row.quantity && !decimal(row.quantity, 3))
        || (row.unitPrice && !decimal(row.unitPrice)) || (row.amount && !decimal(row.amount)))) {
        setStatus("Check the numbers. Rates and amounts support up to two decimal places.", true);
        return;
    }
    const bill = {
        id: crypto.randomUUID(), addedAt: new Date().toISOString(), date: date.value,
        vendor: form.elements.vendor.value.trim(), reference: form.elements.reference.value.trim(),
        total, lines: picked, notes: form.elements.notes.value.trim(),
    };
    toggleBusy(true);
    try {
        await addBill(bill);
    } catch (error) {
        setStatus(error.message || "The bill could not be saved.", true);
        return;
    } finally {
        toggleBusy(false);
    }
    form.reset();
    date.value = localDate();
    lines.replaceChildren();
    addLine();
    draftImage = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    preview.removeAttribute("src");
    preview.hidden = true;
    checkTotal();
    toggleBusy(false);
    setStatus("Bill saved to history.");
    await refreshBills().catch(() => setStatus("Bill saved. Refresh to see its history.", true));
});

form.addEventListener("input", checkTotal);
document.querySelector("#add-bill-line").addEventListener("click", () => addLine());
date.value = localDate();
addLine();
capabilities.then(({vision}) => {
    visionAvailable = vision;
    scan.hidden = !vision;
    recheck.hidden = !vision;
    toggleBusy(false);
    document.querySelector("#bill-mode").textContent = vision
        ? "AI transcription sends the selected photo to Cloudflare Workers AI. Only reviewed bill details are saved."
        : "Enter bills manually here. AI transcription is available when the private vision server is configured.";
}).catch(() => { setStatus("Shop Scan storage is unavailable.", true); });
refreshBills().catch(() => { setStatus("Bill history could not load.", true); });
document.addEventListener("shop-scan:refresh-bills", () => {
    refreshBills().catch(() => setStatus("Refresh to see the imported bills.", true));
});
