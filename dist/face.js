import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
let windowProcess;
export function startFace() {
    if (process.platform !== "win32" || !process.stdin.isTTY || process.env.NEURA_FACE === "0" || windowProcess)
        return;
    const script = fileURLToPath(new URL("../voice/face.ps1", import.meta.url));
    const child = spawn("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script,
        "-OwnerPid", String(process.pid),
    ], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
    windowProcess = child;
    child.stdin.on("error", () => child.kill());
    child.once("error", () => { windowProcess = undefined; });
    child.once("close", () => {
        process.off("exit", stopFace);
        if (windowProcess === child)
            windowProcess = undefined;
    });
    process.once("exit", stopFace);
}
export function stopFace() {
    windowProcess?.kill();
    windowProcess = undefined;
}
export function weatherForReply(question, reply) {
    if (!/\b(weather|forecast|rain(?:y|ing|fall|s)?|wind[ys]?|sun|sunny|sunshine|clouds?|cloudy|umbrella|temperature|skies|storm\w*|drizzle|showers?|overcast|breezy)\b/i.test(question))
        return;
    const conditions = reply.toLowerCase().replace(/[*_]/g, "")
        .replace(/\b(?:no|without|not|won['’]t|isn['’]t|zero|0%)\s+(?:chance of |sign of |any |much |going to |be )?(?:rain\w*|showers?|cloud\w*|wind\w*|sun\w*|storms?|clear)\b/g, "");
    if (/\b(?:can't|cannot|couldn't|unable to|don’t know|don't know)\s+(?:tell|check|verify|confirm|say|determine|whether|if)\b/.test(conditions))
        return;
    const match = conditions.match(/\b(rain(?:y|ing|fall|s)?|drizzl(?:e|ing)|showers?|thunderstorms?|wind[ys]?|gust(?:y|s)|breezy|strong winds?|high winds?|sunny|sunshine|sun|clear(?! (?:answer|data|information|forecast|picture))|clouds?|cloudy|overcast)\b/);
    if (!match)
        return;
    if (/^(rain|drizz|shower|thunder)/.test(match[0]))
        return "rain";
    if (/wind|gust|breez/.test(match[0]))
        return "wind";
    if (/^(sun|clear)/.test(match[0]))
        return "sun";
    return "cloud";
}
let activeWork;
export function workFace(stage) {
    activeWork = stage;
    face(stage ?? "idle");
}
export function face(state) {
    if (activeWork && state !== activeWork)
        return;
    const pipe = windowProcess?.stdin;
    if (pipe?.writable)
        pipe.write(state + "\n");
}
export function expression(text) {
    if (/\b(sorry|error|failed|unable|unfortunately|wrong|problem)\b/i.test(text))
        return "concerned";
    if (/[?？]/.test(text))
        return "curious";
    if (/[!！]|\b(hello|hi|great|done|success|thanks|happy|excellent|glad|awesome)\b/i.test(text))
        return "happy";
    return "speaking";
}
