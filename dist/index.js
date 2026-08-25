#!/usr/bin/env node
import { exec } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { promisify } from "node:util";
const execAsync = promisify(exec);
// ── Constants ─────────────────────────────────────────────────────────────────
const cwd = process.cwd();
const configDir = path.join(os.homedir(), ".neura");
const configPath = path.join(configDir, "config.json");
const globalSkillsDir = path.join(configDir, "skills");
const globalMemoryPath = path.join(configDir, "memory.md");
const workspaceSkillsDir = path.join(cwd, ".neura", "skills");
const workspaceMemoryPath = path.join(cwd, "NEURA.md");
const providerDefaults = {
    anthropic: { model: "claude-sonnet-4-6", host: "https://api.anthropic.com" },
    openai: { model: "gpt-4o", host: "https://api.openai.com" },
    ollama: { model: "llama3.2:latest", host: "http://localhost:11434" }
};
let loadedSkills = [];
let activeCheckpoint;
let memoryContext = "";
const useColor = Boolean(output.isTTY && !process.env.NO_COLOR);
let spinnerPaused = false;
const c = {
    reset: useColor ? "\x1b[0m" : "",
    bold: useColor ? "\x1b[1m" : "",
    cyan: useColor ? "\x1b[36m" : "",
    green: useColor ? "\x1b[32m" : "",
    yellow: useColor ? "\x1b[33m" : "",
    magenta: useColor ? "\x1b[35m" : "",
    gray: useColor ? "\x1b[90m" : ""
};
const ignoredDirs = new Set([
    ".git", "node_modules", "dist", "build", ".next", ".turbo", "coverage", "__pycache__", ".venv", "venv"
]);
// ── Tool Definitions ──────────────────────────────────────────────────────────
const toolDefinitions = [
    { type: "function", function: { name: "list_files", description: "List files in the workspace directory", parameters: { type: "object", properties: { path: { type: "string", description: "Optional relative path" } } } } },
    { type: "function", function: { name: "read_file", description: "Read a file in the workspace", parameters: { type: "object", properties: { path: { type: "string", description: "Relative path to the file" } }, required: ["path"] } } },
    { type: "function", function: { name: "search", description: "Search for text within workspace files", parameters: { type: "object", properties: { query: { type: "string" }, path: { type: "string", description: "Optional path to limit search" } }, required: ["query"] } } },
    { type: "function", function: { name: "edit_file", description: "Edit a file by replacing exact text", parameters: { type: "object", properties: { path: { type: "string" }, find: { type: "string", description: "Exact text to replace" }, replace: { type: "string" } }, required: ["path", "find", "replace"] } } },
    { type: "function", function: { name: "write_file", description: "Write or create a file with given content", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string", description: "Full file content" } }, required: ["path", "content"] } } },
    { type: "function", function: { name: "shell", description: "Run a shell command in the workspace", parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } } },
    { type: "function", function: { name: "web_search", description: "Search the web for current information, docs, or research", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
    { type: "function", function: { name: "use_skill", description: "Load a named skill's full instructions before performing its task", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } } }
];
// ── Provider: Anthropic ───────────────────────────────────────────────────────
function toAnthropicTools() {
    return toolDefinitions.map(t => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters
    }));
}
function toAnthropicMessages(messages) {
    const systemParts = [];
    const result = [];
    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        if (msg.role === "system") {
            systemParts.push(msg.content);
            continue;
        }
        if (msg.role === "user") {
            const content = [];
            for (const img of msg.images ?? [])
                content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: img } });
            if (msg.content)
                content.push({ type: "text", text: msg.content });
            result.push({ role: "user", content });
            continue;
        }
        if (msg.role === "assistant") {
            const content = [];
            if (msg.content)
                content.push({ type: "text", text: msg.content });
            for (const tc of msg.tool_calls ?? []) {
                content.push({ type: "tool_use", id: tc.id ?? `toolu_${i}`, name: tc.function.name, input: tc.function.arguments });
            }
            result.push({ role: "assistant", content });
            continue;
        }
        if (msg.role === "tool") {
            const toolResults = [];
            while (i < messages.length && messages[i].role === "tool") {
                const tm = messages[i];
                toolResults.push({ type: "tool_result", tool_use_id: tm.tool_call_id ?? "unknown", content: tm.content });
                i++;
            }
            i--;
            result.push({ role: "user", content: toolResults });
        }
    }
    return { system: systemParts.join("\n\n"), messages: result };
}
async function chatAnthropic(options, messages, signal, onDelta) {
    const { system, messages: anthropicMessages } = toAnthropicMessages(messages);
    const host = (options.host ?? providerDefaults.anthropic.host).replace(/\/$/, "");
    const response = await fetch(`${host}/v1/messages`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-api-key": options.apiKey ?? "",
            "anthropic-version": "2023-06-01"
        },
        signal,
        body: JSON.stringify({
            model: options.model,
            max_tokens: 8096,
            stream: true,
            system: system || undefined,
            messages: anthropicMessages,
            tools: toAnthropicTools()
        })
    });
    if (!response.ok)
        throw new Error(`Anthropic error: ${response.status} ${await response.text()}`);
    if (!response.body)
        throw new Error("Anthropic returned no response body.");
    const blocks = new Map();
    let fullText = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let currentEvent = "";
    const handleEvent = (evType, dataStr) => {
        let data;
        try {
            data = JSON.parse(dataStr);
        }
        catch {
            return;
        }
        if (evType === "message_start") {
            const u = data.message?.usage ?? {};
            if (typeof u.input_tokens === "number")
                promptTokens = u.input_tokens;
        }
        else if (evType === "content_block_start") {
            const idx = data.index;
            const blk = data.content_block;
            if (blk.type === "text")
                blocks.set(idx, { type: "text", text: "" });
            else if (blk.type === "tool_use")
                blocks.set(idx, { type: "tool_use", id: blk.id, name: blk.name, inputJson: "" });
        }
        else if (evType === "content_block_delta") {
            const idx = data.index;
            const delta = data.delta;
            const blk = blocks.get(idx);
            if (!blk)
                return;
            if (blk.type === "text" && delta.type === "text_delta") {
                const text = delta.text;
                blk.text += text;
                fullText += text;
                onDelta?.(text, fullText);
            }
            else if (blk.type === "tool_use" && delta.type === "input_json_delta") {
                blk.inputJson += delta.partial_json;
            }
        }
        else if (evType === "message_delta") {
            const u = data.usage ?? {};
            if (typeof u.output_tokens === "number")
                completionTokens = u.output_tokens;
        }
    };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) {
                currentEvent = "";
                continue;
            }
            if (line.startsWith("event: ")) {
                currentEvent = line.slice(7);
                continue;
            }
            if (line.startsWith("data: "))
                handleEvent(currentEvent, line.slice(6));
        }
    }
    const tool_calls = [];
    let textContent = "";
    for (const blk of blocks.values()) {
        if (blk.type === "text")
            textContent += blk.text;
        else {
            let args = {};
            try {
                args = JSON.parse(blk.inputJson);
            }
            catch { /**/ }
            tool_calls.push({ id: blk.id, function: { name: blk.name, arguments: args } });
        }
    }
    textContent = textContent.trim();
    if (!textContent && !tool_calls.length)
        throw new Error("Anthropic returned an empty response.");
    return { content: textContent, tool_calls: tool_calls.length ? tool_calls : undefined, promptTokens, completionTokens };
}
// ── Provider: Ollama ──────────────────────────────────────────────────────────
async function chatOllama(options, messages, signal, onDelta, forceJson = false) {
    const host = options.host ?? providerDefaults.ollama.host;
    const body = { model: options.model, stream: true, messages, tools: toolDefinitions };
    if (forceJson)
        body.format = "json";
    const response = await fetch(buildApiUrl(host, "/api/chat"), {
        method: "POST",
        headers: ollamaAuthHeaders(options),
        signal,
        body: JSON.stringify(body)
    });
    if (!response.ok)
        throw new Error(`Ollama error: ${response.status} ${await response.text()}`);
    if (!response.body)
        throw new Error("Ollama returned no response body.");
    let content = "";
    const tool_calls = [];
    let promptTokens = 0, completionTokens = 0;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const handleLine = (line) => {
        if (!line.trim())
            return;
        let chunk;
        try {
            chunk = JSON.parse(line);
        }
        catch {
            return;
        }
        const delta = chunk.message?.content ?? "";
        if (delta) {
            content += delta;
            onDelta?.(delta, content);
        }
        if (chunk.message?.tool_calls?.length)
            tool_calls.push(...chunk.message.tool_calls);
        if (typeof chunk.prompt_eval_count === "number")
            promptTokens = chunk.prompt_eval_count;
        if (typeof chunk.eval_count === "number")
            completionTokens = chunk.eval_count;
    };
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
            handleLine(buffer.slice(0, nl));
            buffer = buffer.slice(nl + 1);
        }
    }
    if (buffer.trim())
        handleLine(buffer);
    content = content.trim();
    if (!content && !tool_calls.length)
        throw new Error("Ollama returned an empty response.");
    return { content, tool_calls: tool_calls.length ? tool_calls : undefined, promptTokens, completionTokens };
}
// ── Provider: OpenAI ──────────────────────────────────────────────────────────
async function chatOpenAI(options, messages, signal, onDelta, forceJson = false) {
    const host = (options.host ?? providerDefaults.openai.host).replace(/\/$/, "");
    const body = {
        model: options.model, stream: true, stream_options: { include_usage: true },
        messages, tools: toolDefinitions
    };
    if (forceJson)
        body.response_format = { type: "json_object" };
    const response = await fetch(`${host}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", "authorization": `Bearer ${options.apiKey ?? ""}` },
        signal,
        body: JSON.stringify(body)
    });
    if (!response.ok)
        throw new Error(`OpenAI error: ${response.status} ${await response.text()}`);
    if (!response.body)
        throw new Error("OpenAI returned no response body.");
    let content = "";
    const tcAccum = new Map();
    let promptTokens = 0, completionTokens = 0;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const handleLine = (line) => {
        if (!line.startsWith("data: "))
            return;
        const data = line.slice(6).trim();
        if (data === "[DONE]")
            return;
        let chunk;
        try {
            chunk = JSON.parse(data);
        }
        catch {
            return;
        }
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) {
            content += delta.content;
            onDelta?.(delta.content, content);
        }
        if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
                if (!tcAccum.has(tc.index))
                    tcAccum.set(tc.index, { id: "", name: "", argsJson: "" });
                const acc = tcAccum.get(tc.index);
                if (tc.id)
                    acc.id = tc.id;
                if (tc.function?.name)
                    acc.name = tc.function.name;
                if (tc.function?.arguments)
                    acc.argsJson += tc.function.arguments;
            }
        }
        if (chunk.usage) {
            if (typeof chunk.usage.prompt_tokens === "number")
                promptTokens = chunk.usage.prompt_tokens;
            if (typeof chunk.usage.completion_tokens === "number")
                completionTokens = chunk.usage.completion_tokens;
        }
    };
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
            handleLine(buffer.slice(0, nl));
            buffer = buffer.slice(nl + 1);
        }
    }
    if (buffer.trim())
        handleLine(buffer);
    content = content.trim();
    const tool_calls = [...tcAccum.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, acc]) => {
        let args = {};
        try {
            args = JSON.parse(acc.argsJson);
        }
        catch { /**/ }
        return { id: acc.id, function: { name: acc.name, arguments: args } };
    });
    if (!content && !tool_calls.length)
        throw new Error("OpenAI returned an empty response.");
    return { content, tool_calls: tool_calls.length ? tool_calls : undefined, promptTokens, completionTokens };
}
// ── Chat dispatch ─────────────────────────────────────────────────────────────
async function chat(options, messages, signal, onDelta, forceJson = false) {
    switch (options.provider) {
        case "anthropic": return chatAnthropic(options, messages, signal, onDelta);
        case "openai": return chatOpenAI(options, messages, signal, onDelta, forceJson);
        case "ollama": return chatOllama(options, messages, signal, onDelta, forceJson);
        default: throw new Error(`Unknown provider: ${options.provider}`);
    }
}
// ── Agent loop ────────────────────────────────────────────────────────────────
async function runAgent(options, messages = createConversation(), signal) {
    const { text: promptText, images: promptImages } = await extractInlineImages(options.prompt);
    const userMsg = { role: "user", content: `Workspace: ${cwd}\n\nUser request:\n${promptText}` };
    if (promptImages.length) {
        userMsg.images = promptImages;
        printDim(`Attached ${promptImages.length} image(s).`);
    }
    messages.push(userMsg);
    const startedAt = Date.now();
    let totalIn = 0, totalOut = 0;
    let parseRetries = 0;
    const maxParseRetries = 2;
    let forceJsonNext = false;
    let fileWritten = false;
    let lieRetries = 0;
    const maxLieRetries = 2;
    const wantsWrite = taskWantsFileWrite(options.prompt);
    let lastFailure = "";
    let repeatFailures = 0;
    for (let step = 1; step <= options.maxSteps; step++) {
        const thinking = startActivity("Thinking", "Processing…");
        const stream = { mode: "pending", printed: false };
        let streamer;
        const onDelta = (delta, full) => {
            if (stream.mode === "pending") {
                const lead = full.trimStart()[0];
                if (!lead)
                    return;
                if (lead === "{") {
                    stream.mode = "json";
                    return;
                }
                stream.mode = "text";
                thinking.stop();
                streamer = createMarkdownStreamer();
                streamer.feed(full);
                stream.printed = true;
                return;
            }
            if (stream.mode === "text" && streamer) {
                streamer.feed(delta);
                stream.printed = true;
            }
        };
        const response = await chat(options, messages, signal, onDelta, forceJsonNext).finally(() => thinking.stop());
        forceJsonNext = false;
        if (stream.mode === "text" && streamer)
            streamer.flush();
        totalIn += response.promptTokens;
        totalOut += response.completionTokens;
        if (process.env.NEURA_DEBUG)
            console.error(`\n[DEBUG step ${step}] content: ${response.content}\ntool_calls: ${JSON.stringify(response.tool_calls)}`);
        const assistantMsg = { role: "assistant", content: response.content };
        if (response.tool_calls?.length)
            assistantMsg.tool_calls = response.tool_calls;
        messages.push(assistantMsg);
        // Native tool calling path
        if (response.tool_calls?.length) {
            let aborted = false;
            for (const tc of response.tool_calls) {
                const toolName = tc.function.name;
                const toolArgs = normalizeToolArgs(tc.function.arguments);
                printToolCall(toolName, toolArgs);
                const activity = startActivity("Working", formatToolLabel(toolName, toolArgs));
                const attachments = [];
                const result = await runTool(toolName, toolArgs, options, signal, attachments).finally(() => activity.stop());
                if (process.env.NEURA_DEBUG)
                    console.error(`[DEBUG] tool ${toolName}: ${result.slice(0, 200)}`);
                printToolResult(toolName, result);
                if ((toolName === "write_file" || toolName === "edit_file") && !result.startsWith("Error:"))
                    fileWritten = true;
                const sig = result.startsWith("Error:") ? `${toolName}:${result}` : "";
                if (sig && sig === lastFailure)
                    repeatFailures++;
                else {
                    repeatFailures = sig ? 1 : 0;
                    lastFailure = sig;
                }
                const toolMsg = { role: "tool", content: clampForContext(result), tool_call_id: tc.id };
                if (attachments.length)
                    toolMsg.images = attachments;
                messages.push(toolMsg);
                if (repeatFailures >= 3) {
                    aborted = true;
                    break;
                }
            }
            if (aborted) {
                printWarn("Same error repeated 3 times — stopping. Try rephrasing your request.");
                printAgentDone(startedAt, totalIn, totalOut);
                return;
            }
            continue;
        }
        // Natural-language streaming response — already printed live
        if (stream.mode === "text") {
            if (wantsWrite && claimsFileWrite(response.content) && !fileWritten && lieRetries < maxLieRetries) {
                lieRetries++;
                forceJsonNext = true;
                output.write("\n");
                printWarn("Claimed to save a file but no write_file was called. Retrying…");
                messages.push({ role: "user", content: fileWriteCorrection(options.prompt) });
                continue;
            }
            console.log("");
            printAgentDone(startedAt, totalIn, totalOut);
            return;
        }
        // Fallback: prompt-JSON parsing (mainly for weak Ollama models)
        const action = parseAction(response.content);
        if (process.env.NEURA_DEBUG)
            console.error(`[DEBUG] parsed action: ${JSON.stringify(action)}`);
        if (action.action === "parse_error") {
            if (parseRetries >= maxParseRetries) {
                printWarn("Model failed to return valid JSON.");
                printHook(action.raw);
                console.log("");
                printAgentDone(startedAt, totalIn, totalOut);
                return;
            }
            parseRetries++;
            forceJsonNext = true;
            messages.push({ role: "user", content: `Previous response was not valid JSON. Output only a single JSON object.\nOriginal request: ${options.prompt}\nTool call: {"action":"<tool_name>","args":{...}} / Done: {"action":"final","message":"..."}` });
            continue;
        }
        if (action.action === "tool") {
            printToolCall(action.tool, action.args);
            const activity = startActivity("Working", formatToolLabel(action.tool, action.args));
            const attachments = [];
            const result = await runTool(action.tool, action.args, options, signal, attachments).finally(() => activity.stop());
            printToolResult(action.tool, result);
            if ((action.tool === "write_file" || action.tool === "edit_file") && !result.startsWith("Error:"))
                fileWritten = true;
            const sig = result.startsWith("Error:") ? `${action.tool}:${result}` : "";
            if (sig && sig === lastFailure)
                repeatFailures++;
            else {
                repeatFailures = sig ? 1 : 0;
                lastFailure = sig;
            }
            const toolMsg = { role: "user", content: `Tool result for ${action.tool}:\n${clampForContext(result)}` };
            if (attachments.length)
                toolMsg.images = attachments;
            messages.push(toolMsg);
            if (repeatFailures >= 3) {
                printWarn("Same error repeated 3 times — stopping.");
                printAgentDone(startedAt, totalIn, totalOut);
                return;
            }
            continue;
        }
        if (wantsWrite && claimsFileWrite(action.message) && !fileWritten && lieRetries < maxLieRetries) {
            lieRetries++;
            forceJsonNext = true;
            printWarn("Claimed to save a file but no write_file was called. Retrying…");
            messages.push({ role: "user", content: fileWriteCorrection(options.prompt) });
            continue;
        }
        printAssistant(action.message);
        console.log("");
        printAgentDone(startedAt, totalIn, totalOut);
        return;
    }
    printWarn(`No final response within ${options.maxSteps} steps — stopping.`);
    process.exitCode = 1;
}
// ── Interactive mode ──────────────────────────────────────────────────────────
async function startInteractive(options) {
    const prompt = await createSessionPrompt();
    let messages = createConversation();
    const checkpoints = [];
    let sessionOptions = { ...options };
    let activeAbort;
    let exitArmed = false;
    let removeKeys = () => undefined;
    setTerminalTitle(sessionOptions);
    await maybeNotifyUpdate(sessionOptions);
    const stopWelcomeAnimation = printWelcome(sessionOptions);
    removeKeys = installInteractiveKeys({
        isRunning: () => Boolean(activeAbort),
        cancel: () => { activeAbort?.abort(); printWarn("Request cancelled."); exitArmed = false; },
        armExit: () => {
            if (exitArmed) {
                exitInteractive(prompt, removeKeys);
                return;
            }
            exitArmed = true;
            printDim("Press ESC again to exit.");
        },
        exit: () => exitInteractive(prompt, removeKeys)
    });
    try {
        while (true) {
            const answer = await prompt.question(promptLabel());
            if (answer === undefined)
                return;
            stopWelcomeAnimation();
            const line = answer.trim();
            exitArmed = false;
            if (!line)
                continue;
            if (line === "/" || line === "?") {
                printCommandSuggestions();
                continue;
            }
            if (line.startsWith("!")) {
                await runShellSafely(line.slice(1).trim(), sessionOptions);
                continue;
            }
            if (line === "/clear" || line === "/reset") {
                messages = createConversation();
                checkpoints.length = 0;
                console.clear();
                printDim("Context cleared.");
                continue;
            }
            if (line === "/rewind" || line.startsWith("/rewind ")) {
                const arg = line.slice("/rewind".length).trim();
                if (!arg) {
                    printRewindList(checkpoints);
                    continue;
                }
                const n = Number(arg);
                if (!Number.isInteger(n) || n < 1 || n > checkpoints.length) {
                    printWarn(`Enter a number between 1 and ${checkpoints.length}. (/rewind to list)`);
                    continue;
                }
                messages = await restoreCheckpoint(checkpoints, n - 1);
                printOk(`Rewound to checkpoint #${n}.`);
                continue;
            }
            if (line === "/recap") {
                activeAbort = new AbortController();
                try {
                    await recapConversation(messages, sessionOptions, activeAbort.signal);
                }
                catch (e) {
                    if (isAbortError(e))
                        printWarn("Recap cancelled.");
                    else
                        printWarn(toMessage(e));
                }
                finally {
                    activeAbort = undefined;
                }
                continue;
            }
            if (line === "/reconfigure" || line === "/reconfig") {
                try {
                    await setup();
                    const cfg = await loadConfig();
                    sessionOptions = { ...sessionOptions, ...cfg };
                    loadedSkills = await loadSkills().catch(() => []);
                    memoryContext = await loadMemoryContext().catch(() => "");
                    setTerminalTitle(sessionOptions);
                }
                catch (e) {
                    printWarn(toMessage(e));
                }
                continue;
            }
            if (line.startsWith("/knowledge") || line.startsWith("/kb")) {
                const knPath = line.replace(/^\/(?:knowledge|kb)\s*/, "").trim();
                if (!knPath) {
                    printWarn("Usage: /knowledge <file-or-directory>");
                    continue;
                }
                try {
                    const content = await loadKnowledgeContent(knPath);
                    const label = `[Knowledge: ${knPath}]`;
                    messages.push({ role: "user", content: `${label}\n\n${clampForContext(content, 20_000)}` });
                    messages.push({ role: "assistant", content: `I've read the knowledge from '${knPath}' and will use it to help you.` });
                    printOk(`Knowledge loaded: ${knPath}`);
                }
                catch (e) {
                    printWarn(toMessage(e));
                }
                continue;
            }
            if (line.startsWith("/")) {
                const shouldExit = await runInteractiveCommandSafely(line, sessionOptions);
                if (shouldExit)
                    exitInteractive(prompt, removeKeys);
                const cfg = await loadConfig();
                sessionOptions = { ...sessionOptions, ...cfg };
                continue;
            }
            const checkpoint = { label: line, messages: cloneMessages(messages), backups: new Map() };
            checkpoints.push(checkpoint);
            activeCheckpoint = checkpoint;
            activeAbort = new AbortController();
            try {
                await runAgent({ ...sessionOptions, prompt: line }, messages, activeAbort.signal);
            }
            catch (e) {
                if (isAbortError(e))
                    printWarn("Request cancelled.");
                else
                    throw e;
            }
            finally {
                activeAbort = undefined;
                activeCheckpoint = undefined;
            }
        }
    }
    finally {
        removeKeys();
        prompt.close();
    }
}
function exitInteractive(prompt, removeKeys) {
    removeKeys();
    prompt.close();
    if (input.isTTY && input.isRaw)
        input.setRawMode(false);
    output.write("\x1b[?25h");
    process.exit(0);
}
async function runShellSafely(command, options) {
    if (!command) {
        console.log("Usage: !<shell command>");
        return;
    }
    try {
        printHook(await runShellDirect(command));
    }
    catch (e) {
        printWarn(toMessage(e));
    }
}
function installInteractiveKeys(handlers) {
    if (!input.isTTY)
        return () => undefined;
    emitKeypressEvents(input);
    const prevRaw = input.isRaw;
    input.setRawMode(true);
    output.write("\x1b[?2004h");
    const onKey = (_chunk, key) => {
        if (key.ctrl && key.name === "c") {
            handlers.exit();
            return;
        }
        if (key.name !== "escape")
            return;
        if (handlers.isRunning())
            handlers.cancel();
        else
            handlers.armExit();
    };
    input.on("keypress", onKey);
    return () => {
        input.off("keypress", onKey);
        output.write("\x1b[?2004l");
        input.setRawMode(prevRaw);
    };
}
async function createSessionPrompt() {
    if (input.isTTY) {
        let closed = false;
        let pendingResolve;
        return {
            question: (query) => {
                if (closed)
                    return Promise.resolve(undefined);
                return new Promise((resolve) => {
                    let buffer = "";
                    let cursorPos = 0;
                    let cursorPhysRow = 0;
                    pendingResolve = resolve;
                    output.write(`${sectionLine("")}\n`);
                    const contPrefix = `${c.gray}…${c.reset} `;
                    const hintText = () => {
                        if (buffer.startsWith("/"))
                            return `${c.gray}  /help  /models  /recap  /rewind  /clear  /exit${c.reset}`;
                        if (buffer.startsWith("!"))
                            return `${c.gray}  shell: !<command>${c.reset}`;
                        if (buffer.startsWith("@"))
                            return `${c.gray}  @<path>  @clip (clipboard image)${c.reset}`;
                        return "";
                    };
                    const render = (suppressHint = false) => {
                        const cols = Math.max(1, output.columns ?? 80);
                        const physRows = (w) => w <= 0 ? 1 : Math.floor((w - 1) / cols) + 1;
                        if (cursorPhysRow > 0)
                            output.write(`\x1b[${cursorPhysRow}A`);
                        output.write("\r\x1b[J");
                        const lines = buffer.split("\n");
                        const rows = lines.map((ln, i) => i === 0 ? `${query}${ln}` : `${contPrefix}${ln}`);
                        const ht = hintText();
                        const showHint = !suppressHint && lines.length === 1 && ht !== "";
                        if (showHint)
                            rows.push(ht);
                        output.write(rows.join("\n"));
                        const rowPhys = rows.map(r => physRows(displayWidth(r)));
                        const totalPhys = rowPhys.reduce((a, b) => a + b, 0);
                        let pos = cursorPos, row = 0;
                        while (row < lines.length - 1 && pos > lines[row].length) {
                            pos -= lines[row].length + 1;
                            row++;
                        }
                        const prefix = row === 0 ? query : contPrefix;
                        const cw = displayWidth(prefix) + displayWidth(lines[row].slice(0, pos));
                        const inRowPhys = cw <= 0 ? 0 : Math.floor((cw - 1) / cols);
                        const targetCol = cw - inRowPhys * cols;
                        let targetPhys = inRowPhys;
                        for (let i = 0; i < row; i++)
                            targetPhys += rowPhys[i];
                        const up = totalPhys - 1 - targetPhys;
                        if (up > 0)
                            output.write(`\x1b[${up}A`);
                        output.write("\r");
                        if (targetCol > 0)
                            output.write(`\x1b[${targetCol}C`);
                        cursorPhysRow = targetPhys;
                    };
                    render();
                    const finish = (value) => { input.off("keypress", onKey); pendingResolve = undefined; resolve(value); };
                    const commitInput = () => { cursorPos = buffer.length; render(true); output.write("\n"); };
                    const pasteClipboardImage = () => {
                        grabClipboardImage().then(clip => {
                            if (!clip)
                                return;
                            const token = `@"${clip}" `;
                            buffer = buffer.slice(0, cursorPos) + token + buffer.slice(cursorPos);
                            cursorPos += token.length;
                            render();
                        }).catch(() => undefined);
                    };
                    let pasting = false;
                    const onKey = (chunk, key) => {
                        const seq = key.sequence ?? "";
                        if (key.code === "[200~" || seq.includes("[200~")) {
                            pasting = true;
                            return;
                        }
                        if (key.code === "[201~" || seq.includes("[201~")) {
                            pasting = false;
                            cursorPos = buffer.length;
                            render();
                            return;
                        }
                        if (pasting) {
                            if (key.name === "return" || key.name === "enter")
                                buffer += "\n";
                            else if (key.name === "tab")
                                buffer += "\t";
                            else if (chunk && chunk >= " ")
                                buffer += chunk;
                            return;
                        }
                        if (key.ctrl && key.name === "c") {
                            commitInput();
                            finish(undefined);
                            return;
                        }
                        if (key.ctrl && key.name === "v") {
                            pasteClipboardImage();
                            return;
                        }
                        const isEnter = key.name === "return" || key.name === "enter";
                        if ((isEnter && key.meta) || (key.ctrl && key.name === "j")) {
                            buffer = buffer.slice(0, cursorPos) + "\n" + buffer.slice(cursorPos);
                            cursorPos++;
                            render();
                            return;
                        }
                        if (isEnter && cursorPos === buffer.length && buffer.endsWith("\\")) {
                            buffer = `${buffer.slice(0, -1)}\n`;
                            cursorPos = buffer.length;
                            render();
                            return;
                        }
                        if (isEnter) {
                            commitInput();
                            finish(buffer);
                            return;
                        }
                        if (key.name === "left") {
                            if (cursorPos > 0) {
                                cursorPos--;
                                render();
                            }
                            return;
                        }
                        if (key.name === "right") {
                            if (cursorPos < buffer.length) {
                                cursorPos++;
                                render();
                            }
                            return;
                        }
                        if (key.name === "home" || (key.ctrl && key.name === "a")) {
                            cursorPos = buffer.lastIndexOf("\n", cursorPos - 1) + 1;
                            render();
                            return;
                        }
                        if (key.name === "end" || (key.ctrl && key.name === "e")) {
                            const nl = buffer.indexOf("\n", cursorPos);
                            cursorPos = nl < 0 ? buffer.length : nl;
                            render();
                            return;
                        }
                        if (key.name === "backspace") {
                            if (cursorPos > 0) {
                                buffer = buffer.slice(0, cursorPos - 1) + buffer.slice(cursorPos);
                                cursorPos--;
                                render();
                            }
                            return;
                        }
                        if (key.name === "delete") {
                            if (cursorPos < buffer.length) {
                                buffer = buffer.slice(0, cursorPos) + buffer.slice(cursorPos + 1);
                                render();
                            }
                            return;
                        }
                        if (key.name === "escape" || key.name === "up" || key.name === "down")
                            return;
                        if (!chunk || chunk < " ")
                            return;
                        buffer = buffer.slice(0, cursorPos) + chunk + buffer.slice(cursorPos);
                        cursorPos += chunk.length;
                        render();
                    };
                    input.on("keypress", onKey);
                });
            },
            close: () => { closed = true; pendingResolve?.(undefined); pendingResolve = undefined; }
        };
    }
    const answers = (await readStdin()).split(/\r?\n/);
    let idx = 0;
    return {
        question: async (query) => {
            if (idx >= answers.length)
                return undefined;
            output.write(query);
            const a = answers[idx++];
            output.write(`${a}\n`);
            return a;
        },
        close: () => undefined
    };
}
// ── Interactive commands ──────────────────────────────────────────────────────
async function runInteractiveCommandSafely(line, options) {
    try {
        return await runInteractiveCommand(line, options);
    }
    catch (e) {
        printWarn(toMessage(e));
        return false;
    }
}
async function runInteractiveCommand(commandLine, options) {
    const [command, ...parts] = commandLine.slice(1).split(/\s+/);
    const value = parts.join(" ").trim();
    if (command === "exit" || command === "quit" || command === "q")
        return true;
    if (command === "help") {
        printInteractiveHelp();
        return false;
    }
    if (command === "clear") {
        console.clear();
        return false;
    }
    if (command === "pwd") {
        console.log(cwd);
        return false;
    }
    if (command === "config") {
        await configCommand(parseArgs(["config", ...(value ? value.split(/\s+/) : ["show"])]));
        return false;
    }
    if (command === "doctor") {
        await doctorCommand(options);
        return false;
    }
    if (command === "update") {
        await updateCommand(options);
        return false;
    }
    if (command === "models") {
        await modelsCommand(options);
        return false;
    }
    if (command === "model") {
        if (!value) {
            console.log(options.model);
            return false;
        }
        const cfg = await loadConfig();
        cfg.model = value;
        await saveConfig(cfg);
        printOk(`Model changed to: ${value}`);
        return false;
    }
    if (command === "provider") {
        if (!value) {
            console.log(options.provider);
            return false;
        }
        if (!["anthropic", "openai", "ollama"].includes(value)) {
            printWarn("Valid providers: anthropic, openai, ollama");
            return false;
        }
        const cfg = await loadConfig();
        cfg.provider = value;
        await saveConfig(cfg);
        printOk(`Provider changed to: ${value}`);
        return false;
    }
    if (command === "host") {
        if (!value) {
            console.log(options.host ?? "(default)");
            return false;
        }
        const cfg = await loadConfig();
        cfg.host = value;
        await saveConfig(cfg);
        printOk(`Host changed to: ${value}`);
        return false;
    }
    if (command === "key") {
        if (!value) {
            console.log(options.apiKey ? "API key is set." : "No API key set.");
            return false;
        }
        const cfg = await loadConfig();
        cfg.apiKey = value;
        await saveConfig(cfg);
        printOk("API key updated.");
        return false;
    }
    if (command === "yes") {
        if (value !== "on" && value !== "off") {
            console.log(`Auto-approve is ${options.yes ? "on" : "off"}. Use /yes on or /yes off.`);
            return false;
        }
        options.yes = value === "on";
        printOk(`Auto-approve ${options.yes ? "enabled" : "disabled"}.`);
        return false;
    }
    if (command === "shell") {
        if (!value) {
            console.log("Usage: /shell <command>");
            return false;
        }
        console.log(await runShell(value, options));
        return false;
    }
    if (command === "skills" || command === "skill") {
        if (value) {
            const skill = findSkill(value);
            if (!skill) {
                printWarn(`Skill '${value}' not found.`);
                return false;
            }
            printHeader(`skill: ${skill.name}`);
            console.log(skill.body);
            return false;
        }
        if (!loadedSkills.length) {
            printDim("No skills loaded. Add .md files to ~/.neura/skills/ or .neura/skills/.");
            return false;
        }
        printHeader("skills");
        for (const s of loadedSkills)
            console.log(`  ${c.bold}${s.name}${c.reset}  ${c.gray}${s.description}${c.reset}`);
        return false;
    }
    printWarn(`Unknown command: /${command}. Type /help for a list.`);
    return false;
}
function printInteractiveHelp() {
    printHeader("Commands");
    console.log(`  /help                      this help
  /exit                      quit
  /reconfigure               re-run the setup wizard (change provider/model/key)
  /knowledge <path>          load a file or directory into the conversation context
  /config [show|path]        show settings
  /config set k v            change a setting
  /doctor                    check connection
  /update                    check for updates
  /models                    list available models
  /model [name]              show or change model
  /provider [name]           show or change provider (anthropic|openai|ollama)
  /host [url]                show or change host
  /key [token]               show or change API key
  /yes on|off                toggle auto-approve
  /shell <cmd>               run a shell command
  /skills [name]             list skills or view one
  /recap                     summarise the conversation so far
  /rewind [n]                revert conversation + files to an earlier point
  /clear                     reset context + screen
  /pwd                       show current workspace

  !<cmd>       run shell directly   e.g. !npm run build
  @<path>      attach image          e.g. what is this @screenshot.png
  @clip        attach clipboard image (vision model required)`);
}
function printCommandSuggestions() {
    printHeader("shortcuts");
    console.log(`  /help            help               /models          model list
  /reconfigure     re-run setup       /knowledge <p>   load context
  /doctor          connection check   /config show     settings
  /model [name]    change model       /provider        change provider
  /key [token]     change API key     /yes on|off      auto-approve
  /update          check updates      /skills          skill list
  /clear           reset context      /recap           conversation summary
  /rewind [n]      restore checkpoint /shell <cmd>     run shell
  /exit            quit

  !<cmd>         run shell directly  @<path>  attach image  @clip  clipboard image`);
}
// ── Setup wizard ──────────────────────────────────────────────────────────────
async function fetchModelList(options) {
    try {
        if (options.provider === "anthropic") {
            const host = (options.host ?? providerDefaults.anthropic.host).replace(/\/$/, "");
            const res = await fetch(`${host}/v1/models`, {
                headers: { "x-api-key": options.apiKey ?? "", "anthropic-version": "2023-06-01" },
                signal: AbortSignal.timeout(10_000)
            });
            if (!res.ok)
                return [];
            const data = await res.json();
            return (data.data ?? []).map(m => m.id).sort();
        }
        if (options.provider === "openai") {
            const host = (options.host ?? providerDefaults.openai.host).replace(/\/$/, "");
            const res = await fetch(`${host}/v1/models`, {
                headers: { "authorization": `Bearer ${options.apiKey ?? ""}` },
                signal: AbortSignal.timeout(10_000)
            });
            if (!res.ok)
                return [];
            const data = await res.json();
            return (data.data ?? []).map(m => m.id).filter(id => /gpt|o1|o3|codex/i.test(id)).sort();
        }
        // Ollama
        const url = buildApiUrl(options.host ?? providerDefaults.ollama.host, "/api/tags");
        const res = await fetch(url, { headers: ollamaAuthHeaders(options), signal: AbortSignal.timeout(10_000) });
        if (!res.ok)
            return [];
        return extractModelNames(await res.json());
    }
    catch {
        return [];
    }
}
async function setup() {
    const current = await loadConfig();
    const prompt = await createPrompt();
    try {
        printHeader("NeURA Setup");
        // ── Step 1: Provider ──
        console.log(`\n  ${c.bold}Select provider:${c.reset}`);
        console.log(`  ${c.cyan}1.${c.reset} Anthropic  ${c.gray}(Claude — claude.ai API)${c.reset}`);
        console.log(`  ${c.cyan}2.${c.reset} OpenAI     ${c.gray}(ChatGPT / Codex)${c.reset}`);
        console.log(`  ${c.cyan}3.${c.reset} Local      ${c.gray}(Ollama — runs on your machine)${c.reset}`);
        const providerNum = current.provider === "openai" ? "2" : current.provider === "ollama" ? "3" : "1";
        const providerIn = await ask(prompt, "Enter number", providerNum);
        const providerByNum = { "1": "anthropic", "2": "openai", "3": "ollama" };
        const provider = providerByNum[providerIn] ?? (["anthropic", "openai", "ollama"].includes(providerIn) ? providerIn : "anthropic");
        // ── Step 2: Credentials ──
        let host;
        let apiKey;
        if (provider === "ollama") {
            console.log(`\n  ${c.bold}Local Ollama connection:${c.reset}`);
            const hostIn = await ask(prompt, "Host IP or URL", current.host ?? providerDefaults.ollama.host);
            const normalised = /^https?:\/\//i.test(hostIn) ? hostIn : `http://${hostIn}`;
            host = normalised === providerDefaults.ollama.host ? undefined : normalised;
            const keyIn = await askSecret(prompt, "API key (optional, press Enter to skip)", current.apiKey ?? "");
            apiKey = keyIn || undefined;
        }
        else {
            const label = provider === "anthropic" ? "Anthropic" : "OpenAI";
            console.log(`\n  ${c.bold}${label} credentials:${c.reset}`);
            const keyIn = await askSecret(prompt, "API key", current.apiKey ?? "");
            apiKey = keyIn || undefined;
        }
        // ── Step 3: Model ──
        const tempOptions = { ...current, provider, host, apiKey, model: providerDefaults[provider].model, yes: false, prompt: "" };
        console.log(`\n  Fetching available models…`);
        const models = await fetchModelList(tempOptions);
        let model = providerDefaults[provider].model;
        if (models.length > 0) {
            console.log(`\n  ${c.bold}Select model:${c.reset}`);
            models.forEach((m, i) => console.log(`  ${c.cyan}${i + 1}.${c.reset} ${m}`));
            const defIdx = String(Math.max(1, models.indexOf(model) + 1));
            const choice = await ask(prompt, "Enter number", defIdx);
            const idx = Number(choice) - 1;
            model = (Number.isInteger(idx) && idx >= 0 && idx < models.length) ? models[idx] : models[0];
        }
        else {
            printWarn("Could not fetch model list — enter a model name manually.");
            model = await ask(prompt, "Model name", current.model || providerDefaults[provider].model);
        }
        // ── Step 4: Optional web search ──
        console.log(`\n  ${c.gray}Optional: a Brave Search API key enables the web_search tool.${c.reset}`);
        const searchKey = await askSecret(prompt, "Brave Search API key (Enter to skip)", current.searchApiKey ?? "");
        // ── Step 5: Max steps ──
        const maxStepsText = await ask(prompt, "Max agent steps", String(current.maxSteps));
        const maxSteps = Number(maxStepsText) || current.maxSteps;
        await saveConfig({ ...current, provider, model, host, apiKey, searchApiKey: searchKey || undefined, maxSteps });
        console.log("");
        printOk(`Configuration saved → ${configPath}`);
        printOk(`Provider: ${provider}  ·  Model: ${model}`);
    }
    finally {
        prompt.close();
    }
}
async function createPrompt() {
    if (input.isTTY) {
        const rl = createInterface({ input, output });
        return { question: q => rl.question(q), close: () => rl.close() };
    }
    const answers = (await readStdin()).split(/\r?\n/);
    let idx = 0;
    return { question: async (q) => { output.write(q); return answers[idx++] ?? ""; }, close: () => undefined };
}
async function ask(prompt, label, fallback) {
    const a = await prompt.question(`${label} [${fallback}]: `).catch(() => fallback);
    return a.trim() || fallback;
}
async function askSecret(prompt, label, fallback) {
    const shown = fallback ? "set" : "none";
    const a = await prompt.question(`${label} [${shown}]: `).catch(() => fallback);
    return a.trim() || fallback;
}
// ── Config & CLI commands ─────────────────────────────────────────────────────
async function configCommand(parsed) {
    const sub = parsed.values[0] ?? "show";
    if (sub === "show") {
        const cfg = await loadConfig();
        printHeader("Settings");
        console.log(JSON.stringify(redactConfig(cfg), null, 2));
        console.log(`${c.gray}Path: ${configPath}${c.reset}`);
        return;
    }
    if (sub === "set") {
        const key = parsed.values[1], value = parsed.values.slice(2).join(" ");
        if (!key || !value)
            throw new Error("Usage: neura config set <key> <value>");
        const cfg = await loadConfig();
        if (key === "provider")
            cfg.provider = value;
        else if (key === "model")
            cfg.model = value;
        else if (key === "host")
            cfg.host = value;
        else if (key === "apiKey")
            cfg.apiKey = value;
        else if (key === "searchApiKey")
            cfg.searchApiKey = value;
        else if (key === "maxSteps")
            cfg.maxSteps = Number(value);
        else if (key === "shellTimeout")
            cfg.shellTimeout = Number(value);
        else if (key === "releaseBranch")
            cfg.releaseBranch = value;
        else if (key === "repoUrl")
            cfg.repoUrl = value;
        else
            throw new Error(`Unknown key: ${key}`);
        await saveConfig(cfg);
        printOk(`${key} updated.`);
        return;
    }
    if (sub === "path") {
        console.log(configPath);
        return;
    }
    throw new Error(`Unknown config command: ${sub}`);
}
async function modelsCommand(options) {
    if (options.provider === "anthropic") {
        const response = await fetch(`${(options.host ?? providerDefaults.anthropic.host).replace(/\/$/, "")}/v1/models`, {
            headers: { "x-api-key": options.apiKey ?? "", "anthropic-version": "2023-06-01" }
        });
        if (!response.ok)
            throw new Error(`Failed to fetch models: ${response.status}`);
        const data = await response.json();
        const names = (data.data ?? []).map(m => m.id).sort();
        printHeader("Models");
        for (const n of names)
            console.log(`${n === options.model ? "*" : "-"} ${n}`);
        return;
    }
    if (options.provider === "openai") {
        const host = (options.host ?? providerDefaults.openai.host).replace(/\/$/, "");
        const response = await fetch(`${host}/v1/models`, { headers: { "authorization": `Bearer ${options.apiKey ?? ""}` } });
        if (!response.ok)
            throw new Error(`Failed to fetch models: ${response.status}`);
        const data = await response.json();
        const names = (data.data ?? []).map(m => m.id).filter(id => id.includes("gpt") || id.includes("o1") || id.includes("o3")).sort();
        printHeader("Models");
        for (const n of names)
            console.log(`${n === options.model ? "*" : "-"} ${n}`);
        return;
    }
    // Ollama
    const urls = [buildApiUrl(options.host ?? providerDefaults.ollama.host, "/api/tags")];
    for (const url of urls) {
        const response = await fetch(url, { headers: ollamaAuthHeaders(options) });
        if (!response.ok)
            continue;
        const data = await response.json();
        const names = extractModelNames(data);
        if (!names.length) {
            printWarn("Got a response but found no model names.");
            return;
        }
        printHeader("Models");
        for (const n of names)
            console.log(`${n === options.model ? "*" : "-"} ${n}`);
        return;
    }
    throw new Error("Could not fetch model list. Check your host and API key.");
}
function extractModelNames(data) {
    const names = new Set();
    const collect = (v) => {
        if (!v || typeof v !== "object")
            return;
        if (Array.isArray(v)) {
            for (const item of v)
                collect(item);
            return;
        }
        const r = v;
        const n = r.name ?? r.model ?? r.id;
        if (typeof n === "string" && n.trim())
            names.add(n);
        for (const key of ["models", "data"])
            if (Array.isArray(r[key]))
                collect(r[key]);
    };
    collect(data);
    return [...names].sort((a, b) => a.localeCompare(b));
}
async function doctorCommand(options) {
    printHeader("Diagnostics");
    console.log(`Config   ${configPath}`);
    console.log(`Provider ${options.provider}`);
    console.log(`Model    ${options.model}`);
    console.log(`Host     ${options.host ?? "(default)"}`);
    console.log(`API key  ${options.apiKey ? "set" : "not set"}`);
    console.log(`Search   ${options.searchApiKey ? "set (Brave)" : "not set"}`);
    try {
        let testUrl;
        const headers = {};
        if (options.provider === "anthropic") {
            testUrl = `${(options.host ?? providerDefaults.anthropic.host).replace(/\/$/, "")}/v1/models`;
            headers["x-api-key"] = options.apiKey ?? "";
            headers["anthropic-version"] = "2023-06-01";
        }
        else if (options.provider === "openai") {
            testUrl = `${(options.host ?? providerDefaults.openai.host).replace(/\/$/, "")}/v1/models`;
            headers["authorization"] = `Bearer ${options.apiKey ?? ""}`;
        }
        else {
            testUrl = buildApiUrl(options.host ?? providerDefaults.ollama.host, "/api/version").toString();
            if (options.apiKey)
                headers["authorization"] = `Bearer ${options.apiKey}`;
        }
        const res = await fetch(testUrl, { headers });
        console.log(`Status   ${res.status} ${res.statusText}`);
    }
    catch (e) {
        console.log(`Status   connection failed — ${toMessage(e)}`);
    }
}
// ── Main entry & arg parsing ──────────────────────────────────────────────────
async function main() {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed.command === "help" || parsed.flags.help || parsed.flags.h) {
        printUsage();
        return;
    }
    if (parsed.command === "setup" || shouldRunFirstSetup(parsed)) {
        await setup();
        if (parsed.command === "setup")
            return;
    }
    if (parsed.command === "config") {
        await configCommand(parsed);
        return;
    }
    if (parsed.command === "models") {
        await modelsCommand(await loadOptions(parsed));
        return;
    }
    if (parsed.command === "doctor") {
        await doctorCommand(await loadOptions(parsed));
        return;
    }
    if (parsed.command === "update") {
        await updateCommand(await loadOptions(parsed));
        return;
    }
    const options = await loadOptions(parsed);
    loadedSkills = await loadSkills().catch(() => []);
    memoryContext = await loadMemoryContext().catch(() => "");
    if (!options.prompt) {
        await startInteractive(options);
        return;
    }
    await runAgent(options);
}
function shouldRunFirstSetup(parsed) {
    const exempt = new Set(["help", "config", "update"]);
    return !existsSync(configPath) && !exempt.has(parsed.command);
}
function parseArgs(args) {
    const flags = {};
    const values = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "--provider")
            flags.provider = requireValue(args, ++i, "--provider");
        else if (arg === "--host")
            flags.host = requireValue(args, ++i, "--host");
        else if (arg === "--api-key")
            flags.apiKey = requireValue(args, ++i, "--api-key");
        else if (arg === "--model" || arg === "-m")
            flags.model = requireValue(args, ++i, arg);
        else if (arg === "--max-steps")
            flags.maxSteps = requireValue(args, ++i, "--max-steps");
        else if (arg === "--yes" || arg === "-y")
            flags.yes = true;
        else if (arg === "--help" || arg === "-h")
            flags.help = true;
        else
            values.push(arg);
    }
    const known = new Set(["run", "setup", "config", "models", "doctor", "update", "help"]);
    const command = known.has(values[0] ?? "") ? values.shift() : "run";
    return { command, flags, values };
}
async function loadOptions(parsed) {
    const cfg = await loadConfig();
    return {
        ...cfg,
        provider: stringFlag(parsed.flags.provider) ?? process.env.NEURA_PROVIDER ?? cfg.provider,
        host: stringFlag(parsed.flags.host) ?? process.env.NEURA_HOST ?? cfg.host,
        apiKey: stringFlag(parsed.flags.apiKey) ?? process.env.NEURA_API_KEY ?? cfg.apiKey,
        model: stringFlag(parsed.flags.model) ?? process.env.NEURA_MODEL ?? cfg.model,
        maxSteps: numberFlag(parsed.flags.maxSteps) ?? cfg.maxSteps,
        yes: parsed.flags.yes === true,
        prompt: parsed.values.join(" ").trim()
    };
}
async function loadConfig() {
    const fallback = {
        provider: "anthropic",
        model: providerDefaults.anthropic.model,
        maxSteps: 12,
        shellTimeout: 600_000,
        releaseBranch: "release",
        repoUrl: ""
    };
    if (!existsSync(configPath))
        return fallback;
    const raw = (await readFile(configPath, "utf8")).replace(/^﻿/, "");
    const parsed = JSON.parse(raw);
    return {
        provider: parsed.provider || fallback.provider,
        model: parsed.model || fallback.model,
        host: parsed.host,
        apiKey: parsed.apiKey,
        searchApiKey: parsed.searchApiKey,
        maxSteps: parsed.maxSteps || fallback.maxSteps,
        shellTimeout: parsed.shellTimeout || fallback.shellTimeout,
        releaseBranch: parsed.releaseBranch || fallback.releaseBranch,
        repoUrl: parsed.repoUrl || fallback.repoUrl
    };
}
async function saveConfig(cfg) {
    await mkdir(configDir, { recursive: true });
    await writeFile(configPath, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
}
function redactConfig(cfg) {
    return { ...cfg, apiKey: cfg.apiKey ? "********" : undefined, searchApiKey: cfg.searchApiKey ? "********" : undefined };
}
function stringFlag(v) { return typeof v === "string" && v.trim() ? v : undefined; }
function numberFlag(v) { if (typeof v !== "string")
    return undefined; const n = Number(v); return Number.isFinite(n) ? n : undefined; }
function requireValue(args, i, flag) { const v = args[i]; if (!v)
    throw new Error(`${flag} requires a value.`); return v; }
// ── File tools ────────────────────────────────────────────────────────────────
function resolveWorkspacePath(rel) {
    const full = path.resolve(cwd, rel);
    const relative = path.relative(cwd, full);
    if (relative.startsWith("..") || path.isAbsolute(relative))
        throw new Error(`Path is outside the workspace: ${rel}`);
    return full;
}
async function listFiles(rel) {
    const root = resolveWorkspacePath(rel);
    const files = [];
    await walk(root, files, 200);
    return files.length ? files.join("\n") : "(no files)";
}
async function walk(dir, files, limit) {
    if (files.length >= limit)
        return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
        if (files.length >= limit)
            return;
        const full = path.join(dir, e.name);
        const rel = path.relative(cwd, full);
        if (e.isDirectory()) {
            if (!ignoredDirs.has(e.name))
                await walk(full, files, limit);
        }
        else if (e.isFile())
            files.push(rel);
    }
}
async function findFilesByName(name) {
    const target = name.toLowerCase();
    const files = [];
    await walk(cwd, files, 2000).catch(() => undefined);
    return files.filter(f => path.basename(f).toLowerCase() === target).slice(0, 10);
}
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
function isImagePath(p) { return IMAGE_EXTS.has(path.extname(p).toLowerCase()); }
async function readImageBase64(fullPath) {
    const buf = await readFile(fullPath);
    return buf.toString("base64");
}
async function readWorkspaceFile(rel) {
    const full = resolveWorkspacePath(rel);
    try {
        const info = await stat(full);
        if (!info.isFile())
            throw new Error(`${rel} is not a file.`);
        return await readFile(full, "utf8");
    }
    catch (e) {
        if (e.code !== "ENOENT")
            throw e;
        const candidates = await findFilesByName(path.basename(rel));
        if (candidates.length === 1) {
            const content = await readFile(resolveWorkspacePath(candidates[0]), "utf8");
            return `(Path '${rel}' not found; read '${candidates[0]}' instead. Use this path going forward.)\n\n${content}`;
        }
        if (candidates.length > 1)
            throw new Error(`'${rel}' not found. Candidates:\n${candidates.join("\n")}\nRetry with the correct path.`);
        throw new Error(`'${rel}' not found. Use search or list_files to locate it, then retry.`);
    }
}
async function searchFiles(query, rel) {
    const root = resolveWorkspacePath(rel);
    const files = [];
    await walk(root, files, 500);
    const matches = [];
    for (const file of files) {
        if (matches.length >= 100)
            break;
        const content = await readFile(resolveWorkspacePath(file), "utf8").catch(() => "");
        content.split(/\r?\n/).forEach((line, idx) => {
            if (matches.length < 100 && line.includes(query))
                matches.push(`${file}:${idx + 1}: ${line}`);
        });
    }
    return matches.length ? matches.join("\n") : "(no matches)";
}
async function editFile(rel, find, replace, options) {
    const full = resolveWorkspacePath(rel);
    const current = await readFile(full, "utf8");
    if (!current.includes(find))
        throw new Error(`Text to replace not found in ${rel}.`);
    const next = current.replace(find, replace);
    await confirm(`Modify ${rel}?`, options);
    recordFileBackup(full);
    await writeFile(full, next, "utf8");
    return `Modified ${rel}.`;
}
async function writeWorkspaceFile(rel, content, options) {
    const full = resolveWorkspacePath(rel);
    const exists = existsSync(full);
    await confirm(`${exists ? "Overwrite" : "Create"} ${rel}?`, options);
    recordFileBackup(full);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, "utf8");
    return `${exists ? "Saved" : "Created"} ${rel}.`;
}
async function loadKnowledgeContent(knPath) {
    const full = path.isAbsolute(knPath) ? knPath : path.resolve(cwd, knPath);
    const info = await stat(full);
    if (info.isFile()) {
        return await readFile(full, "utf8");
    }
    if (info.isDirectory()) {
        const collected = [];
        const collect = async (dir, depth) => {
            if (depth > 4 || collected.length >= 40)
                return;
            const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
            for (const e of entries) {
                if (collected.length >= 40)
                    return;
                const fp = path.join(dir, e.name);
                if (e.isDirectory() && !ignoredDirs.has(e.name)) {
                    await collect(fp, depth + 1);
                }
                else if (e.isFile()) {
                    collected.push(fp);
                }
            }
        };
        await collect(full, 0);
        const parts = [];
        for (const fp of collected) {
            const rel = path.relative(cwd, fp);
            const content = await readFile(fp, "utf8").catch(() => null);
            if (content !== null)
                parts.push(`=== ${rel} ===\n${content}`);
        }
        return parts.join("\n\n") || "(empty directory)";
    }
    throw new Error(`Not a file or directory: ${knPath}`);
}
// ── Shell tool ────────────────────────────────────────────────────────────────
async function runShell(command, options, signal) {
    await confirm(`Run shell command: ${command}`, options);
    return runShellDirect(command, signal, options.shellTimeout);
}
let oemLabel;
let oemResolved = false;
async function detectOemLabel() {
    if (oemResolved)
        return oemLabel ?? "utf-8";
    oemResolved = true;
    if (process.platform !== "win32") {
        oemLabel = "utf-8";
        return oemLabel;
    }
    try {
        const { stdout } = await execAsync("chcp", { windowsHide: true });
        const cp = Number((String(stdout).match(/(\d{3,5})/) ?? [])[1]);
        const map = { 949: "euc-kr", 936: "gbk", 950: "big5", 932: "shift_jis", 65001: "utf-8" };
        oemLabel = map[cp] ?? "windows-1252";
    }
    catch {
        oemLabel = "utf-8";
    }
    return oemLabel ?? "utf-8";
}
function decodeShellBytes(data, label) {
    if (data == null)
        return "";
    if (typeof data === "string")
        return data;
    if (process.platform !== "win32" || label === "utf-8")
        return data.toString("utf8");
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(data);
    }
    catch {
        try {
            return new TextDecoder(label).decode(data);
        }
        catch {
            return data.toString("utf8");
        }
    }
}
async function runShellDirect(command, signal, timeout = 600_000) {
    const label = await detectOemLabel();
    try {
        const { stdout, stderr } = await new Promise((resolve, reject) => {
            const child = exec(command, { cwd, timeout, signal, windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: "buffer" }, (error, out, err) => {
                if (error) {
                    error.stdout = out;
                    error.stderr = err;
                    reject(error);
                }
                else
                    resolve({ stdout: out, stderr: err });
            });
            child.stdin?.end();
        });
        const out = decodeShellBytes(stdout, label).trim();
        const err = decodeShellBytes(stderr, label).trim();
        return [out, err].filter(Boolean).join("\n") || "(no output)";
    }
    catch (e) {
        const err = e;
        const out = [decodeShellBytes(err.stdout, label).trim(), decodeShellBytes(err.stderr, label).trim()].filter(Boolean).join("\n");
        if (err.killed)
            return `${out}\n(timed out after ${Math.round(timeout / 1000)}s)`.trim();
        if (out)
            return out;
        throw e;
    }
}
// ── Web search ────────────────────────────────────────────────────────────────
async function webSearch(query, options) {
    if (!options.searchApiKey) {
        return ("Web search is not configured.\n" +
            "Get a free Brave Search API key at https://api.search.brave.com/ then run:\n" +
            "  neura config set searchApiKey <your-key>");
    }
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", "5");
    const response = await fetch(url, {
        headers: { "Accept": "application/json", "X-Subscription-Token": options.searchApiKey }
    });
    if (!response.ok)
        return `Web search failed: ${response.status} ${response.statusText}`;
    const data = await response.json();
    const results = data.web?.results ?? [];
    if (!results.length)
        return "No results found.";
    return results.slice(0, 5).map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.description ?? ""}`).join("\n\n");
}
// ── Run tool dispatch ─────────────────────────────────────────────────────────
const knownTools = new Set(["list_files", "read_file", "search", "edit_file", "write_file", "shell", "web_search", "use_skill"]);
async function runTool(tool, args, options, signal, attachments) {
    try {
        const pathArg = pickString(args, ["path", "file", "filename", "filepath", "file_path"]);
        if (tool === "list_files")
            return await listFiles(pathArg ?? ".");
        if (tool === "read_file") {
            const p = requireArg(pathArg, "path", `read_file: {"path":"..."}`);
            if (isImagePath(p)) {
                const full = resolveWorkspacePath(p);
                if (!existsSync(full))
                    throw new Error(`Image not found at '${p}'. Use list_files to locate it.`);
                attachments?.push(await readImageBase64(full));
                return `Image '${p}' attached. Describe or analyse it as requested.`;
            }
            return await readWorkspaceFile(p);
        }
        if (tool === "search") {
            const q = pickString(args, ["query", "text", "q", "pattern"]);
            return await searchFiles(requireArg(q, "query", `search: {"query":"..."}`), pathArg ?? ".");
        }
        if (tool === "edit_file") {
            const p = requireArg(pathArg, "path", `edit_file: {"path":...,"find":...,"replace":...}`);
            const find = pickString(args, ["find", "search", "old"]);
            const content = pickString(args, ["content", "text", "body", "data"]);
            if (!find && content !== undefined)
                return await writeWorkspaceFile(p, content, options);
            if (!find)
                throw new Error(`edit_file requires 'find' and 'replace'. To rewrite the whole file use write_file.`);
            return await editFile(p, find, pickString(args, ["replace", "replacement", "new"]) ?? "", options);
        }
        if (tool === "write_file") {
            return await writeWorkspaceFile(requireArg(pathArg, "path", `write_file: {"path":"...","content":"..."}`), requireArg(pickString(args, ["content", "text", "body", "data"]), "content", `write_file requires 'content'.`), options);
        }
        if (tool === "shell") {
            const cmd = pickString(args, ["command", "cmd", "shell"]);
            return await runShell(requireArg(cmd, "command", `shell: {"command":"..."}`), options, signal);
        }
        if (tool === "web_search") {
            const q = pickString(args, ["query", "q", "search"]);
            return await webSearch(requireArg(q, "query", `web_search: {"query":"..."}`), options);
        }
        if (tool === "use_skill") {
            const name = pickString(args, ["name", "skill"]);
            return useSkill(requireArg(name, "name", `use_skill: {"name":"..."}`));
        }
        return `Unknown tool: ${tool}`;
    }
    catch (e) {
        return `Error: ${toMessage(e)}`;
    }
}
function pickString(args, keys) {
    for (const k of keys) {
        const v = args[k];
        if (typeof v === "string" && v.trim())
            return v;
    }
    return undefined;
}
function requireArg(v, name, usage) {
    if (v === undefined)
        throw new Error(`Missing '${name}'. ${usage}`);
    return v;
}
// ── Skills ────────────────────────────────────────────────────────────────────
async function loadSkills() {
    const skills = new Map();
    for (const dir of [globalSkillsDir, workspaceSkillsDir]) {
        if (!existsSync(dir))
            continue;
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
            let filePath;
            if (e.isFile() && e.name.toLowerCase().endsWith(".md"))
                filePath = path.join(dir, e.name);
            else if (e.isDirectory()) {
                const f = path.join(dir, e.name, "SKILL.md");
                if (existsSync(f))
                    filePath = f;
            }
            if (!filePath)
                continue;
            const raw = await readFile(filePath, "utf8").catch(() => "");
            if (!raw)
                continue;
            const skill = parseSkill(raw, e.name.replace(/\.md$/i, ""), filePath);
            skills.set(skill.name, skill);
        }
    }
    return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function parseSkill(raw, fallbackName, source) {
    const text = raw.replace(/^﻿/, "");
    let name = fallbackName, description = "", body = text;
    const fm = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
    if (fm) {
        body = fm[2].trim();
        for (const line of fm[1].split(/\r?\n/)) {
            const m = line.match(/^(\w+)\s*:\s*(.+)$/);
            if (!m)
                continue;
            const key = m[1].toLowerCase(), val = m[2].trim().replace(/^["']|["']$/g, "");
            if (key === "name")
                name = val;
            else if (key === "description")
                description = val;
        }
    }
    return { name, description, body, source };
}
function findSkill(name) {
    const t = name.trim().toLowerCase();
    return loadedSkills.find(s => s.name.toLowerCase() === t) ?? loadedSkills.find(s => s.name.toLowerCase().includes(t));
}
function useSkill(name) {
    const skill = findSkill(name);
    if (!skill) {
        const avail = loadedSkills.map(s => s.name).join(", ") || "(none)";
        return `Skill '${name}' not found. Available: ${avail}`;
    }
    return `Skill '${skill.name}':\n\n${skill.body}`;
}
function skillsSection() {
    if (!loadedSkills.length)
        return "";
    const list = loadedSkills.map(s => `- ${s.name}: ${s.description || "(no description)"}`).join("\n");
    return `\n\nAvailable skills (call use_skill with the name to load full instructions before performing the task):\n${list}`;
}
// ── Memory ────────────────────────────────────────────────────────────────────
async function loadMemoryContext() {
    const parts = [];
    if (existsSync(globalMemoryPath)) {
        const content = await readFile(globalMemoryPath, "utf8").catch(() => "");
        if (content.trim())
            parts.push(`## User Memory (~/.neura/memory.md)\n\n${content.trim()}`);
    }
    if (existsSync(workspaceMemoryPath)) {
        const content = await readFile(workspaceMemoryPath, "utf8").catch(() => "");
        if (content.trim())
            parts.push(`## Project Context (NEURA.md)\n\n${content.trim()}`);
    }
    return parts.length ? parts.join("\n\n") : "";
}
// ── System prompt ─────────────────────────────────────────────────────────────
function systemPrompt() {
    const memory = memoryContext ? `\n\n## Context\n\n${memoryContext}` : "";
    return `You are NeURA, an AI coding assistant running inside a local workspace.

Use the provided tools to complete the user's request. If native tool calling is available, use it. Otherwise respond with a single JSON object — no markdown, no prose:
- To call a tool: {"action":"<tool_name>","args":{...}}
- When done: {"action":"final","message":"brief result"}

Available tools: list_files, read_file, search, edit_file, write_file, shell, web_search, use_skill

Rules:
- Read files before editing.
- Use edit_file for small exact find/replace. For large rewrites, use write_file with the full new content.
- Do not access paths outside the workspace.
- When a tool fails, diagnose and recover on your own — search or list files to find the correct path, then retry. Ask the user only after exhausting recovery steps.
- NEVER claim to have created, saved, or executed anything unless a tool result in this conversation confirms it.
- If you need to write a file, call write_file first. Only report success after the tool result confirms it.
- If a skill matches the task, call use_skill first, then follow its instructions.
- To inspect an image file, call read_file — it will be attached for you to view. (Requires a vision-capable model.)
- web_search: use it for current information, documentation, or anything not in the workspace.

Reply in the user's language. Be concise.${memory}${skillsSection()}`;
}
function createConversation() {
    return [{ role: "system", content: systemPrompt() }];
}
// ── Rewind / Checkpoints ──────────────────────────────────────────────────────
function recordFileBackup(fullPath) {
    if (!activeCheckpoint)
        return;
    if (activeCheckpoint.backups.has(fullPath))
        return;
    try {
        activeCheckpoint.backups.set(fullPath, existsSync(fullPath) ? readFileSync(fullPath, "utf8") : null);
    }
    catch {
        activeCheckpoint.backups.set(fullPath, null);
    }
}
async function restoreCheckpoint(checkpoints, index) {
    let restored = 0, removed = 0;
    for (let ci = checkpoints.length - 1; ci >= index; ci--) {
        for (const [fullPath, original] of checkpoints[ci].backups) {
            if (original === null) {
                await rm(fullPath, { force: true }).catch(() => undefined);
                removed++;
            }
            else {
                await mkdir(path.dirname(fullPath), { recursive: true }).catch(() => undefined);
                await writeFile(fullPath, original, "utf8").catch(() => undefined);
                restored++;
            }
        }
    }
    const target = checkpoints[index];
    const messages = cloneMessages(target.messages);
    checkpoints.length = index;
    if (restored || removed)
        printDim(`File restore: ${restored} restored, ${removed} removed`);
    return messages;
}
function cloneMessages(messages) {
    return messages.map(m => ({ role: m.role, content: m.content, ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}), ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}), ...(m.images ? { images: [...m.images] } : {}) }));
}
// ── Recap ─────────────────────────────────────────────────────────────────────
async function recapConversation(messages, options, signal) {
    const convo = messages.filter(m => m.role !== "system");
    if (!convo.length) {
        printDim("Nothing to recap yet.");
        return;
    }
    const transcript = convo.map(m => `${m.role === "user" ? "User" : m.role === "assistant" ? "Assistant" : "Tool"}: ${m.content}${m.images?.length ? ` [${m.images.length} image(s)]` : ""}`).join("\n\n");
    const recapMessages = [
        { role: "system", content: "Write a concise recap of the conversation for a user who stepped away. Be brief and factual. Reply in the user's language." },
        { role: "user", content: `Summarise the conversation below under three headings (omit empty ones):\n## Done\n## Current state\n## Next steps\n\nConversation:\n\n${clampForContext(transcript, 12000)}` }
    ];
    const thinking = startActivity("Recap", "Generating summary…");
    try {
        const response = await chat(options, recapMessages, signal);
        thinking.stop();
        printHeader("recap");
        printAssistant(response.content);
        console.log("");
    }
    finally {
        thinking.stop();
    }
}
// ── Update system ─────────────────────────────────────────────────────────────
const updateStatePath = path.join(configDir, "update-state.json");
function npmBin() { return process.platform === "win32" ? "npm.cmd" : "npm"; }
function shortSha(sha) { return sha ? sha.slice(0, 7) : "?"; }
async function remoteReleaseSha(repoUrl, branch) {
    if (!repoUrl)
        return undefined;
    try {
        const { stdout } = await execAsync(`git ls-remote "${repoUrl}" "refs/heads/${branch}"`, { timeout: 20_000, windowsHide: true });
        const sha = stdout.trim().split(/\s+/)[0];
        return sha && /^[0-9a-f]{7,40}$/i.test(sha) ? sha : undefined;
    }
    catch {
        return undefined;
    }
}
async function readUpdateState() {
    try {
        return JSON.parse(await readFile(updateStatePath, "utf8"));
    }
    catch {
        return undefined;
    }
}
async function writeUpdateState(state) {
    await mkdir(configDir, { recursive: true });
    await writeFile(updateStatePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}
async function maybeNotifyUpdate(options) {
    const state = await readUpdateState();
    if (state?.installedSha && state.remoteSha && state.installedSha !== state.remoteSha) {
        console.log(`${c.yellow}↑${c.reset} New release available ${c.gray}(${shortSha(state.installedSha)} → ${shortSha(state.remoteSha)}) — run 'neura update'${c.reset}`);
    }
    const fresh = state ? Date.now() - Date.parse(state.checkedAt) < 24 * 60 * 60 * 1000 : false;
    if (fresh || !options.repoUrl)
        return;
    void (async () => {
        const remoteSha = await remoteReleaseSha(options.repoUrl, options.releaseBranch);
        if (!remoteSha)
            return;
        const prev = await readUpdateState();
        await writeUpdateState({ checkedAt: new Date().toISOString(), installedSha: prev?.installedSha ?? remoteSha, remoteSha }).catch(() => undefined);
    })();
}
async function updateCommand(options) {
    if (!options.repoUrl) {
        printWarn("No repoUrl configured. Set it with: neura config set repoUrl <git-url>");
        return;
    }
    const branch = options.releaseBranch || "release";
    printHeader("Checking for updates");
    const remoteSha = await remoteReleaseSha(options.repoUrl, branch);
    if (!remoteSha) {
        printWarn(`Could not reach remote '${branch}' branch.`);
        return;
    }
    const state = await readUpdateState();
    const installedSha = state?.installedSha;
    console.log(`Installed  ${shortSha(installedSha)}`);
    console.log(`Remote     ${shortSha(remoteSha)} (${branch})`);
    if (installedSha && installedSha === remoteSha) {
        await writeUpdateState({ checkedAt: new Date().toISOString(), installedSha, remoteSha }).catch(() => undefined);
        printOk("Already up to date.");
        return;
    }
    printWarn("New release available.");
    try {
        await withInteractiveKeys(async () => {
            await confirm(`Download and install the latest '${branch}'?`, options);
            await applyUpdate(options.repoUrl, branch, remoteSha);
        });
    }
    catch (e) {
        printDim(toMessage(e));
    }
}
async function applyUpdate(repoUrl, branch, remoteSha) {
    const tmp = path.join(os.tmpdir(), `neura-update-${Date.now()}`);
    try {
        await execText(`git clone --quiet --depth 1 --branch "${branch}" "${repoUrl}" "${tmp}"`, undefined, 120_000);
        await execText(`${npmBin()} pack`, tmp, 120_000);
        const tgz = (await readdir(tmp)).find(f => f.endsWith(".tgz"));
        if (!tgz)
            throw new Error("No .tgz found after packing.");
        const out = await execText(`${npmBin()} install -g "${path.join(tmp, tgz)}"`, undefined, 300_000);
        if (out && out !== "(no output)")
            printHook(out);
        await writeUpdateState({ checkedAt: new Date().toISOString(), installedSha: remoteSha, remoteSha }).catch(() => undefined);
        printOk("Update complete. Restart the terminal to use the new version.");
    }
    catch (e) {
        printWarn(`Update failed: ${toMessage(e)}`);
    }
    finally {
        await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
}
async function withInteractiveKeys(fn) {
    if (!input.isTTY || input.isRaw)
        return fn();
    emitKeypressEvents(input);
    input.setRawMode(true);
    try {
        return await fn();
    }
    finally {
        input.setRawMode(false);
    }
}
async function execText(command, cwdDir, timeout = 600_000) {
    const { stdout, stderr } = await execAsync(command, { cwd: cwdDir, timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    return [stdout.trim(), stderr.trim()].filter(Boolean).join("\n") || "(no output)";
}
// ── Markdown rendering ────────────────────────────────────────────────────────
function renderMarkdownForCli(markdown) {
    const rendered = [];
    const lines = markdown.trimEnd().split(/\r?\n/);
    let inCode = false, codeLang = "";
    for (const rawLine of lines) {
        const fence = rawLine.match(/^```(\S*)?\s*$/);
        if (fence) {
            inCode = !inCode;
            codeLang = inCode ? fence[1] ?? "" : "";
            if (inCode && codeLang)
                rendered.push(`${c.gray}${codeLang}${c.reset}`);
            continue;
        }
        if (inCode) {
            rendered.push(`  ${c.gray}${rawLine}${c.reset}`);
            continue;
        }
        rendered.push(renderMarkdownLine(rawLine));
    }
    return rendered;
}
function renderMarkdownLine(line) {
    if (!line.trim())
        return "";
    if (/^\s*([-*_])\1{2,}\s*$/.test(line))
        return `${c.gray}${"─".repeat(Math.min(48, lineWidth()))}${c.reset}`;
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
        const text = renderInline(heading[2], true);
        return heading[1].length === 1 ? `${c.bold}${c.cyan}# ${text}${c.reset}` : heading[1].length === 2 ? `${c.bold}${c.cyan}${text}${c.reset}` : `${c.bold}${text}${c.reset}`;
    }
    const quote = line.match(/^>\s?(.*)$/);
    if (quote)
        return `${c.gray}│${c.reset} ${c.gray}${renderInline(quote[1])}${c.reset}`;
    const ul = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (ul)
        return `${ul[1]}${c.cyan}•${c.reset} ${renderInline(ul[2])}`;
    const ol = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);
    if (ol)
        return `${ol[1]}${c.cyan}${ol[2]}.${c.reset} ${renderInline(ol[3])}`;
    return renderInline(line);
}
function renderInline(line, skipBold = false) {
    let out = line;
    out = out.replace(/`([^`]+)`/g, `${c.yellow}$1${c.reset}`);
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, `$1 ${c.gray}($2)${c.reset}`);
    if (!skipBold) {
        out = out.replace(/\*\*([^*]+)\*\*/g, `${c.bold}$1${c.reset}`);
        out = out.replace(/__([^_]+)__/g, `${c.bold}$1${c.reset}`);
    }
    out = out.replace(/~~([^~]+)~~/g, `${c.gray}$1${c.reset}`);
    out = out.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, `$1${c.bold}$2${c.reset}`);
    return out;
}
function createMarkdownStreamer() {
    let pending = "", inCode = false, bulletUsed = false;
    const writeLine = (text) => {
        if (!text) {
            output.write("\n");
            return;
        }
        const prefix = bulletUsed ? "  " : `${c.cyan}●${c.reset} `;
        bulletUsed = true;
        output.write(`${prefix}${text}\n`);
    };
    const emit = (raw) => {
        const fence = raw.match(/^```(\S*)?\s*$/);
        if (fence) {
            const was = inCode;
            inCode = !inCode;
            if (!was && fence[1])
                writeLine(`${c.gray}${fence[1]}${c.reset}`);
            return;
        }
        if (inCode) {
            writeLine(`${c.gray}${raw}${c.reset}`);
            return;
        }
        writeLine(renderMarkdownLine(raw));
    };
    return {
        feed(delta) { pending += delta; let nl; while ((nl = pending.indexOf("\n")) >= 0) {
            emit(pending.slice(0, nl));
            pending = pending.slice(nl + 1);
        } },
        flush() { if (pending) {
            emit(pending);
            pending = "";
        } }
    };
}
// ── Spinner & activity ────────────────────────────────────────────────────────
const spinnerWords = ["Simmering", "Sautéing", "Marinating", "Whisking", "Brewing", "Steeping", "Roasting", "Pondering", "Noodling", "Percolating", "Synthesising", "Reasoning"];
const doneWords = ["Distilled", "Synthesised", "Rendered", "Refined", "Crystallised", "Computed", "Resolved", "Calibrated", "Processed", "Analysed", "Compiled", "Derived"];
const robotFrames = [
    [
        "            o",
        "            │",
        "  o╭─────────╮o",
        "   │  ◕   ◕  │",
        "   ╰─────────╯",
        "    _│     │_"
    ],
    [
        "            o",
        "            │",
        "  o╭─────────╮o",
        "   │  ─   ─  │",
        "   ╰─────────╯",
        "    _│     │_"
    ]
];
function startActivity(_label, _message) {
    if (!output.isTTY)
        return { stop: () => undefined };
    const startedAt = Date.now();
    const word = spinnerWords[Math.floor(Math.random() * spinnerWords.length)];
    const lineCount = robotFrames[0].length;
    let frame = 0;
    let stopped = false;
    let drawn = false;
    const render = () => {
        if (spinnerPaused || stopped)
            return;
        const lines = robotFrames[frame % robotFrames.length];
        // Move back to the first line of the previous robot.
        if (drawn && lineCount > 1) {
            output.write(`\x1b[${lineCount - 1}A`);
        }
        for (let i = 0; i < lines.length; i++) {
            output.write(`\r\x1b[2K${c.cyan}${lines[i]}${c.reset}`);
            if (i < lines.length - 1) {
                output.write("\n");
            }
        }
        // Return cursor to the robot's first line.
        if (lineCount > 1) {
            output.write(`\x1b[${lineCount - 1}A\r`);
        }
        drawn = true;
        frame++;
    };
    let timer;
    const schedule = () => {
        if (stopped)
            return;
        timer = setTimeout(() => {
            render();
            schedule();
        }, 220 + Math.floor(Math.random() * 480));
    };
    render();
    schedule();
    return {
        stop() {
            if (stopped)
                return;
            stopped = true;
            if (timer)
                clearTimeout(timer);
            // Move to the bottom of the robot.
            if (drawn && lineCount > 1) {
                output.write(`\x1b[${lineCount - 1}B`);
            }
            // Clear every robot line.
            for (let i = 0; i < lineCount; i++) {
                output.write("\r\x1b[2K");
                if (i < lineCount - 1) {
                    output.write("\x1b[1A");
                }
            }
            output.write("\r");
        }
    };
}
// UI helpers ────────────────────────────────────────────────────────────────
function printWelcome(options) {
    const keyStatus = options.apiKey ? "key set" : "no key";
    const approval = options.yes ? "auto-approve" : "approval required";
    const skillNote = loadedSkills.length ? ` · ${loadedSkills.length} skill(s)` : "";
    const memNote = memoryContext ? ` · memory loaded` : "";
    const robot = robotFrames[0].map(line => `${c.cyan}${line}${c.reset}`);
    const info = [
        "",
        `${c.cyan}[◉_◉]${c.reset} ${c.bold}Welcome to NeURA${c.reset} ${c.gray}v0.1.0${c.reset}`,
        "",
        `${c.gray}/help for commands · /model to switch · /clear to reset${c.reset}`,
        `${c.gray}provider:${c.reset} ${c.bold}${options.provider}${c.reset}  ${c.gray}model:${c.reset} ${c.bold}${options.model}${c.reset}`,
        `${c.gray}host: ${c.reset} ${shorten(options.host ?? providerDefaults[options.provider].host, 50)} ${c.gray}· ${keyStatus} · ${approval}${skillNote}${memNote}${c.reset}`,
        `${c.gray}cwd:  ${c.reset} ${cwd}`
    ];
    console.log("");
    for (const line of robot)
        console.log(line);
    for (const line of info)
        console.log(line);
    output.write("\x1b7");
    let frame = 0;
    let timer;
    const terminalColumns = Math.max(1, output.columns ?? 80);
    const blockLineCount = [...robot, ...info].reduce((count, line) => count + Math.max(1, Math.ceil(displayWidth(line) / terminalColumns)), 0);
    const renderWelcomeFrame = () => {
        if (!output.isTTY)
            return;
        frame = (frame + 1) % robotFrames.length;
        const lines = robotFrames[frame].map(line => `${c.cyan}${line}${c.reset}`);
        output.write("\x1b8");
        output.write(`\x1b[${blockLineCount}A`);
        for (const line of [...lines, ...info]) {
            output.write(`\r\x1b[2K${line}\n`);
        }
        output.write("\x1b8");
    };
    const schedule = () => {
        timer = setTimeout(() => {
            renderWelcomeFrame();
            schedule();
        }, 220 + Math.floor(Math.random() * 480));
    };
    if (output.isTTY)
        schedule();
    return () => {
        if (timer)
            clearTimeout(timer);
    };
}
function printUsage() {
    printHeader("Usage");
    console.log(`  neura
  neura "request"
  neura run "request"
  neura setup
  neura config show
  neura config set <provider|model|host|apiKey|searchApiKey|maxSteps|shellTimeout|repoUrl> <value>
  neura models
  neura doctor
  neura update

Options:
  -m, --model <name>     temporarily change model
  --provider <name>      temporarily change provider
  --host <url>           temporarily change host
  --api-key <token>      temporarily change API key
  --max-steps <n>        max agent steps
  -y, --yes              auto-approve file edits and shell commands
  -h, --help             show this help

Config: ${configPath}
Memory: ${globalMemoryPath} (global) · NEURA.md (project)
Skills: ~/.neura/skills/ (global) · .neura/skills/ (project)`);
}
function promptLabel() { return `${c.cyan}[◉_◉]${c.reset} `; }
function setTerminalTitle(options) {
    if (!output.isTTY)
        return;
    output.write(`\x1b]0;NeURA — ${options.model} — ${path.basename(cwd) || cwd}\x07`);
}
function sectionLine(label) {
    const text = label ? ` ${label} ` : "";
    const width = lineWidth();
    const fill = "─".repeat(Math.max(0, width - text.length));
    return `${c.gray}${text}${fill}${c.reset}`;
}
function lineWidth() { return Math.min(120, Math.max(40, output.columns ?? 88)); }
function shorten(v, max) { return v.length > max ? `${v.slice(0, max - 1)}…` : v; }
function stripAnsi(v) { return v.replace(/\x1b\[[0-9;]*m/g, ""); }
function charWidth(cp) {
    if (cp >= 0x1100 && (cp <= 0x115f || cp === 0x2329 || cp === 0x232a || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)))
        return 2;
    return 1;
}
function displayWidth(v) {
    let w = 0;
    for (const ch of stripAnsi(v))
        w += charWidth(ch.codePointAt(0) ?? 0);
    return w;
}
function printHeader(title) { console.log(sectionLine(title)); }
function printOk(msg) { console.log(`${c.green}✓${c.reset} ${msg}`); }
function printWarn(msg) { console.log(`${c.yellow}⚠${c.reset} ${msg}`); }
function printDim(msg) { console.log(`${c.gray}${msg}${c.reset}`); }
function printAgentDone(startedAt, totalIn = 0, totalOut = 0) {
    const secs = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    const phrase = doneWords[Math.floor(Math.random() * doneWords.length)];
    const tok = (totalIn || totalOut) ? ` · ${c.gray}↑${totalIn.toLocaleString()} ↓${totalOut.toLocaleString()} tok${c.reset}` : "";
    console.log(`${c.green}[◉▾◉]${c.reset} ${phrase} ${c.gray}in ${secs}s${tok}${c.reset}`);
}
function printHook(message) {
    const lines = renderMarkdownForCli(message);
    if (!lines.length || !lines[0])
        return;
    console.log(`  ${c.gray}⎿${c.reset}  ${lines[0]}`);
    for (const line of lines.slice(1))
        console.log(`     ${line}`);
}
function printRewindList(checkpoints) {
    if (!checkpoints.length) {
        printDim("No checkpoints yet. Send a message first.");
        return;
    }
    printHeader("rewind");
    checkpoints.forEach((cp, i) => {
        const files = cp.backups.size ? ` ${c.gray}(${cp.backups.size} file(s) changed)${c.reset}` : "";
        console.log(`  ${c.bold}${i + 1}${c.reset}  ${shorten(cp.label, 64)}${files}`);
    });
    console.log(`  ${c.gray}/rewind <n> to restore to that point (conversation + files)${c.reset}`);
}
function printAssistant(message) {
    const lines = renderMarkdownForCli(message);
    if (!lines.length || !lines[0])
        return;
    console.log(`${c.cyan}●${c.reset} ${lines[0]}`);
    for (const line of lines.slice(1))
        console.log(`  ${line}`);
}
function printToolCall(tool, args) {
    console.log(`${c.cyan}●${c.reset} ${formatToolLabel(tool, args)}`);
}
function formatToolLabel(tool, args) {
    const target = typeof args.path === "string" ? ` ${args.path}` : "";
    const labels = {
        list_files: `List files${target}`,
        read_file: `Read${target}`,
        search: `Search${typeof args.query === "string" ? ` "${args.query}"` : ""}`,
        edit_file: `Edit${target}`,
        write_file: `Write${target}`,
        shell: `Shell${typeof args.command === "string" ? ` ${args.command}` : ""}`,
        web_search: `Web search${typeof args.query === "string" ? ` "${args.query}"` : ""}`,
        use_skill: `Load skill${typeof args.name === "string" ? ` ${args.name}` : ""}`
    };
    return labels[tool] ?? tool;
}
function printToolResult(tool, result) {
    const lines = result.split(/\r?\n/);
    const isError = result.startsWith("Error:");
    const marker = isError ? `${c.yellow}⎿${c.reset}` : `${c.gray}⎿${c.reset}`;
    if (isError) {
        console.log(`  ${marker}  ${c.yellow}${shorten(lines[0] ?? "", 80)}${c.reset}`);
        return;
    }
    if (tool === "read_file") {
        console.log(`  ${marker}  ${c.gray}Read ${countLabel(lines.length, "line")}${c.reset}`);
        return;
    }
    if (tool === "list_files") {
        const n = result === "(no files)" ? 0 : lines.length;
        console.log(`  ${marker}  ${c.gray}Listed ${countLabel(n, "file")}${c.reset}`);
        return;
    }
    if (tool === "search") {
        const n = result === "(no matches)" ? 0 : lines.length;
        console.log(`  ${marker}  ${c.gray}Found ${countLabel(n, "match", "es")}${c.reset}`);
        return;
    }
    if (tool === "web_search") {
        console.log(`  ${marker}  ${c.gray}${countLabel(Math.min(5, lines.filter(l => /^\d+\./.test(l)).length || 1), "result")}${c.reset}`);
        return;
    }
    const preview = lines.slice(0, 6).map(l => shorten(l, 88));
    console.log(`  ${marker}  ${c.gray}${preview[0] ?? ""}${c.reset}`);
    for (const line of preview.slice(1))
        console.log(`     ${c.gray}${line}${c.reset}`);
    if (lines.length > 6)
        console.log(`     ${c.gray}… +${lines.length - 6} lines${c.reset}`);
}
function countLabel(n, unit, plural = "s") { return `${n.toLocaleString()} ${unit}${n === 1 ? "" : plural}`; }
// ── JSON / action parsing (fallback for non-native tool-calling models) ────────
function escapeInvalidJsonBackslashes(text) {
    return text.replace(/\\(["\\/bfnrtu])|\\/g, (match, valid) => (valid ? match : "\\\\"));
}
function tryParseJson(text) {
    const fixed = escapeInvalidJsonBackslashes(text);
    const candidates = [
        text, fixed,
        text.replace(/""/g, '"'), text.replace(/,\s*([}\]])/g, "$1"),
        fixed.replace(/,\s*([}\]])/g, "$1"),
        text.replace(/""/g, '"').replace(/,\s*([}\]])/g, "$1"),
        text.replace(/'/g, '"')
    ];
    for (const cand of candidates) {
        try {
            const parsed = JSON.parse(cand);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
                return parsed;
        }
        catch { /**/ }
    }
    return undefined;
}
function extractJson(content) {
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced)
        return fenced[1].trim();
    const start = content.indexOf("{"), end = content.lastIndexOf("}");
    if (start >= 0 && end > start)
        return content.slice(start, end + 1);
    return content;
}
function parseAction(content) {
    const json = extractJson(content);
    const parsed = tryParseJson(json);
    if (!parsed)
        return { action: "parse_error", raw: content };
    const action = typeof parsed.action === "string" ? parsed.action : undefined;
    const tool = typeof parsed.tool === "string" ? parsed.tool : undefined;
    const args = (parsed.args && typeof parsed.args === "object") ? parsed.args : {};
    if (action === "final")
        return { action: "final", message: typeof parsed.message === "string" ? parsed.message : content };
    const resolvedTool = (tool && knownTools.has(tool) && tool) || (action && knownTools.has(action) && action) || (action === "tool" && tool) || undefined;
    if (resolvedTool)
        return { action: "tool", tool: resolvedTool, args };
    if (typeof parsed.message === "string")
        return { action: "final", message: parsed.message };
    return { action: "final", message: content };
}
function normalizeToolArgs(args) {
    if (args && typeof args === "object" && !Array.isArray(args))
        return args;
    if (typeof args === "string" && args.trim())
        return tryParseJson(args) ?? {};
    return {};
}
// ── Fake-completion detection ─────────────────────────────────────────────────
function taskWantsFileWrite(prompt) {
    const verb = /(write|save|create|edit|modify|update|change|fix|append|remove|delete|implement|generate|add|refactor)\b/i.test(prompt);
    const file = /(file|script|code|\.\w{1,6}\b)/i.test(prompt);
    return verb && file;
}
function claimsFileWrite(message) {
    return /\b(created|saved|wrote|written|updated|generated|modified)\b/i.test(message);
}
function fileWriteCorrection(prompt) {
    return `You claimed to have saved/created a file, but write_file was never called. You MUST call write_file to create or save files. Call it now. Original request: ${prompt}`;
}
// ── Image handling ────────────────────────────────────────────────────────────
async function grabClipboardImage() {
    const dest = path.join(os.tmpdir(), `neura-clip-${process.pid}-${Date.now()}.png`);
    try {
        if (process.platform === "win32") {
            const ps = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[System.Windows.Forms.Clipboard]::GetImage(); if($i){ $i.Save('${dest}',[System.Drawing.Imaging.ImageFormat]::Png); 'OK' } else { 'NONE' }`;
            const { stdout } = await execAsync(`powershell -NoProfile -STA -Command "${ps}"`, { windowsHide: true, timeout: 15_000 });
            if (String(stdout).includes("OK") && existsSync(dest))
                return dest;
            return undefined;
        }
        if (process.platform === "darwin") {
            const osa = [`set f to (open for access (POSIX file "${dest}") with write permission)`, `try`, `write (the clipboard as «class PNGf») to f`, `on error`, `close access f`, `return "NONE"`, `end try`, `close access f`, `return "OK"`];
            try {
                const { stdout } = await execAsync(`osascript -e '${osa.join("' -e '")}'`, { timeout: 15_000 });
                if (String(stdout).includes("OK") && existsSync(dest) && (await stat(dest)).size > 0)
                    return dest;
            }
            catch { /**/ }
            try {
                await execAsync(`pngpaste "${dest}"`, { timeout: 15_000 });
                if (existsSync(dest) && (await stat(dest)).size > 0)
                    return dest;
            }
            catch { /**/ }
            return undefined;
        }
        for (const cmd of [`wl-paste --type image/png > "${dest}"`, `xclip -selection clipboard -t image/png -o > "${dest}"`]) {
            try {
                await execAsync(cmd, { timeout: 15_000 });
                if (existsSync(dest) && (await stat(dest)).size > 0)
                    return dest;
            }
            catch { /**/ }
        }
        return undefined;
    }
    catch {
        return undefined;
    }
}
async function extractInlineImages(prompt) {
    const images = [];
    const replacements = [];
    const re = /@(?:"([^"]+)"|'([^']+)'|(\S+))/g;
    let match;
    while ((match = re.exec(prompt)) !== null) {
        const raw = match[1] ?? match[2] ?? match[3] ?? "";
        if (raw === "clip" || raw === "clipboard") {
            const clip = await grabClipboardImage();
            if (clip) {
                try {
                    images.push(await readImageBase64(clip));
                    replacements.push({ token: match[0], label: "[image: clipboard]" });
                }
                catch { /**/ }
            }
            else {
                const hint = process.platform === "linux" ? " (Linux requires xclip or wl-clipboard)" : "";
                printWarn(`No image found in clipboard.${hint}`);
            }
            continue;
        }
        if (!isImagePath(raw))
            continue;
        const full = path.resolve(cwd, raw);
        if (!existsSync(full))
            continue;
        try {
            images.push(await readImageBase64(full));
            replacements.push({ token: match[0], label: `[image: ${path.basename(raw)}]` });
        }
        catch { /**/ }
    }
    let text = prompt;
    for (const { token, label } of replacements)
        text = text.replace(token, label);
    return { text, images };
}
// ── Confirm ───────────────────────────────────────────────────────────────────
async function confirm(message, options) {
    if (options.yes)
        return;
    spinnerPaused = true;
    output.write(`\r${c.yellow}?${c.reset} ${message} ${c.gray}[y/N]${c.reset} \x1b[K`);
    if (input.isTTY) {
        return new Promise((resolve, reject) => {
            const onKey = (_chunk, key) => {
                if (key.ctrl && key.name === "c")
                    return;
                const ch = (key.sequence ?? "").toLowerCase();
                const yes = ch === "y", no = ch === "n" || key.name === "return" || key.name === "enter" || key.name === "escape";
                if (!yes && !no)
                    return;
                output.write(`${yes ? "y" : "N"}\n`);
                input.off("keypress", onKey);
                spinnerPaused = false;
                if (yes)
                    resolve();
                else
                    reject(new Error("Declined."));
            };
            input.on("keypress", onKey);
        });
    }
    const rl = createInterface({ input, output });
    try {
        const a = await rl.question("");
        if (!["y", "yes"].includes(a.trim().toLowerCase()))
            throw new Error("Declined.");
    }
    finally {
        spinnerPaused = false;
        rl.close();
    }
}
// ── Utilities ─────────────────────────────────────────────────────────────────
function clampForContext(text, max = 6000) {
    if (text.length <= max)
        return text;
    return `${text.slice(0, max)}\n…(${(text.length - max).toLocaleString()} chars truncated)`;
}
function isAbortError(e) { return e instanceof Error && e.name === "AbortError"; }
function toMessage(e) { return e instanceof Error ? e.message : String(e); }
function buildApiUrl(host, apiPath) {
    const url = new URL(host);
    const base = url.pathname.replace(/\/+$/, "");
    url.pathname = `${base}${apiPath}`;
    return url;
}
function ollamaAuthHeaders(options) {
    const headers = { "content-type": "application/json" };
    if (options.apiKey)
        headers.authorization = `Bearer ${options.apiKey}`;
    return headers;
}
function readStdin() {
    return new Promise((resolve) => {
        let data = "";
        input.setEncoding("utf8");
        input.on("data", chunk => { data += chunk; });
        input.on("end", () => resolve(data));
        input.resume();
    });
}
// ── Entry point ───────────────────────────────────────────────────────────────
main().catch(e => { console.error(toMessage(e)); process.exitCode = 1; });
