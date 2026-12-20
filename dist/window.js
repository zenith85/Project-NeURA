import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
export function windowAction(prompt) {
    const text = prompt.toLowerCase().replace(/[.?!]+$/, "").replace(/,(?!\d)/g, "").trim()
        .replace(/^neura /, "").replace(/^(?:(?:can|could|would) you )?(?:please )?/, "")
        .replace(/ please$/, "").replace(/\bc m d\b/g, "cmd");
    const target = "(?:(?:the|your|this|my) )?(?:(?:cmd|terminal|command prompt|console)(?: (?:screen|window))?|window)";
    if (new RegExp("^minimi[sz]e " + target + "$").test(text))
        return "minimize";
    if (new RegExp("^restore " + target + "$").test(text))
        return "restore";
    if (/^(?:undo (?:the |my )?last (?:window|terminal) (?:change|adjustment|move)|restore (?:the |your )?previous (?:layout|window size))$/.test(text))
        return "undo_window";
    const size = text.replace(/twenty[- ]five percent/, "25%").replace(/(?:a|one) quarter/, "25%").replace(/half/, "50%")
        .match(new RegExp("^(?:make|resize|size|set|shrink) " + target + " (?:to |occupy |take up |to occupy )?([1-9][0-9]?|100) *(?:%|percent)(?: of (?:the |my )?(?:screen|display)(?: width)?)?$"));
    if (size)
        return { percent: Number(size[1]) };
    const relative = text.match(new RegExp("^make " + target + " (?:a bit |a little )?(narrower|smaller|wider|bigger)$"));
    if (relative)
        return /^(smaller|narrower)$/.test(relative[1]) ? "narrower" : "wider";
    const side = text.match(new RegExp("^(?:move|align|snap|put|dock) " + target + " (?:(?:to|on) )?(?:the )?(left|right)(?: (?:side|half))?(?: of (?:the |my )?screen)?$"));
    if (side)
        return side[1] === "left" ? "left" : "right";
    if (new RegExp("^cent(?:er|re) " + target + "$").test(text))
        return "center";
    if (new RegExp("^maximi[sz]e " + target + "$").test(text))
        return "maximize";
}
export async function positionTerminal(action, signal, history) {
    if (process.platform !== "win32" || !process.stdout.isTTY)
        return "Window controls require an interactive Windows terminal.";
    const undo = action === "undo_window" ? history?.placements.at(-1) : undefined;
    if (action === "undo_window" && !undo)
        return "No previous window layout in this conversation.";
    if (undo && !/^[0-9A-Za-z+/]+=*$/.test(undo))
        throw Error("Invalid layout snapshot.");
    const percent = typeof action === "object" ? action.percent : 0;
    const delta = action === "narrower" ? -10 : action === "wider" ? 10 : 0;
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
 delegate bool WindowVisitor(IntPtr h,IntPtr state);
 [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visit,IntPtr state);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,System.Text.StringBuilder name,int length);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 // A single Windows Terminal process can own several independent windows.
 public static IntPtr Find(string marker,int[] hosts) {
   IntPtr found=IntPtr.Zero;
   int matches=0;
   EnumWindows(delegate(IntPtr h,IntPtr state) {
     if(!IsWindowVisible(h)) return true;
     uint pid;
     GetWindowThreadProcessId(h,out pid);
     if(Array.IndexOf(hosts,(int)pid)<0) return true;
     var name=new System.Text.StringBuilder(1024);
     GetWindowText(h,name,name.Capacity);
     if(name.ToString().Contains(marker)){found=h;matches++;}
     return true;
   },IntPtr.Zero);
   return matches==1 ? found : IntPtr.Zero;
 }
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int mode);
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int height,bool repaint);
 [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h,[In,Out] int[] placement);
 [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h,[In] int[] placement);
 public static string Snapshot(IntPtr h) {
   int[] p=new int[11]; p[0]=44;
   if(!GetWindowPlacement(h,p)) throw new Exception("Cannot read layout");
   byte[] bytes=new byte[52];
   Buffer.BlockCopy(BitConverter.GetBytes(h.ToInt64()),0,bytes,0,8);
   Buffer.BlockCopy(p,0,bytes,8,44);
   return Convert.ToBase64String(bytes);
 }
 public static bool Undo(IntPtr h,string snapshot) {
   byte[] bytes=Convert.FromBase64String(snapshot);
   if(bytes.Length!=52 || BitConverter.ToInt64(bytes,0)!=h.ToInt64()) return false;
   int[] p=new int[11]; Buffer.BlockCopy(bytes,8,p,0,44);
   return SetWindowPlacement(h,p);
 }
 public struct Rect { public int Left,Top,Right,Bottom; }
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
}
"@
[void][TerminalLayout]::SetThreadDpiAwarenessContext([IntPtr](-4))
$hosts=@(Get-Process -Name WindowsTerminal,WindowsTerminalPreview,conhost,OpenConsole -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
for($attempt=0;$attempt -lt 12;$attempt++){
  $h=[TerminalLayout]::Find('${marker}',[int[]]$hosts)
  if($h -ne [IntPtr]::Zero){break}
  Start-Sleep -Milliseconds 50
}
if ($h -eq [IntPtr]::Zero) { throw 'unidentified window' }
$a=[Windows.Forms.Screen]::FromHandle($h).WorkingArea
$before=[TerminalLayout]::Snapshot($h)
if ('${action}' -eq 'undo_window') {
  if (![TerminalLayout]::Undo($h,'${undo ?? ""}')) { throw 'restore layout failed' }
} elseif ('${action}' -eq 'minimize') {
  [void][TerminalLayout]::ShowWindow($h,6)
  if (![TerminalLayout]::IsIconic($h)) { throw 'minimize failed' }
} elseif ('${action}' -eq 'restore') {
  [void][TerminalLayout]::ShowWindow($h,9)
  if ([TerminalLayout]::IsIconic($h)) { throw 'restore failed' }
} elseif ('${action}' -eq 'maximize') {
  [void][TerminalLayout]::ShowWindow($h,3)
  if (![TerminalLayout]::IsZoomed($h)) { throw 'maximize failed' }
} else {
  [void][TerminalLayout]::ShowWindow($h,9)
  $w=[Math]::Floor($a.Width/2)
  $x=$a.Left
  $y=$a.Top
  $height=$a.Height
  if ('${action}' -eq 'right') { $x+=$w; $w=$a.Width-$w }
  if ('${action}' -eq 'center') { $x+=[Math]::Floor($w/2) }
  $resizing=(${percent} -gt 0 -or ${delta} -ne 0)
  if ($resizing) {
    $r=New-Object TerminalLayout+Rect
    if (![TerminalLayout]::GetWindowRect($h,[ref]$r)) { throw 'read bounds failed' }
    $w=[Math]::Round($a.Width * ${percent} / 100)
    if (${delta} -ne 0) {
      $old=$r.Right-$r.Left
      $y=$r.Top
      $height=$r.Bottom-$r.Top
      $w=[Math]::Min([double]$a.Width,[Math]::Round($old+$a.Width*(${delta})/100))
      if ($w -le 0 -or $w -eq $old) { throw 'size limit' }
    }
    $x=[Math]::Max([int]$a.Left,[Math]::Min([int]$r.Left,[int]($a.Right-$w)))
    if ([Math]::Abs($r.Right-$a.Right) -lt 20 -and $r.Left -gt $a.Left+20) { $x=$a.Right-$w }
  }
  if (![TerminalLayout]::MoveWindow($h,$x,$y,$w,$height,$true)) { throw 'move failed' }
  if (!$resizing) {
    $r=New-Object TerminalLayout+Rect
    for($i=0;$i -lt 10;$i++){
      if([TerminalLayout]::GetWindowRect($h,[ref]$r) -and
        [Math]::Abs($r.Left-$x) -le 20 -and [Math]::Abs($r.Top-$y) -le 20 -and
        [Math]::Abs($r.Right-($x+$w)) -le 20 -and [Math]::Abs($r.Bottom-($y+$height)) -le 20){break}
      Start-Sleep -Milliseconds 50
    }
    if($i -eq 10){throw 'position constrained'}
  }
  if ($resizing -and (![TerminalLayout]::GetWindowRect($h,[ref]$r) -or [Math]::Abs($r.Right-$r.Left-$w) -gt 20)) { throw 'size constrained' }
}
[Console]::Write($before)`;
    try {
        const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 10000, signal });
        if (action === "undo_window") {
            history?.placements.pop();
            return "Restored my previous terminal layout.";
        }
        if (history && stdout.trim()) {
            history.placements.push(stdout.trim());
            if (history.placements.length > 12)
                history.placements.shift();
        }
        if (action === "minimize")
            return "Minimized my terminal.";
        if (action === "restore")
            return "Restored my terminal.";
        if (delta)
            return "Resized my terminal to be " + action + ".";
        if (percent)
            return "Resized my terminal to " + percent + "% of the screen width.";
        return action === "maximize" ? "Maximized my terminal." : "Moved my terminal to the " + action + ".";
    }
    catch (error) {
        signal?.throwIfAborted();
        const detail = String(error.stderr || "");
        if (!detail.includes("unidentified window"))
            return "I couldn't position my terminal. " + (detail.split(/\r?\n/)[0].slice(0, 160) || "Windows did not complete the layout change.");
        return "I couldn't position my terminal. Keep my tab active and allow application titles.";
    }
}
