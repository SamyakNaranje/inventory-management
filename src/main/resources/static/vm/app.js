"use strict";

const $ = selector => document.querySelector(selector);
const panel = $("#panel");
const pages = ["Home", "Sales", "Purchases", "Billbook", "Items", "Parties", "Payments", "Expenses", "Stock", "Reports", "Settings"];
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const field = (label, name, attributes = "", type = "text") =>
    `<label>${label}<input name="${name}" type="${type}" ${attributes}></label>`;
const option = (value, label) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`;
const select = (label, name, options) => `<label>${label}<select name="${name}">${options}</select></label>`;
const numberInput = 'min="0" step="0.01" required';
const card = (title, content) => `<section class="card"><h2>${title}</h2>${content}</section>`;
const table = (headings, rows) => rows.length ? `<div class="table"><table><thead><tr>${headings.map(x => `<th scope="col">${x}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(x => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "<p>No records yet.</p>";
const button = (action, value, label) => `<button type="button" data-action="${action}" data-id="${escapeHTML(value)}">${label}</button>`;
const submit = label => `<button class="primary">${label}</button>`;
const form = (name, fields, label) => `<form id="${name}"><div class="fields">${fields}</div>${submit(label)}</form>`;
const drafts = {};
let state;
let page;
let editing = "";
let dateFrom = "";
let dateTo = "";
let transferPreview;
function note(message) { $("#notice").textContent = message; }
function mutate(callback) {
    const next = repository.read();
    const result = callback(next);
    repository.write(next);
    state = next;
    return result;
}
function safe(callback) {
    try { callback(); } catch (error) { note(error.message); }
}
let checkoutInProgress = false;
async function calculateCheckout(lines) {
    if (location.pathname !== "/vm/workspace") return totals(lines);
    const csrf = await fetch("./csrf", { cache: "no-store" });
    if (!csrf.ok || csrf.redirected) throw Error("Sign in again before saving a bill.");
    const { header, value } = await csrf.json();
    const response = await fetch("./totals", {
        method: "POST", headers: { "Content-Type": "application/json", [header]: value },
        body: JSON.stringify(lines.map(({ price, qty, discount, tax }) => ({ price, qty, discount, tax })))
    });
    if (!response.ok || response.redirected) throw Error("Java billing validation failed. Check the bill or sign in again.");
    const result = await response.json();
    const preview = totals(lines);
    if (["net", "discount", "tax", "total"].some(key => result[key] !== preview[key])) {
        throw Error("Billing totals changed. Review item rates before saving.");
    }
    return { ...result, cost: preview.cost };
}

function completeCheckout(draft, data, amounts) {
    const split = data.method === "Split" ? Object.fromEntries(["cash", "upi", "card"].map(method =>
        [method, paise(data[method] || "0")])) : null;
    if (split && Object.values(split).filter(Boolean).length < 2) throw Error("Enter amounts for two payment methods.");
    const paid = split ? Object.values(split).reduce((sum, amount) => sum + amount, 0) : documentTypes[draft.type].balance === 1 ?
        (data.method === "Credit" ? 0 : data.paid === "" ? amounts.total : paise(data.paid)) : 0;
    const record = mutate(next => {
        const party = next.parties.find(entry => entry.id === draft.party);
        return saveDocument(next, { ...draft, paid, split, partyName: party?.name || "", partyGstin: party?.gstin || "",
            partyAddress: party?.address || "", lines: draft.lines }, amounts);
    });
    delete drafts[page];
    renderBilling(true);
    note(record.number + " saved. Reprint it anytime from Billbook.");
    printRecord(record);
}

function checkout(data) {
    if (checkoutInProgress) return;
    const draft = getDraft();
    if (!draft.date) throw Error("Enter a bill date.");
    if (!draft.lines.length) throw Error("Add at least one item.");
    if (location.pathname !== "/vm/workspace") {
        completeCheckout(draft, data, totals(draft.lines));
        return;
    }
    const startingPage = page;
    const snapshot = JSON.stringify(draft);
    checkoutInProgress = true;
    calculateCheckout(draft.lines)
        .then(amounts => {
            if (page !== startingPage || JSON.stringify(drafts[page]) !== snapshot) {
                throw Error("Cart changed during validation. Save the current cart again.");
            }
            completeCheckout(draft, data, amounts);
        })
        .catch(error => note(error.message))
        .finally(() => { checkoutInProgress = false; });
}
function currentType() { return page === "Purchases" ? "purchase" : "sale"; }
function newDraft(type) { return { id: id(), type, date: today(), party: "", original: "", lines: [], method: "Cash", paid: "", cash: "", upi: "", card: "" }; }
function getDraft() { return drafts[page] ||= newDraft(currentType()); }
function recordRows(records) {
    return records.map(entry => [escapeHTML(entry.number), escapeHTML(entry.date), documentTypes[entry.type].title,
        escapeHTML(entry.partyName || "Walk-in"), money(entry.amounts.total), `<div class="actions">${button("print", entry.id, "Print")}${conversionAction(entry)}</div>`]);
}
function conversionAction(entry) {
    if (!["quotation", "order"].includes(entry.type)) return "";
    const converted = state.documents.find(document => document.convertedFrom === entry.id);
    if (converted) return "Converted to " + escapeHTML(converted.number);
    return button("convert", entry.id, entry.type === "quotation" ? "Create invoice" : "Create purchase bill");
}
function convertDocument(sourceId) {
    const source = state.documents.find(entry => entry.id === sourceId);
    const type = source?.type === "quotation" ? "sale" : source?.type === "order" ? "purchase" : "";
    if (!type || state.documents.some(entry => entry.convertedFrom === sourceId)) throw Error("This document cannot be converted.");
    const destination = type === "sale" ? "Sales" : "Purchases";
    if (drafts[destination]?.lines.length) throw Error("Hold or clear the existing " + destination.toLowerCase() + " cart before converting.");
    drafts[destination] = {
        ...newDraft(type), convertedFrom: sourceId, party: source.party,
        lines: source.lines.map(line => ({ ...line }))
    };
    location.hash = destination;
}
function recordsTable(records) { return table(["Number", "Date", "Document", "Party", "Total", ""], recordRows(records)); }
function partyOptions() { return option("", "Walk-in / no party") + state.parties.map(party => option(party.id, party.name)).join(""); }
function stat(label, value) { return `<div class="card"><small>${label}</small><strong>${value}</strong></div>`; }

function renderHome() {
    const dated = state.documents.filter(entry => entry.date === today());
    const net = (records, positive, negative) => records.reduce((sum, entry) => sum + (entry.type === positive ? entry.amounts.total : entry.type === negative ? -entry.amounts.total : 0), 0);
    const due = state.parties.reduce((sum, party) => sum + Math.max(0, balances(state, party.id).customer), 0);
    const low = state.items.filter(item => item.stock <= item.low);
    panel.innerHTML = `<div class="cards">${stat("Sales today", money(net(dated, "sale", "saleReturn")))}${stat("Purchases today", money(net(dated, "purchase", "purchaseReturn")))}${stat("Customer dues", money(due))}${stat("Low-stock items", low.length)}</div>` +
        card("Recent documents", recordsTable(state.documents.slice(0, 6))) +
        card("Low stock", table(["Item", "Available"], low.map(item => [escapeHTML(item.name), unitText(item.stock)])));
}
function renderItems() {
    const product = state.items.find(item => item.id === editing);
    const value = (key, scale = 1) => product ? `value="${escapeHTML(typeof product[key] === "number" ? product[key] / scale : product[key])}"` : "";
    panel.innerHTML = card(product ? "Edit item" : "Add item",
        form("item", field("Item name", "name", `required maxlength="100" ${value("name")}`) +
            field("Barcode", "barcode", `maxlength="20" ${value("barcode")} placeholder="Scan or leave blank"`) +
            field("Category", "category", value("category")) + field("Unit", "unit", value("unit") || 'value="pcs"') +
            field("HSN / SAC", "hsn", `pattern="[0-9]{4,8}" ${value("hsn")}`) +
            field("MRP (₹)", "mrp", `${numberInput} ${value("mrp", 100)}`, "number") +
            field("Sale price before tax (₹)", "price", `${numberInput} ${value("price", 100)}`, "number") +
            field("Purchase cost before tax (₹)", "cost", `${numberInput} ${value("cost", 100)}`, "number") +
            field("GST %", "tax", `${numberInput} max="100" ${value("tax", 100) || 'value="0"'}`, "number") +
            field("Low-stock threshold", "low", `min="0" step="0.001" required ${value("low", 1000) || 'value="0"'}`, "number") +
            (product ? "" : field("Opening stock", "stock", 'min="0" step="0.001" required value="0"', "number")), "Save item") +
        (product ? button("cancel-edit", "", "Cancel") : "")) +
        card("Inventory", field("Search items", "filter", 'id="filter"', "search") + '<div id="item-list"></div>') +
        card("Import items from CSV", '<p>Download the template, fill in the item rows, then preview them before adding them to inventory.</p>' +
            button("item-template", "", "Download CSV template") +
            form("preview-import", field("Items CSV file", "file", 'accept=".csv,text/csv" required', "file"), "Preview import") +
            '<div id="transfer-preview" aria-live="polite"></div>');
    $("#filter").addEventListener("input", renderItemList);
    renderItemList();
}
function renderItemList() {
    const query = $("#filter").value.trim().toLowerCase();
    const items = state.items.filter(item => [item.name, item.barcode, item.category].some(value => value.toLowerCase().includes(query)));
    $("#item-list").innerHTML = table(["Item", "Barcode", "Stock", "Sale price", "Actions"], items.map(item => [
        escapeHTML(item.name), escapeHTML(item.barcode), `${unitText(item.stock)} ${escapeHTML(item.unit)}`, money(item.price),
        `<div class="actions">${button("edit", item.id, "Edit")}<label>Copies<input type="number" min="1" max="200" value="1" data-copies="${item.id}"></label>${button("labels", item.id, "Print labels")}</div>`
    ]));
}
function renderBilling(focus = false) {
    const draft = getDraft();
    const kinds = page === "Sales" ? ["sale", "quotation", "saleReturn"] : ["purchase", "order", "purchaseReturn"];
    const originalType = documentTypes[draft.type].original;
    const amounts = totals(draft.lines);
    panel.innerHTML = card("Bill details", `<div class="fields">${select("Document type", "type", kinds.map(kind => option(kind, documentTypes[kind].title)).join(""))}
        ${field("Date", "date", 'required', "date")}
        ${originalType ? select("Original bill", "original", option("", "Choose bill") + state.documents.filter(entry => entry.type === originalType).map(entry => option(entry.id, entry.number + " · " + (entry.partyName || "Walk-in"))).join("")) : select("Party", "party", partyOptions())}
        </div>`) + card("Add items", originalType && !draft.original ? "<p>Choose the original bill to add return items.</p>" :
        `<form id="scanner"><div class="fields">${field("Scan barcode or enter code", "scan", 'id="scan" autocomplete="off" placeholder="Scan and press Enter"')}</div></form>
        <form id="add-item"><div class="fields">${select("Choose item", "product", option("", "Select item") + state.items.filter(item => !originalType || sourceLine(draft, item.id)).map(item => option(item.id, item.name + " · " + item.barcode)).join(""))}</div>${submit("Add item")}</form>`) +
        card("Cart", table(["Item", "Qty", "Unit price", "Discount %", "GST %", "Total", ""], draft.lines.map((line, index) => [
            escapeHTML(line.name), lineInput(index, "qty", unitText(line.qty), "0.001"),
            originalType ? money(line.price) : lineInput(index, "price", line.price / 100, "0.01"),
            originalType ? line.discount / 100 : lineInput(index, "discount", line.discount / 100, "0.01"),
            line.tax / 100, money(totals([line]).total), button("remove", index, "Remove")
        ])) + `<p>Discount ${money(amounts.discount)} · GST ${money(amounts.tax)} · <strong>Total ${money(amounts.total)}</strong></p>
        <form id="checkout"><div class="fields">${documentTypes[draft.type].balance === 1 ?
            select("Payment method", "method", ["Cash", "UPI", "Card", "Credit", "Split"].map(value => option(value, value)).join("")) +
            (draft.method === "Split" ? ["cash", "upi", "card"].map(method =>
                field(method.toUpperCase() + " (₹)", method, 'min="0" step="0.01"', "number")).join("") :
                draft.method === "Credit" ? "" :
                    field("Amount received / paid (₹)", "paid", 'min="0" step="0.01" placeholder="Blank pays full amount"', "number")) : ""}
        </div><div class="actions">${submit("Save bill")} ${button("hold", "", "Hold cart")} ${button("clear", "", "Clear cart")}</div></form>`) +
        card("Held carts", table(["Document", "Items", ""], heldCarts().filter(cart => cart.page === page).map(cart => [
            documentTypes[cart.type].title, cart.lines.length, button("resume", cart.id, "Resume")
        ])));
    for (const name of ["type", "date", "original", "party", "method", "paid", "cash", "upi", "card"]) {
        const input = panel.querySelector(`[name="${name}"]`);
        if (input) input.value = draft[name];
    }
    if (focus) $("#scan")?.focus();
}
function lineInput(index, key, value, step) {
    return `<input aria-label="${key} for line ${index + 1}" data-line="${index}" data-key="${key}" type="number" min="0" step="${step}" value="${value}">`;
}
function sourceLine(draft, item) {
    return state.documents.find(entry => entry.id === draft.original)?.lines.find(line => line.item === item);
}
function addLine(itemId) {
    const draft = getDraft();
    const item = state.items.find(entry => entry.id === itemId);
    if (!item) throw Error("Item not found. Add it in Items first.");
    const source = sourceLine(draft, itemId);
    if (documentTypes[draft.type].original && !source) throw Error("This item is outside the original bill.");
    const existing = draft.lines.find(line => line.item === itemId);
    if (existing) existing.qty += 1000;
    else draft.lines.push({ ...(source || {
        item: item.id, name: item.name, barcode: item.barcode, hsn: item.hsn, unit: item.unit, mrp: item.mrp, cost: item.cost,
        price: page === "Purchases" ? item.cost : item.price, discount: 0, tax: item.tax
    }), qty: 1000 });
    renderBilling(true);
    note("Added " + item.name + ".");
}
function heldCarts() { return state.held || []; }

function renderBillbook() {
    panel.innerHTML = card("Billbook", field("Search by number, party or date", "filter", 'id="filter"', "search") + '<div id="record-list"></div>');
    const filter = () => {
        const query = $("#filter").value.trim().toLowerCase();
        $("#record-list").innerHTML = recordsTable(state.documents.filter(entry =>
            [entry.number, entry.partyName, entry.date, documentTypes[entry.type].title].some(value => (value || "").toLowerCase().includes(query))
        ));
    };
    $("#filter").addEventListener("input", filter);
    filter();
}
function renderParties() {
    panel.innerHTML = card("Add customer or supplier",
        form("party", field("Name", "name", 'required maxlength="100"') + field("Phone", "phone", "", "tel") + field("GSTIN", "gstin", 'maxlength="15"') + field("Address", "address"), "Save party")) +
        card("Party balances", table(["Party", "Phone", "Customer balance", "Supplier balance", ""], state.parties.map(party => {
            const balance = balances(state, party.id);
            return [escapeHTML(party.name), escapeHTML(party.phone), money(balance.customer), money(balance.supplier), button("ledger", party.id, "Ledger")];
        }))) + '<div id="ledger"></div>';
}
function renderPayments() {
    panel.innerHTML = card("Record payment",
        form("payment", select("Party", "party", partyOptions()) + select("Direction", "side", option("customer", "Customer") + option("supplier", "Supplier")) +
            select("Type", "kind", option("payment", "Payment") + option("refund", "Refund")) +
            select("Method", "method", ["Cash", "UPI", "Card", "Bank transfer"].map(value => option(value, value)).join("")) +
            field("Amount (₹)", "amount", numberInput, "number") + field("Date", "date", `required value="${today()}"`, "date"), "Save payment")) +
        card("Payment history", table(["Date", "Party", "Direction", "Method", "Amount"], state.payments.map(entry => [
            entry.date, escapeHTML(state.parties.find(party => party.id === entry.party)?.name), entry.side + (entry.refund ? " refund" : " payment"), escapeHTML(entry.method), money(entry.amount)
        ])));
}
function renderExpenses() {
    panel.innerHTML = card("Add expense", form("expense", field("Description", "description", "required") + select("Method", "method", ["Cash", "UPI", "Card", "Bank transfer"].map(value => option(value, value)).join("")) +
        field("Category", "category", "required") + field("Amount (₹)", "amount", numberInput, "number") +
        field("Date", "date", `required value="${today()}"`, "date"), "Save expense")) +
        card("Expense history", table(["Date", "Description", "Category", "Method", "Amount"], state.expenses.map(entry => [
            entry.date, escapeHTML(entry.description), escapeHTML(entry.category), escapeHTML(entry.method || "Unspecified"), money(entry.amount)
        ])));
}
function renderStock() {
    panel.innerHTML = card("Record a stock adjustment",
        form("adjust-stock",
            select("Item", "item", option("", "Select item") + state.items.map(item => option(item.id, item.name)).join("")) +
            select("Direction", "direction", option("add", "Add stock") + option("remove", "Remove stock")) +
            field("Quantity", "qty", 'min="0.001" step="0.001" required', "number") +
            field("Reason", "reason", 'required maxlength="200"') + field("Date", "date", `required value="${today()}"`, "date"), "Save adjustment")) +
        card("Adjustment history", table(["Date", "Item", "Change", "Before", "After", "Reason"], (state.adjustments || []).map(entry => [
            escapeHTML(entry.date), escapeHTML(entry.name), (entry.qty > 0 ? "+" : "") + unitText(entry.qty), unitText(entry.before), unitText(entry.after), escapeHTML(entry.reason)
        ])));
}
function renderReports() {
    const inRange = entry => (!dateFrom || entry.date >= dateFrom) && (!dateTo || entry.date <= dateTo);
    const docs = state.documents.filter(inRange);
    const cash = cashEntries(state).filter(inRange);
    const cashIn = cash.reduce((sum, entry) => sum + Math.max(0, entry.amount), 0);
    const cashOut = cash.reduce((sum, entry) => sum + Math.max(0, -entry.amount), 0);
    const sum = (positive, negative, get) => docs.reduce((total, entry) => total + (entry.type === positive ? get(entry) : entry.type === negative ? -get(entry) : 0), 0);
    const sales = sum("sale", "saleReturn", entry => entry.amounts.net);
    const profit = sum("sale", "saleReturn", entry => entry.amounts.net - entry.amounts.cost);
    const expenses = state.expenses.filter(inRange).reduce((total, entry) => total + entry.amount, 0);
    panel.innerHTML = card("Reporting period", form("period", field("From", "from", `value="${dateFrom}"`, "date") +
        field("To", "to", `value="${dateTo}"`, "date"), "Apply")) +
        `<div class="cards">${stat("Net sales before GST", money(sales))}${stat("Purchases before GST", money(sum("purchase", "purchaseReturn", entry => entry.amounts.net)))}${stat("Estimated gross profit", money(profit))}${stat("Expenses", money(expenses))}</div>` +
        card("Document register", recordsTable(docs) + button("export", "", "Export CSV")) +
        card("Cashbook", `<p>Cash in ${money(cashIn)} · Cash out ${money(cashOut)} · Net cash movement ${money(cashIn - cashOut)}</p>` +
            table(["Date", "Reference", "Cash in", "Cash out"], cash.map(entry => [
                escapeHTML(entry.date), escapeHTML(entry.name), entry.amount > 0 ? money(entry.amount) : "—", entry.amount < 0 ? money(-entry.amount) : "—"
            ]))) +
        card("Current stock", table(["Item", "Quantity", "At current cost"], state.items.map(item => [
            escapeHTML(item.name), unitText(item.stock), money(Math.round(item.stock * item.cost / 1000))
        ])));
}
function renderSettings() {
    panel.innerHTML = card("Business and printing", form("settings",
        field("GSTIN", "gstin", `maxlength="15" value="${escapeHTML(state.settings.gstin)}"`) +
        field("Address", "address", `value="${escapeHTML(state.settings.address)}"`) +
        field("Phone", "phone", `value="${escapeHTML(state.settings.phone)}"`, "tel") +
        select("Label size", "labelSize", option("50x30", "50 × 30 mm") + option("58x40", "58 × 40 mm")) +
        select("Receipt paper", "paper", option("A4", "A4") + option("80mm", "80 mm thermal")), "Save settings") +
        '<p>Choose the matching paper size in the printer dialog. Match the selected label size to your label roll. For barcode scanners, enable keyboard mode with an Enter suffix.</p>') +
        card("Local data backup", '<p>Export the saved data from this browser, including bills, stock, held carts, accounts and settings.</p>' +
            button("download-backup", "", "Download backup") +
            form("preview-restore", field("VM Enterprises backup file", "file", 'accept=".json,application/json" required', "file"), "Preview restore") +
            '<div id="transfer-preview" aria-live="polite"></div>');
    panel.querySelector('[name="paper"]').value = state.settings.paper;
    panel.querySelector('[name="labelSize"]').value = state.settings.labelSize || "50x30";
}

function render() {
    transferPreview = undefined;
    state = repository.read();
    page = pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : "Home";
    $("#title").textContent = page === "Home" ? "Overview" : page;
    $("nav").innerHTML = pages.map(name => `<a href="#${name}" ${name === page ? 'aria-current="page"' : ""}>${name}</a>`).join("");
    const views = { Home: renderHome, Sales: renderBilling, Purchases: renderBilling, Billbook: renderBillbook, Items: renderItems, Parties: renderParties, Payments: renderPayments, Expenses: renderExpenses, Stock: renderStock, Reports: renderReports, Settings: renderSettings };
    views[page]();
}

function saveItem(next, data) {
    const previous = next.items.find(item => item.id === editing);
    const barcodes = new Set(next.items.filter(item => item.id !== editing).map(item => item.barcode));
    const item = createCatalogItem(data, barcodes, previous);
    if (previous) Object.assign(previous, item);
    else next.items.push(item);
}

panel.addEventListener("submit", event => {
    event.preventDefault();
    safe(() => {
        if (["preview-import", "preview-restore"].includes(event.target.id)) {
            previewTransfer(event.target);
            return;
        }
        const data = Object.fromEntries(new FormData(event.target));
        switch (event.target.id) {
            case "scanner": {
                const item = state.items.find(entry => entry.barcode === data.scan.trim());
                if (!item) {
                    $("#scan").select();
                    throw Error("Unknown barcode. Add the item in Items first.");
                }
                addLine(item.id);
                return;
            }
            case "add-item": addLine(data.product); return;
            case "checkout": checkout(data); return;
            case "period":
                if (data.from && data.to && data.from > data.to) throw Error("Start date must precede end date.");
                dateFrom = data.from;
                dateTo = data.to;
                renderReports();
                return;
            case "item": mutate(next => saveItem(next, data)); editing = ""; break;
            case "party":
                if (!data.name.trim()) throw Error("Enter a party name.");
                mutate(next => next.parties.push({ ...data, name: data.name.trim(), id: id() }));
                break;
            case "adjust-stock":
                mutate(next => adjustStock(next, { item: data.item, date: data.date, reason: data.reason.trim(),
                    qty: quantity(data.qty) * (data.direction === "remove" ? -1 : 1) }));
                break;
            case "expense":
            case "payment": {
                const amount = paise(data.amount);
                if (!amount) throw Error("Enter a positive amount.");
                mutate(next => {
                    const entry = { ...data, amount, id: id() };
                    if (event.target.id === "expense") next.expenses.unshift(entry);
                    else {
                        if (!next.parties.some(party => party.id === data.party)) throw Error("Select a party.");
                        next.payments.unshift({ ...entry, refund: data.kind === "refund" });
                    }
                });
                break;
            }
            case "settings": mutate(next => { next.settings = data; }); break;
            default: return;
        }
        render();
        note("Saved.");
    });
});
panel.addEventListener("input", event => {
    if (["Sales", "Purchases"].includes(page) && ["date", "paid", "cash", "upi", "card"].includes(event.target.name)) {
        getDraft()[event.target.name] = event.target.value;
    }
});
panel.addEventListener("change", event => {
    if (event.target.name === "file") {
        transferPreview = undefined;
        $("#transfer-preview")?.replaceChildren();
        note("");
        return;
    }
    if (!["Sales", "Purchases"].includes(page)) return;
    const input = event.target;
    const draft = getDraft();
    safe(() => {
        if (input.name === "type" || input.name === "original") {
            if (draft.lines.length && !confirm("Changing this selection clears the cart. Continue?")) {
                input.value = draft[input.name];
                return;
            }
            drafts[page] = newDraft(input.name === "type" ? input.value : draft.type);
            if (input.name === "original") {
                drafts[page].original = input.value;
                drafts[page].party = state.documents.find(entry => entry.id === input.value)?.party || "";
            }
            renderBilling(true);
        } else if (["method", "party"].includes(input.name)) {
            draft[input.name] = input.value;
            if (input.name === "method") {
                renderBilling();
                panel.querySelector('[name="method"]').focus();
            }
        } else if (input.dataset.line !== undefined) {
            const line = draft.lines[Number(input.dataset.line)];
            const key = input.dataset.key;
            let value;
            try {
                value = key === "qty" ? quantity(input.value) : key === "price" ?
                    paise(input.value) : decimal(input.value, "discount", 2, 100);
                if (key === "qty" && value <= 0) throw Error("Enter a positive quantity.");
            } catch (error) {
                input.value = line[key] / (key === "qty" ? 1000 : 100);
                throw error;
            }
            line[key] = value;
            const row = input.closest("tr");
            row.cells[5].textContent = money(totals([line]).total);
            const amounts = totals(draft.lines);
            row.closest(".table").nextElementSibling.innerHTML = `Discount ${money(amounts.discount)} · GST ${money(amounts.tax)} · <strong>Total ${money(amounts.total)}</strong>`;
        }
    });
});

function print(html) {
    $("#printout").innerHTML = html;
    window.print();
}
function printRecord(record) {
    const { amounts } = record;
    print(`<article class="receipt ${state.settings.paper === "80mm" ? "thermal" : ""}">
        <h2>VM Enterprises</h2><p>${escapeHTML(record.business.address)}<br>${record.business.gstin ? "GSTIN " + escapeHTML(record.business.gstin) : ""} ${escapeHTML(record.business.phone)}</p>
        <h3>${documentTypes[record.type].title} ${escapeHTML(record.number)}</h3>
        <p>${escapeHTML(record.date)} · ${escapeHTML(record.partyName || "Walk-in")} ${escapeHTML(record.partyGstin || "")}<br>${escapeHTML(record.partyAddress)}</p>
        ${table(["Item", "Qty", "MRP", "Rate", "Disc.", "GST", "Total"], record.lines.map(line => [
            escapeHTML(line.name) + (line.hsn ? "<br><small>HSN/SAC " + escapeHTML(line.hsn) + "</small>" : ""), unitText(line.qty) + " " + escapeHTML(line.unit), money(line.mrp), money(line.price), line.discount / 100 + "%", line.tax / 100 + "%", money(totals([line]).total)
        ]))}
        <p>Subtotal ${money(amounts.net)} · Discount ${money(amounts.discount)} · GST ${money(amounts.tax)}</p>
        <p><strong>Total ${money(amounts.total)}</strong></p>
        ${documentTypes[record.type].balance === 1 ? `<p>Paid ${money(record.paid)} · Due ${money(amounts.total - record.paid)} · ${escapeHTML(record.method)}</p>` : ""}
        </article>`);
}

const code128 = (
    "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 " +
    "112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 " +
    "311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 " +
    "112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
    "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
    "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 " +
    "122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 " +
    "124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
    "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

function barcodeGraphic(barcode) {
    const symbols = Array.from(barcode, character => character.charCodeAt(0) - 32);
    const checksum = symbols.reduce((total, symbol, index) => total + symbol * (index + 1), 104) % 103;
    let cursor = 10;
    let bars = "";
    for (const code of [104, ...symbols, checksum, 106]) {
        Array.from(code128[code], Number).forEach((width, index) => {
            if (index % 2 === 0) bars += `<rect x="${cursor}" width="${width}" height="40"></rect>`;
            cursor += width;
        });
    }
    return `<svg viewBox="0 0 ${cursor + 10} 40" preserveAspectRatio="none" role="img" aria-label="Code 128 barcode">${bars}</svg>`;
}

function printLabels(item) {
    const copies = Number(panel.querySelector(`[data-copies="${item.id}"]`).value);
    if (!Number.isInteger(copies) || copies < 1 || copies > 200) throw Error("Choose between 1 and 200 labels.");
    const label = `<div class="barcode-label"><strong>${escapeHTML(item.name)}</strong>
        ${barcodeGraphic(item.barcode)}${escapeHTML(item.barcode)}<br>
        MRP ${money(item.mrp)} · Sale ${money(Math.round(item.price * (10000 + item.tax) / 10000))}</div>`;
    const size = state.settings.labelSize === "58x40" ? "label-large" : "";
    print(`<div class="label-sheet ${size}">${label.repeat(copies)}</div>`);
}

function showLedger(partyId) {
    const party = state.parties.find(entry => entry.id === partyId);
    const rows = state.documents.filter(entry => entry.party === partyId).map(entry => [entry.date, entry.number, documentTypes[entry.type].title, money(entry.amounts.total - entry.paid)]);
    rows.push(...state.payments.filter(entry => entry.party === partyId).map(entry => [
        entry.date, "", entry.side + (entry.refund ? " refund" : " payment"), money(entry.amount)
    ]));
    rows.sort((left, right) => right[0].localeCompare(left[0]));
    $("#ledger").innerHTML = card(escapeHTML(party.name) + " ledger", table(["Date", "Number", "Entry", "Amount"], rows));
}

function exportReport() {
    const csv = value => '"' + String(value).replace(/^[=+@\-\t\r\n]/, character => "'" + character).replaceAll('"', '""') + '"';
    const rows = [["Number", "Date", "Type", "Party", "Subtotal", "Tax", "Total"]];
    for (const entry of state.documents) {
        if ((dateFrom && entry.date < dateFrom) || (dateTo && entry.date > dateTo)) continue;
        rows.push([entry.number, entry.date, documentTypes[entry.type].title, entry.partyName, entry.amounts.net / 100, entry.amounts.tax / 100, entry.amounts.total / 100]);
    }
    downloadFile("vm-enterprises-report.csv", rows.map(row => row.map(csv).join(",")).join("\r\n"), "text/csv");
}

function downloadFile(filename, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type: type + ";charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function previewTransfer(formElement) {
    const preview = $("#transfer-preview");
    const restore = formElement.id === "preview-restore";
    transferPreview = undefined;
    preview.replaceChildren();
    const fileInput = formElement.elements.namedItem("file");
    const file = fileInput.files[0];
    const currentFile = () => formElement.isConnected && fileInput.files[0] === file;
    try {
        const limit = restore ? 16 : 2;
        if (!file?.size || file.size > limit * 1024 * 1024) {
            throw Error("Choose a nonempty file of up to " + limit + " MB.");
        }
        const text = await file.text();
        if (!currentFile()) return;
        const current = repository.read();
        if (restore) {
            const backup = readBackup(text);
            transferPreview = { backup, baseline: JSON.stringify(current) };
            preview.innerHTML = `<p>${backup.items.length} items · ${backup.documents.length} bills and documents · ${backup.parties.length} parties</p>
                <p>Restoring replaces this browser’s saved workspace and clears unsaved carts. Download a backup of the current workspace first if you need to keep it.</p>
                ${button("restore-backup", "", "Replace workspace with backup")}`;
        } else {
            const rows = readItemCsv(text);
            const items = prepareItemImport(current, rows);
            transferPreview = { rows };
            preview.innerHTML = `<p>${items.length} items ready to add. Showing up to five items.</p>` +
                table(["Item", "Sale price before tax", "Opening stock"], items.slice(0, 5).map(item =>
                    [escapeHTML(item.name), money(item.price), unitText(item.stock)])) +
                button("commit-import", "", "Add " + items.length + " items");
        }
        note("");
    } catch (error) {
        if (currentFile()) note(error.message);
    }
}

function commitItemImport() {
    if (!transferPreview?.rows) return;
    const count = mutate(next => {
        const items = prepareItemImport(next, transferPreview.rows);
        next.items.push(...items);
        return items.length;
    });
    render();
    note(count + " items added to inventory.");
}

function restoreBackup() {
    if (!transferPreview?.backup) return;
    if (checkoutInProgress) throw Error("Wait for the current checkout to finish, then preview the backup again.");
    if (JSON.stringify(repository.read()) !== transferPreview.baseline) {
        throw Error("Workspace data changed. Preview the backup again before restoring.");
    }
    if (!confirm("Replace the saved workspace in this browser?")) return;
    if (JSON.stringify(repository.read()) !== transferPreview.baseline) {
        throw Error("Workspace data changed. Preview the backup again before restoring.");
    }
    repository.write(transferPreview.backup);
    for (const key of Object.keys(drafts)) delete drafts[key];
    editing = "";
    dateFrom = "";
    dateTo = "";
    render();
    note("Workspace restored.");
}

panel.addEventListener("click", event => {
    const trigger = event.target.closest("[data-action]");
    if (!trigger) return;
    const value = trigger.dataset.id;
    safe(() => {
        switch (trigger.dataset.action) {
            case "edit": editing = value; renderItems(); panel.scrollIntoView(); break;
            case "cancel-edit": editing = ""; renderItems(); break;
            case "convert": convertDocument(value); break;
            case "print": printRecord(state.documents.find(entry => entry.id === value)); break;
            case "labels": printLabels(state.items.find(item => item.id === value)); break;
            case "remove": getDraft().lines.splice(Number(value), 1); renderBilling(true); break;
            case "clear":
                if (!getDraft().lines.length || confirm("Clear this cart?")) {
                    delete drafts[page];
                    renderBilling(true);
                }
                break;
            case "hold": {
                const draft = getDraft();
                if (!draft.lines.length) throw Error("Add an item before holding the cart.");
                mutate(next => (next.held ||= []).push({ ...draft, page }));
                delete drafts[page];
                renderBilling(true);
                note("Cart held.");
                break;
            }
            case "resume": {
                if (getDraft().lines.length) throw Error("Hold or clear the current cart first.");
                drafts[page] = mutate(next => {
                    const cart = next.held.find(entry => entry.id === value);
                    if (!cart) throw Error("Held cart is no longer available.");
                    next.held = next.held.filter(entry => entry.id !== value);
                    return cart;
                });
                renderBilling(true);
                break;
            }
            case "ledger": showLedger(value); break;
            case "export": exportReport(); break;
            case "item-template": downloadFile("vm-enterprises-items-template.csv", itemCsvTemplate, "text/csv"); break;
            case "commit-import": commitItemImport(); break;
            case "download-backup": downloadFile("vm-enterprises-backup-" + today() + ".json", makeBackup(repository.read()), "application/json"); break;
            case "restore-backup": restoreBackup(); break;
        }
    });
});

window.addEventListener("hashchange", () => { note(""); safe(render); });
window.addEventListener("afterprint", () => $("#printout").replaceChildren());
safe(render);
