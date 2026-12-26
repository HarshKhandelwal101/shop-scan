let barcodeReader;
let ocrWorker;
const assets = new URL("./vendor/", import.meta.url);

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

export function barcodeScanner() {
    barcodeReader ??= loadScript("zxing.min.js")
        .then(() => new window.ZXingBrowser.BrowserMultiFormatReader())
        .catch((error) => { barcodeReader = undefined; throw error; });
    return barcodeReader;
}

export function readBarcode(reader, canvas) {
    try {
        return reader.decodeFromCanvas(canvas).getText().trim();
    } catch (error) {
        if (["NotFoundException", "ChecksumException", "FormatException"].includes(error.name)
                || ["NotFoundException", "ChecksumException", "FormatException"].includes(error.constructor?.name)
                || ["NotFoundException", "ChecksumException", "FormatException"].includes(error.constructor?.kind)) {
            return "";
        }
        // ZXing bundles can minify exception names. An empty decoder error is a missed frame.
        if (!error.message || /no multiformat|not found|no reader/i.test(error.message)) return "";
        throw error;
    }
}

export async function readLabel(canvas, onStatus) {
    ocrWorker ??= loadScript("tesseract.min.js")
        .then(() => window.Tesseract.createWorker("eng", 1, {
            workerPath: new URL("worker.min.js", assets).href,
            corePath: new URL("tesseract-core-lstm.wasm.js", assets).href,
            langPath: assets.href,
            workerBlobURL: false,
            logger: ({status, progress}) => {
                if (status === "recognizing text") onStatus(Math.round(progress * 100));
            },
        }))
        .catch((error) => { ocrWorker = undefined; throw error; });
    const worker = await ocrWorker;
    return (await worker.recognize(canvas)).data.text;
}

export function suggestDetails(text) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const sku = lines.map((line) =>
        line.match(/\b(?:SKU|ITEM\s*(?:CODE|NO\.?|#)|PRODUCT\s*CODE)\s*[:#-]?\s+([A-Z0-9][A-Z0-9._/-]{2,})\b/i)
        ?? line.match(/\b(?:SKU|ITEM\s*CODE|PRODUCT\s*CODE)\s*[:#]\s*([A-Z0-9][A-Z0-9._/-]{2,})\b/i)
    ).find(Boolean)?.[1] ?? "";
    const labeled = lines.map((line) => line.match(/^(?:PRODUCT(?:\s+NAME)?|NAME)\s*:\s*(.+)$/i))
        .find(Boolean)?.[1];
    const name = labeled ?? lines.find((line) =>
        line.length >= 4 && line.length <= 100 && /[a-z]{3,}/i.test(line)
        && !/^(?:SKU\b|ITEM\s*(?:CODE|NO)|PRODUCT\s*CODE|MRP|BATCH|LOT\b|NET\b|MFG|EXP|BARCODE|HTTP|WWW\.|BEST\s+BEFORE|MADE\s+IN)/i.test(line));
    return {sku, name: name ?? ""};
}
