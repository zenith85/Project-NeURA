import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
export function localAction(raw) {
    const text = raw.trim().replace(/^(?:hey[ ,]+)?neura[ ,]+/i, "")
        .replace(/^(?:(?:can|could|would) you |i want you to )?(?:please )?/i, "");
    if (/^(?:\/photo|(?:take|snap|capture) (?:a |my |one )(?:picture|photo|selfie)(?: of me)?(?: (?:with|using) (?:the |my |your )?(?:laptop )?(?:camera|webcam))?)(?:,? please)?[.?!]*$/i.test(text))
        return { kind: "photo" };
    const command = text.replace(/^(?:(?:well|okay|ok|then|now|just|yes|let['\u2019]s|let us|go ahead and)[ ,]+)+/i, "")
        .replace(/^(?:(?:can|could|would|will) you )?(?:please )?/i, "");
    if (/^(?:(?:use|ask|try|run) (?:codex|codecs|code x)[.!?,]*\s*)+(?:(?:for (?:this|that|it)|to (?:do|fix|handle) (?:this|that|it)|instead|please|now)[.!?, ]*)*$/i.test(command)
        || /^(?:send|pass|hand) (?:this|that|it) (?:over )?to (?:codex|codecs|code x)[.!?]*$/i.test(command))
        return { kind: "codex", task: "" };
    const match = command.match(/^(?:\/agent|\/codex|(?:use|ask|try|run) (?:codex|codecs|code x)(?: to|[:,])|codex,)(?:\s+([\s\S]+))?$/i);
    if (match)
        return { kind: "codex", task: match[1]?.trim() || "" };
}
// Retain only the user's request, never tool output, saved notes or system prompts.
// Voice mode removes failed requests from the model transcript.
const recentTask = new WeakMap();
export function resolveLocal(raw, session) {
    const local = localAction(raw);
    if (local?.kind === "codex" && !local.task)
        return { kind: "codex", task: recentTask.get(session) ?? "" };
    return local;
}
export function rememberRequest(session, raw) {
    const text = raw.trim();
    if (/^(?:yes|yes,? i confirm|ok(?:ay)?|thank you|thanks|h+m+|m+)[ .!?]*$/i.test(text))
        return;
    if (/^(?:cancel|never ?mind|stop|no)[ .!?]*$/i.test(text))
        recentTask.delete(session);
    else {
        const previous = recentTask.get(session);
        if (previous && /^(?:please )?(?:fix (?:it|that|this)|do (?:it|that)|try again|continue|add (?:it|that)|implement (?:it|that)|make it work|can you learn (?:that|to do that))[.!?]*$/i.test(text)) {
            const topic = previous.split("\nFollow-up request: ")[0];
            recentTask.set(session, topic + "\nFollow-up request: " + text);
        }
        else
            recentTask.set(session, text);
    }
}
export function forgetRequest(session) { recentTask.delete(session); }
export async function photo(signal) {
    const script = fileURLToPath(new URL("../voice/photo.ps1", import.meta.url));
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { signal, windowsHide: true, timeout: 30000 });
    if (!stdout.trim())
        throw Error("Camera returned no photo.");
    const imagePath = stdout.trim();
    const recognizer = fileURLToPath(new URL("../object-recognition/recognize.py", import.meta.url));
    try {
        const { stdout: detected } = await promisify(execFile)("python", [recognizer, imagePath], { signal, windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024 });
        const objects = JSON.parse(detected);
        const summary = objects.length
            ? " Detected: " + objects.map(item => `${item.label} (${Math.round(item.confidence * 100)}%)`).join(", ") + "."
            : " No supported objects detected.";
        return "Photo saved to " + imagePath + ". Offline recognition:" + summary;
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return "Photo saved to " + imagePath + ". Offline recognition unavailable: " + detail;
    }
}
