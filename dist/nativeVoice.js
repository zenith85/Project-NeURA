import { face, expression } from "./face.js";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
const root = join(process.env.LOCALAPPDATA ?? "", "NeURA", "speech");
const python = join(root, "native", "python.exe");
const worker = fileURLToPath(new URL("../voice/native.py", import.meta.url));
export const nativeInstalled = () => existsSync(python) &&
    existsSync(join(root, "models", "whisper", "encoder_model_fp16.onnx"));
export const styles = [
    "F1",
    "M1",
    "F2",
    "M2",
    "F3",
    "M3",
    "F4",
    "M4",
    "F5",
    "M5",
];
const robots = JSON.parse(readFileSync(new URL("../voice/robot-voices.json", import.meta.url), "utf8"));
export function installedStyles() {
    const base = styles.filter(id => existsSync(join(root, "models", "tts", "voice_styles", id + ".json")));
    return [...base, ...robots.filter(r => base.includes(r.base)).map(r => r.id)];
}
export function voiceLabel(id) {
    const robot = robots.find(r => r.id === id);
    return robot ? id + " " + robot.name : id;
}
function normalize(prompt) {
    return prompt.toLowerCase().replace(/[.,!?]/g, " ").trim().replace(/\s+/g, " ")
        .replace(/^(?:(?:please|can you|could you|would you) )+/, "").replace(/ please$/, "");
}
export function spokenStyle(prompt) {
    const key = normalize(prompt)
        .replace(/^(?:change|switch|set|use|choose|select|pick) (?:(?:your|the|my) )?(?:voice )?(?:to )?/, "")
        .replace(/^(?:voice |supertonic )/, "");
    const robot = robots.find(r => r.name.toLowerCase() === key);
    if (robot)
        return robot.id;
    const m = key.match(/^(f|eff|female|m|em|male|r|ar|robot)[ -]?(one|two|three|four|five|six|seven|eight|[1-8])$/);
    if (!m)
        return;
    const n = Number(m[2]) || "zero one two three four five six seven eight".split(" ").indexOf(m[2]);
    const id = (/^(m|em)/.test(m[1]) ? "M" : /^(f|eff)/.test(m[1]) ? "F" : "R") + n;
    return styles.includes(id) || robots.some(r => r.id === id) ? id : undefined;
}
export function voiceAction(prompt, choosing) {
    const t = normalize(prompt);
    if (/^(stop voice|exit voice|exit)$/.test(t))
        return "exit";
    if (/^(stop|pause|wait|hold on|stop talking|cancel|never mind|nevermind|quiet)$/.test(t))
        return "stop";
    if (/^(next voice|next one|next)$/.test(t) && (choosing || t === "next voice"))
        return "next";
    if (choosing && /^(keep|use|save|select) (this|that)( voice| one)?$/.test(t))
        return "keep";
    if (/^(?:(?:let me )?(?:hear|play|preview|sample|listen to|audition)) (?:all )?(?:(?:the|your|available|installed) )?(?:voices|them|of them)$/.test(t) && (choosing || t.includes("voices")))
        return "preview";
    if (/^(?:(?:change|switch|choose|select|set|pick) (?:the |your |my )?voice|(?:list|show|tell|give)(?: me)? (?:all )?(?:(?:the|your|available|installed) )?voices(?: in here| you have)?|(?:what|which) voices (?:do you have|are available|are installed)|voices|all the voices you have listen)$/.test(t))
        return "list";
    if (spokenStyle(t))
        return "select";
    if (/^(?:change|switch|set) (?:the |your )?voice to [fmr][ -]?\d+$/.test(t))
        return "list";
    return "chat";
}
export function nativeVoice(whisper, style, language = () => "en", meter) {
    if (!nativeInstalled())
        throw Error("Install offline voice with powershell -File voice/install-native.ps1");
    const child = spawn(python, ["-u", worker], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
            SystemRoot: process.env.SystemRoot,
            LOCALAPPDATA: process.env.LOCALAPPDATA,
            USERPROFILE: process.env.USERPROFILE,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
            PATH: process.env.PATH,
            HF_HUB_OFFLINE: "1",
        },
    });
    const lines = createInterface({ input: child.stdout });
    let error = "", closed = false;
    let pending;
    let speakingText = "";
    let onPartial;
    let onSpeech;
    const close = () => {
        if (closed)
            return;
        closed = true;
        process.off("exit", close);
        child.kill();
        pending?.reject(Error(error.trim() || "Local voice worker stopped."));
        pending = undefined;
    };
    process.once("exit", close);
    child.stderr.on("data", (chunk) => {
        error = (error + chunk.toString().replace(/\0/g, "")).slice(-500);
    });
    child.once("error", (e) => {
        error = e.message;
        close();
    });
    child.stdin.on("error", close);
    child.once("close", close);
    lines.on("line", (line) => {
        try {
            const reply = JSON.parse(line);
            if (reply.event === "meter") {
                meter?.(reply.channel, reply.level);
                return;
            }
            if (reply.event === "playback") {
                face(expression(speakingText));
                return;
            }
            if (reply.event === "partial") {
                onPartial?.(reply.text);
                return;
            }
            if (reply.event === "speech") {
                face("listening");
                onSpeech?.();
                return;
            }
            if (!pending)
                return;
            if (reply.error)
                pending.reject(Error(reply.error));
            else
                pending.resolve(reply.value);
            pending = undefined;
        }
        catch {
            error = "Invalid response from offline voice worker.";
            close();
        }
    });
    async function send(job) {
        if (closed || pending)
            throw Error("Voice worker unavailable.");
        return new Promise((resolve, reject) => {
            pending = { resolve, reject };
            child.stdin.write(JSON.stringify(job) + "\n");
        });
    }
    return {
        prepareTranslation: () => send({ op: "translation" }),
        translate: async (text) => JSON.parse(await send({ op: "translate", text })),
        init: () => send({ op: "init", whisper, style }),
        pauseWatch: async () => {
            onSpeech = undefined;
            await send({ op: "pause_watch" });
        },
        watch: (interrupt, natural = false) => {
            onSpeech = interrupt;
            return send({ op: "watch", natural });
        },
        setStyle: (style) => send({ op: "style", style }),
        cancel: () => {
            if (!closed)
                child.stdin.write('{"op":"cancel"}\n');
        },
        listen: async (preview) => {
            onPartial = preview;
            try {
                return await send({ op: "listen" });
            }
            finally {
                onPartial = undefined;
            }
        },
        speak: async (text, target) => {
            speakingText = text;
            try {
                const lang = target ?? language();
                const clean = text.replace(/[\u0600-\u06ff]+/g, "").trim();
                const speech = lang === "en" ? clean.replace(/[가-힣]+/g, "").trim()
                    : /[가-힣]/.test(clean) ? clean : "터미널에서 내용을 확인해 주세요.";
                if (!speech)
                    return "";
                return await send({ op: "speak", text: speech, language: lang });
            }
            finally {
                meter?.("end", 0);
                speakingText = "";
                face("thinking");
            }
        },
        close,
    };
}
export function spokenText(text) {
    const brief = text
        .replace(/```[\s\S]*?(?:```|$)/g, "code omitted")
        .replace(/\{\s*"(?:action|tool|command|args)"\s*:[\s\S]*$/i, "")
        .replace(/^.*(?:\b[a-z]:[\\/]|\\\\[^\\\s]+\\|@(?:desktop|documents|home)\/).*$/gim, "")
        .replace(/^\s*(?:PS>|powershell(?:\.exe)?\s|\$\w+\s*=|(?:Get|Set|Test|New|Remove)-\w+\s).*$/gim, "")
        .replace(/`[^`\n]*\.[a-z0-9]{1,8}`/gi, "file")
        .replace(/\b[\w.-]+\.(?:tsx?|jsx?|mjs|py|ps1|cmd|exe|dll|json|txt|md|csv|pdf|docx?|xlsx?|png|jpe?g|zip)\b/gi, "file")
        .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
        .replace(/https?:\/\/\S+/g, "link")
        .replace(/^[#>*-]+\s+/gm, "")
        .replace(/[`*_]/g, "")
        .trim()
        .slice(0, 4000);
    return brief || "Details are in the terminal.";
}
