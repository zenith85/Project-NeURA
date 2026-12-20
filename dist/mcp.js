import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
function transport(config, cwd) {
    if (config.url && !config.command) {
        const url = new URL(config.url);
        if (url.username || url.password || !(url.protocol === "https:" ||
            (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
            throw Error("Use HTTPS or localhost");
        const token = config.bearerTokenEnv && process.env[config.bearerTokenEnv];
        if (config.bearerTokenEnv && !token)
            throw Error("Missing bearer token");
        return new StreamableHTTPClientTransport(url, {
            requestInit: { redirect: "error", headers: token ? { Authorization: "Bearer " + token } : {} }
        });
    }
    if (!config.command || config.url || (config.cwd && !isAbsolute(config.cwd)) ||
        (config.args && (!Array.isArray(config.args) || !config.args.every(a => typeof a === "string"))))
        throw Error("Invalid local server");
    return new StdioClientTransport({ command: config.command, args: config.args, cwd: config.cwd || cwd, env: config.env, stderr: "ignore" });
}
export class McpTools {
    clients = new Set();
    routes = new Map();
    definitions = [];
    warnings = [];
    async load(file, cwd, signal) {
        const data = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
        if (!data?.mcpServers || typeof data.mcpServers !== "object" || Array.isArray(data.mcpServers))
            throw Error("Expected mcpServers in mcp.json");
        await Promise.all(Object.entries(data.mcpServers).map(async ([server, cfg]) => {
            if (cfg?.disabled)
                return;
            if (!/^[\w-]{1,48}$/.test(server)) {
                this.warnings.push("Invalid MCP server name");
                return;
            }
            const client = new Client({ name: "neura", version: "0.1.0" });
            this.clients.add(client);
            const timeout = AbortSignal.timeout(10000);
            const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
            try {
                await client.connect(transport(cfg, cwd), { signal: abort, timeout: 10000 });
                const seen = new Set();
                let cursor;
                do {
                    const page = await client.listTools({ cursor }, { signal: abort, timeout: 10000 });
                    for (const tool of page.tools) {
                        const hash = createHash("sha256").update(JSON.stringify([server, tool.name])).digest("hex").slice(0, 12);
                        const name = ("mcp_" + server + "_" + tool.name).replace(/[^\w-]/g, "_").slice(0, 51) + "_" + hash;
                        if (this.routes.has(name))
                            continue;
                        this.routes.set(name, { client, name: tool.name, server });
                        this.definitions.push({ type: "function", function: { name, parameters: tool.inputSchema,
                                description: ("MCP " + server + " / " + tool.name + ": " + (tool.description || "")).slice(0, 1024) } });
                    }
                    cursor = page.nextCursor;
                    if (cursor && seen.has(cursor))
                        throw Error("Repeated MCP cursor");
                    if (cursor)
                        seen.add(cursor);
                } while (cursor);
            }
            catch {
                this.warnings.push("MCP discovery failed for " + server + ". Check command, connection and credentials.");
            }
        }));
        signal?.throwIfAborted();
        this.definitions.sort((a, b) => a.function.name.localeCompare(b.function.name));
    }
    has(name) { return this.routes.has(name); }
    async call(name, args, approve, signal) {
        const route = this.routes.get(name);
        if (!route)
            throw Error("Unknown MCP tool");
        signal?.throwIfAborted();
        await approve("Run MCP " + route.server + " " + JSON.stringify(route.name) + " with " + JSON.stringify(args) + "?");
        signal?.throwIfAborted();
        const result = await route.client.callTool({ name: route.name, arguments: args }, undefined, { signal, timeout: 90000 });
        const content = Array.isArray(result.content) ? result.content.map(part => part.type === "text" ? part.text : "[" + part.type + " omitted]").join("\n") : "";
        return (result.isError ? "Error: " : "") + (content || JSON.stringify(result.structuredContent ?? {}));
    }
    async close() {
        await Promise.allSettled([...this.clients].map(client => client.close()));
        this.clients.clear();
        this.routes.clear();
        this.definitions.length = 0;
    }
}
