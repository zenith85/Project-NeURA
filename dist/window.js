import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
export function windowAction(prompt) {
    const text = prompt.toLowerCase().replace(/[,.?!]/g, "").trim()
        .replace(/^neura /, "").replace(/^(?:(?:can|could|would) you )?(?:please )?/, "")
        .replace(/ please$/, "").replace(/\bc m d\b/g, "cmd");
    const target = "(?:(?:the|your|this|my) )?(?:(?:cmd|terminal|command prompt|console)(?: (?:screen|window))?|window)";
    const side = text.match(new RegExp("^(?:move|align|snap|put|dock) " + target + " (?:(?:to|on) )?(?:the )?(left|right)(?: (?:side|half))?(?: of (?:the |my )?screen)?$"));
    if (side)
        return side[1] === "left" ? "left" : "right";
    if (new RegExp("^cent(?:er|re) " + target + "$").test(text))
        return "center";
    if (new RegExp("^maximi[sz]e " + target + "$").test(text))
        return "maximize";
}
export async function positionTerminal(action, signal) {
    if (process.platform !== "win32" || !process.stdout.isTTY)
        return "Window controls require an interactive Windows terminal.";
    const marker = "NeURA-" + randomUUID();
    process.stdout.write("\x1b]0;" + marker + "\x07");
    // Only select our own visible tab. Never fall back to the foreground app.
    const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class TerminalLayout {
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int mode);
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int height,bool repaint);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
}
"@
[void][TerminalLayout]::SetThreadDpiAwarenessContext([IntPtr](-4))
$p = @(Get-Process -Name WindowsTerminal,WindowsTerminalPreview,conhost,OpenConsole -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*${marker}*' })
if ($p.Count -ne 1) { throw 'unidentified window' }
$h=$p[0].MainWindowHandle
$a=[Windows.Forms.Screen]::FromHandle($h).WorkingArea
if ('${action}' -eq 'maximize') {
  [void][TerminalLayout]::ShowWindow($h,3)
  if (![TerminalLayout]::IsZoomed($h)) { throw 'maximize failed' }
} else {
  [void][TerminalLayout]::ShowWindow($h,9)
  $w=[Math]::Floor($a.Width/2)
  $x=$a.Left
  if ('${action}' -eq 'right') { $x+=$w; $w=$a.Width-$w }
  if ('${action}' -eq 'center') { $x+=[Math]::Floor($w/2) }
  if (![TerminalLayout]::MoveWindow($h,$x,$a.Top,$w,$a.Height,$true)) { throw 'move failed' }
}`;
    try {
        await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 10000, signal });
        return action === "maximize" ? "Maximized my terminal." : "Moved my terminal to the " + action + ".";
    }
    catch {
        signal?.throwIfAborted();
        return "I couldn't position my terminal. Keep my tab active and allow application titles.";
    }
}
