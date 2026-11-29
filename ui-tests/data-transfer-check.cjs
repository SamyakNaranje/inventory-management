const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function workspace() {
    const data = new Map();
    const context = vm.createContext({
        crypto: { randomUUID },
        localStorage: {
            getItem: key => data.get(key) ?? null,
            setItem: (key, value) => data.set(key, value)
        }
    });
    for (const name of ["store.js", "data-transfer.js"]) {
        const script = path.join(__dirname, "..", "src/main/resources/static/vm", name);
        vm.runInContext(fs.readFileSync(script, "utf8"), context, { filename: script });
    }
    return source => vm.runInContext(source, context);
}

test("CSV supports BOM, quoted commas, escaped quotes and leading-zero barcodes", () => {
    const run = workspace();
    run(`const state = repository.read();
        const csv = "\\uFEFF" + itemCsvHeaders.join(",") + "\\r\\n" +
            '"Note, ""large""",001234,Stationery,pcs,4820,60,50,35,12,5.250,20.125\\r\\n';
        const [item] = prepareItemImport(state, readItemCsv(csv));`);
    assert.equal(run("item.name"), 'Note, "large"');
    assert.equal(run("item.barcode"), "001234");
    assert.equal(run("item.stock"), 20125);
    assert.equal(run("item.tax"), 1200);
});

test("a rejected import leaves existing stock intact and adds no partial rows", () => {
    const run = workspace();
    run(`const state = repository.read();
        const header = itemCsvHeaders.join(",") + "\\n";
        const row = "Notebook,001234,Stationery,pcs,4820,60,50,35,12,5,20\\n";
        state.items.push(...prepareItemImport(state, readItemCsv(header + row)));
        repository.write(state);`);
    assert.throws(() => run(`prepareItemImport(repository.read(),
        readItemCsv(header + row.replace("001234", "555") + row));`), /CSV record 3.*already belongs/);
    assert.equal(run("repository.read().items.length"), 1);
    assert.equal(run("repository.read().items[0].stock"), 20000);
    assert.throws(() => run('readItemCsv(header + \'"unclosed\')'), /Unclosed quote/);
    assert.throws(() => run('prepareItemImport(state, readItemCsv(header + row.replace(",50,", ",59,").replace("001234", "555")))'), /exceeds MRP/);
});

test("backup round-trip preserves invoice numbers, stock, held carts and expenses", () => {
    const run = workspace();
    run(`const state = repository.read();
        const [item] = prepareItemImport(state, readItemCsv(itemCsvTemplate));
        state.items.push(item);
        const line = { item: item.id, name: item.name, mrp: item.mrp, cost: item.cost,
            price: item.price, tax: item.tax, qty: 1000, discount: 0 };
        const draft = { id: id(), type: "sale", date: "2026-11-29", party: "", original: "", lines: [line], method: "Cash" };
        saveDocument(state, { ...draft, paid: 5600 });
        state.held = [{ ...draft, id: id(), paid: "", page: "Sales" }];
        state.expenses.push({ id: id(), date: draft.date, description: "Box", category: "Shipping", amount: 200 });
        const restored = readBackup(makeBackup(state));`);
    assert.equal(run("JSON.stringify(restored)"), run("JSON.stringify(state)"));
    assert.equal(run("restored.items[0].stock"), 19000);
    assert.equal(run("restored.next.sale"), 1);
    assert.equal(run("restored.held.length"), 1);
    assert.throws(() => run("readBackup(makeBackup({ ...state, next: { sale: 0 } }))"), /Invalid document/);
    assert.throws(() => run("readBackup(makeBackup({ ...state, items: [] }))"), /Invalid document/);
    assert.throws(() => run("readBackup(makeBackup({ ...state, items: [item, item] }))"), /Invalid item/);
    assert.throws(() => run('readBackup(JSON.stringify({ format: backupFormat, version: 2, state }))'), /Unsupported/);
});

test("warehouse movements preserve batch quantities and expired stock is unavailable for sale", () => {
    const run = workspace();
    run(`const state = repository.read();
        const [item] = prepareItemImport(state, readItemCsv(itemCsvTemplate));
        state.items.push(item);
        addWarehouse(state, "Outlet");
        const outlet = state.warehouses[0].id;
        const batch = { item: item.id, warehouse: "main" };
        assignBatch(state, { ...batch, number: "expired", expiry: "2020-01-01", qty: 4000 });
        assignBatch(state, { ...batch, number: "valid", expiry: "2099-01-01", qty: 6000 });
        transferStock(state, { item: item.id, from: "main", to: outlet, qty: 7000, date: "2026-11-29" });
        const line = { item: item.id, name: item.name, mrp: item.mrp, cost: item.cost, price: item.price,
            tax: item.tax, qty: 2000, discount: 0 };
        const draft = { id: id(), type: "sale", date: "2026-11-29", party: "", original: "", warehouse: outlet,
            gstMode: "local", method: "Cash", lines: [line], paid: 11200 };`);
    assert.equal(run("item.stock"), 20000);
    assert.equal(run("stockAt(item, outlet)"), 7000);
    assert.throws(() => run("saveDocument(state, {...draft, lines: [{ ...line, qty: 5000 }]})"), /Insufficient sellable stock/);
    assert.equal(run("state.documents.length"), 0);
    run(`const sale = saveDocument(state, draft);
        const refund = saveDocument(state, {...draft, id: id(), type: "saleReturn", paid: 0,
            original: sale.id, warehouse: "main", lines: [{ ...line, qty: 1000 }]});
        const restored = readBackup(makeBackup(state));`);
    assert.equal(run("refund.warehouse === outlet"), true);
    assert.equal(run("sale.gst.cgst"), 600);
    assert.equal(run("refund.gst.sgst"), 300);
    assert.equal(run("state.batches.find(batch => batch.number === 'valid').stock[outlet]"), 2000);
    assert.equal(run("restored.items[0].stock"), 19000);
});

test("customer bill allocation rejects overpayment and the GST register includes signed returns", () => {
    const run = workspace();
    run(`const state = repository.read();
        state.settings.gstin = "27ABCDE1234F1Z5";
        const party = { id: id(), name: "Outlet", phone: "", address: "", gstin: "24ABCDE1234F1Z5" };
        state.parties.push(party);
        const [item] = prepareItemImport(state, readItemCsv(itemCsvTemplate));
        state.items.push(item);
        const line = { item: item.id, name: item.name, mrp: item.mrp, cost: item.cost, price: item.price,
            tax: item.tax, qty: 1000, discount: 0 };
        const draft = { id: id(), type: "sale", date: "2026-11-29", party: party.id, original: "", gstMode: "auto",
            method: "Credit", paid: 0, lines: [line] };
        const sale = saveDocument(state, draft);
        const payment = { id: id(), party: party.id, document: sale.id, side: "customer", refund: false,
            method: "UPI", date: draft.date, amount: 2000 };
        recordPayment(state, payment);`);
    assert.equal(run("sale.gst.igst"), 600);
    assert.equal(run("documentBalance(state, sale)"), 3600);
    assert.throws(() => run("recordPayment(state, { ...payment, amount: 3601 })"), /exceeds the remaining/);
    run('saveDocument(state, { ...draft, id: id(), type: "saleReturn", original: sale.id });');
    assert.equal(run("documentBalance(state, sale)"), -2000);
    assert.equal(run("gstRegister(state.documents).reduce((sum, row) => sum + row.tax.igst * row.sign, 0)"), 0);
    assert.equal(run("readBackup(makeBackup(state)).payments.length"), 1);
});

test("serials move between warehouses, prevent duplicate sales and follow a return", () => {
    const run = workspace();
    run(`const state = repository.read();
        const [item] = prepareItemImport(state, readItemCsv(itemCsvTemplate));
        item.stock = 1000;
        state.items.push(item);
        addWarehouse(state, "Outlet");
        const outlet = state.warehouses[0].id;
        registerSerial(state, { item: item.id, warehouse: "main", code: "SN-01" });
        transferStock(state, { item: item.id, from: "main", to: outlet, serialCodes: "sn-01", qty: 1000, date: "2026-11-29" });
        const line = { item: item.id, name: item.name, mrp: item.mrp, cost: item.cost, price: item.price,
            tax: item.tax, qty: 1000, discount: 0 };
        const draft = { id: id(), type: "sale", date: "2026-11-29", party: "", original: "", warehouse: outlet,
            method: "Cash", lines: [line], paid: 5600 };`);
    assert.throws(() => run("saveDocument(state, draft)"), /Insufficient sellable stock/);
    run(`const serialLine = { ...line, serialCodes: "SN-01" };
        const sale = saveDocument(state, { ...draft, lines: [serialLine] });
        const returned = { ...draft, id: id(), type: "saleReturn", paid: 0, original: sale.id };`);
    assert.equal(run("state.serials[0].soldBy === sale.id"), true);
    assert.throws(() => run("saveDocument(state, returned)"), /Select the original serial/);
    run("saveDocument(state, { ...returned, lines: [serialLine] });");
    assert.equal(run("state.serials[0].warehouse === outlet"), true);
    assert.equal(run("readBackup(makeBackup(state)).serials[0].code"), "SN-01");
    assert.equal(run("stockAt(item, outlet)"), 1000);
});
