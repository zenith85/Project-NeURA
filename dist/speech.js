import { createServer } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { spawn } from "node:child_process";
const assets = fileURLToPath(new URL("../voice/", import.meta.url));
const audio = dirname(createRequire(import.meta.url).resolve("@mediapipe/tasks-audio"));
const model = join(process.env.LOCALAPPDATA ?? "", "NeURA", "speech", "parakeet.litertlm");
export const installed = () => existsSync(model);
export async function mediaPipeSession() {
    if (!installed())
        throw Error("Run powershell -File " +
            join(assets, "install.ps1") +
            " to install Parakeet.");
    const prefix = "/" + randomBytes(24).toString("hex") + "/";
    const files = new Map([
        ["", [join(assets, "index.html"), "text/html; charset=utf-8"]],
        ["voice.js", [join(assets, "voice.js"), "text/javascript"]],
        ["audio.mjs", [join(audio, "audio_bundle.mjs"), "text/javascript"]],
        ["model", [model, "application/octet-stream"]],
    ]);
    for (const kind of ["internal", "module_internal"])
        for (const ext of ["js", "wasm"]) {
            const name = "wasm/audio_wasm_" + kind + "." + ext;
            files.set(name, [
                join(audio, name),
                ext === "js" ? "text/javascript" : "application/wasm",
            ]);
        }
    let origin = "";
    let waiting;
    let ended = false;
    let failure = "";
    function finish(error = "") {
        ended = true;
        failure = error;
        waiting?.("stop voice");
    }
    const server = createServer(async (req, res) => {
        const url = req.url ?? "";
        const deny = () => {
            res.writeHead(403).end();
        };
        if ("http://" + req.headers.host !== origin || !url.startsWith(prefix))
            return deny();
        const route = url.slice(prefix.length);
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
        res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
        res.setHeader("Content-Security-Policy", "default-src 'self'; img-src data:; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' blob:; frame-ancestors 'none'");
        const file = files.get(route);
        if (req.method === "GET" && file) {
            res.setHeader("Content-Type", file[1]);
            const stream = createReadStream(file[0]);
            res.on("close", () => stream.destroy());
            stream.on("error", () => res.destroy()).pipe(res);
            return;
        }
        if (req.method !== "POST" || req.headers.origin !== origin)
            return deny();
        if (route === "state") {
            res.end(ended ? "done" : waiting ? "listen" : "wait");
            return;
        }
        try {
            let data = "";
            req.setEncoding("utf8");
            for await (const part of req) {
                data += part;
                if (data.length > 8192)
                    return deny();
            }
            if (route === "stop")
                finish();
            else if (route === "error")
                finish(data.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 400));
            else if (route === "text" && waiting)
                waiting(data.trim());
            else
                return deny();
            res.end("ok");
        }
        catch {
            res.destroy();
        }
    });
    await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
    const address = server.address();
    if (!address || typeof address === "string")
        throw Error("Unable to bind voice server.");
    origin = "http://127.0.0.1:" + address.port;
    return {
        url: origin + prefix,
        open() {
            console.log("Click Start listening in the local browser tab. Allow microphone access.");
            const browser = spawn(join(process.env.SystemRoot, "System32", "rundll32.exe"), ["url.dll,FileProtocolHandler", origin + prefix], { detached: true, stdio: "ignore" });
            browser
                .on("error", () => finish("Could not open the default browser."))
                .unref();
        },
        async listen() {
            if (ended) {
                if (failure)
                    throw Error(failure);
                return "stop voice";
            }
            const result = await new Promise((resolve) => {
                const timer = setTimeout(() => finish("Speech session timed out."), 300000);
                waiting = (s) => {
                    waiting = undefined;
                    clearTimeout(timer);
                    resolve(s);
                };
            });
            if (failure)
                throw Error(failure);
            return result;
        },
        close() {
            finish();
            server.close();
            server.closeAllConnections();
        },
    };
}
