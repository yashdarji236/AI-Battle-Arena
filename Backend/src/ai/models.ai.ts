import { ChatGoogle } from "@langchain/google";
import { ChatMistralAI } from "@langchain/mistralai";
import { ChatCohere } from "@langchain/cohere";
import { ChatOpenAI } from "@langchain/openai";
import { ChatGroq } from '@langchain/groq';
import config from "../config/config.js";

export const geminiModel = new ChatGoogle({
    model: config.FLASH_MODEL,
    maxRetries: 0,
    apiKey: config.GOOGLE_API_KEY || "not-configured",
});

export const mistralModel = new ChatMistralAI({
    model: "mistral-small-latest",
    maxRetries: 0,
    apiKey: config.MistralAI_API_KEY || "not-configured",
});

export const cohereModel = new ChatCohere({
    model: 'command-a-03-2025',
    maxRetries: 0,
    apiKey: config.COHERE_API_KEY || "not-configured",
});

export const groqModel = new ChatGroq({
    model: "openai/gpt-oss-120b",
    maxRetries: 0,
    apiKey: config.GROQ_API_KEY || "not-configured",
});

export const llamaModel = groqModel;

export const deepseekModel = new ChatOpenAI({
    modelName: "deepseek/deepseek-chat",
    maxRetries: 0,
    apiKey: config.OPENROUTER_API_KEY || "not-configured",
    configuration: {
        baseURL: "https://openrouter.ai/api/v1",
    },
});

export const claudeModel = new ChatOpenAI({
    modelName: "anthropic/claude-3.5-haiku",
    maxRetries: 0,
    apiKey: config.OPENROUTER_API_KEY || "not-configured",
    configuration: {
        baseURL: "https://openrouter.ai/api/v1",
    },
});

export const gptModel = new ChatOpenAI({
    modelName: "openai/gpt-4o-mini",
    maxRetries: 0,
    apiKey: config.OPENROUTER_API_KEY || "not-configured",
    configuration: {
        baseURL: "https://openrouter.ai/api/v1",
    },
});

