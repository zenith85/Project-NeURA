import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
const directory = join(homedir(), ".neura", "chatgpt");
const file = join(directory, "account");
export const hasAccount = () => existsSync(file);
const random = () => randomBytes(32).toString("base64url");
function protect(value, decrypt = false) {
    if (process.platform !== "win32")
        return value;
    const action = decrypt ? "Unprotect" : "Protect";
    const script = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
        action +
        "($b,$null,'CurrentUser')))";
    const result = spawnSync(join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], {
        input: decrypt ? value : Buffer.from(value).toString("base64"),
        encoding: "utf8",
        windowsHide: true,
    });
    if (result.status !== 0 || !result.stdout)
        throw Error("Cannot access Windows protected credentials.");
    return decrypt
        ? Buffer.from(result.stdout, "base64").toString()
        : result.stdout;
}
async function saved() {
    try {
        return JSON.parse(protect(await readFile(file, "utf8"), true));
    }
    catch (e) {
        if (e.code !== "ENOENT")
            throw e;
    }
}
async function persist(session) {
    const tmp = file + "." + random();
    await writeFile(tmp, protect(JSON.stringify(session)), {
        mode: 0o600,
        flag: "wx",
    });
    await rename(tmp, file);
}
async function exchange(fields, previous, nonce) {
    const res = await fetch(issuer + "/api/accounts/oauth/token", {
        method: "POST",
        redirect: "error",
        body: new URLSearchParams({ ...fields, resource }),
        signal: AbortSignal.timeout(30000),
    });
    if (!res.ok)
        throw Error("ChatGPT authorization failed (" + res.status + "). Run neura login.");
    const data = await res.json();
    let sub = previous?.sub;
    if (nonce || data.id_token) {
        const { payload } = await jwtVerify(data.id_token, keys, {
            issuer,
            audience: fields.client_id,
            requiredClaims: ["exp", "sub"],
            algorithms: ["RS256"],
        });
        if ((nonce && payload.nonce !== nonce) || (sub && sub !== payload.sub))
            throw Error("ChatGPT account verification failed.");
        sub = payload.sub;
    }
    const scope = data.scope ?? previous?.scope ?? "";
    const refresh_token = data.refresh_token ?? previous?.refresh_token;
    if (!sub ||
        !refresh_token ||
        !data.access_token ||
        !(data.expires_in > 0) ||
        !["resource.invoke", "chatgpt.tokens.use.direct"].every((s) => scope.split(" ").includes(s)))
        throw Error("ChatGPT plan usage was not granted. Check your account's eligibility and permissions.");
    const session = {
        client_id: fields.client_id,
        sub,
        access_token: data.access_token,
        refresh_token,
        scope,
        expires: Date.now() + 1000 * data.expires_in,
    };
    await persist(session);
    return session;
}
export async function hostId() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const hostFile = join(directory, "host");
    try {
        await writeFile(hostFile, "urn:uuid:" + randomUUID(), { flag: "wx", mode: 0o600 });
    }
    catch (e) {
        if (e.code !== "EEXIST")
            throw e;
    }
    const existing = (await readFile(hostFile, "utf8")).trim();
    if (existing.startsWith("urn:"))
        return existing;
    // Preserve the installation's UUID when upgrading from the bare UUID format.
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(existing))
        throw Error("Invalid NeURA host identifier.");
    const id = "urn:uuid:" + existing;
    const tmp = hostFile + "." + random();
    await writeFile(tmp, id, { flag: "wx", mode: 0o600 });
    await rename(tmp, hostFile);
    return id;
}
export async function login() {
    const host = await hostId();
    const previous = await saved();
    const state = random(), nonce = random(), verifier = random();
    const server = createServer();
    try {
        await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
        const addr = server.address();
        if (!addr || typeof addr === "string")
            throw Error("Cannot start sign-in listener.");
        const redirect_uri = "http://127.0.0.1:" + addr.port + "/auth/callback";
        const params = new URLSearchParams({
            client_id: previous?.client_id ?? "dynamic_agent_client",
            ext_agent_host_id: host,
            resource,
            redirect_uri,
            state,
            nonce,
            response_type: "code",
            scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
            code_challenge_method: "S256",
            code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        });
        if (!previous)
            params.set("agent_name_hint", "NeURA");
        const url = issuer + "/api/accounts/authorize?" + params;
        const grant = await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(Error("ChatGPT login timed out.")), 300000);
            timeout.unref();
            server.on("request", (req, res) => {
                const callback = new URL(req.url ?? "/", redirect_uri);
                const q = callback.searchParams;
                if (req.method !== "GET" ||
                    callback.origin + callback.pathname !== redirect_uri ||
                    q.get("state") !== state) {
                    res.writeHead(400).end("Invalid sign-in request.");
                    return;
                }
                clearTimeout(timeout);
                const code = q.get("code"), client_id = q.get("client_id") ?? previous?.client_id;
                if (q.has("error") ||
                    !code ||
                    !client_id ||
                    client_id === "dynamic_agent_client" ||
                    (previous && previous.client_id !== client_id)) {
                    res.end("Authorization incomplete. Return to NeURA.");
                    reject(Error("ChatGPT sign-in cancelled or incomplete."));
                    return;
                }
                res.end("Return to NeURA to check your sign-in. You can close this tab.");
                resolve({ code, client_id });
            });
            console.log("Continue with ChatGPT in your browser. If it does not open, visit\n" +
                url);
            const win = process.platform === "win32";
            const browser = spawn(win
                ? join(process.env.SystemRoot, "System32/rundll32.exe")
                : process.platform === "darwin"
                    ? "open"
                    : "xdg-open", win ? ["url.dll,FileProtocolHandler", url] : [url], { stdio: "ignore", detached: true });
            browser.on("error", () => { }).unref();
        });
        cache = await exchange({
            ...grant,
            grant_type: "authorization_code",
            code_verifier: verifier,
            redirect_uri,
        }, previous, nonce);
    }
    finally {
        server.close();
        server.closeAllConnections();
    }
}
let cache;
export async function request(endpoint, body, signal) {
    let session = cache ?? (await saved());
    if (!session)
        throw Error("Run neura login to continue with ChatGPT.");
    if (session.expires < Date.now() + 60000)
        session = await exchange({
            grant_type: "refresh_token",
            client_id: session.client_id,
            refresh_token: session.refresh_token,
        }, session);
    cache = session;
    const res = await fetch(resource + endpoint, {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal,
        headers: {
            Authorization: "Bearer " + session.access_token,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
    });
    if (!res.ok)
        throw Error("ChatGPT request failed (" +
            res.status +
            "). " +
            (res.status === 401
                ? "Run neura login."
                : "Check model access and plan limits."));
    return res;
}
export async function models() {
    const data = await (await request("/models", undefined, AbortSignal.timeout(20000))).json();
    const list = data.models ?? [];
    const visible = list.filter((m) => m.visibility === "list" && m.slug);
    if (!visible.length)
        throw Error("No ChatGPT models available for this account.");
    return visible;
}
export function inputs(messages) {
    const items = [];
    for (const m of messages) {
        if (m.role === "tool")
            items.push({
                type: "function_call_output",
                call_id: m.tool_call_id,
                output: m.content,
            });
        else if (m.content)
            items.push({ role: m.role, content: m.content });
        for (const image of m.images ?? [])
            items.push({
                role: "user",
                content: [
                    {
                        type: "input_image",
                        image_url: "data:image/" +
                            (image.startsWith("iVBOR") ? "png" : "jpeg") +
                            ";base64," +
                            image,
                    },
                ],
            });
        for (const call of m.tool_calls ?? [])
            items.push({
                type: "function_call",
                call_id: call.id,
                name: call.function.name,
                arguments: JSON.stringify(call.function.arguments),
            });
    }
    return items;
}
export class EmptyReply extends Error {
    constructor() { super("I couldn’t finish that reply."); }
}
export async function respond(model, messages, tools, signal, onDelta) {
    const body = { model, store: false, stream: true, input: inputs(messages), tools };
    const attempt = async () => consume(await request("/responses", body, signal), onDelta);
    try {
        return await attempt();
    }
    catch (error) {
        if (!(error instanceof EmptyReply))
            throw error;
        signal?.throwIfAborted();
        const retry = { ...body, input: [
                { role: "developer", content: "The last response was empty. Give a visible answer or call an available tool. If blocked, briefly explain why. Do not repeat completed actions." },
                ...body.input
            ] };
        return consume(await request("/responses", retry, signal), onDelta);
    }
}
export async function consume(res, onDelta) {
    let buffer = "", content = "";
    const finalized = [];
    let finishedText = "";
    let searched = false;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
        while (true) {
            const { value, done } = await reader.read();
            buffer += done ? "\n" : value;
            const lines = buffer.split("\n");
            buffer = lines.pop();
            for (const line of lines) {
                if (!line.startsWith("data:"))
                    continue;
                const raw = line.slice(5).trim();
                if (!raw || raw === "[DONE]")
                    continue;
                const event = JSON.parse(raw);
                if (event.type === "response.web_search_call.completed")
                    searched = true;
                if (event.type === "response.output_item.done" && event.item)
                    finalized.push(event.item);
                if (event.type === "response.output_text.done" && typeof event.text === "string")
                    finishedText += event.text;
                if (event.type === "response.output_text.delta") {
                    content += event.delta;
                }
                if (["error", "response.failed", "response.incomplete"].includes(event.type))
                    throw Error("I couldn’t finish that reply.");
                if (event.type === "response.completed") {
                    const r = event.response;
                    const sources = new Set();
                    const calls = [];
                    if (r.status && r.status !== "completed")
                        throw Error("Response did not complete.");
                    const items = [...finalized, ...(r.output ?? [])];
                    const ids = new Map();
                    let finalText = "", plainText = "", commentary = false;
                    for (const item of items) {
                        if (item.type === "web_search_call" && item.status === "completed")
                            searched = true;
                        if (item.type === "function_call") {
                            if (!item.call_id || !item.name || !item.arguments || (item.status && item.status !== "completed"))
                                throw Error("Incomplete tool call. No actions dispatched.");
                            const previous = ids.get(item.call_id);
                            if (previous && (previous.name !== item.name || previous.arguments !== item.arguments))
                                throw Error("Conflicting tool calls. No actions dispatched.");
                            if (previous)
                                continue;
                            ids.set(item.call_id, item);
                            calls.push({ id: item.call_id, function: { name: item.name, arguments: JSON.parse(item.arguments) } });
                        }
                        if (item.type !== "message")
                            continue;
                        if (item.phase === "commentary") {
                            commentary = true;
                            continue;
                        }
                        const text = (item.content ?? []).map(part => part.text ?? part.refusal ?? "").join("");
                        if (item.phase === "final_answer")
                            finalText = text || finalText;
                        else
                            plainText = text || plainText;
                        for (const part of item.content ?? [])
                            for (const note of part.annotations ?? []) {
                                if (note.type === "url_citation" && note.url && /^https?:\/\/[^\s\x00-\x1f]+$/i.test(note.url))
                                    sources.add(note.url);
                            }
                    }
                    // Never pass a progress update to speech or combine it with the final answer.
                    content = calls.length ? "" : finalText || plainText || (commentary ? "" : finishedText || content);
                    if (content)
                        onDelta?.(content, content);
                    if (!content.trim() && !calls.length)
                        throw new EmptyReply();
                    return {
                        content,
                        searched,
                        sources: [...sources].filter(url => !content.includes(url)).slice(0, 5),
                        tool_calls: calls,
                        promptTokens: r.usage?.input_tokens ?? 0,
                        completionTokens: r.usage?.output_tokens ?? 0,
                    };
                }
            }
            if (done)
                throw Error("My reply ended early.");
        }
    }
    finally {
        await reader.cancel().catch(() => { });
    }
}
