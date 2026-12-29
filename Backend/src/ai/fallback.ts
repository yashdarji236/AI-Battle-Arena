// Keep fallback local to this side of this battle. Never mutate the user's selection.
export async function answerWithFallback(
    selected: string,
    invoke: (id: string) => Promise<string>
) {
    const attempts = selected === "gemini" ? [selected] : [selected, "gemini"];
    for (const model of attempts) {
        try {
            const text = await invoke(model);
            if (text.trim()) return { model, text, failed: false };
        } catch {
            // Provider errors can include billing data. Keep them out of answers and logs.
            console.warn("Battle model failed:", model);
        }
    }
    return {
        model: selected,
        text: "No answer available. Please try again later.",
        failed: true
    };
}
