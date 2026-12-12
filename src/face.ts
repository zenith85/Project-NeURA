import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

type State = "idle" | "listening" | "thinking" | "speaking" | "happy" | "curious" | "concerned";
let windowProcess: ChildProcess | undefined;

export function startFace() {
  if (process.platform !== "win32" || !process.stdin.isTTY || process.env.NEURA_FACE === "0" || windowProcess) return;
  const script = fileURLToPath(new URL("../voice/face.ps1", import.meta.url));
  const child = spawn("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script,
    "-OwnerPid", String(process.pid),
  ], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
  windowProcess = child;
  child.stdin.on("error", () => child.kill());
  child.once("error", () => { windowProcess = undefined; });
  child.once("close", () => {
    process.off("exit", stopFace);
    if (windowProcess === child) windowProcess = undefined;
  });
  process.once("exit", stopFace);
}

export function stopFace() {
  windowProcess?.kill();
  windowProcess = undefined;
}

export function face(state: State) {
  const pipe = windowProcess?.stdin;
  if (pipe?.writable) pipe.write(state + "\n");
}

export function expression(text: string): State {
  if (/\b(sorry|error|failed|unable|unfortunately|wrong|problem)\b/i.test(text)) return "concerned";
  if (/[?？]/.test(text)) return "curious";
  if (/[!！]|\b(hello|hi|great|done|success|thanks|happy|excellent|glad|awesome)\b/i.test(text)) return "happy";
  return "speaking";
}
