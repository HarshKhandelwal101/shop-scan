// Suggestions use the OCR evidence plus product-specific label patterns.
const CATEGORY_PATTERNS = [
    ["Mobile phones", /\b(?:iphone|smartphone|mobile phone|galaxy\s+[a-z]\d)\b/i],
    ["Electronics", /\b(?:headphones|earbuds|charger|adapter|power bank|speaker)\b/i],
    ["Personal care", /\b(?:shampoo|conditioner|toothpaste|face wash|body wash|deodorant|handwash|soap)\b/i],
    ["Household", /\b(?:detergent|dishwash|floor cleaner|disinfectant|fabric softener)\b/i],
    ["Dairy", /\b(?:milk|paneer|yogurt|yoghurt|curd|cheese|butter|ghee)\b/i],
    ["Snacks", /\b(?:biscuits?|cookies?|chips|namkeen|wafers?|chocolate|crackers?)\b/i],
    ["Beverages", /\b(?:tea|coffee|juice|cola|soft drink|energy drink|mineral water)\b/i],
    ["Groceries", /\b(?:rice|atta|flour|dal|pasta|noodles|olive oil|basmati|masala|sugar|lentils)\b/i],
];

const BRAND_PATTERNS = [
    ["Apple", /\b(?:iphone|apple\s+inc\.?|apple)\b/i],
    ["Samsung", /\b(?:samsung|galaxy\s+[a-z]\d)\b/i],
    ["Amul", /\bamul\b/i],
    ["Britannia", /\bbritannia\b/i],
    ["Parle", /\bparle\b/i],
    ["Tata", /\btata\b/i],
    ["Nestlé", /\bnestl[eé]\b/i],
    ["Maggi", /\bmaggi\b/i],
    ["Cadbury", /\bcadbury\b/i],
    ["Colgate", /\bcolgate\b/i],
    ["Dove", /\bdove\b/i],
    ["Surf Excel", /\bsurf\s+excel\b/i],
    ["Haldiram’s", /\bhaldiram\b|\bhaldiram[’']?s\b/i],
];

const NON_PRODUCT = /\b(?:imei|eid|serial(?:\s+(?:no|number))?|iccid|sar\s+value|bis\.gov|designed\s+by|assembled\s+in|made\s+in|(?:iso|iec|fcc)\s*\d|copyright|all rights reserved|regulatory|ingredients|nutrition|manufacturer|distributed by|support|warranty|actual formatted|battery life)\b/i;
const LABEL_FIELD = /^(?:sku\b|item\s*(?:code|no)|product\s*code|brand\b|mrp\b|batch\b|lot\b|net\b|mfg\b|exp\b|barcode\b|upc\b|ean\b|gtin\b|https?\b|www\.|best\s+before)/i;
const SIZE = /\b(?:(\d{1,2})\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|mg|ml|cl|lit(?:re|er)s?|l|oz|lbs?)\b/i;
const COUNT = /\b(?:(?:pack|set|box)\s+of\s+(\d{1,3})|(\d{1,3})\s*(?:pack|pcs|pieces|tablets|capsules|sachets|count)\b)/i;
const NET = /\b(?:net\s*(?:wt\.?|weight|volume|qty\.?|quantity|contents?)|pack\s*size)\b/i;

function validName(text) {
    if (!text || text.length < 4 || text.length > 105 || NON_PRODUCT.test(text) || LABEL_FIELD.test(text)) return false;
    if (/(?:[|_\\]{2,}|\d{7,}|https?:|\b(?:no\.|inc\.|ltd\.|pvt\.|corp\.)|[®©])/i.test(text)) return false;
    const words = text.match(/[a-z]{3,}/ig) ?? [];
    return words.length >= 2 || CATEGORY_PATTERNS.some(([, pattern]) => pattern.test(text));
}

function packSize(lines, category, name) {
    const candidates = [];
    for (const {text, confidence} of lines) {
        if (confidence < 55 || NON_PRODUCT.test(text) || /\b(?:per|serving|sar|nutritio\w*|capacity|capacity less)\b/i.test(text)) continue;
        const quantity = text.match(SIZE);
        const count = text.match(COUNT);
        const explicit = NET.test(text);
        const standalone = quantity && text.replace(/[\s.,]+$/g, "").trim() === quantity[0];
        const inName = quantity && text === name && confidence >= 70;
        if (quantity && Number(quantity[2].replace(",", ".")) > 0
                && (explicit || (category !== "Mobile phones" && (standalone || inName)))) {
            const [, packs, amount, unit] = quantity;
            candidates.push({
                value: (packs ? packs + " × " : "") + amount.replace(",", ".") + " " + unit.toLowerCase(),
                explicit,
            });
        } else if (count && Number(count[1] ?? count[2]) > 0) {
            candidates.push({value: (count[1] ?? count[2]) + " pack", explicit: true});
        }
    }
    const preferred = candidates.filter((candidate) => candidate.explicit);
    const values = new Set((preferred.length ? preferred : candidates).map(({value}) => value));
    return values.size === 1 ? [...values][0] : "";
}

function iphoneTitle(lines) {
    let best = "";
    let bestScore = 0;
    for (const {text, confidence} of lines) {
        if (confidence < 38 || NON_PRODUCT.test(text)) continue;
        const model = text.match(/\biphone\s*(\d{1,2}[a-z]?|se)\b(?:\s*(pro\s*max|pro|plus|mini)\b)?/i);
        if (!model) continue;
        const storage = text.match(/\b(\d{2,4}\s*GB|[1-4]\s*TB)\b/i);
        const color = text.match(/\b(black|white|blue|pink|green|yellow|purple|midnight|starlight|red)\b/i);
        const suffix = model[2]?.replace(/\b[a-z]/ig, (letter) => letter.toUpperCase()) ?? "";
        const title = ["iPhone", model[1].toUpperCase(), suffix].filter(Boolean).join(" ");
        const details = [
            color && color[1][0].toUpperCase() + color[1].slice(1).toLowerCase(),
            storage && storage[1].toUpperCase().replace(/\s*(GB|TB)$/, " $1"),
        ].filter(Boolean);
        const score = 1 + (suffix ? 2 : 0) + (storage ? 2 : 0) + (color ? 1 : 0);
        if (score > bestScore) {
            best = [title, ...details].join(", ");
            bestScore = score;
        }
    }
    return best;
}

export function validRetailBarcode(value) {
    if (!/^(?:\d{8}|\d{12,14})$/.test(value)) return false;
    const digits = [...value].map(Number);
    const check = digits.pop();
    const total = digits.reverse().reduce((sum, digit, index) => sum + digit * (index % 2 === 0 ? 3 : 1), 0);
    return (10 - total % 10) % 10 === check;
}

export function suggestDetails(ocrLines) {
    const lines = ocrLines.map(({text, confidence}) => ({
        text: text.trim().replace(/\s+/g, " "), confidence,
    })).filter(({text}) => text);
    const reliable = lines.filter(({confidence}) => confidence >= 60);
    const sku = reliable.map(({text}) => text.match(
        /^(?:SKU|ITEM\s*(?:CODE|NO\.?|#)|PRODUCT\s*CODE)(?:\s*[:#-]\s*|\s+)([A-Z0-9][A-Z0-9._/-]{2,79})\b/i
    )?.[1]).find(Boolean) ?? "";
    const printedBarcode = reliable
        .map(({text}) => text.match(/\b(?:UPC(?:-A)?|EAN(?:-13)?|GTIN)\s*[:#-]?\s*((?:\d[ -]*){8,14})\b/i)?.[1]?.replace(/\D/g, ""))
        .find((value) => value && validRetailBarcode(value)) ?? "";
    const explicitName = reliable
        .map(({text}) => text.match(/^(?:PRODUCT(?:\s+NAME)?|NAME)\s*:\s*(.+)$/i)?.[1])
        .find((value) => value && validName(value));
    const model = iphoneTitle(lines);
    const subject = explicitName ?? model;
    const name = subject || reliable.find(({text, confidence}) => confidence >= 75 && validName(text))?.text || "";
    const validText = reliable.filter(({text}) => !NON_PRODUCT.test(text) && !LABEL_FIELD.test(text))
        .map(({text}) => text);
    const evidence = [name, ...validText].join(" ");
    const explicitBrand = reliable.map(({text}) => text.match(/^BRAND\s*:\s*([\p{L}][\p{L}\p{N} .&’'-]{1,49})$/iu)?.[1])
        .find(Boolean);
    const brand = explicitBrand ?? BRAND_PATTERNS.find(([, pattern]) => pattern.test(evidence))?.[0] ?? "";
    const category = CATEGORY_PATTERNS.find(([, pattern]) => pattern.test(name))?.[0]
        ?? CATEGORY_PATTERNS.find(([, pattern]) => pattern.test(evidence))?.[0] ?? "";
    return {sku, name, brand, packSize: packSize(lines, category, name), category, barcode: printedBarcode};
}
