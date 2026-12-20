import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { clearScreenDown, moveCursor } from "node:readline";
export const settings = { model: "qwen2.5:7b", stream: false, keep_alive: "2m", options: { num_ctx: 4096 } };
const url = "http://127.0.0.1:11434";
function startServer() {
    const exe = [process.env.LOCALAPPDATA, process.env.ProgramFiles].filter(Boolean)
        .flatMap(root => [join(root, "Programs", "Ollama", "ollama.exe"), join(root, "Ollama", "ollama.exe")])
        .find(p => existsSync(p));
    if (!exe)
        throw Error("Ollama not installed");
    return new Promise((resolve, reject) => {
        const child = spawn(exe, ["serve"], { windowsHide: true, detached: true, stdio: "ignore",
            env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" } });
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve(); });
    });
}
export async function warmup(update, request = fetch, launch = startServer) {
    const online = async () => {
        const r = await request(url + "/api/version", { redirect: "error", signal: AbortSignal.timeout(900) });
        return r.ok && typeof (await r.json()).version === "string";
    };
    if (process.env.NEURA_LOCAL_SUMMARY === "0")
        return update("Not needed", "Disabled");
    let ready = false;
    update("Checking", "Waiting");
    try {
        if (!await online().catch(() => false)) {
            update("Starting", "Waiting");
            await launch();
            const until = Date.now() + 10000;
            while (!await online().catch(() => false)) {
                if (Date.now() > until)
                    throw Error();
                await delay(300);
            }
        }
        ready = true;
        update("Online", "Loading");
        const r = await request(url + "/api/chat", { method: "POST", redirect: "error",
            headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
            body: JSON.stringify({ ...settings, messages: [] }) });
        if (r.status === 404)
            return update("Online", "Missing model");
        if (!r.ok || !(await r.json()).done)
            throw Error();
        update("Online", "Loaded");
    }
    catch {
        update(ready ? "Online" : "Unavailable", "Not loaded · continuing");
    }
}
export async function startup(rows, voice) {
    const out = process.stdout;
    const tty = out.isTTY && process.env.TERM !== "dumb";
    let count = 0, frame = 0, server = "Checking", summary = "Waiting";
    function draw(final = false) {
        if (!tty && !final)
            return;
        const lines = ["NeURA   /status  ·  /setup  ·  /help", ...rows,
            "├─ Local summaries", "│  ├─ Ollama       " + server,
            "│  └─ Qwen 2.5 7B  " + summary,
            "└─ Natural voice   " + voice];
        if (tty && count) {
            moveCursor(out, 0, -count);
            clearScreenDown(out);
        }
        const text = lines.map((line, i) => {
            const clean = line.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, tty ? Math.max(10, out.columns - 3) : 200);
            const pending = !final && /Checking$|Starting$|Loading$/.test(clean);
            const value = pending ? clean + ["·", "•", "●", "•"][frame % 4] : clean;
            const tint = /Unavailable|Missing|Not loaded|Sign in/.test(value) ? 33 :
                i === 0 || pending ? 36 : /Loaded$|Online$/.test(value) ? 32 : 0;
            return tty && !process.env.NO_COLOR && tint ? "\x1b[" + tint + "m" + value + "\x1b[0m" : value;
        });
        out.write(text.join("\n") + "\n");
        count = lines.length;
    }
    const timer = tty ? setInterval(() => { frame++; draw(); }, 250) : undefined;
    try {
        await warmup((a, b) => { server = a; summary = b; draw(); });
    }
    finally {
        clearInterval(timer);
        draw(true);
    }
}
