import config from "./src/config/config.js";
import { askFlashDirect } from "./src/ai/fallback.js";

try {
    const text = await askFlashDirect("Reply with the single word READY.", config.GOOGLE_API_KEY,
        config.FLASH_MODEL, config.ROUTE_FLASH ? config.OPENROUTER_API_KEY : "");
    console.log("Gemini Flash returned a nonempty answer.", text.trim().toUpperCase() === "READY" ? "READY" : "");
} catch (err) {
    console.error(err instanceof Error ? err.message : "Flash check failed.");
    process.exitCode = 1;
}
