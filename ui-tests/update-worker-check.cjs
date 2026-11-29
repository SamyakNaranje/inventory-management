const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const worker = readFileSync(path.join(__dirname, "../src/main/resources/static/vm/update-worker.js"), "utf8");
const sha = "a".repeat(40);
const nextSha = "b".repeat(40);
const scope = "http://localhost:8000/";
const repository = "SamyakNaranje/inventory-management";
const branch = "vm-enterprises/billing-workspace";

function setup() {
    const cache = new Map();
    const handlers = new Map();
    const state = { sha, number: 7, windows: [], omit: "", repository, actionStatus: "success" };
    const caches = {
        async open(name) {
            if (!cache.has(name)) cache.set(name, new Map());
            const entries = cache.get(name);
            return { match: async key => entries.get(key)?.clone(), put: async (key, response) => entries.set(key, response.clone()) };
        },
        keys: async () => [...cache.keys()],
        delete: async name => cache.delete(name)
    };
    const fetch = async url => {
        const target = new URL(url.url || url);
        if (target.hostname === "api.github.com") {
            return Response.json({ workflow_runs: [{
                head_repository: { full_name: state.repository }, head_branch: branch, head_sha: state.sha,
                run_number: state.number, event: "push", status: "completed", conclusion: state.actionStatus
            }] });
        }
        if (target.hostname === "raw.githubusercontent.com") {
            const file = target.pathname.split("/").at(-1);
            assert.match(target.pathname, new RegExp("/" + repository + "/" + state.sha + "/"));
            if (file === state.omit) return new Response(null, { status: 404 });
            if (file === "update-manifest.json") return Response.json({ format: "vm-enterprises-browser", version: 1 });
            if (file === "index.html") return new Response("<title>VM Enterprises</title>");
            return new Response(file + " for " + state.sha + (file === "app.js" ? ' "software-update"' : ""));
        }
        return new Response("original workspace");
    };
    vm.runInNewContext(worker, {
        self: {
            registration: { scope },
            clients: { claim: async () => {}, matchAll: async () => state.windows },
            addEventListener: (type, handler) => handlers.set(type, handler)
        },
        URL, URLSearchParams, AbortSignal, TextDecoder, Response, fetch, caches, crypto: { randomUUID }
    });
    const message = (action, version) => new Promise((resolve, reject) => {
        handlers.get("message")({ data: { action, version }, source: { id: "current" },
            ports: [{ postMessage: result => result.error ? reject(Error(result.error)) : resolve(result.value) }],
            waitUntil: task => task.catch(reject) });
    });
    const getAsset = file => new Promise((resolve, reject) => {
        handlers.get("fetch")({
            request: { method: "GET", url: scope + file },
            respondWith: response => response.then(value => value.text()).then(resolve, reject)
        });
    });
    return { state, message, getAsset };
}

test("only a compatible successful push can replace the local workspace", async () => {
    const { state, message, getAsset } = setup();
    assert.equal(await getAsset("app.js"), "original workspace");
    state.repository = "something-else/inventory-management";
    await assert.rejects(message("check"), /no verified workspace/);
    state.repository = repository;
    state.actionStatus = "failure";
    await assert.rejects(message("check"), /no verified workspace/);
    state.actionStatus = "success";
    state.omit = "update-manifest.json";
    await assert.rejects(message("check"), /No compatible verified workspace/);
    state.omit = "";
    const { latest } = await message("check");
    await message("install", latest);
    assert.equal(await getAsset("app.js"), "app.js for " + sha + ' "software-update"');
    assert.equal((await message("check")).latest, null);
});

test("partial downloads, a stale candidate and another tab preserve the installed bundle", async () => {
    const { state, message, getAsset } = setup();
    await message("install", (await message("check")).latest);

    state.sha = nextSha;
    state.number = 8;
    const { latest } = await message("check");
    state.omit = "style.css";
    await assert.rejects(message("install", latest), /Could not download/);
    assert.equal(await getAsset("app.js"), "app.js for " + sha + ' "software-update"');

    state.omit = "";
    state.windows = [{ id: "other", url: scope + "#Sales" }];
    await assert.rejects(message("install", latest), /Close other/);
    assert.equal(await getAsset("app.js"), "app.js for " + sha + ' "software-update"');

    state.windows = [];
    await assert.rejects(message("install", { sha, number: 7 }), /version changed/);
    await message("install", latest);
    assert.equal(await getAsset("app.js"), "app.js for " + nextSha + ' "software-update"');
});
