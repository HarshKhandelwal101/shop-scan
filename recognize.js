import {suggestDetails, validRetailBarcode} from "./label-details.js";

let barcodeLibrary;
const barcodeReaders = new Map();
let ocrWorker;
let reportProgress;
const assets = new URL("./vendor/", import.meta.url);

// Numeric enum values from the pinned ZXing JS dependency.
const POSSIBLE_FORMATS = 2;
const TRY_HARDER = 3;
const UPC_E = 15;
const RETAIL_FORMATS = [6, 7, 14, UPC_E]; // EAN-8, EAN-13, UPC-A, UPC-E

function loadScript(file) {
    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL(file, assets).href;
        script.onload = resolve;
        script.onerror = () => {
            script.remove();
            reject(new Error("Scanner component could not load. Try again."));
        };
        document.head.append(script);
    });
}

export async function barcodeScanner(mode, still = false) {
    barcodeLibrary ??= loadScript("zxing.min.js")
        .catch((error) => { barcodeLibrary = undefined; throw error; });
    await barcodeLibrary;
    const key = mode + ":" + still;
    if (!barcodeReaders.has(key)) {
        const hints = new Map();
        if (mode === "retail") hints.set(POSSIBLE_FORMATS, RETAIL_FORMATS);
        if (still) hints.set(TRY_HARDER, true);
        barcodeReaders.set(key, new window.ZXingBrowser.BrowserMultiFormatReader(hints));
    }
    return barcodeReaders.get(key);
}

export function readBarcode(reader, canvas, mode) {
    try {
        const result = reader.decodeFromCanvas(canvas);
        const text = result.getText().trim();
        if (mode === "retail" && result.getBarcodeFormat() !== UPC_E && !validRetailBarcode(text)) return "";
        return text;
    } catch (error) {
        const kind = error.constructor?.kind ?? error.name;
        if (["NotFoundException", "ChecksumException", "FormatException"].includes(kind)) return "";
        if (!error.message || /no multiformat|not found|no reader/i.test(error.message)) return "";
        throw error;
    }
}

function makeCrop(image, width, height, limit, region, upscale = false) {
    const [left, top, right, bottom] = region;
    const sourceWidth = width * (right - left);
    const sourceHeight = height * (bottom - top);
    const ratio = Math.min(upscale ? 3 : 1, limit / Math.max(sourceWidth, sourceHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sourceWidth * ratio));
    canvas.height = Math.max(1, Math.round(sourceHeight * ratio));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, left * width, top * height, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
    return canvas;
}

export function makeFrame(image, width, height, limit, region = [0, 0, 1, 1]) {
    return makeCrop(image, width, height, limit, region);
}

export async function readPhotoBarcode(canvas, mode) {
    const reader = await barcodeScanner(mode, true);
    const regions = [[0, 0, 1, 1], [0.04, 0.48, 0.96, 0.86], [0.49, 0.47, 0.96, 0.83]];
    for (const region of regions) {
        const image = makeCrop(canvas, canvas.width, canvas.height, 1550, region, true);
        const value = readBarcode(reader, image, mode);
        if (value) return value;
    }
    return "";
}

function textCrop(canvas, region) {
    const crop = makeCrop(canvas, canvas.width, canvas.height, 1700, region, true);
    const ctx = crop.getContext("2d", {willReadFrequently: true});
    const image = ctx.getImageData(0, 0, crop.width, crop.height);
    const bytes = image.data;
    const histogram = new Uint32Array(256);
    for (let i = 0; i < bytes.length; i += 4) {
        const gray = Math.round(0.299 * bytes[i] + 0.587 * bytes[i + 1] + 0.114 * bytes[i + 2]);
        histogram[gray]++;
        bytes[i] = gray;
    }
    function percentile(threshold) {
        let sum = 0;
        for (let i = 0; i < histogram.length; i++) if ((sum += histogram[i]) >= threshold) return i;
        return 255;
    }
    const low = percentile(crop.width * crop.height * 0.04);
    const high = percentile(crop.width * crop.height * 0.94);
    const scale = 255 / Math.max(65, high - low);
    for (let i = 0; i < bytes.length; i += 4) {
        const contrast = (bytes[i] - low) * scale;
        bytes[i] = bytes[i + 1] = bytes[i + 2] = contrast;
    }
    ctx.putImageData(image, 0, 0);
    return crop;
}

function evidence(data, region, canvas) {
    const [left, top, right, bottom] = region;
    const x = (position) => left + (right - left) * position / canvas.width;
    const y = (position) => top + (bottom - top) * position / canvas.height;
    const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs ?? [])
        .flatMap((paragraph) => paragraph.lines ?? [])
        .map(({text, confidence, bbox}) => ({
            text, confidence,
            region: bbox ? [
                Math.max(0, x(bbox.x0) - 0.014),
                Math.max(0, y(bbox.y0) - 0.004),
                Math.min(1, x(bbox.x1) + 0.10),
                Math.min(1, y(bbox.y1) + 0.004),
            ] : undefined,
        }));
    return lines.length ? lines : data.text.split(/\r?\n/).map((text) => ({text, confidence: data.confidence}));
}

export async function readLabel(canvas, onStatus) {
    reportProgress = onStatus;
    ocrWorker ??= loadScript("tesseract.min.js")
        .then(() => window.Tesseract.createWorker("eng", 1, {
            workerPath: new URL("worker.min.js", assets).href,
            corePath: new URL("tesseract-core-lstm.wasm.js", assets).href,
            langPath: assets.href,
            workerBlobURL: false,
            logger: ({status}) => {
                if (status === "recognizing text") reportProgress?.("Reading label text…");
            },
        }))
        .catch((error) => { ocrWorker = undefined; throw error; });
    const worker = await ocrWorker;
    async function recognize(region, mode) {
        await worker.setParameters({tessedit_pageseg_mode: mode});
        const image = textCrop(canvas, region);
        const result = await worker.recognize(image, {}, {blocks: true});
        return evidence(result.data, region, image);
    }
    try {
        const modes = window.Tesseract.PSM;
        const lines = await recognize([0.02, 0.01, 0.98, 0.99], modes.SPARSE_TEXT);
        const draft = suggestDetails(lines);
        if (draft.name && draft.brand && draft.category && draft.packSize) return draft;

        onStatus("Checking the small print…");
        const detail = await recognize([0.11, 0.47, 0.89, 0.88], modes.AUTO);
        const combined = [...detail, ...lines];
        const precise = suggestDetails(combined);
        const modelLine = combined.find(({text, region}) => region && /\biphone\s*\d/i.test(text));
        if (modelLine && !/\b(?:GB|TB)\b/i.test(precise.name)) {
            const focused = await recognize(modelLine.region, modes.SINGLE_LINE);
            return suggestDetails([...focused, ...combined]);
        }
        return precise;
    } finally {
        reportProgress = undefined;
    }
}
