# NEURA

NEURA is a local command-line AI coding agent for working inside a project workspace. It supports Anthropic, OpenAI, and Ollama providers and can read/search/edit files, run approved shell commands, use project memory and skills, and perform optional web searches.

## Live search

With ChatGPT signed in, ask a current question or say “Search the web for…” in text or voice. NeURA uses ChatGPT's built-in web search without a separate key. Source links appear in the terminal. Live voice interruptions work during searches.

A Brave Search key configured under `/setup` option 9 takes precedence and enables search for other providers. Use `/status` to check the active search provider.

## Floating face on Windows

Ask about the weather in English by voice or text. The first recognized condition in the answer appears above the eyes for nine seconds as falling rain, moving wind, a rotating sun or a drifting cloud.

An interactive `neura` session opens a small always-on-top face at the top center of the desktop. Drag it to reposition it. The eyes blink and change expression while listening, thinking and speaking. The face closes when the session ends. To disable it for the current PowerShell session, run `$env:NEURA_FACE = '0'` before starting NeURA.

## Requirements

- Node.js 20 or newer
- npm
- An eligible ChatGPT plan, a provider API key, or local Ollama

## Offline speech on Windows

### Native GPU voice

On a Windows x64 PC with an NVIDIA GPU, run `powershell -File .\voice\install-native.ps1` once to install the local runtime and about 2 GB of model weights. The included self-test uses generated audio without opening the microphone. No changes to Windows security settings are required.

Choose `/setup → 10 → 1 → 3` for [Whisper Large V3 Turbo](https://huggingface.co/onnx-community/whisper-large-v3-turbo) via DirectML. Choose `/setup → 10 → 2` and select Supertonic F1 or M1 for neural replies. See the [Supertonic 3 model license](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) for usage terms.

Whisper updates a live "You" line in the terminal while you speak. Words can change as more audio arrives. Only the final transcript after a pause can run a command or reach the agent.

With Whisper and Supertonic, `/voice` listens for "Hey Echo" during replies. Say "Hey Echo" alone to stop and listen, or "Hey Echo, change to M2" in one breath. When the terminal shows Listening, speak normally. Say "change voice" for choices or "preview voices" for samples. During a preview say "Hey Echo, keep this one" to save that voice.

Robot presets use existing Supertonic models. R1 Mochi, R2 Bleep, R3 Luna, R4 Pixel and R5 Nova use F1 through F5 respectively. R6 Bolt uses M2, R7 Echo uses M4 and R8 Circuit uses M1. Each plays a short chime on first use.

Use `/voices` to choose a voice by number. While using a neural voice, say “change your voice to M2” or “change voice to F3” to switch and hear a preview. The saved voice applies to future sessions. F1–F5 and M1–M5 are available after running the current installer.

Run `/voice` and wait for “Listening”. [Silero VAD](https://huggingface.co/onnx-community/silero-vad) waits about 0.8 seconds for a pause. Each turn records up to 29 seconds. Say “stop voice” to return to the prompt. The session also stops after two idle minutes.

- `/voice natural` (experimental) is currently disabled. Normal mode pauses the microphone during replies to avoid picking up NeURA's own speech.
- `/voice normal` pauses the microphone during replies.
- `/voice live` keeps the microphone open. NeURA compares microphone audio with recent playback to suppress speaker echo before speech detection. Headphones help if room reflections or high volume still trigger interruptions. Say "Hey Echo" to interrupt a request or playback. "Hey Neura" still works. Saying "Echo" alone does not interrupt. Recognition may take a moment. This requires Whisper with Supertonic or text-only replies. Esc interrupts a turn or exits while listening. Interruption does not undo completed actions.
- `/setup → 10 → 3` saves the default interruption mode.
- `/setup → 10 → 4` selects spoken and text cues, text only, or off. Supertonic speaks one short cue after 1.5 seconds if the answer has not started.

Recognition and speech synthesis run locally without a browser. The configured AI provider processes the transcript. Use local Ollama for local inference.

### Optional browser-based recognition

Run `powershell -File .\voice\install.ps1` from the project folder once. It downloads and verifies the 615 MB Parakeet model under `%LOCALAPPDATA%\NeURA\speech`. In NeURA select `/setup → 10 → 1 → 2` for Google MediaPipe or choose 1 for Windows Speech. Choose `/setup → 10 → 2` for spoken replies.

Run `/voice`, click **Start listening** in the local browser tab and allow microphone access. Pause after speaking. Say “stop voice” or click **Stop** to finish. Audio is processed locally in the browser. Transcripts go to the selected agent provider. Choose a local Ollama model and disable web search for offline conversations.

Recognition uses [Google MediaPipe Audio Transcriber](https://developers.google.com/edge/mediapipe/solutions/audio/audio_transcriber/index) with [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [converted by LiteRT Community](https://huggingface.co/litert-community/parakeet-tdt-0.6b-v3) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The model supports 25 European languages including English.

## Continue with ChatGPT

Run `neura login` or choose option 4 in `neura setup`. Approve NeURA in the browser and return to the terminal. After successful sign-in and model discovery, run `neura`. Use `/models` and `/model <slug>` to change models.

NeURA sends requests directly to the OpenAI Responses API. NeURA handles tools, workspace permissions, and approvals. No Codex installation is required. ChatGPT plan availability depends on OpenAI account and app eligibility. Windows credentials are encrypted for the current user using DPAPI. To withdraw access, revoke NeURA in ChatGPT settings.

## Installation from a fresh clone

```bash
git clone https://github.com/zenith85/Project-NeURA.git
cd Project-NeURA
npm install
npm run typecheck
npm run build
npm link
```

`npm link` makes the `neura` command available globally through npm's global bin directory. If PowerShell blocks the `neura.ps1` wrapper because script execution is disabled, use `neura.cmd`, or enable scripts for your current Windows user:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

Then open a new terminal and verify:

```text
neura --help
```

## Configuration

Use `/setup` inside NeURA or run the same menu from the terminal.

```text
neura setup
```

Choose 1–4 for Claude, OpenAI API, local Ollama, or ChatGPT. Choose 5 for models, 6 for approvals, 7 for step limits, 8 for shell timeouts, 9 for Brave Search, 10 for Windows voices, 11 for skills, 12 for memory, or 13 for updates.

Each completed choice saves immediately. Press 0 or Enter to go back or finish. Automatic approval applies to future sessions in all workspaces. Use `/yes on` for a temporary change instead.

You can also configure values directly.

```text
neura config set provider anthropic
neura config set model claude-sonnet-4-6
neura config set apiKey YOUR_API_KEY
```

Supported providers are `anthropic`, `openai` (API key), `chatgpt` (browser login), and `ollama`. For Ollama, install and run Ollama locally, then select an installed model such as `llama3.2:latest`.

Configuration is stored in `~/.neura/config.json`. API keys are stored locally in that file, so protect your Windows user account and do not commit the file.

## Usage

From the project you want NEURA to work on:

```text
neura
neura "Explain this project"
neura run "Add input validation"
neura doctor
neura models
```

Useful options:

```text
neura "Review the code" --provider openai --model gpt-4o
neura "Make the requested edit" --yes
```

The `--yes` option automatically approves file edits and shell commands. Use it only when you trust the request and workspace.

### Offline voice mode (Windows)

Start `neura`, then enter:

```text
/voice
```

This listens through the default microphone, sends each spoken request to NEURA, and reads the response aloud. Speech recognition and speech synthesis use Windows `System.Speech`; no cloud speech service or separate API key is used. Say `stop voice` or `exit voice` to return to the normal prompt.

Voice mode requires Windows PowerShell, a working microphone, and an installed Windows speech-recognition language. If recognition cannot start, install a speech language in Windows Settings and make sure the microphone is available as the default input device.

## Development

```bash
npm run dev
npm run typecheck
npm run build
npm start
```

The compiled entry point is `dist/index.js`. The source entry point is `src/index.ts`.

## Workspace memory and skills

- `NEURA.md` in the current project provides project-specific memory.
- Global memory is stored at `~/.neura/memory.md`.
- Project skills can be placed under `.neura/skills/`.
- Global skills can be placed under `~/.neura/skills/`.

## Troubleshooting

If `neura` is not found after `npm link`, make sure npm's global bin directory is on PATH:

```text
npm prefix -g
```

On Windows this is commonly `%AppData%\npm`. Restart the terminal after changing PATH.

If `tsc` is missing, run `npm install` in the repository before running the build or typecheck commands.

If an API request fails, run `neura doctor`, check the provider/model configuration, and verify the API key or local Ollama service.

## Security notes

NEURA can execute shell commands and modify files. Normal operations ask for confirmation. Avoid `--yes` for untrusted prompts or repositories. Keep API keys private and review changes before committing them.

### Windows terminal controls

Say or type "Move your CMD window to the left", "Snap the terminal right", "Center this window", or "Maximize the terminal". NeURA handles these locally. Keep the NeURA tab selected and allow application titles. Moving a Windows Terminal window moves all its tabs together. Left and right use half the current monitor's work area.

If ChatGPT completes a request without text or a tool call, NeURA retries that request once. Voice mode announces a second empty reply and whether local tool results were received. Earlier actions are not rolled back.

### Self repair

With the ChatGPT provider and a source checkout with dependencies installed, say or type "Fix your code, voice replies stop after one sentence." Include a specific symptom. NeURA sends the issue and requested source excerpts or diagnostics to ChatGPT. The repair tools can search, read and edit existing src TypeScript files in a temporary copy.

The build and Node tests execute proposed code with your account permissions. The copy is not a security sandbox. With auto-approval enabled, nearby speech can trigger this workflow without confirmation. Disable auto-approval in setup to require confirmation before validation and installation.

After validation, NeURA saves the previous source and compiled files under ~/.neura/repairs and prints the backup path. Restart to load the change. Repairs do not automatically commit or push.

### Skill List and new features

In an interactive Windows session, say "What skills do you know?" or "Show the panel". The draggable Skill List opens on the right. Say "Hide the panel" or use the close button to dismiss it. /skills also refreshes the list. Other terminals receive a text listing.

- "Learn how to write meeting summaries" asks ChatGPT for reusable Markdown instructions. NeURA checks the format, saves the skill under ~/.neura/skills, and reloads it immediately. The panel shows the new entry. This does not install software or grant permissions. "Undo the last skill" archives the most recent unmodified learned file after confirmation.
- "Add a feature to count words in my notes" requests a TypeScript change to the NeURA source checkout. ChatGPT can use web search. Review the displayed changes and press Y to permit a local build, test run and installation if checks pass. Proposed code runs with your account permissions. Existing tests cannot guarantee the new behavior. Restart after installation. "Roll back the last feature" restores backed-up files after confirmation if they are unchanged since installation.

Learning and development use ChatGPT. They send the request and potentially relevant source or diagnostics to the service. Auto-approval applies to saving instructions. Code features and rollback require keyboard confirmation.
