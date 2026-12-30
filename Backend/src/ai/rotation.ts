export type Update = { side: "A" | "B"; model: string; text?: string };
export class Declined extends Error {}

export async function runPair(
    first: string, second: string, configured: string[],
    invoke: (id: string, signal: AbortSignal) => Promise<string>,
    report?: (event: Update) => void
) {
    const canonical = (id: string) => id === "llama" ? "groq" : id;
    const a = canonical(first), b = canonical(second);
    const remaining = [...new Set(configured)].filter(id => id !== a && id !== b);

    async function answer(side: "A" | "B", selected: string) {
        // Reserve both original choices before either side can claim a fallback.
        let model = configured.includes(selected) ? selected : remaining.shift();
        while (model) {
            report?.({ side, model });
            const controller = new AbortController();
            let timer: ReturnType<typeof setTimeout> | undefined;
            let text = "";
            try {
                const deadline = new Promise<never>((_, reject) => {
                    timer = setTimeout(() => {
                        controller.abort();
                        reject(new Error("timeout"));
                    }, model === "gemini" ? 22000 : 10000);
                });
                text = (await Promise.race([invoke(model, controller.signal), deadline])).trim();
            } catch (error) {
                if (error instanceof Declined) {
                    return { model, text: "This prompt was declined.", failed: true };
                }
            } finally {
                clearTimeout(timer);
            }
            if (text && !/^\[[\w .-]+ Model Status\]:/i.test(text)) {
                report?.({ side, model, text });
                return { model, text, failed: false };
            }
            // Claim the next unused model synchronously, even when both sides fail.
            model = remaining.shift();
        }
        return { model: selected, text: "No additional model could answer.", failed: true };
    }
    return Promise.all([answer("A", a), answer("B", b)]);
}
