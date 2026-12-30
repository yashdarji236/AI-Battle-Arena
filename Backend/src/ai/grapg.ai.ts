import { StateGraph, StateSchema, START, END, type GraphNode } from "@langchain/langgraph";
import { geminiModel, mistralModel, cohereModel, groqModel, deepseekModel, claudeModel, gptModel } from "./models.ai.js";
import { judgeBattle } from "./judge.js";
import z from "zod";
import config from "../config/config.js";
import { runPair, Declined, type Update } from "./rotation.js";
import { askFlashDirect } from "./fallback.js";

const state = new StateSchema({
    problem: z.string().default(""),
    modelA: z.string().default("mistral"),
    modelB: z.string().default("cohere"),
    solution_1: z.string().default(""),
    solution_2: z.string().default(""),
    unscored: z.boolean().default(false),
    failedA: z.boolean().default(false),
    failedB: z.boolean().default(false),
    attempted: z.array(z.string()).default([]),
    judge: z.object({
        model: z.string().optional(),
        solution_1_score: z.number().default(0),
        solution_2_score: z.number().default(0),
        solution_1_reasoing: z.string().default(""),
        solution_2_resoning: z.string().default("")
    })
});

function getModelInstance(modelId: string) {
    switch (modelId) {
        case 'gemini':
            return geminiModel;
        case 'mistral':
            return mistralModel;
        case 'cohere':
            return cohereModel;
        case 'groq':
        case 'llama':
            return groqModel; 
        case 'deepseek':
            return deepseekModel;
        case 'claude':
            return claudeModel;
        case 'gpt':
            return gptModel;
        default:
            return mistralModel;
    }
}

function configuredModels() {
    const keys: Record<string, string> = {
        gemini: config.GOOGLE_API_KEY || (config.ROUTE_FLASH ? config.OPENROUTER_API_KEY : ""),
        groq: config.GROQ_API_KEY, cohere: config.COHERE_API_KEY, mistral: config.MistralAI_API_KEY,
        deepseek: config.OPENROUTER_API_KEY, gpt: config.OPENROUTER_API_KEY, claude: config.OPENROUTER_API_KEY
    };
    return Object.keys(keys).filter(id => keys[id]?.trim());
}

async function invokeModel(id: string, prompt: string, signal: AbortSignal): Promise<string> {
    if (id === "gemini") return askFlashDirect(prompt, config.GOOGLE_API_KEY,
        config.FLASH_MODEL, config.ROUTE_FLASH ? config.OPENROUTER_API_KEY : "", signal);
    const res = await getModelInstance(id).invoke(prompt, { signal });
    const meta = res.response_metadata ?? {};
    if (/content_filter|safety|blocked/i.test(String(meta.finish_reason ?? meta.finishReason))
        || res.additional_kwargs?.refusal) throw new Declined();
    if (typeof res.text === "string" && res.text.trim()) return res.text;
    if (typeof res.content === "string") return res.content;
    if (!Array.isArray(res.content)) return "";
    return res.content.map((part: any) => typeof part === "string" ? part :
        (part.type === "text" && typeof part.text === "string" ? part.text : "")).join("\n");
}

const solutionNode: GraphNode<typeof state> = async (state, runtime) => {
    const attempted: string[] = [];
    const invoke = (id: string, signal: AbortSignal) => {
        attempted.push(id);
        return invokeModel(id, state.problem, signal);
    };
    const [a, b] = await runPair(state.modelA, state.modelB, configuredModels(), invoke,
        runtime.configurable?.onAnswer);
    if (a.failed && b.failed) {
        a.text = "No model returned an answer. Please try again later.";
        b.text = "";
    }
    return {
        attempted,
        modelA: a.model,
        modelB: b.model,
        solution_1: a.text,
        solution_2: b.text,
        failedA: a.failed,
        failedB: b.failed
    };
};

const judgeNode: GraphNode<typeof state> = async (state) => {
    const { modelA, modelB } = state;
    const skip = (reason: string) => {
        return { unscored: true, judge: {
            solution_1_score: 0, solution_2_score: 0,
            solution_1_reasoing: reason, solution_2_resoning: reason
        } };
    }
    if (state.failedA || state.failedB) return skip("One response is missing.");
    if (modelA === modelB) return skip("Both responses came from the same model.");
    const judge = await judgeBattle(state, configuredModels(), invokeModel);
    return judge ? { judge } : skip("No judge returned a valid verdict. Both answers are available.");
};

const graph = new StateGraph(state)
    .addNode("solution", solutionNode)
    .addNode("judge_node", judgeNode)
    .addEdge(START, "solution")
    .addEdge("solution", "judge_node")
    .addEdge("judge_node", END)
    .compile();

export default async function runGraph(problem: string, modelA: string, modelB: string, onAnswer?: (update: Update) => void) {
    const result = await graph.invoke({
        problem: problem,
        modelA: modelA,
        modelB: modelB
    }, { configurable: { onAnswer } });

    const { attempted: _attempted, ...publicResult } = result;
    return publicResult;
}
