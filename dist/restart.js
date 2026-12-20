import { fork } from "node:child_process";
export function restartIntent(raw) {
    const text = raw.toLowerCase().trim().replace(/[.!?,]+/g, " ").trim().replace(/\s+/g, " ")
        .replace(/^(?:(?:hey|neura|please|can you|could you|would you|i want you to) )+/, "")
        .replace(/ please$/, "");
    if (/^\/(?:restart|reboot)$|^(?:restart|reboot|relaunch) (?:yourself|neura|the neura app)(?: now)?$/.test(text))
        return "restart";
    // A feature description can arrive as a follow-up. Never execute it as a command.
    const description = text.replace(/ when i ask(?: you)?(?: to)?$/, "");
    const capability = description.replace(/^(?:(?:add|create|build|implement) (?:a )?(?:new )?feature|the feature) /, "");
    if (capability === description && !/^that (?:allows?|enables?) (?:you|neura) to /.test(capability))
        return;
    if (/^(?:that )?(?:(?:allows?|enables?) (?:you|neura) )?(?:to )?(?:restart|reboot|relaunch) (?:yourself|neura|itself)$/.test(capability))
        return "installed";
}
// Keep the terminal attached to one supervisor, even after multiple restarts.
// Only interactive sessions call this. Never replay a one-shot coding request.
export async function relaunch(cwd) {
    if (process.send && process.env.NEURA_RESTART_CHILD === "1") {
        process.send({ restart: cwd }, () => process.exit(0));
        return;
    }
    process.stdin.pause();
    for (;;) {
        const child = fork(process.argv[1], process.argv.slice(2), {
            cwd, env: { ...process.env, NEURA_RESTART_CHILD: "1" },
            stdio: ["inherit", "inherit", "inherit", "ipc"]
        });
        let next;
        child.on("message", (message) => {
            if (typeof message?.restart === "string")
                next = message.restart;
        });
        const code = await new Promise((resolve, reject) => {
            child.once("error", reject);
            child.once("exit", resolve);
        });
        if (!next || code !== 0) {
            process.exitCode = code ?? 1;
            return;
        }
        cwd = next;
    }
}
