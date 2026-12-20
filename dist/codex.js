import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
export function codexExecutable() {
    if (process.platform !== "win32")
        return "codex";
    const arch = process.arch === "arm64" ? "arm64" : "x64";
    const triple = arch === "arm64" ? "aarch64" : "x86_64";
    const paths = (process.env.PATH ?? "").split(";").filter(isAbsolute);
    if (process.env.APPDATA)
        paths.unshift(join(process.env.APPDATA, "npm"));
    for (const dir of paths) {
        const npm = join(dir, "node_modules", "@openai", "codex", "node_modules", "@openai", "codex-win32-" + arch, "vendor", triple + "-pc-windows-msvc");
        for (const file of [join(dir, "codex.exe"), join(npm, "bin", "codex.exe"), join(npm, "codex", "codex.exe")])
            if (existsSync(file))
                return file;
    }
}
export function codexArgs(access = "workspace") {
    const full = access === "full";
    return [...(full ? ["--ask-for-approval", "never"] : []), "exec", "--json", "--sandbox",
        full ? "danger-full-access" : "workspace-write", "--skip-git-repo-check", "-"];
}
// Prompts are data on stdin, never shell arguments. Only surface the final answer.
export async function runCodex(task, signal, cwd = process.cwd(), exe = codexExecutable(), access = "workspace") {
    if (!exe)
        throw Error("Codex CLI unavailable. Install Codex and run codex login.");
    signal?.throwIfAborted();
    const child = spawn(exe, codexArgs(access), { cwd, signal, windowsHide: true, stdio: "pipe" });
    let answer = "", failure = "", stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-1000); });
    child.stdin.on("error", () => { }); // launch errors and early exits are handled below
    const lines = createInterface({ input: child.stdout });
    lines.on("line", line => {
        try {
            const event = JSON.parse(line);
            if (event.type === "item.completed" && event.item?.type === "agent_message")
                answer = event.item.text;
            if (event.type === "turn.failed")
                failure = event.error?.message || "Codex turn failed.";
        }
        catch { /* ignore non-protocol diagnostics */ }
    });
    const done = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
    });
    child.stdin.end(task);
    const code = await done;
    signal?.throwIfAborted();
    if (code !== 0 || failure || !answer.trim())
        throw Error(failure || stderr.trim() || "Codex exited without a final answer.");
    return answer.trim();
}
