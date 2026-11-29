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

function totals(lines) {
    return lines.reduce((result, line) => {
        const gross = Math.round(line.price * line.qty / 1000);
        const discount = Math.round(gross * line.discount / 10000);
        const net = gross - discount;
        const tax = Math.round(net * line.tax / 10000);
        result.net += net;
        result.discount += discount;
        result.tax += tax;
        result.total += net + tax;
        result.cost += Math.round(line.cost * line.qty / 1000);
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
    const seen = new Set();
    for (const line of draft.lines) {
        if (seen.has(line.item) || line.qty <= 0) throw Error("Enter a positive quantity for each item.");
        seen.add(line.item);
        const item = state.items.find(product => product.id === line.item);
        if (!item) throw Error("An item is no longer available.");
        if (type.stock < 0 && item.stock < line.qty) throw Error("Insufficient stock for " + item.name + ".");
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
    const record = { ...draft, number: type.prefix + "-" + String(number).padStart(5, "0"), amounts, business: { ...state.settings } };
    for (const line of draft.lines) state.items.find(item => item.id === line.item).stock += type.stock * line.qty;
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
    const remaining = item.stock + adjustment.qty;
    if (remaining < 0) throw Error("This adjustment exceeds available stock.");
    (state.adjustments ||= []).unshift({ ...adjustment, id: id(), name: item.name, before: item.stock, after: remaining });
    item.stock = remaining;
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
    const item = {
        id: previous?.id || id(), name: data.name.trim(), barcode, category: data.category.trim(),
        unit: data.unit.trim() || "pcs", hsn: data.hsn.trim(), price: paise(data.price, "sale price"),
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
