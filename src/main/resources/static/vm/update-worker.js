"use strict";

const repository = "SamyakNaranje/inventory-management";
const branch = "vm-enterprises/billing-workspace";
const appDirectory = "src/main/resources/static/vm";
const scope = new URL(self.registration.scope);
const cachePrefix = "vm-enterprises-update:" + scope.pathname + ":";
const metadataKey = new URL(".vm-update-version", scope).href;
const assets = {
    "index.html": "text/html",
    "style.css": "text/css",
    "store.js": "text/javascript",
    "data-transfer.js": "text/javascript",
    "app.js": "text/javascript"
};
let installing = false;

self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

async function installedVersion() {
    const metadata = await caches.open(cachePrefix + "metadata");
    return (await metadata.match(metadataKey))?.json();
}

async function latestVersion() {
    const url = new URL("https://api.github.com/repos/" + repository + "/actions/workflows/ci.yml/runs");
    url.search = new URLSearchParams({ branch, event: "push", status: "success", per_page: "5" });
    const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error("GitHub could not check for updates. Try again later.");
    const { workflow_runs: runs } = await response.json();
    const valid = runs?.filter(run =>
        run.head_repository?.full_name === repository && run.head_branch === branch &&
        run.event === "push" && run.status === "completed" && run.conclusion === "success" &&
        /^[a-f0-9]{40}$/.test(run.head_sha) && Number.isSafeInteger(run.run_number) && run.run_number > 0
    ).sort((left, right) => right.run_number - left.run_number)[0];
    if (!valid) throw Error("GitHub has no verified workspace build available.");
    const version = { sha: valid.head_sha, number: valid.run_number };
    const responseManifest = await fetch(sourceFor(version) + "update-manifest.json",
        { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000) });
    if (!responseManifest.ok) throw Error("No compatible verified workspace update is available yet.");
    const manifest = await responseManifest.json();
    if (manifest.format !== "vm-enterprises-browser" || manifest.version !== 1) {
        throw Error("This update requires a newer workspace launcher.");
    }
    return version;
}

function sourceFor(version) {
    return "https://raw.githubusercontent.com/" + repository + "/" + version.sha + "/" + appDirectory + "/";
}

async function checkVersion() {
    const [installed, latest] = await Promise.all([installedVersion(), latestVersion()]);
    return {
        installed,
        latest: installed && (installed.sha === latest.sha || installed.number >= latest.number) ? null : latest
    };
}

async function requireSingleTab(clientId) {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (windows.some(client => client.id !== clientId &&
        [scope.href, new URL("index.html", scope).href].includes(client.url.split(/[?#]/)[0]))) {
        throw Error("Close other VM Enterprises tabs before installing the update.");
    }
}

async function installVersion(request, clientId) {
    if (installing) throw Error("An update is already in progress.");
    installing = true;
    let stagingName;
    let committed = false;
    try {
        await requireSingleTab(clientId);
        const { latest, installed } = await checkVersion();
        if (!latest || latest.sha !== request?.sha || latest.number !== request?.number) {
            throw Error("The available version changed. Check for updates again.");
        }
        const source = sourceFor(latest);
        stagingName = cachePrefix + latest.sha + ":" + crypto.randomUUID();
        const stage = await caches.open(stagingName);
        await Promise.all(Object.entries(assets).map(async ([file, type]) => {
            const remote = await fetch(source + file, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
            if (!remote.ok) throw Error("Could not download all workspace files. Try again later.");
            const bytes = await remote.arrayBuffer();
            if (!bytes.byteLength || bytes.byteLength > 1024 * 1024) throw Error("GitHub returned an invalid workspace file.");
            const marker = { "index.html": "<title>VM Enterprises</title>", "app.js": '"software-update"' }[file];
            if (marker && !new TextDecoder().decode(bytes).includes(marker)) {
                throw Error("GitHub returned an incompatible workspace.");
            }
            await stage.put(new URL(file, scope).href, new Response(bytes, { headers: { "Content-Type": type + "; charset=utf-8" } }));
        }));
        await requireSingleTab(clientId);
        const metadata = await caches.open(cachePrefix + "metadata");
        await metadata.put(metadataKey, new Response(JSON.stringify({ ...latest, cache: stagingName })));
        committed = true;
        // Keep the previous bundle for any reads already in progress.
        const keep = [cachePrefix + "metadata", stagingName, installed?.cache];
        await caches.keys().then(names => Promise.allSettled(names
            .filter(name => name.startsWith(cachePrefix) && !keep.includes(name)).map(name => caches.delete(name))))
            .catch(() => {});
        return latest;
    } finally {
        if (!committed && stagingName) await caches.delete(stagingName).catch(() => {});
        installing = false;
    }
}

self.addEventListener("message", event => {
    const port = event.ports[0];
    if (!port || !event.source || !["check", "install"].includes(event.data?.action)) return;
    const work = event.data.action === "check" ? checkVersion() : installVersion(event.data.version, event.source.id);
    event.waitUntil(work.then(value => port.postMessage({ value }), error => port.postMessage({ error: error.message })));
});

self.addEventListener("fetch", event => {
    if (event.request.method !== "GET") return;
    const destination = new URL(event.request.url);
    if (destination.origin !== scope.origin) return;
    const file = destination.pathname === scope.pathname ? "index.html" : destination.pathname.slice(scope.pathname.length);
    if (!destination.pathname.startsWith(scope.pathname) || !Object.hasOwn(assets, file)) return;
    event.respondWith((async () => {
        const installed = await installedVersion();
        if (installed) {
            const cached = await (await caches.open(installed.cache)).match(new URL(file, scope).href);
            if (cached) return cached;
        }
        return fetch(event.request);
    })());
});
