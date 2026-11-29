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
let updateInProgress = false;
const updateNoticeKey = "vm-enterprises.update-notice";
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
const databaseWorkspace = location.pathname.startsWith("/vm/");
const billingBusiness = $("#billing-business-select");
let previewedBill;

function billEndpoint() {
    const business = billingBusiness.value;
    if (!business) throw Error("Choose a billing business first.");
    return "/api/v1/businesses/" + encodeURIComponent(business) + "/workspace-bills";
}
async function loadBillingBusinesses() {
    if (!databaseWorkspace) return;
    $("#billing-business").hidden = false;
    try {
        const response = await fetch("/api/v1/dashboard/businesses", { cache: "no-store" });
        if (!response.ok || response.redirected) throw Error("Could not load your billing businesses.");
        const memberships = await response.json();
        billingBusiness.innerHTML = option("", "Choose business") + memberships.map(business => option(business.id, business.name)).join("");
        if (memberships.length === 1) billingBusiness.value = String(memberships[0].id);
        if (!memberships.length) note("Your account has no business membership.");
    } catch (error) {
        note(error.message);
    }
}
function prepareCheckout(draft, data) {
    const next = repository.read();
    const baseline = JSON.stringify(next);
    const amounts = totals(draft.lines);
    if (Object.values(amounts).some(amount => !Number.isSafeInteger(amount))) throw Error("Bill total is outside the supported range.");
    const split = data.method === "Split" ? Object.fromEntries(["cash", "upi", "card"].map(method =>
        [method, paise(data[method] || "0")])) : null;
    if (split && Object.values(split).filter(Boolean).length < 2) throw Error("Enter amounts for two payment methods.");
    const paid = split ? Object.values(split).reduce((sum, amount) => sum + amount, 0) : documentTypes[draft.type].balance === 1 ?
        (data.method === "Credit" ? 0 : data.paid === "" ? amounts.total : paise(data.paid)) : 0;
    const party = next.parties.find(entry => entry.id === draft.party);
    const record = saveDocument(next, { ...draft, paid, split, partyName: party?.name || "", partyGstin: party?.gstin || "",
        partyAddress: party?.address || "", lines: draft.lines }, amounts);
    return { next, record, baseline };
}

async function archiveBill(endpoint, record, next) {
    const csrf = await fetch("./csrf", { cache: "no-store" });
    if (!csrf.ok || csrf.redirected) throw Error("Sign in again before saving a bill.");
    const { header, value } = await csrf.json();
    const { id, type, date, partyName, partyGstin, partyAddress, paid, method } = record;
    const business = { gstin: record.business.gstin, address: record.business.address, phone: record.business.phone || "" };
    const lines = record.lines.map(({ name, hsn, unit, mrp, price, qty, discount, tax, serials }) => ({
        name, hsn: hsn || "", unit: unit || "", mrp, price, qty, discount, tax,
        serialNumbers: (serials || []).map(serial => next.serials?.find(entry => entry.id === serial)?.code).filter(Boolean)
    }));
    const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json", [header]: value },
        body: JSON.stringify({ id, type, date, gstMode: record.gst.mode, partyName, partyGstin, partyAddress, paid, method, business, lines })
    });
    if (!response.ok || response.redirected) {
        if (response.status === 409) throw Error("This checkout already saved a different bill. Check the original cart before retrying.");
        if ([401, 403].includes(response.status)) throw Error("Sign in with access to the selected business before saving.");
        throw Error("The bill archive did not confirm the save. Retry with the same cart.");
    }
    const archived = await response.json();
    if (archived.draft?.id !== id || !/^VM-[A-Z]+-\d{5,}$/.test(archived.number)) throw Error("The archive returned an invalid bill.");
    return archived;
}

function finishCheckout(startingPage, record) {
    delete drafts[startingPage];
    if (page === startingPage) renderBilling(true);
    else render();
    note(record.number + " saved. Open or reprint it from Billbook.");
    printRecord(record);
}

function checkout(data) {
    if (checkoutInProgress) return;
    const draft = getDraft();
    if (!draft.date) throw Error("Enter a bill date.");
    if (!draft.lines.length) throw Error("Add at least one item.");
    const startingPage = page;
    const prepared = prepareCheckout(draft, data);
    const { next, record, baseline } = prepared;
    if (!databaseWorkspace) {
        repository.write(next);
        state = next;
        finishCheckout(startingPage, record);
        return;
    }
    const endpoint = billEndpoint();
    const selectedBusiness = billingBusiness.value;
    checkoutInProgress = true;
    panel.inert = true;
    billingBusiness.disabled = true;
    note("Saving the bill to the database…");
    archiveBill(endpoint, record, next).then(archived => {
        record.number = archived.number;
        record.archiveBusiness = selectedBusiness;
        record.amounts = { ...archived.amounts, cost: record.amounts.cost };
        record.gst = archived.gst;
        if (JSON.stringify(repository.read()) !== baseline) {
            delete drafts[startingPage];
            render();
            throw Error(record.number + " is saved in the database. Local stock changed in another tab and was not updated by this checkout.");
        }
        try {
            repository.write(next);
        } catch {
            delete drafts[startingPage];
            render();
            throw Error(record.number + " is saved in the database. Local stock could not be saved in this browser.");
        }
        state = next;
        finishCheckout(startingPage, record);
    }).catch(error => note(error.message)).finally(() => {
        checkoutInProgress = false;
        panel.inert = false;
        billingBusiness.disabled = false;
        if (page === startingPage) $("#scan")?.focus();
    });
}

function currentType() { return page === "Purchases" ? "purchase" : "sale"; }
function newDraft(type) { return { id: id(), type, date: today(), party: "", original: "", gstMode: "auto", warehouse: mainWarehouse.id, lines: [], method: "Cash", paid: "", cash: "", upi: "", card: "" }; }
function getDraft() { return drafts[page] ||= newDraft(currentType()); }
function warehouseOptions() { return warehouses(state).map(entry => option(entry.id, entry.name)).join(""); }
function warehouseName(id) { return warehouses(state).find(entry => entry.id === (id || mainWarehouse.id))?.name || ""; }

function recordRows(records) {
    return records.map(entry => [escapeHTML(entry.number), escapeHTML(entry.date), documentTypes[entry.type].title,
        escapeHTML(entry.partyName || "Walk-in"), escapeHTML(warehouseName(entry.warehouse)), money(entry.amounts.total), `<div class="actions">${page === "Billbook" ? button("view-bill", entry.id, "View") : ""}${button("print", entry.id, "Print")}${conversionAction(entry)}</div>`]);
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
        ...newDraft(type), convertedFrom: sourceId, party: source.party, gstMode: source.gstMode || "auto", warehouse: source.warehouse || mainWarehouse.id,
        lines: source.lines.map(line => ({ ...line }))
    };
    location.hash = destination;
}
function recordsTable(records) { return table(["Number", "Date", "Document", "Party", "Warehouse", "Total", ""], recordRows(records)); }
function partyOptions() { return option("", "Walk-in / no party") + state.parties.map(party => option(party.id, party.name)).join(""); }
function stat(label, value) { return `<div class="card"><small>${label}</small><strong>${value}</strong></div>`; }

function renderHome() {
    const visibleBills = state.documents.filter(localBillVisible);
    const dated = visibleBills.filter(entry => entry.date === today());
    const net = (records, positive, negative) => records.reduce((sum, entry) => sum + (entry.type === positive ? entry.amounts.total : entry.type === negative ? -entry.amounts.total : 0), 0);
    const due = state.parties.reduce((sum, party) => sum + Math.max(0, balances(state, party.id).customer), 0);
    const low = state.items.filter(item => item.stock <= item.low);
    panel.innerHTML = `<div class="cards">${stat("Sales today", money(net(dated, "sale", "saleReturn")))}${stat("Purchases today", money(net(dated, "purchase", "purchaseReturn")))}${stat("Customer dues", money(due))}${stat("Low-stock items", low.length)}</div>` +
        card("Recent documents", recordsTable(visibleBills.slice(0, 6))) +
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
            field("Alternate unit (optional)", "altUnit", `maxlength="30" ${value("altUnit")}`) +
            field("Base units per alternate unit", "altFactor", `min="0.001" step="0.001" ${value("altFactor", 1000)}`, "number") +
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
function gstText(tax) {
    if (tax.mode === "local") return `CGST ${money(tax.cgst)} · SGST ${money(tax.sgst)}`;
    if (tax.mode === "interstate") return "IGST " + money(tax.igst);
    return "GST " + money(tax.unclassified) + (tax.unclassified ? " (unclassified)" : "");
}
function cartSummary(draft) {
    const amounts = totals(draft.lines);
    const tax = gstBreakdown(amounts.tax, resolveGstMode(state, draft));
    return `Discount ${money(amounts.discount)} · ${gstText(tax)} · <strong>Total ${money(amounts.total)}</strong>`;
}
function renderBilling(focus = false) {
    const draft = getDraft();
    const kinds = page === "Sales" ? ["sale", "quotation", "saleReturn"] : ["purchase", "order", "purchaseReturn"];
    const originalType = documentTypes[draft.type].original;
    const original = originalType && state.documents.find(entry => entry.id === draft.original);
    panel.innerHTML = card("Bill details", `<div class="fields">${select("Document type", "type", kinds.map(kind => option(kind, documentTypes[kind].title)).join(""))}
        ${field("Date", "date", 'required', "date")}
        ${originalType ? select("Original bill", "original", option("", "Choose bill") + state.documents.filter(entry => entry.type === originalType).map(entry => option(entry.id, entry.number + " · " + (entry.partyName || "Walk-in"))).join("")) : select("Party", "party", partyOptions())}
        ${originalType ? (original ? `<p>Warehouse: ${escapeHTML(warehouseName(original.warehouse))}</p>` : "") :
            select("Warehouse", "warehouse", warehouseOptions())}
        ${originalType ? "" : select("GST treatment", "gstMode", option("auto", "Auto from both GSTINs") +
            option("local", "Within state (CGST + SGST)") + option("interstate", "Interstate (IGST)") +
            option("unclassified", "Unclassified GST"))}
        </div>`) + card("Add items", originalType && !draft.original ? "<p>Choose the original bill to add return items.</p>" :
        `<form id="scanner"><div class="fields">${field("Scan barcode or enter code", "scan", 'id="scan" autocomplete="off" placeholder="Scan and press Enter"')}</div></form>
        <form id="add-item"><div class="fields">${select("Choose item", "product", option("", "Select item") + state.items.filter(item => !originalType || sourceLine(draft, item.id)).map(item => option(item.id, item.name + " · " + item.barcode + (item.altUnit ? " · " + item.altUnit + " = " + unitText(item.altFactor) + " " + item.unit : ""))).join(""))}
        ${originalType ? "" : select("Add as", "entryUnit", option("base", "Base unit") + option("alternate", "Alternate unit"))}</div>${submit("Add item")}</form>`) +
        card("Cart", table(["Item", "Qty", "Unit price", "Discount %", "GST %", "Total", ""], draft.lines.map((line, index) => [
            escapeHTML(line.name) + (line.unit ? "<br><small>" + escapeHTML(line.unit) + "</small>" : "") +
            serialLineField(draft, line, index), lineInput(index, "qty", unitText(line.qty), "0.001"),
            originalType ? money(line.price) : lineInput(index, "price", line.price / 100, "0.01"),
            originalType ? line.discount / 100 : lineInput(index, "discount", line.discount / 100, "0.01"),
            line.tax / 100, money(totals([line]).total), button("remove", index, "Remove")
        ])) + `<p id="cart-summary">${cartSummary(draft)}</p>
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
    for (const name of ["type", "date", "original", "party", "gstMode", "warehouse", "method", "paid", "cash", "upi", "card"]) {
        const input = panel.querySelector(`[name="${name}"]`);
        if (input) input.value = draft[name] ?? ({ gstMode: "auto", warehouse: mainWarehouse.id }[name] || "");
    }
    if (focus) $("#scan")?.focus();
}
function serialLineField(draft, line, index) {
    if (!["sale", "saleReturn"].includes(draft.type) || !(state.serials || []).some(entry => entry.item === line.item)) return "";
    return `<label>Serial numbers<input data-line="${index}" data-key="serialCodes"
        value="${escapeHTML(line.serialCodes)}" placeholder="Separate with commas"></label>`;
}
function lineInput(index, key, value, step) {
    return `<input aria-label="${key} for line ${index + 1}" data-line="${index}" data-key="${key}" type="number" min="0" step="${step}" value="${value}">`;
}
function sourceLine(draft, item) {
    return state.documents.find(entry => entry.id === draft.original)?.lines.find(line => line.item === item);
}
function addLine(itemId, entryUnit = "base") {
    const draft = getDraft();
    const item = state.items.find(entry => entry.id === itemId);
    if (!item) throw Error("Item not found. Add it in Items first.");
    const source = sourceLine(draft, itemId);
    if (documentTypes[draft.type].original && !source) throw Error("This item is outside the original bill.");
    const existing = draft.lines.find(line => line.item === itemId);
    const qty = entryUnit === "alternate" ? item.altFactor : 1000;
    if (!qty) throw Error("This item has no alternate unit.");
    if (existing) existing.qty += qty;
    else draft.lines.push({ ...(source || {
        item: item.id, name: item.name, barcode: item.barcode, hsn: item.hsn, unit: item.unit, mrp: item.mrp, cost: item.cost,
        price: page === "Purchases" ? item.cost : item.price, discount: 0, tax: item.tax
    }), qty, serialCodes: "" });
    renderBilling(true);
    note("Added " + item.name + ".");
}
function heldCarts() { return state.held || []; }

function renderBillbook() {
    previewedBill = undefined;
    const lookup = form("bill-number-lookup",
        field("Bill number", "number", 'required maxlength="32" placeholder="VM-INV-00001"'), "Find bill");
    panel.innerHTML = card("Billbook", lookup +
        field("Filter local bills by number, party or date", "filter", 'id="filter"', "search") +
        '<div id="record-list"></div>') + '<div id="bill-preview" aria-live="polite"></div>';
    const filter = () => {
        const query = $("#filter").value.trim().toLowerCase();
        $("#record-list").innerHTML = recordsTable(state.documents.filter(entry =>
            localBillVisible(entry) && [entry.number, entry.partyName, entry.date, documentTypes[entry.type].title]
                .some(value => (value || "").toLowerCase().includes(query))
        ));
    };
    $("#filter").addEventListener("input", filter);
    filter();
}

function localBillVisible(bill) {
    return !databaseWorkspace || !bill.archiveBusiness || bill.archiveBusiness === billingBusiness.value;
}
function viewBill(record) {
    if (!record) throw Error("Bill not found.");
    previewedBill = record;
    const preview = $("#bill-preview");
    preview.innerHTML = card("Bill " + escapeHTML(record.number), receiptMarkup(record) +
        button("print-preview", "", "Print this bill"));
    preview.scrollIntoView?.({ block: "nearest" });
}
async function lookupBill(formElement, number) {
    note("");
    const key = number.trim().toUpperCase();
    if (!key) { note("Enter a bill number."); return; }
    const preview = $("#bill-preview");
    previewedBill = undefined;
    preview.replaceChildren();
    const local = state.documents.find(entry => localBillVisible(entry) && entry.number.toUpperCase() === key);
    if (local && (!databaseWorkspace || !local.archiveBusiness)) { viewBill(local); return; }
    if (!databaseWorkspace) { note("Bill " + key + " was not found in this browser."); return; }
    const submitButton = formElement.querySelector('button');
    submitButton.disabled = true;
    const selectedBusiness = billingBusiness.value;
    const current = () => formElement.isConnected && formElement.elements.number.value.trim().toUpperCase() === key &&
        billingBusiness.value === selectedBusiness;
    try {
        note("Searching the bill archive…");
        const response = await fetch(billEndpoint() + "/" + encodeURIComponent(key), { cache: "no-store" });
        if (!current()) return;
        if (response.status === 404) throw Error("Bill " + key + " was not found for this business.");
        if (!response.ok || response.redirected) throw Error("Could not open the bill archive. Check your login and try again.");
        const { draft, number: billNumber, amounts, gst } = await response.json();
        if (!current()) return;
        viewBill({ ...draft, number: billNumber, amounts, gst });
        note("");
    } catch (error) {
        if (current()) note(error.message);
    } finally {
        submitButton.disabled = false;
    }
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
            select("Apply to bill", "document", option("", "Unallocated party payment")) +
            select("Method", "method", ["Cash", "UPI", "Card", "Bank transfer"].map(value => option(value, value)).join("")) +
            field("Amount (₹)", "amount", numberInput, "number") + field("Date", "date", `required value="${today()}"`, "date"), "Save payment")) +
        card("Payment history", table(["Date", "Party", "Direction", "Bill", "Method", "Amount"], state.payments.map(entry => [
            entry.date, escapeHTML(state.parties.find(party => party.id === entry.party)?.name), entry.side + (entry.refund ? " refund" : " payment"),
            escapeHTML(state.documents.find(document => document.id === entry.document)?.number || "—"), escapeHTML(entry.method), money(entry.amount)
        ])));
    renderPaymentDocuments();
}
function renderPaymentDocuments() {
    const payment = $("#payment").elements;
    const party = payment.namedItem("party").value;
    const type = payment.namedItem("side").value === "customer" ? "sale" : "purchase";
    const refund = payment.namedItem("kind").value === "refund";
    const list = payment.namedItem("document");
    list.disabled = refund;
    list.innerHTML = option("", "Unallocated party payment") + (refund || !party ? "" :
        state.documents.filter(entry => entry.party === party && entry.type === type && documentBalance(state, entry) > 0)
            .map(entry => option(entry.id, entry.number + " · " + money(documentBalance(state, entry)) + " due")).join(""));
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
    const itemOptions = option("", "Select item") + state.items.map(item => option(item.id, item.name)).join("");
    const dateField = field("Date", "date", `required value="${today()}"`, "date");
    const qtyField = field("Quantity", "qty", 'min="0.001" step="0.001" required', "number");
    panel.innerHTML = card("Warehouses",
        form("warehouse", field("Warehouse name", "name", 'required maxlength="80"'), "Add warehouse") +
        table(["Item", "Warehouse", "Quantity"], state.items.flatMap(item => warehouses(state)
            .filter(entry => stockAt(item, entry.id) > 0).map(entry => [
                escapeHTML(item.name), escapeHTML(entry.name), unitText(stockAt(item, entry.id))
            ])))) +
        card("Transfer stock", form("transfer-stock", select("Item", "item", itemOptions) +
            select("From", "from", warehouseOptions()) + select("To", "to", option("", "Choose destination") + warehouseOptions()) +
            qtyField + field("Serial numbers (optional)", "serialCodes", 'placeholder="Separate with commas"') + dateField, "Transfer")) +
        card("Transfer history", table(["Date", "Item", "From", "To", "Quantity"], (state.transfers || []).map(entry => [
            escapeHTML(entry.date), escapeHTML(entry.name), escapeHTML(warehouseName(entry.from)), escapeHTML(warehouseName(entry.to)), unitText(entry.qty)
        ]))) +
        card("Serial numbers",
            form("register-serial", select("Item", "item", itemOptions) + select("Warehouse", "warehouse", warehouseOptions()) +
                field("Serial number", "code", 'required maxlength="80"'), "Register serial") +
            table(["Item", "Serial", "Location"], (state.serials || []).map(entry => [
                escapeHTML(state.items.find(item => item.id === entry.item)?.name), escapeHTML(entry.code),
                entry.warehouse ? escapeHTML(warehouseName(entry.warehouse)) :
                    "Sold on " + escapeHTML(state.documents.find(document => document.id === entry.soldBy)?.number)
            ]))) +
        card("Batch and expiry", '<p>Assign a batch to stock already counted at a warehouse. Sales use the earliest-expiring eligible batches first.</p>' +
            form("assign-batch", select("Item", "item", itemOptions) + select("Warehouse", "warehouse", warehouseOptions()) +
                field("Batch number", "number", 'required maxlength="60"') + field("Expiry date", "expiry", "required", "date") +
                qtyField, "Assign batch") + batchTable(false)) +
        card("Record a stock adjustment",
        form("adjust-stock",
            select("Item", "item", itemOptions) + select("Warehouse", "warehouse", warehouseOptions()) +
            select("Direction", "direction", option("add", "Add stock") + option("remove", "Remove stock")) +
            qtyField + field("Reason", "reason", 'required maxlength="200"') + dateField, "Save adjustment")) +
        card("Adjustment history", table(["Date", "Item", "Warehouse", "Change", "Before", "After", "Reason"], (state.adjustments || []).map(entry => [
            escapeHTML(entry.date), escapeHTML(entry.name), escapeHTML(warehouseName(entry.warehouse)), (entry.qty > 0 ? "+" : "") + unitText(entry.qty), unitText(entry.before), unitText(entry.after), escapeHTML(entry.reason)
        ])));
}
function batchTable(expiringOnly) {
    const current = today();
    const cutoff = new Date(current + "T00:00:00Z");
    cutoff.setUTCDate(cutoff.getUTCDate() + 30);
    const soon = cutoff.toISOString().slice(0, 10);
    const rows = (state.batches || []).filter(batch => !expiringOnly || batch.expiry <= soon)
        .sort((left, right) => left.expiry.localeCompare(right.expiry)).flatMap(batch =>
            Object.entries(batch.stock).filter(([, qty]) => qty > 0).map(([warehouse, qty]) => [
                escapeHTML(state.items.find(item => item.id === batch.item)?.name), escapeHTML(batch.number),
                escapeHTML(warehouseName(warehouse)), escapeHTML(batch.expiry), unitText(qty),
                batch.expiry < current ? "Expired" : batch.expiry <= soon ? "Due within 30 days" : "Available"
            ]));
    return table(["Item", "Batch", "Warehouse", "Expiry", "Qty", "Status"], rows);
}
const gstColumns = ["cgst", "sgst", "igst", "unclassified"];
function gstReport(documents) {
    const rows = gstRegister(documents);
    const taxTotals = ["Sales", "Purchases"].map(group => {
        const entries = rows.filter(({ entry }) => entry.type.toLowerCase().startsWith(group === "Sales" ? "sale" : "purchase"));
        return [group, ...gstColumns.map(key => money(entries.reduce((sum, row) => sum + row.sign * row.tax[key], 0)))];
    });
    return table(["Net of returns", "CGST", "SGST", "IGST", "Unclassified GST"], taxTotals) +
        button("export-gst", "", "Export GST register CSV");
}
function reconciliationReport() {
    return table(["Party", "Customer balance", "Supplier balance"], state.parties.map(party => {
        const balance = balances(state, party.id);
        return [escapeHTML(party.name), money(balance.customer), money(balance.supplier)];
    }));
}
function renderReports() {
    const inRange = entry => (!dateFrom || entry.date >= dateFrom) && (!dateTo || entry.date <= dateTo);
    const docs = state.documents.filter(entry => localBillVisible(entry) && inRange(entry));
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
        card("GST summary", gstReport(docs)) +
        card("Outstanding by party · all dates", reconciliationReport()) +
        card("Bill balances · all dates", table(["Bill", "Party", "Type", "Balance"], state.documents
            .filter(entry => (entry.type === "sale" || entry.type === "purchase") && documentBalance(state, entry) !== 0)
            .map(entry => [escapeHTML(entry.number), escapeHTML(entry.partyName || "Walk-in"),
                documentTypes[entry.type].title, money(documentBalance(state, entry))]))) +
        card("Cashbook", `<p>Cash in ${money(cashIn)} · Cash out ${money(cashOut)} · Net cash movement ${money(cashIn - cashOut)}</p>` +
            table(["Date", "Reference", "Cash in", "Cash out"], cash.map(entry => [
                escapeHTML(entry.date), escapeHTML(entry.name), entry.amount > 0 ? money(entry.amount) : "—", entry.amount < 0 ? money(-entry.amount) : "—"
            ]))) +
        card("Expired or expiring within 30 days", batchTable(true)) +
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
        card("Bill logo",
            (validBillLogo(state.settings.billLogo) ?
                `<img class="bill-logo-preview" src="${escapeHTML(state.settings.billLogo)}" alt="Current bill logo">` : "") +
            form("upload-bill-logo", field("Logo image", "logo", 'accept="image/png,image/jpeg,image/webp" required', "file"), "Save bill logo") +
            '<p>PNG, JPEG or WebP, up to 512 KB.</p>' +
            (validBillLogo(state.settings.billLogo) ? button("remove-bill-logo", "", "Remove logo") : "")) +
        card("Connected Devices",
            '<div id="printer-status" role="status"></div><div id="scanner-status" role="status"></div>' +
            '<div class="actions">' + button("refresh-devices", "", "Refresh devices") +
            button("test-printer", "", "Test print") + '</div>' +
            form("test-scanner", field("Scan a test barcode", "code", 'autocomplete="off" maxlength="120" required'), "Test scan") +
            '<p id="scan-test-status" role="status"></p>') +
        card("Software update", '<p>Check GitHub for a new VM Enterprises version.</p>' +
            button("software-update", "", "Update") + '<p id="update-status" role="status"></p>') +
        card("Local data backup", '<p>Export the saved data from this browser, including bills, stock, held carts, accounts and settings.</p>' +
            button("download-backup", "", "Download backup") +
            form("preview-restore", field("VM Enterprises backup file", "file", 'accept=".json,application/json" required', "file"), "Preview restore") +
            '<div id="transfer-preview" aria-live="polite"></div>');
    const updated = sessionStorage.getItem(updateNoticeKey);
    if (updated) {
        $("#update-status").textContent = "Update installed · " + updated;
        sessionStorage.removeItem(updateNoticeKey);
    }
    panel.querySelector('[name="paper"]').value = state.settings.paper;
    panel.querySelector('[name="labelSize"]').value = state.settings.labelSize || "50x30";
    showRecentScan();
    refreshDevices();
}
async function saveBillLogo(formElement, file) {
    const save = formElement.querySelector("button");
    save.disabled = true;
    try {
        if (!file?.size || file.size > billLogoFileLimit || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
            throw Error("Choose a PNG, JPEG or WebP image up to 512 KB.");
        }
        const logo = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(Error("Could not read the logo."));
            reader.readAsDataURL(file);
        });
        if (!validBillLogo(logo)) throw Error("Invalid logo file.");
        const image = new Image();
        image.src = logo;
        try {
            await image.decode();
        } catch {
            throw Error("That file could not be opened as an image.");
        }
        if (!formElement.isConnected) return;
        mutate(next => { next.settings.billLogo = logo; });
        render();
        note("Bill logo saved.");
    } catch (error) {
        if (formElement.isConnected) note(error.message);
    } finally {
        save.disabled = false;
    }
}
let recentScan;
let deviceRequest;
function recordScan(code) {
    if (!code) return;
    recentScan = { code, time: new Date().toLocaleTimeString() };
    showRecentScan();
}
function showRecentScan() {
    const status = $("#scan-test-status");
    if (status) status.textContent = recentScan
        ? "Keyboard barcode received at " + recentScan.time + ": " + recentScan.code
        : "Focus the field and scan a barcode. Your scanner should send Enter.";
}
async function refreshDevices() {
    const printers = $("#printer-status");
    const scanners = $("#scanner-status");
    if (!printers || !scanners || deviceRequest === printers) return;
    scanners.textContent = "Keyboard-mode scanners work in the scan field.";
    if (!databaseWorkspace || !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
        printers.textContent = "Open Test print to see printers available to this browser.";
        return;
    }
    deviceRequest = printers;
    if (!printers.textContent) printers.textContent = "Checking local printer queues…";
    try {
        const response = await fetch("/api/v1/workspace/devices", { cache: "no-store", signal: AbortSignal.timeout(6000) });
        if (response.status === 403) {
            printers.textContent = "Open Test print to choose a printer on this computer.";
            return;
        }
        if (!response.ok || response.redirected) throw Error();
        const devices = await response.json();
        printers.innerHTML = devices.printers.length ? "<p>Printer queues on this computer</p><ul>" +
            devices.printers.map(printer => "<li>" + escapeHTML(printer.name) +
                (printer.defaultPrinter ? " · Default" : "") +
                (printer.acceptingJobs === false ? " · Queue not accepting jobs" : "") + "</li>").join("") + "</ul>" :
            "No printer queues found on this computer.";
        if (devices.scanners.length) scanners.innerHTML = "<p>Recognized barcode input devices</p><ul>" +
            devices.scanners.map(name => "<li>" + escapeHTML(name) + "</li>").join("") + "</ul>";
    } catch {
        printers.textContent = "Device list unavailable. Open Test print to choose a printer.";
    } finally {
        if (deviceRequest === printers) deviceRequest = undefined;
    }
}


function render() {
    transferPreview = undefined;
    state = repository.read();
    page = pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : "Home";
    $("#title").textContent = page === "Home" ? "Overview" : page;
    $("nav").innerHTML = pages.map(name => `<a href="#${name}" ${name === page ? 'aria-current="page"' : ""}>${name}</a>`).join("");
    const views = { Home: renderHome, Sales: () => renderBilling(true), Purchases: () => renderBilling(true), Billbook: renderBillbook, Items: renderItems, Parties: renderParties, Payments: renderPayments, Expenses: renderExpenses, Stock: renderStock, Reports: renderReports, Settings: renderSettings };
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
                const code = data.scan.trim();
                recordScan(code);
                const item = state.items.find(entry => entry.barcode === code);
                if (!item) {
                    $("#scan").select();
                    throw Error("Unknown barcode. Add the item in Items first.");
                }
                addLine(item.id);
                return;
            }
            case "add-item": addLine(data.product, data.entryUnit); return;
            case "checkout": checkout(data); return;
            case "bill-number-lookup": lookupBill(event.target, data.number); return;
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
            case "warehouse": mutate(next => addWarehouse(next, data.name.trim())); break;
            case "transfer-stock":
                mutate(next => transferStock(next, { ...data, qty: quantity(data.qty) }));
                break;
            case "register-serial":
                mutate(next => registerSerial(next, { ...data, code: data.code.trim() }));
                break;
            case "assign-batch":
                mutate(next => assignBatch(next, { ...data, number: data.number.trim(), qty: quantity(data.qty) }));
                break;
            case "adjust-stock":
                mutate(next => adjustStock(next, { item: data.item, date: data.date, warehouse: data.warehouse, reason: data.reason.trim(),
                    qty: quantity(data.qty) * (data.direction === "remove" ? -1 : 1) }));
                break;
            case "expense":
            case "payment": {
                const amount = paise(data.amount);
                if (!amount) throw Error("Enter a positive amount.");
                mutate(next => {
                    const entry = { ...data, amount, id: id() };
                    if (event.target.id === "expense") next.expenses.unshift(entry);
                    else recordPayment(next, { ...entry, refund: data.kind === "refund" });
                });
                break;
            }
            case "test-scanner":
                recordScan(data.code.trim());
                event.target.reset();
                return;
            case "upload-bill-logo": saveBillLogo(event.target, event.target.elements.logo.files[0]); return;
            case "settings": mutate(next => { next.settings = { ...next.settings, ...data }; }); break;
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
    if (page === "Payments" && ["party", "side", "kind"].includes(event.target.name)) {
        renderPaymentDocuments();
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
        } else if (["method", "party", "gstMode", "warehouse"].includes(input.name)) {
            draft[input.name] = input.value;
            if (input.name === "method") {
                renderBilling();
                panel.querySelector('[name="method"]').focus();
            } else {
                $("#cart-summary").innerHTML = cartSummary(draft);
            }
        } else if (input.dataset.line !== undefined) {
            const line = draft.lines[Number(input.dataset.line)];
            const key = input.dataset.key;
            if (key === "serialCodes") {
                line.serialCodes = input.value;
                return;
            }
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
            $("#cart-summary").innerHTML = cartSummary(draft);
        }
    });
});

function printDocument(html) {
    const printout = $("#printout");
    printout.innerHTML = html;
    const logo = printout.querySelector(".receipt-logo");
    if (!logo || logo.complete) {
        window.print();
    } else {
        const printWhenReady = () => { if (logo.isConnected) window.print(); };
        logo.decode().then(printWhenReady, printWhenReady);
    }
}
function printedSerials(line) {
    const codes = line.serialNumbers || (line.serials || []).map(serial => state.serials?.find(entry => entry.id === serial)?.code).filter(Boolean);
    return codes.length ? "<br><small>Serials: " + escapeHTML(codes.join(", ")) + "</small>" : "";
}
function printRecord(record) {
    printDocument(receiptMarkup(record));
}
function receiptItem(line) {
    return escapeHTML(line.name) + (line.hsn ? "<br><small>HSN/SAC " + escapeHTML(line.hsn) + "</small>" : "") +
        printedSerials(line);
}
function receiptLines(lines, thermal, type) {
    if (thermal) {
        const rateLabel = ["purchase", "purchaseReturn", "order"].includes(type) ? "Purchase price" : "Selling price";
        return `<div class="thermal-items">${lines.map(line => `<section class="thermal-item">
            <strong>${receiptItem(line)}</strong>
            <div class="thermal-line-total">
                <span>Qty ${unitText(line.qty)} ${escapeHTML(line.unit)}</span>
                <strong>Line total ${money(totals([line]).total)}</strong>
            </div>
            <small class="thermal-item-details">MRP ${money(line.mrp)} · ${rateLabel} ${money(line.price)} / unit</small>
            <small class="thermal-item-details">Discount ${line.discount / 100}% · GST ${line.tax / 100}%</small>
        </section>`).join("")}</div>`;
    }
    return table(["Item", "Qty", "MRP", "Rate", "Disc.", "GST", "Total"], lines.map(line => [
        receiptItem(line), unitText(line.qty) + " " + escapeHTML(line.unit), money(line.mrp), money(line.price),
        line.discount / 100 + "%", line.tax / 100 + "%", money(totals([line]).total)
    ]));
}
function receiptMarkup(record) {
    const { amounts } = record;
    const thermal = state.settings.paper === "80mm";
    const heading = validBillLogo(state.settings.billLogo)
        ? `<img class="receipt-logo" src="${escapeHTML(state.settings.billLogo)}" alt="VM Enterprises bill logo">`
        : "<h2>VM Enterprises</h2>";
    return `<article class="receipt ${thermal ? "thermal" : ""}">
        ${heading}<p>${escapeHTML(record.business.address)}<br>${record.business.gstin ? "GSTIN " + escapeHTML(record.business.gstin) : ""} ${escapeHTML(record.business.phone)}</p>
        <h3>${documentTypes[record.type].title} ${escapeHTML(record.number)}</h3>
        <p>${escapeHTML(record.date)} · ${escapeHTML(record.partyName || "Walk-in")} ${escapeHTML(record.partyGstin || "")}<br>${escapeHTML(record.partyAddress)}</p>
        ${receiptLines(record.lines, thermal, record.type)}
        <p>Subtotal ${money(amounts.net)} · Discount ${money(amounts.discount)} · ${gstText(record.gst || gstBreakdown(amounts.tax, "unclassified"))}</p>
        <p><strong>Total ${money(amounts.total)}</strong></p>
        ${documentTypes[record.type].balance === 1 ? `<p>Paid ${money(record.paid)} · Due ${money(amounts.total - record.paid)} · ${escapeHTML(record.method)}</p>` : ""}
        </article>`;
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
    printDocument(`<div class="label-sheet ${size}">${label.repeat(copies)}</div>`);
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

function exportGstReport() {
    const rows = [["Number", "Date", "Type", "Party", "Taxable amount", "CGST", "SGST", "IGST", "Unclassified GST"]];
    const documents = state.documents.filter(entry => (!dateFrom || entry.date >= dateFrom) && (!dateTo || entry.date <= dateTo));
    for (const { entry, tax, sign } of gstRegister(documents)) {
        rows.push([entry.number, entry.date, documentTypes[entry.type].title, entry.partyName,
            sign * entry.amounts.net / 100, ...gstColumns.map(key => sign * tax[key] / 100)]);
    }
    downloadCsv("vm-enterprises-gst-register.csv", rows);
}
function exportReport() {
    const rows = [["Number", "Date", "Type", "Party", "Subtotal", "Tax", "Total"]];
    for (const entry of state.documents) {
        if ((dateFrom && entry.date < dateFrom) || (dateTo && entry.date > dateTo)) continue;
        rows.push([entry.number, entry.date, documentTypes[entry.type].title, entry.partyName, entry.amounts.net / 100, entry.amounts.tax / 100, entry.amounts.total / 100]);
    }
    downloadCsv("vm-enterprises-report.csv", rows);
}

function downloadCsv(filename, rows) {
    const csv = value => {
        if (typeof value === "number") return String(value);
        return '"' + String(value ?? "").replace(/^(?=\s*[=+@-]|[\t\r\n])/, "'").replaceAll('"', '""') + '"';
    };
    downloadFile(filename, rows.map(row => row.map(csv).join(",")).join("\r\n"), "text/csv");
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

function workerMessage(worker, action, version) {
    return new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const finish = callback => value => {
            clearTimeout(timer);
            channel.port1.close();
            callback(value);
        };
        const timer = setTimeout(finish(reject), 55000, Error("Update timed out. Try again."));
        channel.port1.onmessage = ({ data }) => data.error ? finish(reject)(Error(data.error)) : finish(resolve)(data.value);
        worker.postMessage({ action, version }, [channel.port2]);
    });
}

async function showJavaRelease(status) {
    const releasePage = "https://github.com/SamyakNaranje/inventory-management/releases";
    const response = await fetch("https://api.github.com/repos/SamyakNaranje/inventory-management/releases/latest",
        { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!response.ok && response.status !== 404) throw Error("GitHub could not check for releases. Try again later.");
    const release = response.ok ? await response.json() : null;
    status.textContent = release ? "Latest Java release: " + release.tag_name + ". Install it on the server. " :
        "There is no published Java release yet. ";
    const link = document.createElement("a");
    link.href = releasePage;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "GitHub releases";
    status.append(link);
}

async function updateSoftware(trigger) {
    if (updateInProgress) return;
    const status = $("#update-status");
    updateInProgress = true;
    trigger.disabled = true;
    status.textContent = "Checking GitHub…";
    try {
        if (databaseWorkspace) {
            await showJavaRelease(status);
            return;
        }
        if (!navigator.serviceWorker) throw Error("Updates require HTTPS or a localhost workspace.");
        if (checkoutInProgress || Object.values(drafts).some(draft => draft.lines.length)) {
            throw Error("Save or hold any open carts before updating.");
        }
        await navigator.serviceWorker.register("./update-worker.js");
        const { active } = await navigator.serviceWorker.ready;
        const { latest, installed } = await workerMessage(active, "check");
        if (!latest) {
            status.textContent = "Up to date · " + installed.sha.slice(0, 7);
            return;
        }
        if (!trigger.isConnected || !confirm("Install verified GitHub build " + latest.sha.slice(0, 7) + "?")) {
            status.textContent = "Update cancelled.";
            return;
        }
        status.textContent = "Downloading and installing update…";
        const version = await workerMessage(active, "install", latest);
        if (trigger.isConnected && !checkoutInProgress && !Object.values(drafts).some(draft => draft.lines.length)) {
            sessionStorage.setItem(updateNoticeKey, version.sha.slice(0, 7));
            location.reload();
        } else {
            note("Updated to " + version.sha.slice(0, 7) + ". Reload the workspace after saving your work.");
        }
    } catch (error) {
        status.textContent = error.message;
    } finally {
        updateInProgress = false;
        trigger.disabled = false;
    }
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
            case "view-bill": viewBill(state.documents.find(entry => entry.id === value && localBillVisible(entry))); break;
            case "print-preview": if (previewedBill) printRecord(previewedBill); break;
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
            case "export-gst": exportGstReport(); break;
            case "item-template": downloadFile("vm-enterprises-items-template.csv", itemCsvTemplate, "text/csv"); break;
            case "commit-import": commitItemImport(); break;
            case "download-backup": downloadFile("vm-enterprises-backup-" + today() + ".json", makeBackup(repository.read()), "application/json"); break;
            case "restore-backup": restoreBackup(); break;
            case "refresh-devices": refreshDevices(); break;
            case "test-printer":
                printDocument(`<article class="receipt ${state.settings.paper === "80mm" ? "thermal" : ""}">
                    <h2>VM Enterprises</h2><p>Printer test · ${escapeHTML(state.settings.paper)}</p></article>`);
                break;
            case "remove-bill-logo":
                mutate(next => { delete next.settings.billLogo; });
                render();
                note("Bill logo removed.");
                break;
            case "software-update": updateSoftware(trigger); break;
        }
    });
});

window.addEventListener("hashchange", () => { note(""); safe(render); });
window.addEventListener("afterprint", () => $("#printout").replaceChildren());
safe(render);
loadBillingBusinesses().then(() => { if (databaseWorkspace && page === "Billbook") renderBillbook(); });
if (databaseWorkspace) setInterval(() => {
    if (page === "Settings" && document.visibilityState === "visible") refreshDevices();
}, 12000);
billingBusiness?.addEventListener("change", () => { if (page === "Billbook") renderBillbook(); });
