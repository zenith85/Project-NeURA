import { execFile } from "node:child_process";
import { promisify } from "node:util";
export async function powershell(command, cwd, timeout, signal) {
    if (process.platform !== "win32")
        throw Error("PowerShell requires Windows.");
    const script = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $global:LASTEXITCODE=0;\n" + command + "\nif (!$?) {exit 1}; exit $LASTEXITCODE";
    try {
        const { stdout, stderr } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { cwd, signal, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
        return "Exit 0\n" + [stdout, stderr].filter(Boolean).join("\n").trim();
    }
    catch (error) {
        signal?.throwIfAborted();
        const e = error;
        return "Error: " + (e.killed ? "PowerShell interrupted or timed out. Check state before retrying." : "PowerShell exit " + e.code) + "\n" + [e.stdout, e.stderr].filter(Boolean).join("\n").trim();
    }
}
export class WorkPlan {
    steps = [];
    current = 0;
    update(steps, current) {
        if (!Array.isArray(steps) || !steps.length || steps.length > 16 || steps.some(s => typeof s !== "string" || !s.trim() || s.length > 240)
            || typeof current !== "number" || !Number.isInteger(current) || current < 1 || current > steps.length + 1)
            throw Error("Supply 1-16 short steps and a one-based current step.");
        this.steps = steps;
        this.current = current;
        return this.summary();
    }
    summary() {
        return this.steps.map((s, i) => (i + 1 < this.current ? "[done] " : i + 1 === this.current ? "[active] " : "[next] ") + s).join("\n");
    }
    status = "";
    observe(tool, result) {
        if (tool === "update_plan")
            return;
        if (result.startsWith("Error:"))
            this.status = "The last action failed. Diagnose it and check current state before retrying. Respect declines.";
        else if (["write_file", "edit_file"].includes(tool))
            this.status = "File changed. Read it back or run an appropriate build or test before reporting completion.";
        else if (["shell", "powershell"].includes(tool))
            this.status = "Inspect command output. Verify requested effects independently when exit status alone is insufficient.";
        else
            this.status = "";
    }
    context() {
        return "\n" + (this.steps.length ? "Current plan (progress only):\n" + this.summary() + "\n" : "") + this.status;
    }
}
