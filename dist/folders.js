import path from "node:path";
import { mkdir, stat, readdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
export function folderRequest(prompt, last) {
    const text = prompt.trim().replace(/[.!?]+$/, "").replace(/^(?:please |can you |could you |would you |i want you to )+/i, "").replace(/,? please$/i, "");
    const query = text.replace(/^(?:yes,? |please )+/i, "").replace(/[.?!, ]+(?:yes or no|come on)$/i, "");
    if (last && /^(?:(?:(?:did you|were you able to) (?:find|locate|see|check)|have you (?:found|located|seen|checked)) (?:it|that folder)(?: yet)?|found it|do you see it|is it there|does it exist|check again|yes or no)$/i.test(query))
        return { operation: "exists", path: last };
    const rootCheck = /^(?:see|do you see|can you access|access) (?:the |my )?(desktop|documents)$/i.exec(query);
    if (rootCheck)
        return { operation: "exists", path: "@" + rootCheck[1].toLowerCase() };
    const location = /^(?:show (?:me )?|what(?:'s| is) |where is |get )?(?:the )?(?:path (?:of|to|for) (?:the |my )?(desktop|documents)|(?:my )?(desktop|documents) path)$/i.exec(query);
    if (location)
        return { operation: "path", path: "@" + (location[1] || location[2]).toLowerCase() };
    const list = /^(?:list|show|check|what(?:'s| is) (?:on|in)) (?:me )?(?:(?:the )?contents of )?(?:the |my )?(desktop|documents)(?: contents)?$/i.exec(query);
    if (list)
        return { operation: "list", path: "@" + list[1].toLowerCase() };
    const check = /^(?:(?:do you see|see|find|locate|search for|check for|look for|where is|where's|is there|there is|there's) )?(?:a |the |my )?folder (?:called |named )?(.+?) (?:on|in) (?:the |my )?(desktop|documents)(?:[.?,!]+ do you see it)?$/i.exec(query);
    if (check && !/[\x00-\x1f\\/:*?<>|]|\b(?:and|then|instead|or|unless)\b/i.test(check[1])) {
        const name = check[1].replace(/^"([^"]+)"$/, "$1").trim();
        if (name && !name.endsWith(".") && !name.includes('"'))
            return { operation: "exists", path: "@" + check[2].toLowerCase() + "/" + name };
    }
    const follow = /^(open|close) (?:it|that|the folder|that folder|this folder|that window)$/i.exec(text);
    if (follow && last)
        return { operation: follow[1].toLowerCase(), path: last };
    const m = /^(create|make|open|close) (?:(?:a|the|my) )?(?:new )?folder (?:called |named )?(.+?) (?:on|in) (?:(?:the|my) )?(desktop|documents)$/i.exec(text);
    if (!m || /\b(?:and|then|but|instead|or|except|unless)\b|[\\/:*?<>|]/i.test(m[2]))
        return;
    const name = m[2].replace(/^"([^"]+)"$/, "$1");
    if (!name.trim() || /["\x00-\x1f. ]$|["\x00-\x1f]/.test(name))
        return;
    return { operation: /make|create/i.test(m[1]) ? "create" : m[1].toLowerCase(), path: "@" + m[3].toLowerCase() + "/" + name };
}
async function ps(script, target, signal) {
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " + script], { windowsHide: true, timeout: 15000, signal, env: { ...process.env, NEURA_TARGET: target } });
    return stdout.trim();
}
const explorer = String.raw `
$p=$env:NEURA_TARGET
$shell=New-Object -ComObject Shell.Application
function Get-Views {
  $all=@($shell.Windows())
  foreach($w in $all){
    if($w.FullName -like '*\explorer.exe' -and $w.Document.Folder.Self.Path -eq $p){$w}
  }
}
$views=@(Get-Views)
if($closing){
  if(!$views.Count){return 'No matching Explorer view found for'}
  if($views.Count -gt 1){return 'Multiple views match. Please select which one to close for'}
  $view=$views[0]
  $handle=$view.HWND
  if(@($shell.Windows() | Where-Object {$_.HWND -eq $handle}).Count -gt 1){return 'Shared Explorer window left open for'}
  if($view.Document.Folder.Self.Path -ne $p){return 'View changed. Skipped closing'}
  $view.Quit()
}else{
  if($views.Count){return 'Already open in Explorer:'}
  $shell.Open($p)
}
for($i=0;$i -lt 35;$i++){
  Start-Sleep -Milliseconds 150
  $count=@(Get-Views).Count
  if($closing -and !$count){return 'Closed Explorer view for'}
  if(!$closing -and $count){return 'Opened in Explorer:'}
}
'Could not verify Explorer state for'
`;
export async function folderAction(operation, target, cwd, approve, signal) {
    if (typeof operation === "string" && /^(?:check|exist|inspect|find)$/i.test(operation))
        operation = "exists";
    if (process.platform !== "win32" || !["create", "open", "close", "status", "exists", "path", "list"].includes(String(operation)) || typeof operation !== "string")
        throw Error("Invalid Windows folder action.");
    const alias = /^@(desktop|documents|home)(?=[\\/]|$)/i.exec(target);
    let root = cwd;
    if (alias) {
        const known = { desktop: "DesktopDirectory", documents: "MyDocuments", home: "UserProfile" }[alias[1].toLowerCase()];
        root = await ps("[Environment]::GetFolderPath('" + known + "')", "", signal);
        if (!root)
            throw Error("Windows could not locate " + alias[0]);
        target = target.slice(alias[0].length).replace(/^[\\/]+/, "");
        if (target.split(/[\\/]/).includes("..") || target.includes(":"))
            throw Error("Use an explicit path.");
    }
    const p = path.resolve(root, target);
    if (!/^[a-z]:\\/i.test(p) || /[:*?"<>|\x00-\x1f]/.test(p.slice(2)))
        throw Error("Expected a local folder.");
    signal?.throwIfAborted();
    if (operation === "exists") {
        const found = await stat(p).then(info => info.isDirectory(), error => {
            if (error.code === "ENOENT" || error.code === "ENOTDIR")
                return false;
            throw error;
        });
        return { path: p, result: (found ? "Yes, folder found at " : "No folder at ") + p };
    }
    if (operation === "path" || operation === "list") {
        if (!(await stat(p)).isDirectory())
            throw Error("Expected folder " + p);
        if (operation === "path")
            return { path: p, result: p };
        const entries = await readdir(p, { withFileTypes: true });
        const names = entries.slice(0, 100).map(e => e.name + (e.isDirectory() ? "/" : ""));
        return { path: p, result: entries.length + " items in " + p + "\n" + names.join("\n") + (entries.length > 100 ? "\nShowing first 100." : "") };
    }
    if (operation !== "status")
        await approve(operation + " folder " + p + "?");
    signal?.throwIfAborted();
    const created = operation === "create" && await mkdir(p, { recursive: true });
    if (operation !== "close" && !(await stat(p)).isDirectory())
        throw Error("Expected folder " + p);
    if (operation === "create")
        return { path: p, result: (created ? "Created " : "Already exists: ") + p };
    const script = operation === "status" ? explorer.split("$views=@")[0] + "if(@(Get-Views).Count){'Open in Explorer:'}else{'Folder exists. No Explorer view found for'}" : "$closing=$" + (operation === "close") + "; " + explorer;
    return { path: p, result: (await ps(script, p, signal)) + " " + p };
}
