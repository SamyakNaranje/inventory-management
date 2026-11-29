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

function validBackupBusiness(business) {
    return isObject(business) && isText(business.gstin) && isText(business.address) && optionalText(business.phone);
}
function validBackupSettings(settings) {
    return validBackupBusiness(settings) && (settings.billLogo === undefined || validBillLogo(settings.billLogo)) &&
        ["A4", "80mm"].includes(settings.paper) &&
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
    const warehouseIds = recordIds(state.warehouses === undefined ? [] : state.warehouses, entry =>
        isText(entry.name) && !!entry.name.trim(), "warehouse");
    warehouseIds.add(mainWarehouse.id);
    const validWarehouse = warehouse => warehouse === undefined || warehouseIds.has(warehouse);
    const codes = new Set();
    const items = recordIds(state.items, item => {
        if (!isText(item.barcode) || !/^[!-~]{1,20}$/.test(item.barcode) || codes.has(item.barcode)) return false;
        codes.add(item.barcode);
        if (item.warehouseStock !== undefined && (!isObject(item.warehouseStock) ||
            Object.entries(item.warehouseStock).some(([key, value]) => !warehouseIds.has(key) || !isWhole(value)) ||
            Object.values(item.warehouseStock).reduce((sum, qty) => sum + qty, 0) !== item.stock)) return false;
        return [item.name, item.category, item.unit].every(isText) && !!item.name.trim() && optionalText(item.hsn) && optionalText(item.altUnit) &&
            (item.altUnit ? isPositive(item.altFactor) : (item.altFactor === undefined || item.altFactor === 0)) &&
            [item.mrp, item.price, item.cost, item.tax, item.low, item.stock].every(isWhole) && item.tax <= 10000;
    }, "item");
    const batchNumbers = new Set();
    const allocations = new Map();
    recordIds(state.batches === undefined ? [] : state.batches, batch => {
        if (!items.has(batch.item) || !isText(batch.number) || !batch.number.trim() ||
            !isDate(batch.expiry) || !isObject(batch.stock)) return false;
        const key = batch.item + ":" + batch.number.toLowerCase();
        if (batchNumbers.has(key)) return false;
        batchNumbers.add(key);
        for (const [warehouse, qty] of Object.entries(batch.stock)) {
            if (!warehouseIds.has(warehouse) || !isWhole(qty)) return false;
            const group = batch.item + ":" + warehouse;
            allocations.set(group, (allocations.get(group) || 0) + qty);
        }
        return true;
    }, "batch");
    const serialCodes = new Set();
    const serials = state.serials === undefined ? [] : state.serials;
    recordIds(serials, serial => {
        if (!items.has(serial.item) || !isText(serial.code) || !serial.code.trim() || serial.code.length > 80 ||
            /[,\r\n]/.test(serial.code) || !(warehouseIds.has(serial.warehouse) && serial.soldBy === undefined ||
            serial.warehouse === "" && isId(serial.soldBy))) return false;
        const key = serial.item + ":" + serial.code.toLowerCase();
        if (serialCodes.has(key)) return false;
        serialCodes.add(key);
        if (serial.warehouse) {
            const group = serial.item + ":" + serial.warehouse;
            allocations.set(group, (allocations.get(group) || 0) + 1000);
        }
        return true;
    }, "serial number");
    const serialItems = new Map(serials.map(entry => [entry.id, entry.item]));
    const validSerials = (uses, item, qty) => uses === undefined || (Array.isArray(uses) &&
        uses.every(entry => serialItems.get(entry) === item) && new Set(uses).size === uses.length && uses.length * 1000 <= qty);
    for (const item of state.items) {
        for (const warehouse of warehouseIds) {
            if ((allocations.get(item.id + ":" + warehouse) || 0) > stockAt(item, warehouse)) {
                throw Error("Batch and serial quantities exceed warehouse stock in the backup.");
            }
        }
    }
    const batchItems = new Map((state.batches || []).map(batch => [batch.id, batch.item]));
    const validAllocations = (uses, item, qty) => uses === undefined || (Array.isArray(uses) &&
        uses.every(entry => isObject(entry) && batchItems.get(entry.batch) === item && isPositive(entry.qty)) &&
        new Set(uses.map(entry => entry.batch)).size === uses.length &&
        uses.reduce((sum, entry) => sum + entry.qty, 0) <= qty);
    const parties = recordIds(state.parties, party =>
        [party.name, party.phone, party.gstin, party.address].every(isText) && !!party.name.trim(), "party");
    const validLine = (line, saved) => isObject(line) && items.has(line.item) && isText(line.name) &&
        optionalText(line.barcode) && optionalText(line.hsn) && optionalText(line.unit) && isPositive(line.qty) &&
        [line.mrp, line.cost, line.price, line.discount, line.tax].every(isWhole) && line.discount <= 10000 && line.tax <= 10000 && optionalText(line.serialCodes) && (!saved || (validSerials(line.serials, line.item, line.qty) &&
        validAllocations(line.batches, line.item, line.qty - (line.serials?.length || 0) * 1000)));
    const validDraft = (entry, saved = false) => Object.hasOwn(documentTypes, entry.type) && isDate(entry.date) && validWarehouse(entry.warehouse) &&
        (entry.party === "" || parties.has(entry.party)) && (entry.original === "" || isId(entry.original)) &&
        (entry.convertedFrom === undefined || isId(entry.convertedFrom)) &&
        (entry.gstMode === undefined || gstModes.includes(entry.gstMode)) && checkoutMethods.includes(entry.method) && Array.isArray(entry.lines) && entry.lines.length > 0 &&
        entry.lines.every(line => validLine(line, saved)) && new Set(entry.lines.map(line => line.item)).size === entry.lines.length;
    const documentNumbers = new Set();
    const documents = recordIds(state.documents, entry => {
        if (!validDraft(entry, true) || !isWhole(entry.paid) || !validBackupBusiness(entry.business) ||
            ![entry.partyName, entry.partyGstin, entry.partyAddress].every(optionalText) || !isObject(entry.amounts) ||
            !["net", "discount", "tax", "total", "cost"].every(key => isWhole(entry.amounts[key])) ||
            entry.amounts.net + entry.amounts.tax !== entry.amounts.total || entry.paid > entry.amounts.total ||
            !isText(entry.number) || documentNumbers.has(entry.archiveBusiness ? entry.archiveBusiness + ":" + entry.number : entry.number)) return false;
        if (entry.gst !== undefined) {
            if (!isObject(entry.gst) || !gstModes.slice(1).includes(entry.gst.mode)) return false;
            const expected = gstBreakdown(entry.amounts.tax, entry.gst.mode);
            if (["cgst", "sgst", "igst", "unclassified"].some(key => entry.gst[key] !== expected[key])) return false;
        }
        if (entry.split != null && (!isObject(entry.split) || !["cash", "upi", "card"].every(key => isWhole(entry.split[key])) ||
            entry.split.cash + entry.split.upi + entry.split.card !== entry.paid)) return false;
        if (entry.archiveBusiness !== undefined) {
            if (typeof entry.archiveBusiness !== "string" || !/^\d+$/.test(entry.archiveBusiness) ||
                !new RegExp("^VM-" + documentTypes[entry.type].prefix + "-\\d{5,}$").test(entry.number)) return false;
            documentNumbers.add(entry.archiveBusiness + ":" + entry.number);
            return true;
        }
        const match = entry.number.match(new RegExp("^" + documentTypes[entry.type].prefix + "-(\\d{5,})$"));
        if (!match || !isPositive(Number(match[1])) || Number(match[1]) > (state.next[entry.type] || 0)) return false;
        documentNumbers.add(entry.number);
        return true;
    }, "document");
    if (serials.some(serial => serial.soldBy && !state.documents.some(document => document.type === "sale" &&
        document.id === serial.soldBy && document.lines.some(line => line.serials?.includes(serial.id))))) {
        throw Error("A sold serial refers to a missing invoice in the backup.");
    }
    const validReferences = entry => (!entry.original || documents.has(entry.original)) &&
        (!entry.convertedFrom || documents.has(entry.convertedFrom));
    if (!state.documents.every(validReferences)) throw Error("A document refers to a missing bill in the backup.");
    recordIds(state.held === undefined ? [] : state.held, entry => validDraft(entry) && validReferences(entry) &&
        ["Sales", "Purchases"].includes(entry.page) && !documents.has(entry.id) && optionalText(entry.paid) &&
        [entry.cash, entry.upi, entry.card].every(optionalText), "held cart");
    recordIds(state.payments, entry => parties.has(entry.party) && isDate(entry.date) &&
        ["customer", "supplier"].includes(entry.side) && typeof entry.refund === "boolean" &&
        paymentMethods.includes(entry.method) && isPositive(entry.amount) &&
        (!entry.document || (!entry.refund && state.documents.some(document => document.id === entry.document &&
            document.party === entry.party && document.type === (entry.side === "customer" ? "sale" : "purchase")))), "payment");
    recordIds(state.expenses, entry => isDate(entry.date) && isText(entry.description) && isText(entry.category) &&
        (entry.method === undefined || paymentMethods.includes(entry.method)) && isPositive(entry.amount), "expense");
    recordIds(state.adjustments === undefined ? [] : state.adjustments, entry => items.has(entry.item) && isDate(entry.date) && validWarehouse(entry.warehouse) &&
        isText(entry.name) && isText(entry.reason) && Number.isSafeInteger(entry.qty) && entry.qty !== 0 &&
        isWhole(entry.before) && isWhole(entry.after) && entry.before + entry.qty === entry.after && validAllocations(entry.batches, entry.item, Math.max(0, -entry.qty)), "stock adjustment");
    recordIds(state.transfers === undefined ? [] : state.transfers, entry => items.has(entry.item) && isDate(entry.date) &&
        isText(entry.name) && isPositive(entry.qty) && warehouseIds.has(entry.from) && warehouseIds.has(entry.to) &&
        entry.from !== entry.to && validSerials(entry.serials, entry.item, entry.qty) &&
        validAllocations(entry.batches, entry.item, entry.qty - (entry.serials?.length || 0) * 1000), "warehouse transfer");
    return state;
}
