import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, rename, unlink } from "node:fs/promises";
const root = fileURLToPath(new URL("../", import.meta.url));
const backups = join(homedir(), ".neura", "repairs");
const started = Date.now() - process.uptime() * 1000;
const digest = (s) => createHash("sha256").update(s).digest("hex");
export async function registerFeature(dir, name, updates, project = root, created = new Set()) {
    const files = [];
    for (const [path, text] of updates)
        files.push({ path, before: created.has(path) ? null : digest(await readFile(join(dir, path), "utf8")), after: digest(text) });
    await writeFile(join(dir, "feature.json"), JSON.stringify({ name, installed: Date.now(), root: project, files }), { flag: "wx" });
}
async function records(base, project) {
    const entries = [];
    for (const item of await readdir(base, { withFileTypes: true }).catch(() => [])) {
        if (!item.isDirectory() || !item.name.startsWith("before-"))
            continue;
        const dir = join(base, item.name);
        const raw = await readFile(join(dir, "feature.json"), "utf8").catch(() => "");
        if (!raw)
            continue;
        const data = JSON.parse(raw);
        if (data.root === project)
            entries.push({ dir, data });
    }
    return entries.sort((a, b) => b.data.installed - a.data.installed);
}
export async function features() {
    return (await records(backups, root)).map(({ data }) => ({ name: data.name, description: data.installed > started ? "Restart to activate" : "Installed" }));
}
export async function rollback(base = backups, project = root) {
    const last = (await records(base, project))[0];
    if (!last)
        return "No installed feature to roll back.";
    const { dir, data } = last;
    const changes = [];
    for (const f of data.files) {
        if (!/^(src\/[\w.-]+\.ts|dist\/[\w.-]+\.js|test\/[\w-]+\.test\.mjs|voice\/[\w-]+\.(py|ps1))$/.test(f.path))
            throw Error("Invalid backup path.");
        const path = join(project, f.path);
        const current = await readFile(path, "utf8"), old = f.before === null ? null : await readFile(join(dir, f.path), "utf8");
        if (digest(current) !== f.after || (old !== null && digest(old) !== f.before))
            throw Error("Files have changed since installation. Rollback cancelled.");
        changes.push({ path, current, old });
    }
    try {
        for (const c of changes) {
            if (c.old === null)
                await unlink(c.path);
            else
                await writeFile(c.path, c.old);
        }
        await rename(join(dir, "feature.json"), join(dir, "undone.json"));
    }
    catch (e) {
        for (const c of changes)
            await writeFile(c.path, c.current);
        throw e;
    }
    return "Rolled back " + data.name + ". Restart NeURA to reload.";
}
