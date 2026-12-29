// Keep fallback local to this side of this battle. Never mutate the user's selection.
export async function answerWithFallback(
    selected: string,
    invoke: (id: string) => Promise<string>,
    retryFlash?: () => Promise<string>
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
    if (retryFlash) {
        try {
            const text = await retryFlash();
            if (text.trim()) return { model: "gemini", text, failed: false };
        } catch {
            console.warn("Direct Gemini request failed");
        }
    }
    return {
        model: selected,
        text: "Gemini Flash could not complete this request.",
        failed: true
    };
}

export async function askFlashDirect(question: string, key?: string): Promise<string> {
    if (!key) {
        console.warn("Missing GOOGLE_API_KEY");
        return "";
    }
    const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent",
        {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: question }] }] }),
            signal: AbortSignal.timeout(30000)
        }
    );
    if (!response.ok) {
        console.warn("Gemini Flash HTTP status", response.status);
        return "";
    }
    const data = await response.json() as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    };
    return (data.candidates?.[0]?.content?.parts ?? [])
        .filter(part => !part.thought && typeof part.text === "string")
        .map(part => part.text).join("");
}
