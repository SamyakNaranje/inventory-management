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
