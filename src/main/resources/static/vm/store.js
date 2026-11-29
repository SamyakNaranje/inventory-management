"use strict";

// Replace this storage adapter when integrating a database.
const repository = {
    key: "vm-enterprises.v1",
    read() {
        const saved = localStorage.getItem(this.key);
        return saved ? JSON.parse(saved) : {
            items: [], parties: [], documents: [], payments: [], expenses: [],
            next: {}, adjustments: [], settings: { gstin: "", address: "", paper: "A4" }
        };
    },
    write(state) {
        localStorage.setItem(this.key, JSON.stringify(state));
    }
};

const billLogoFileLimit = 512 * 1024;
function validBillLogo(logo) {
    return typeof logo === "string" && logo.length <= Math.ceil(billLogoFileLimit / 3) * 4 + 32 &&
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo);
}

const today = () => {
    const date = new Date();
    return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const id = () => crypto.randomUUID();
const decimal = (value, label, places, limit) => {
    const parsed = new RegExp("^\\d+(?:\\.\\d{1," + places + "})?$").test(String(value)) ? Number(value) : NaN;
    if (!Number.isFinite(parsed) || parsed > limit) throw Error("Enter a valid " + label + ".");
    return Math.round(parsed * 10 ** places);
};
const paise = (value, label = "amount") => decimal(value, label, 2, 10000000);
const quantity = value => decimal(value, "quantity", 3, 100000);
const money = value => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value / 100);
const unitText = value => String(value / 1000);

function roundedProduct(amount, factor, divisor) {
    const scale = BigInt(divisor);
    return Number((BigInt(amount) * BigInt(factor) + scale / 2n) / scale);
}

function totals(lines) {
    return lines.reduce((result, line) => {
        const gross = roundedProduct(line.price, line.qty, 1000);
        const discount = roundedProduct(gross, line.discount, 10000);
        const net = gross - discount;
        const tax = roundedProduct(net, line.tax, 10000);
        result.net += net;
        result.discount += discount;
        result.tax += tax;
        result.total += net + tax;
        result.cost += roundedProduct(line.cost || 0, line.qty, 1000);
        return result;
    }, { net: 0, discount: 0, tax: 0, total: 0, cost: 0 });
}

const documentTypes = {
    sale: { title: "Sales invoice", prefix: "INV", stock: -1, balance: 1 },
    purchase: { title: "Purchase bill", prefix: "PUR", stock: 1, balance: 1 },
    quotation: { title: "Quotation", prefix: "QUO", stock: 0, balance: 0 },
    order: { title: "Purchase order", prefix: "PO", stock: 0, balance: 0 },
    saleReturn: { title: "Sales return", prefix: "SR", stock: 1, balance: -1, original: "sale" },
    purchaseReturn: { title: "Purchase return", prefix: "PR", stock: -1, balance: -1, original: "purchase" }
};

function saveDocument(state, draft, amounts = totals(draft.lines)) {
    const type = documentTypes[draft.type];
    if (!type || !draft.lines.length) throw Error("Add at least one item.");
    if (state.documents.some(document => document.id === draft.id)) throw Error("This bill is already saved.");
    if (draft.party && !state.parties.some(party => party.id === draft.party)) throw Error("Select a valid party.");
    const original = state.documents.find(document => document.id === draft.original && document.type === type.original);
    if (type.original && (!original || original.party !== draft.party)) throw Error("Select the original bill.");
    const warehouse = original ? original.warehouse || mainWarehouse.id : draft.warehouse || mainWarehouse.id;
    requireWarehouse(state, warehouse);
    const seen = new Set();
    const lines = [];
    for (const line of draft.lines) {
        if (seen.has(line.item) || line.qty <= 0) throw Error("Enter a positive quantity for each item.");
        seen.add(line.item);
        const item = state.items.find(product => product.id === line.item);
        if (!item) throw Error("An item is no longer available.");
        if (type.stock < 0 && stockAt(item, warehouse) < line.qty) throw Error("Insufficient stock for " + item.name + " in the selected warehouse.");
        if (["sale", "quotation"].includes(draft.type) && line.mrp &&
            Math.round(line.price * (10000 - line.discount) / 10000 * (10000 + line.tax) / 10000) > line.mrp) {
            throw Error("Selling price including GST exceeds MRP for " + line.name + ".");
        }
        if (original) {
            const source = original.lines.find(entry => entry.item === line.item);
            const returned = state.documents.filter(entry => entry.original === original.id)
                .flatMap(entry => entry.lines).filter(entry => entry.item === line.item)
                .reduce((sum, entry) => sum + entry.qty, 0);
            if (!source || line.qty + returned > source.qty) throw Error("Return quantity exceeds the remaining original quantity.");
        }
        const serials = draft.type === "sale" ? selectSerials(state, item, line.serialCodes, serial => serial.warehouse === warehouse) :
            draft.type === "saleReturn" ? selectSerials(state, item, line.serialCodes, serial => serial.soldBy === original.id) : [];
        const nonSerialQty = line.qty - serials.length * 1000;
        if (nonSerialQty < 0) throw Error("Serial count exceeds the line quantity.");
        if (draft.type === "saleReturn") {
            const source = original.lines.find(entry => entry.item === item.id);
            const returned = state.documents.filter(entry => entry.original === original.id).flatMap(entry => entry.lines)
                .filter(entry => entry.item === item.id).reduce((sum, entry) => sum + entry.qty - (entry.serials?.length || 0) * 1000, 0);
            if (nonSerialQty + returned > source.qty - (source.serials?.length || 0) * 1000) {
                throw Error("Select the original serial numbers for the returned units.");
            }
        }
        const batches = draft.type === "sale" ? issuedBatches(state, item, warehouse, nonSerialQty,
            { expiresBefore: [today(), draft.date].sort().at(-1) }) :
            draft.type === "purchaseReturn" ? issuedBatches(state, item, warehouse, line.qty, { unassignedOnly: true }) :
            draft.type === "saleReturn" ? returnedBatches(state, original, { ...line, qty: nonSerialQty }) : [];
        const { serialCodes, ...snapshot } = line;
        lines.push({ ...snapshot, batches, serials: serials.map(serial => serial.id) });
    }
    if (draft.convertedFrom) {
        const source = state.documents.find(entry => entry.id === draft.convertedFrom);
        const requiredSource = { sale: "quotation", purchase: "order" }[draft.type];
        if (!source || !requiredSource || source.type !== requiredSource) throw Error("Invalid source document.");
        if (state.documents.some(entry => entry.convertedFrom === source.id)) throw Error("This document has already been converted.");
    }
    if (draft.paid > amounts.total) throw Error("Payment exceeds the bill total.");
    if (type.balance !== 1 && draft.paid) throw Error("Use Payments to record a refund.");
    if (type.balance === 1 && draft.paid < amounts.total && !draft.party) throw Error("Select a party for outstanding credit.");
    const number = (state.next[draft.type] || 0) + 1;
    const { gstin, address, phone } = state.settings;
    const record = { ...draft, lines, warehouse, number: type.prefix + "-" + String(number).padStart(5, "0"), amounts, gst: gstBreakdown(amounts.tax, resolveGstMode(state, draft)), business: { gstin, address, phone } };
    if (type.stock) {
        for (const line of lines) {
            moveBatches(state, warehouse, line.batches, type.stock);
            setSerialLocation(state, line.serials, draft.type === "sale" ? "" : warehouse,
                draft.type === "sale" ? draft.id : undefined);
            moveStock(state.items.find(item => item.id === line.item), warehouse, type.stock * line.qty);
        }
    }
    state.next[draft.type] = number;
    state.documents.unshift(record);
    return record;
}

function balances(state, party) {
    const result = { customer: 0, supplier: 0 };
    for (const entry of state.documents.filter(document => document.party === party)) {
        const side = ["sale", "saleReturn", "quotation"].includes(entry.type) ? "customer" : "supplier";
        result[side] += documentTypes[entry.type].balance * (entry.amounts.total - entry.paid);
    }
    for (const payment of state.payments.filter(entry => entry.party === party)) {
        result[payment.side] -= payment.amount * (payment.refund ? -1 : 1);
    }
    return result;
}

function adjustStock(state, adjustment) {
    const item = state.items.find(entry => entry.id === adjustment.item);
    if (!item) throw Error("Select an inventory item.");
    if (!adjustment.qty || !adjustment.reason) throw Error("Enter a nonzero quantity and a reason.");
    const warehouse = adjustment.warehouse || mainWarehouse.id;
    requireWarehouse(state, warehouse);
    const before = stockAt(item, warehouse);
    const remaining = before + adjustment.qty;
    if (remaining < 0) throw Error("This adjustment exceeds available stock.");
    const batches = adjustment.qty < 0 ? issuedBatches(state, item, warehouse, -adjustment.qty) : [];
    (state.adjustments ||= []).unshift({ ...adjustment, warehouse, batches, id: id(), name: item.name, before, after: remaining });
    moveBatches(state, warehouse, batches, -1);
    moveStock(item, warehouse, adjustment.qty);
}

function cashEntries(state) {
    const entries = [];
    for (const document of state.documents) {
        if (!["sale", "purchase"].includes(document.type)) continue;
        const cash = document.split?.cash ?? (document.method === "Cash" ? document.paid : 0);
        if (cash) entries.push({ date: document.date, name: document.number, amount: document.type === "sale" ? cash : -cash });
    }
    for (const payment of state.payments) {
        if (payment.method !== "Cash") continue;
        const party = state.parties.find(entry => entry.id === payment.party);
        const incoming = (payment.side === "customer") !== payment.refund;
        entries.push({ date: payment.date, name: party?.name || "Party payment", amount: incoming ? payment.amount : -payment.amount });
    }
    for (const expense of state.expenses) {
        if (expense.method === "Cash") entries.push({ date: expense.date, name: expense.description, amount: -expense.amount });
    }
    return entries.sort((left, right) => right.date.localeCompare(left.date));
}

function createCatalogItem(data, barcodes, previous) {
    let barcode = data.barcode.trim() || previous?.barcode;
    if (!barcode) {
        do {
            barcode = "VM" + id().replaceAll("-", "").slice(0, 10).toUpperCase();
        } while (barcodes.has(barcode));
    }
    if (!/^[!-~]{1,20}$/.test(barcode)) throw Error("Use 1 to 20 printable barcode characters without spaces.");
    if (barcodes.has(barcode)) throw Error("This barcode already belongs to an item.");
    const altUnit = (data.altUnit || "").trim();
    const altFactor = data.altFactor ? quantity(data.altFactor) : 0;
    if (altUnit.length > 30 || Boolean(altUnit) !== Boolean(altFactor)) {
        throw Error("Enter both an alternate unit and its positive conversion, or leave both blank.");
    }
    const item = {
        id: previous?.id || id(), name: data.name.trim(), barcode, category: data.category.trim(),
        unit: data.unit.trim() || "pcs", altUnit, altFactor, hsn: data.hsn.trim(), price: paise(data.price, "sale price"),
        mrp: paise(data.mrp, "MRP"), cost: paise(data.cost, "purchase cost"),
        tax: decimal(data.tax, "GST rate", 2, 100), low: quantity(data.low), stock: previous?.stock ?? quantity(data.stock)
    };
    if (!item.name || item.name.length > 100) throw Error("Enter an item name of up to 100 characters.");
    if (item.hsn && !/^\d{4,8}$/.test(item.hsn)) throw Error("HSN/SAC must contain 4 to 8 digits.");
    if (item.mrp && Math.round(item.price * (10000 + item.tax) / 10000) > item.mrp) {
        throw Error("Sale price including GST exceeds MRP.");
    }
    barcodes.add(barcode);
    return item;
}

const gstModes = ["auto", "local", "interstate", "unclassified"];
function gstBreakdown(amount, mode) {
    const cgst = mode === "local" ? Math.floor(amount / 2) : 0;
    return {
        mode, cgst, sgst: mode === "local" ? amount - cgst : 0,
        igst: mode === "interstate" ? amount : 0,
        unclassified: mode === "unclassified" ? amount : 0
    };
}

function resolveGstMode(state, draft) {
    if (documentTypes[draft.type].original && draft.original) {
        return state.documents.find(entry => entry.id === draft.original)?.gst?.mode || "unclassified";
    }
    if (gstModes.includes(draft.gstMode) && draft.gstMode !== "auto") return draft.gstMode;
    const party = state.parties.find(entry => entry.id === draft.party);
    const stateCode = gstin => /^\d{2}[A-Z0-9]{13}$/i.test(gstin || "") ? gstin.slice(0, 2) : "";
    const businessCode = stateCode(state.settings.gstin);
    const partyCode = stateCode(party?.gstin);
    if (!businessCode || !partyCode) return "unclassified";
    return businessCode === partyCode ? "local" : "interstate";
}

function gstRegister(documents) {
    return documents.filter(entry => ["sale", "saleReturn", "purchase", "purchaseReturn"].includes(entry.type))
        .map(entry => ({ entry, tax: entry.gst || gstBreakdown(entry.amounts.tax, "unclassified"),
            sign: documentTypes[entry.type].balance }));
}

const mainWarehouse = { id: "main", name: "Main warehouse" };
function warehouses(state) {
    return [mainWarehouse, ...(state.warehouses || [])];
}
function requireWarehouse(state, warehouse) {
    const selected = warehouses(state).find(entry => entry.id === warehouse);
    if (!selected) throw Error("Select a valid warehouse.");
    return selected;
}
function stockAt(item, warehouse) {
    return item.warehouseStock ? item.warehouseStock[warehouse] ?? 0 : warehouse === mainWarehouse.id ? item.stock : 0;
}
function moveStock(item, warehouse, change) {
    const before = stockAt(item, warehouse);
    (item.warehouseStock ||= { [mainWarehouse.id]: item.stock })[warehouse] = before + change;
    item.stock += change;
}
function addWarehouse(state, name) {
    if (!name || name.length > 80) throw Error("Enter a warehouse name of up to 80 characters.");
    if (warehouses(state).some(entry => entry.name.toLowerCase() === name.toLowerCase())) {
        throw Error("A warehouse already uses that name.");
    }
    (state.warehouses ||= []).push({ id: id(), name });
}
function transferStock(state, transfer) {
    requireWarehouse(state, transfer.from);
    requireWarehouse(state, transfer.to);
    if (transfer.from === transfer.to) throw Error("Choose two different warehouses.");
    const item = state.items.find(entry => entry.id === transfer.item);
    if (!item || transfer.qty <= 0) throw Error("Choose an item and a positive quantity.");
    if (stockAt(item, transfer.from) < transfer.qty) throw Error("Insufficient stock in the source warehouse.");
    const serials = selectSerials(state, item, transfer.serialCodes, serial => serial.warehouse === transfer.from).map(serial => serial.id);
    const nonSerialQty = transfer.qty - serials.length * 1000;
    if (nonSerialQty < 0) throw Error("Serial count exceeds the transfer quantity.");
    const batches = issuedBatches(state, item, transfer.from, nonSerialQty);
    setSerialLocation(state, serials, transfer.to);
    moveBatches(state, transfer.from, batches, -1);
    moveBatches(state, transfer.to, batches, 1);
    moveStock(item, transfer.from, -transfer.qty);
    moveStock(item, transfer.to, transfer.qty);
    (state.transfers ||= []).unshift({ ...transfer, batches, serials, id: id(), name: item.name });
}

function documentBalance(state, document) {
    const settlements = state.payments.filter(payment => payment.document === document.id)
        .reduce((sum, payment) => sum + payment.amount, 0);
    const returns = state.documents.filter(entry => entry.original === document.id)
        .reduce((sum, entry) => sum + entry.amounts.total, 0);
    return document.amounts.total - document.paid - settlements - returns;
}

function recordPayment(state, payment) {
    if (!state.parties.some(party => party.id === payment.party)) throw Error("Select a party.");
    if (payment.document) {
        const document = state.documents.find(entry => entry.id === payment.document);
        const expected = payment.side === "customer" ? "sale" : "purchase";
        if (payment.refund || document?.type !== expected || document.party !== payment.party) {
            throw Error("Choose an outstanding bill for the selected party.");
        }
        if (payment.amount > documentBalance(state, document)) throw Error("Payment exceeds the remaining bill balance.");
    }
    state.payments.unshift(payment);
}

function batchesAt(state, item, warehouse) {
    return (state.batches || []).filter(batch => batch.item === item.id && batch.stock[warehouse] > 0);
}
function unassignedStock(state, item, warehouse) {
    const tracked = (state.serials || []).filter(entry => entry.item === item.id && entry.warehouse === warehouse).length * 1000;
    return stockAt(item, warehouse) - tracked - batchesAt(state, item, warehouse).reduce((sum, batch) => sum + batch.stock[warehouse], 0);
}
function assignBatch(state, data) {
    requireWarehouse(state, data.warehouse);
    const item = state.items.find(entry => entry.id === data.item);
    if (!item || !data.number || data.number.length > 60 || !/^\d{4}-\d{2}-\d{2}$/.test(data.expiry) ||
        !Number.isSafeInteger(data.qty) || data.qty <= 0) throw Error("Enter an item, batch number, expiry and positive quantity.");
    if (unassignedStock(state, item, data.warehouse) < data.qty) throw Error("Not enough stock without a batch at this warehouse.");
    const batches = state.batches ||= [];
    let batch = batches.find(entry => entry.item === item.id && entry.number.toLowerCase() === data.number.toLowerCase());
    if (batch && batch.expiry !== data.expiry) throw Error("A batch for this item already uses that number with a different expiry.");
    if (!batch) {
        batch = { id: id(), item: item.id, number: data.number, expiry: data.expiry, stock: {} };
        batches.push(batch);
    }
    batch.stock[data.warehouse] = (batch.stock[data.warehouse] || 0) + data.qty;
}

function issuedBatches(state, item, warehouse, qty, { expiresBefore, unassignedOnly } = {}) {
    const result = [];
    let remaining = qty;
    const batches = unassignedOnly ? [] : batchesAt(state, item, warehouse)
        .filter(batch => !expiresBefore || batch.expiry >= expiresBefore)
        .sort((a, b) => a.expiry.localeCompare(b.expiry));
    for (const batch of batches) {
        const used = Math.min(remaining, batch.stock[warehouse]);
        if (used) result.push({ batch: batch.id, qty: used });
        remaining -= used;
        if (!remaining) break;
    }
    if (remaining > unassignedStock(state, item, warehouse)) {
        throw Error("Insufficient " + (unassignedOnly ? "unassigned" : expiresBefore ? "sellable" : "available") + " stock for " + item.name + ".");
    }
    return result;
}

function returnedBatches(state, original, line) {
    const source = original.lines.find(entry => entry.item === line.item);
    const alreadyReturned = state.documents.filter(entry => entry.original === original.id)
        .flatMap(entry => entry.lines).filter(entry => entry.item === line.item).flatMap(entry => entry.batches || []);
    let remaining = line.qty;
    const result = [];
    for (const allocation of source.batches || []) {
        const returned = alreadyReturned.filter(entry => entry.batch === allocation.batch).reduce((sum, entry) => sum + entry.qty, 0);
        const qty = Math.min(remaining, Math.max(0, allocation.qty - returned));
        if (qty > 0) result.push({ batch: allocation.batch, qty });
        remaining -= qty;
        if (!remaining) break;
    }
    return result;
}

function moveBatches(state, warehouse, allocations, direction) {
    for (const allocation of allocations) {
        const batch = state.batches.find(entry => entry.id === allocation.batch);
        batch.stock[warehouse] = (batch.stock[warehouse] || 0) + direction * allocation.qty;
    }
}

function registerSerial(state, data) {
    requireWarehouse(state, data.warehouse);
    const item = state.items.find(entry => entry.id === data.item);
    if (!item || !data.code || data.code.length > 80 || /[,\r\n]/.test(data.code)) throw Error("Enter one valid serial number.");
    if ((state.serials || []).some(entry => entry.item === item.id && entry.code.toLowerCase() === data.code.toLowerCase())) {
        throw Error("That serial number is already registered for this item.");
    }
    if (unassignedStock(state, item, data.warehouse) < 1000) throw Error("At least one unassigned base unit is required.");
    (state.serials ||= []).push({ id: id(), item: item.id, code: data.code, warehouse: data.warehouse });
}

function selectSerials(state, item, codes, available) {
    const numbers = (codes || "").split(/[,\n]/).map(code => code.trim().toLowerCase()).filter(Boolean);
    if (new Set(numbers).size !== numbers.length) throw Error("A serial number appears more than once.");
    return numbers.map(code => {
        const serial = (state.serials || []).find(entry => entry.item === item.id && entry.code.toLowerCase() === code && available(entry));
        if (!serial) throw Error("Serial " + code + " is unavailable for " + item.name + ".");
        return serial;
    });
}

function setSerialLocation(state, serialIds, warehouse, soldBy) {
    for (const serialId of serialIds) {
        const serial = state.serials.find(entry => entry.id === serialId);
        serial.warehouse = warehouse;
        if (soldBy) serial.soldBy = soldBy;
        else delete serial.soldBy;
    }
}
