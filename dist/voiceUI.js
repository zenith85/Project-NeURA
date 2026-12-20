export function languageCommand(raw) {
    const text = raw.trim().toLowerCase().replace(/^(?:hey[ ,]+)?(?:neura|echo)[ ,]+/, "")
        .replace(/^(?:(?:can|could|would) you |i want you to )?(?:please )?/, "").replace(/[, .!?]+$/, "");
    const match = text.match(/^(?:\/language |(?:speak|talk|reply|respond)(?: to me)?(?: in)? |(?:switch|change|set)(?: (?:your |the )?(?:reply |spoken )?language)? to |use )(english|korean|en|ko)(?: from now on| please)?$/);
    if (match)
        return /^(ko|korean)$/.test(match[1]) ? "ko" : "en";
    const ko = text.match(/^(한국어|영어)(?:로|로만) *(?:말해|대답해|바꿔|변경해|해)(?: *줘| *주세요|요)?$/);
    if (ko)
        return ko[1] === "한국어" ? "ko" : "en";
}
export function wave(level, phase, width) {
    const bars = "▁▂▃▄▅▆▇█";
    return Array.from({ length: width }, (_, i) => {
        const x = i / Math.max(1, width - 1);
        const gain = Math.sin(Math.PI * x) ** 0.65;
        const y = .56 + .44 * Math.sin(x * 15 - phase);
        return bars[Math.round(7 * Math.min(1, level) * gain * y)];
    }).join("");
}
export function flip(previous, next, frame) {
    const old = Array.from(previous);
    let changed = false;
    return Array.from(next, (ch, i) => {
        if (ch !== old[i])
            changed = true;
        if (!changed || frame >= 3 + i % 3 || /\s/.test(ch))
            return ch;
        const set = /[가-힣]/.test(ch) ? "가나다라마바사" : "abcdefhkmnrst";
        return set[(frame + i * 3) % set.length];
    }).join("");
}
