const layouts = ["left", "right", "center", "maximize", "minimize", "restore", "resize", "narrower", "wider", "undo_window"];
export const controls = [...layouts, "show_skills", "hide_skills", "photo"];
export function parseControl(args) {
    if (Object.keys(args).some(k => !["action", "task", "percent"].includes(k)))
        throw Error("Unexpected control parameter.");
    const action = args.action;
    if (typeof action !== "string" || !controls.some(item => item === action))
        throw Error("Unknown NeURA control.");
    if (action !== "resize" && args.percent != null)
        throw Error("Use resize for percentages.");
    if (args.task != null)
        throw Error("Unexpected task.");
    if (action === "photo")
        return { kind: "photo" };
    if (action === "show_skills" || action === "hide_skills")
        return { kind: "panel", open: action === "show_skills" };
    if (action === "resize") {
        const percent = args.percent;
        if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 1 || percent > 100)
            throw Error("Specify an integer screen percentage from 1 to 100.");
        return { kind: "window", layout: { percent } };
    }
    return { kind: "window", layout: action };
}
// Resolve short, unambiguous follow-ups locally. Leave other references to the model.
export function followUp(raw, previous) {
    const text = raw.toLowerCase().trim().replace(/[.!?]+$/, "").replace(/^(?:now|okay|ok|and then|then|actually)[, ]+/, "");
    if (!/^(?:Moved my terminal to the (?:left|right|center)|(?:Resized|Minimized|Maximized|Restored) my terminal)\b/i.test(previous))
        return;
    const side = text.match(/^(?:(?:move|put|shift) it )?(?:to )?(?:the )?(left|right|center)(?: side)?$/);
    if (side)
        return side[1] === "center" ? "center window" : "move window " + side[1];
    if (/^(?:the )?other side$/.test(text)) {
        if (previous.includes("to the left"))
            return "move window right";
        if (previous.includes("to the right"))
            return "move window left";
    }
    const size = text.match(/^(?:(?:make|resize|set) it (?:to )?)?([1-9][0-9]?|100) *(?:%|percent)(?: instead)?$/);
    if (size)
        return "resize window to " + size[1] + "%";
    const change = text.match(/^(?:make it |a (?:bit|little) |make it a (?:bit|little) )?(smaller|narrower|bigger|wider)$/);
    if (change)
        return "make window " + change[1];
    if (/^(?:minimize|maximize|restore|center) it$/.test(text))
        return text.replace(" it", " window");
}
