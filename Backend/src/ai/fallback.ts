import { Declined } from "./rotation.js";
const messages = {
    missing: "The Gemini API key is missing on the server.",
    access: "Google rejected the Gemini credentials or project access.",
    quota: "Gemini has reached a rate or quota limit.",
    model: "This Gemini Flash model is unavailable for this project.",
    blocked: "Gemini declined this prompt. Try rephrasing it.",
    empty: "Gemini returned no answer text.",
    temporary: "Gemini is temporarily unavailable. Please retry shortly.",
    request: "Gemini rejected the request. Check the server log for the status."
};

class FlashError extends Error {
    constructor(reason: keyof typeof messages) {
        super(messages[reason]);
        console.warn("Gemini Flash:", reason);
    }
}

export async function answerWithFallback(
    selected: string,
    invoke: (id: string) => Promise<string>,
    flash?: () => Promise<string>
) {
    if (selected !== "gemini") {
        try {
            const text = await invoke(selected);
            if (text.trim()) return { model: selected, text, failed: false };
        } catch {
            console.warn("Selected model failed. Using Gemini Flash.");
        }
    }
    try {
        const text = await (flash ? flash() : invoke("gemini"));
        if (text.trim()) return { model: "gemini", text, failed: false };
        throw new FlashError("empty");
    } catch (error) {
        return { model: selected, failed: true,
            text: error instanceof FlashError ? error.message : messages.temporary };
    }
}

type Candidate = {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
};

export async function askFlashDirect(question: string, key?: string,
    model = "gemini-flash-latest", routerKey = "", parent?: AbortSignal): Promise<string> {
    const apiKey = key?.trim();
    const deadline = Date.now() + 45000;
    const timeout = () => {
        const limit = AbortSignal.timeout(Math.max(1, Math.min(15000, deadline - Date.now())));
        return parent ? AbortSignal.any([parent, limit]) : limit;
    };
    let reason: keyof typeof messages = apiKey ? "temporary" : "missing";
    if (!/^gemini-[a-z0-9.-]*flash[a-z0-9.-]*$/.test(model)) throw new FlashError("model");

    const backup = ["gemini-3.5-flash", "gemini-3.6-flash"].includes(model)
        ? "gemini-3.7-flash" : "gemini-3.6-flash";
    for (let attempt = 0; apiKey && attempt < 2; attempt++) {
        try {
            const response = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: question }] }] }),
                    signal: timeout()
                }
            );
            const data = await response.json().catch(() => null) as {
                candidates?: Candidate[];
                promptFeedback?: { blockReason?: string };
                error?: { details?: { reason?: string }[] };
            } | null;
            const status = response.status;
            if (response.ok) {
                const candidate = data?.candidates?.[0];
                if (data?.promptFeedback?.blockReason ||
                    ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "RECITATION", "SPII", "IMAGE_SAFETY"].includes(candidate?.finishReason ?? "")) {
                    throw new Declined(messages.blocked);
                }
                const answer = candidate?.content?.parts?.filter(p => !p.thought && typeof p.text === "string")
                    .map(p => p.text).join("").trim();
                if (answer) return answer;
                console.warn("Gemini empty response:", candidate?.finishReason ?? "no candidate");
                reason = "empty";
            } else {
                console.warn("Gemini Flash HTTP status", status, model);
                if (status === 401 || status === 403 || data?.error?.details?.some(d => d.reason === "API_KEY_INVALID")) {
                    reason = "access";
                    break;
                }
                if (status === 404) {
                    reason = "model";
                    if (!attempt) {
                        model = backup;
                        continue;
                    }
                    break;
                }
                if (status === 503 && !attempt) {
                    reason = "temporary";
                    const retry = response.headers.get("Retry-After");
                    const delay = retry && !/^\d+$/.test(retry)
                        ? Date.parse(retry) - Date.now() : Number(retry) * 1000;
                    if (delay > 5000) break;
                    model = backup;
                    console.warn("Retrying with", model);
                    const wait = Math.max(1000, delay || 0) + Math.random() * 300;
                    await new Promise(resolve => setTimeout(resolve, wait));
                    continue;
                }
                if (status === 429) {
                    reason = "quota";
                    const seconds = Number(response.headers.get("Retry-After"));
                    if (!Number.isFinite(seconds) || seconds > 5) break;
                    if (!attempt && seconds > 0) {
                        await new Promise(resolve => setTimeout(resolve, seconds * 1000));
                        continue;
                    }
                } else if (status === 408 || status >= 500) reason = "temporary";
                else throw new FlashError("request");
            }
        } catch (error) {
            if (parent?.aborted || error instanceof Declined || error instanceof FlashError) throw error;
            reason = "temporary";
        }
        if (!attempt) await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 300));
    }

    // Only route prompts through OpenRouter when the operator explicitly enables it.
    if (!parent?.aborted && routerKey && reason !== "empty") {
        try {
            const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
                method: "POST", signal: timeout(),
                headers: { Authorization: "Bearer " + routerKey, "Content-Type": "application/json" },
                body: JSON.stringify({ model: "google/gemini-3.5-flash",
                    messages: [{ role: "user", content: question }] })
            });
            const data = await response.json() as { choices?: { message?: { content?: string } }[] };
            const text = data?.choices?.[0]?.message?.content;
            if (response.ok && typeof text === "string" && text.trim()) return text;
            console.warn("OpenRouter Flash status", response.status);
        } catch {
            console.warn("OpenRouter Flash unavailable");
        }
    }
    throw new FlashError(reason);
}
