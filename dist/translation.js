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
        const command = raw.toLowerCase().replace(/[.,!?。！？]/g, "").trim();
        if (/^(?:(?:please )?(?:start|enter|open|enable) )?translation mode$|^번역 모드( 시작)?$/.test(command)) {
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
        if (/^(?:(?:stop|exit|end|close) translation(?: mode)?|번역( 모드)? (종료|중지)|cancel)$/.test(command)) {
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
