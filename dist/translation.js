export function silentTranslationRequest(raw) {
    return /^(?:\/translate|(?:(?:hey )?neura[ ,]+)?(?:(?:can|could|would) you )?(?:please )?(?:(?:start|enter|open|activate|enable|switch to|turn on|use) )?(?:the )?(?:silent|text[ -]only|only text) (?:translation|translator)(?: (?:mode|node))?)[.!?]*$/i.test(raw.trim());
}
// Keep unambiguous voice controls local, including common Whisper substitutions.
export function translationControl(raw) {
    const request = raw.toLowerCase().replace(/[.,!?。！？]/g, " ").trim().replace(/\s+/g, " ")
        .replace(/^(?:(?:hey|neura|okay|ok|so|now|just|please|go ahead and|i want you to|i'd like to|i want to|(?:can|could|would|will) you) )+/, "")
        .replace(/(?: (?:please|now|for me|right now))+$/, "");
    if (/^(?:번역 ?모드(?: 시작| 켜 줘| 켜줘)?|번역 시작)$/.test(request))
        return "start";
    if (/^(?:번역( 모드)? (종료|중지)|cancel)$/.test(request))
        return "stop";
    const match = request.match(/^(?:(start|enter|open|enable|activate|launch|run|use|turn on|switch to|go into|put me in|bring up|stop|exit|end|close|deactivate|disable|turn off) )?(?:(?:the|your|my|offline|live) )*(translation|translator|translate|interpreter)(?: (mode|node|mod|window|panel))?$/);
    if (!match || (!match[1] && !match[3]))
        return;
    return /^(stop|exit|end|close|deactivate|disable|turn off)$/.test(match[1]) ? "stop" : "start";
}
export class TranslationMode {
    output;
    close;
    state = "off";
    constructor(output, close) {
        this.output = output;
        this.close = close;
    }
    get enabled() { return this.state !== "off"; }
    async handle(raw, worker) {
        const command = raw.toLowerCase().replace(/[.,!?。！？]/g, " ").trim().replace(/\s+/g, " ");
        const control = translationControl(raw);
        if (control === "start") {
            if (!worker) {
                await this.output("Translation requires offline Whisper voice mode.");
                return true;
            }
            this.state = "pair";
            await this.output("Which two languages? Say English and Korean.");
            return true;
        }
        if (!this.enabled || !worker)
            return false;
        if (control === "stop") {
            this.state = "off";
            this.close();
            return true;
        }
        if (this.state === "pair") {
            const pair = command.replace(/영어/g, "english").replace(/한국어|한글/g, "korean")
                .replace(/\b(?:and|to|with|between|please)\b|와|과|랑|하고|[\s&/\-]/g, "");
            if (pair !== "englishkorean" && pair !== "koreanenglish") {
                await this.output("This mode supports English and Korean. Say both names or cancel.");
                return true;
            }
            try {
                await worker.prepareTranslation();
            }
            catch {
                await this.output("Offline translator unavailable. Run npm run translation:install and restart NeURA, or say cancel.");
                return true;
            }
            this.state = "active";
            await this.output("English and Korean ready. Say stop translation mode to finish.");
            return true;
        }
        try {
            const [target, text] = await worker.translate(raw);
            if (!text)
                throw Error("Empty translation");
            await this.output(target === "en" ? "Korean → English" : "English → Korean", raw, text, target);
        }
        catch {
            await this.output("Translation failed. Please repeat or say stop translation mode.");
        }
        return true;
    }
}
