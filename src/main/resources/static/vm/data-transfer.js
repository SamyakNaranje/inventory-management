"use strict";

const itemCsvHeaders = ["name", "barcode", "category", "unit", "hsn", "mrp", "price", "cost", "tax", "low", "stock"];
const itemCsvTemplate = itemCsvHeaders.join(",") + "\r\nNotebook,,Stationery,pcs,4820,60,50,35,12,5,20\r\n";

function csvRecords(text) {
    const records = [];
    let row = [];
    let cell = "";
    let quoted = false;
    let closed = false;
    let record = 1;
    const endCell = () => {
        row.push(cell);
        cell = "";
        closed = false;
    };
    const endRow = () => {
        endCell();
        if (row.length > 1 || row[0].trim()) records.push({ record, cells: row });
        row = [];
        record++;
    };
    const input = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        if (quoted) {
            if (char !== '"') cell += char;
            else if (input[i + 1] === '"') {
                cell += '"';
                i++;
            } else {
                quoted = false;
                closed = true;
            }
        } else if (char === ",") endCell();
        else if (char === "\r" || char === "\n") {
            if (char === "\r" && input[i + 1] === "\n") i++;
            endRow();
        } else {
            if (closed || (char === '"' && cell.length)) throw Error("Invalid quoting in CSV record " + record + ".");
            if (char === '"') quoted = true;
            else cell += char;
        }
    }
    if (quoted) throw Error("Unclosed quote in CSV record " + record + ".");
    endRow();
    return records;
}

function readItemCsv(text) {
    const [header, ...records] = csvRecords(text);
    const columns = header?.cells.map(cell => cell.trim().toLowerCase()) || [];
    if (columns.length !== itemCsvHeaders.length || new Set(columns).size !== columns.length ||
        itemCsvHeaders.some(column => !columns.includes(column))) {
        throw Error("CSV columns do not match the Items template.");
    }
    if (!records.length || records.length > 2000) throw Error("Import between 1 and 2,000 items per file.");
    return records.map(({ record, cells }) => {
        if (cells.length !== columns.length) throw Error("Incorrect column count in CSV record " + record + ".");
        return { record, data: Object.fromEntries(columns.map((column, index) => [column, cells[index].trim()])) };
    });
}

function prepareItemImport(state, rows) {
    const existingCodes = new Set(state.items.map(item => item.barcode));
    return rows.map(({ record, data }) => {
        try {
            return createCatalogItem({ ...data,
                tax: data.tax || "0", low: data.low || "0", stock: data.stock || "0" }, existingCodes);
        } catch (error) {
            throw Error("CSV record " + record + ": " + error.message);
        }
    });
}

const backupFormat = "vm-enterprises-local";
function makeBackup(state) {
    return JSON.stringify({ format: backupFormat, version: 1, state }, null, 2);
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string";
const isId = value => isText(value) && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const isDate = value => isText(value) && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isWhole = value => Number.isSafeInteger(value) && value >= 0;
const isPositive = value => isWhole(value) && value > 0;
const paymentMethods = ["Cash", "UPI", "Card", "Bank transfer"];
const checkoutMethods = [...paymentMethods, "Credit", "Split"];
const optionalText = value => value === undefined || isText(value);

function validBackupSettings(settings) {
    return isObject(settings) && isText(settings.gstin) && isText(settings.address) &&
        optionalText(settings.phone) && ["A4", "80mm"].includes(settings.paper) &&
        (settings.labelSize === undefined || ["50x30", "58x40"].includes(settings.labelSize));
}

function recordIds(records, valid, label) {
    if (!Array.isArray(records)) throw Error("Missing " + label + " in the backup.");
    const ids = new Set();
    for (const [index, entry] of records.entries()) {
        if (!isObject(entry) || !isId(entry.id) || ids.has(entry.id) || !valid(entry)) {
            throw Error("Invalid " + label + " record " + (index + 1) + " in the backup.");
        }
        ids.add(entry.id);
    }
    return ids;
}

function readBackup(text) {
    let backup;
    try {
        backup = JSON.parse(text);
    } catch {
        throw Error("Select a valid VM Enterprises JSON backup.");
    }
    if (!isObject(backup) || backup.format !== backupFormat || backup.version !== 1 || !isObject(backup.state)) {
        throw Error("Unsupported VM Enterprises backup format.");
    }
    const state = backup.state;
    if (!validBackupSettings(state.settings) || !isObject(state.next) ||
        Object.entries(state.next).some(([key, value]) => !Object.hasOwn(documentTypes, key) || !isWhole(value))) {
        throw Error("Invalid settings or document counters in the backup.");
    }
    const codes = new Set();
    const items = recordIds(state.items, item => {
        if (!isText(item.barcode) || !/^[!-~]{1,20}$/.test(item.barcode) || codes.has(item.barcode)) return false;
        codes.add(item.barcode);
        return [item.name, item.category, item.unit].every(isText) && !!item.name.trim() && optionalText(item.hsn) &&
            [item.mrp, item.price, item.cost, item.tax, item.low, item.stock].every(isWhole) && item.tax <= 10000;
    }, "item");
    const parties = recordIds(state.parties, party =>
        [party.name, party.phone, party.gstin, party.address].every(isText) && !!party.name.trim(), "party");
    const validLine = line => isObject(line) && items.has(line.item) && isText(line.name) &&
        optionalText(line.barcode) && optionalText(line.hsn) && optionalText(line.unit) && isPositive(line.qty) &&
        [line.mrp, line.cost, line.price, line.discount, line.tax].every(isWhole) && line.discount <= 10000 && line.tax <= 10000;
    const validDraft = entry => Object.hasOwn(documentTypes, entry.type) && isDate(entry.date) &&
        (entry.party === "" || parties.has(entry.party)) && (entry.original === "" || isId(entry.original)) &&
        (entry.convertedFrom === undefined || isId(entry.convertedFrom)) &&
        checkoutMethods.includes(entry.method) && Array.isArray(entry.lines) && entry.lines.length > 0 &&
        entry.lines.every(validLine) && new Set(entry.lines.map(line => line.item)).size === entry.lines.length;
    const documentNumbers = new Set();
    const documents = recordIds(state.documents, entry => {
        if (!validDraft(entry) || !isWhole(entry.paid) || !validBackupSettings(entry.business) ||
            ![entry.partyName, entry.partyGstin, entry.partyAddress].every(optionalText) || !isObject(entry.amounts) ||
            !["net", "discount", "tax", "total", "cost"].every(key => isWhole(entry.amounts[key])) ||
            entry.amounts.net + entry.amounts.tax !== entry.amounts.total || entry.paid > entry.amounts.total ||
            !isText(entry.number) || documentNumbers.has(entry.number)) return false;
        if (entry.split != null && (!isObject(entry.split) || !["cash", "upi", "card"].every(key => isWhole(entry.split[key])) ||
            entry.split.cash + entry.split.upi + entry.split.card !== entry.paid)) return false;
        const match = entry.number.match(new RegExp("^" + documentTypes[entry.type].prefix + "-(\\d{5,})$"));
        if (!match || !isPositive(Number(match[1])) || Number(match[1]) > (state.next[entry.type] || 0)) return false;
        documentNumbers.add(entry.number);
        return true;
    }, "document");
    const validReferences = entry => (!entry.original || documents.has(entry.original)) &&
        (!entry.convertedFrom || documents.has(entry.convertedFrom));
    if (!state.documents.every(validReferences)) throw Error("A document refers to a missing bill in the backup.");
    recordIds(state.held === undefined ? [] : state.held, entry => validDraft(entry) && validReferences(entry) &&
        ["Sales", "Purchases"].includes(entry.page) && !documents.has(entry.id) && optionalText(entry.paid) &&
        [entry.cash, entry.upi, entry.card].every(optionalText), "held cart");
    recordIds(state.payments, entry => parties.has(entry.party) && isDate(entry.date) &&
        ["customer", "supplier"].includes(entry.side) && typeof entry.refund === "boolean" &&
        paymentMethods.includes(entry.method) && isPositive(entry.amount), "payment");
    recordIds(state.expenses, entry => isDate(entry.date) && isText(entry.description) && isText(entry.category) &&
        (entry.method === undefined || paymentMethods.includes(entry.method)) && isPositive(entry.amount), "expense");
    recordIds(state.adjustments === undefined ? [] : state.adjustments, entry => items.has(entry.item) && isDate(entry.date) &&
        isText(entry.name) && isText(entry.reason) && Number.isSafeInteger(entry.qty) && entry.qty !== 0 &&
        isWhole(entry.before) && isWhole(entry.after) && entry.before + entry.qty === entry.after, "stock adjustment");
    return state;
}
