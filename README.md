# AI Battle Arena

**Send one prompt to two AI models, compare their answers side by side, and see how a third model scores them.**

[Live demo](https://ai-battle-arena-tan.vercel.app/) · [Local setup](#local-setup) · [Model configuration](#model-configuration) · [API](#api) · [Tests](#tests)

AI Battle Arena runs two models in parallel. Each answer appears as soon as it is ready, so you can start reading while the other model is still working. After both finish, the judge scores each answer out of 10 and explains its decision. You can also record your own verdict.

## Try a battle

1. Open the [demo](https://ai-battle-arena-tan.vercel.app/) and enter the arena.
2. Select two different models and submit the same question to both.
3. Compare the answers, expand the judge's reasoning, and vote for A, B, both, or neither.

Try a prompt with an edge case you can check yourself.

> Write a JavaScript function that returns the second-largest distinct number in an array. Explain the time complexity and show what happens for [5, 5, 3], [-4, -2, -9], and [7, 7].

For a useful comparison, check whether each answer handles duplicate values, negative numbers, and an array with only one distinct value.

## How a battle works

```mermaid
flowchart TD
    P[One prompt] --> A[Assistant A]
    P --> B[Assistant B]
    A --> R[Show each answer when ready]
    B --> R
    R --> C{Two distinct models answered?}
    C -->|Yes| J[Judge anonymous answers]
    C -->|No| U[Keep available answers unscored]
    J --> V{Valid scores and reasons?}
    V -->|Yes| S[Show scores and reasoning]
    V -->|No| F{Another judge available?}
    F -->|Yes| J
    F -->|No| U
    S --> H[Save battle history]
    U --> H
```

- **Answer fallback.** If one model times out, fails, or returns empty text, only that side switches to another configured model. The two sides share a list of unused alternatives. The next battle starts with your selections again.
- **Model identity.** Each card keeps the name and icon you selected. Expand **Fallback used** to see who actually answered. The verdict and statistics use the answering models.
- **Judge fallback.** The judge sees the answers in randomized order without model names. The arena prefers an independent judge. If necessary, a contestant can judge, and the interface identifies it. Invalid scores or missing explanations trigger another attempt within a 30-second judging budget.
- **History and recovery.** MongoDB stores completed battles and manual votes. If the original response stalls, the browser can retrieve the saved result by request ID without sending the prompt again.

The dashboard combines initial model statistics with saved results. For counts based only on saved battles, use `GET /api/stats`. Unscored battles and same-model comparisons are excluded from those counts.

## Local setup

Use Node.js 24, npm, and a running MongoDB instance or MongoDB Atlas connection. Configure at least two distinct models for a comparison. A third model allows independent judging.

```bash
git clone https://github.com/yashdarji236/AI-Battle-Arena.git
cd AI-Battle-Arena
```

### 1. Configure the backend

Create `Backend/.env`. Replace the sample database URL if you use Atlas. Fill in the provider keys you have and leave the others empty.

```dotenv
MONGO_URL=mongodb://127.0.0.1:27017/ai_battle_arena
CLIENT_URL=http://localhost:5173

GOOGLE_API_KEY=
MISTRAL_API_KEY=
COHERE_API_KEY=
GROQ_API_KEY=
OPENROUTER_API_KEY=

GEMINI_FLASH_MODEL=gemini-flash-latest
ENABLE_OPENROUTER_FLASH=false
```

Keep API keys and database credentials in the backend environment. Never commit populated environment files or put secrets in variables prefixed with `VITE_`.

### 2. Configure the frontend

Create `Frontend/.env.local` with the following value.

```dotenv
VITE_API_BASE_URL=http://localhost:3000
```

**Set this before starting Vite.** If you omit it, the frontend uses the hosted Render backend. Restart Vite after changing the file.

### 3. Start both services

In the first terminal, from the repository root, start Express.

```bash
cd Backend
npm ci
npm run dev
```

In a second terminal, from the repository root, start Vite.

```bash
cd Frontend
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). The [backend health endpoint](http://localhost:3000/) confirms that Express is responding. Test a battle separately to check provider access and persistence.

## Model configuration

The model IDs below are accepted by `POST /api/chat`. Provider model names come from [models.ai.ts](Backend/src/ai/models.ai.ts).

| ID | Provider | Configured model | Backend variable |
| --- | --- | --- | --- |
| `gemini` | Google | `gemini-flash-latest` by default | `GOOGLE_API_KEY` |
| `mistral` | Mistral | `mistral-small-latest` | `MISTRAL_API_KEY` |
| `cohere` | Cohere | `command-a-03-2025` | `COHERE_API_KEY` |
| `groq` | Groq | `openai/gpt-oss-120b` | `GROQ_API_KEY` |
| `deepseek` | OpenRouter | `deepseek/deepseek-chat` | `OPENROUTER_API_KEY` |
| `gpt` | OpenRouter | `openai/gpt-4o-mini` | `OPENROUTER_API_KEY` |
| `claude` | OpenRouter | `anthropic/claude-3.5-haiku` | `OPENROUTER_API_KEY` |

The backend also accepts `GEMINI_API_KEY` as an alternative to `GOOGLE_API_KEY`. Set `ENABLE_OPENROUTER_FLASH=true` to allow Gemini Flash requests through OpenRouter when the direct Google route is unavailable. This option requires an OpenRouter key.

Provider access depends on account permissions, model availability, and quota. A single battle can send the prompt to several providers. Judges also receive both answers. These calls may incur charges.

## API

The local base URL is `http://localhost:3000`. This example works in a browser console on the local frontend and makes a real battle request.

```js
const response = await fetch("http://localhost:3000/api/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    problem: "Explain a JavaScript closure with a short example.",
    modelA: "mistral",
    modelB: "cohere",
    chatId: crypto.randomUUID(),
    requestId: crypto.randomUUID()
  })
})

if (!response.ok) throw new Error(`Battle failed with HTTP ${response.status}`)
const battle = await response.json()
console.log(battle.solution_1, battle.solution_2, battle.judgeWinner)
```

The default response is JSON. Send `Accept: application/x-ndjson` for newline-delimited progress events and a final `done` event. Each completed answer arrives as a unit. The [frontend request helper](Frontend/src/utils/requestBattle.mjs) handles streaming and recovery.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/` | Check that the server responds |
| POST | `/api/chat` | Run a battle and save the result |
| GET | `/api/chats` | List chat IDs, titles, and update times |
| GET | `/api/chats/:chatId` | Read a conversation |
| GET | `/api/chats/:chatId/replies/:requestId` | Recover one saved reply, or return 204 if unavailable |
| POST | `/api/chats` | Create or replace a chat's title and messages |
| POST | `/api/chats/:chatId/verdict` | Record a manual vote using `msgIndex` and `winnerType` |
| GET | `/api/stats` | Aggregate wins, losses, and draws |
| DELETE | `/api/chats/:chatId` | Delete one conversation |
| DELETE | `/api/chats` | Delete every conversation in the connected database |

## Tests

Run these commands from `Backend/` to execute the automated tests and check TypeScript.

```bash
node --import tsx --test
npx tsc --noEmit
```

From `Frontend/`, run the request tests and build the production bundle.

```bash
node --test
npm run build
```

The automated tests simulate provider responses. To check live Gemini access, run `npm run check:flash` from `Backend/`. This sends a small real request using your configured credentials.

## Project guide

| Area | Implementation |
| --- | --- |
| React interface and battle cards | [Arena.jsx](Frontend/src/components/Arena.jsx) |
| Express routes and streamed responses | [app.ts](Backend/src/app.ts) |
| LangGraph battle workflow | [grapg.ai.ts](Backend/src/ai/grapg.ai.ts) |
| Model selection and timeouts | [rotation.ts](Backend/src/ai/rotation.ts) |
| Judge selection and verdict validation | [judge.ts](Backend/src/ai/judge.ts) |
| MongoDB message schema | [chat.schema.ts](Backend/src/db/chat.schema.ts) |

## Deployment notes

Build the frontend from `Frontend/` and publish `dist/`. Set `VITE_API_BASE_URL` to the deployed API origin before building. Configure the host to serve `index.html` for direct visits to `/arena` and `/dashboard`. Start the backend from `Backend/` with `npm start`. The server currently listens on port 3000.

**Shared data warning:** The current API has no per-user authentication or chat ownership checks. Anyone with API access can read or delete shared conversations. Use a separate development database and avoid sensitive prompts. Before opening a deployment to the public, protect the routes, scope chat access by user, restrict bulk deletion, and limit request rates and provider spending.

---

Built by [Yash Darji](https://github.com/yashdarji236) · [Portfolio](https://yash-port-folio-phi.vercel.app/)
