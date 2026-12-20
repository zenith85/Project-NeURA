import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
export function personalAction(input) {
    const text = input.trim().replace(/^(?:hey,? )?neura[, ]+/i, "").replace(/^(?:please |can you |could you )/i, "");
    const save = text.match(/^(?:\/remember|remember(?: that)?)\s+(.+)/i);
    if (save && !text.endsWith("?") && !/^to\s/i.test(save[1]))
        return { kind: "save", value: save[1] };
    if (/^(?:\/memories|list (?:my )?memories|what do you remember(?: about me)?)[.?!]*$/i.test(text))
        return { kind: "list", value: "" };
    const remove = text.match(/^(?:\/forget|forget (?:memory|note)(?: number)?)\s+(\d+|one|two|three|four|five)[.!]?$/i);
    if (remove)
        return { kind: "remove", value: remove[1].toLowerCase() };
    if (/^(?:\/screen\b|(?:look at|check|read|describe|analyze|see) my screen\b|what(?:'s|’s| is| do you see) on my screen\b)/i.test(text))
        return { kind: "screen", value: text.replace(/^\/screen\s*/i, "") || "Describe my screen." };
}
export async function notes(dir) {
    try {
        const data = JSON.parse(await readFile(join(dir, "personal-notes.json"), "utf8"));
        if (!Array.isArray(data) || !data.every(x => typeof x === "string"))
            throw Error("Invalid personal notes file.");
        return data;
    }
    catch (e) {
        if (e.code === "ENOENT")
            return [];
        throw e;
    }
}
export async function editNotes(dir, action) {
    const data = await notes(dir);
    if (action.kind === "list")
        return data.map((v, i) => i + 1 + ". " + v).join("\n") || "No personal notes saved.";
    if (action.kind === "save") {
        if (data.includes(action.value))
            return "I already remember that.";
        if (action.value.length > 400 || data.length >= 40)
            return "Use up to 40 notes of 400 characters each.";
        data.push(action.value);
    }
    else if (action.kind === "remove") {
        const n = Number(action.value) || ["", "one", "two", "three", "four", "five"].indexOf(action.value);
        if (n < 1 || n > data.length)
            return "No note with that number.";
        data.splice(n - 1, 1);
    }
    else
        throw Error("Unknown memory command.");
    await mkdir(dir, { recursive: true });
    const file = join(dir, "personal-notes.json"), tmp = file + "." + process.pid + ".tmp";
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await rename(tmp, file);
    return action.kind === "save" ? "Saved as memory " + data.length + "." : "Memory removed.";
}
export async function captureScreen(signal) {
    const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type 'using System.Runtime.InteropServices; public class DisplayScale { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][DisplayScale]::SetProcessDPIAware()
$r=[Windows.Forms.Screen]::PrimaryScreen.Bounds
$b=[Drawing.Bitmap]::new($r.Width,$r.Height)
$g=[Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen($r.Location,[Drawing.Point]::Empty,$r.Size)
$m=[IO.MemoryStream]::new()
$b.Save($m,[Drawing.Imaging.ImageFormat]::Jpeg)
[Console]::Write([Convert]::ToBase64String($m.ToArray()))`;
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, signal, timeout: 12000, maxBuffer: 32 * 1024 * 1024 });
    if (!stdout.startsWith("/9j/"))
        throw Error("Could not capture the primary display.");
    return stdout;
}
