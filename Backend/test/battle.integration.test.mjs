import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import mongoose from 'mongoose';

test('POST /api/chat through Express, graph, persistence and response', async t => {
    Object.assign(process.env, { GOOGLE_API_KEY: '', GEMINI_API_KEY: ' test-only ',
        GROQ_API_KEY: '', OPENROUTER_API_KEY: '', OPENROUTER_API: '', MONGO_URL: '', MISTRAL_API_KEY: 'test', COHERE_API_KEY: 'test', ENABLE_OPENROUTER_FLASH: 'false', GEMINI_FLASH_MODEL: 'gemini-flash-latest' });
    const { default: app } = await import('../src/app.ts');
    const { ChatModel } = await import('../src/db/chat.schema.ts');
    const { mistralModel, cohereModel } = await import('../src/ai/models.ai.ts');
    t.mock.method(mongoose, 'connect', async () => mongoose);
    t.mock.method(ChatModel, 'findOne', async () => null);
    const create = t.mock.method(ChatModel, 'create', async doc => doc);
    t.mock.method(mistralModel, 'invoke', async () => { throw new Error('402'); });
    const working = t.mock.method(cohereModel, 'invoke', async () => ({ content: 'original' }));
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const request = globalThis.fetch;
    let status = 200;
    const flash = t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (typeof url !== 'string' || !url.endsWith('flash-latest:generateContent')) throw new Error('judge offline');
        assert.equal(options.headers['x-goog-api-key'], 'test-only');
        if (JSON.parse(options.body).contents[0].parts[0].text !== 'hello') {
            return Response.json({}, { status: 403 });
        }
        return Response.json({ candidates: [{ content: { parts: [{text: 'recovered'}] } }] }, { status });
    });
    const send = async modelB => {
        const res = await request('http://127.0.0.1:' + server.address().port + '/api/chat', {
            method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({ problem:'hello', modelA:'mistral', modelB, requestId:'req' })
        });
        assert.equal(res.status, 200);
        const data = await res.json();
        const saved = create.mock.calls.at(-1).arguments[0].messages[1];
        assert.equal(data.selectedModelA, 'mistral');
        assert.equal(data.selectedModelB, modelB);
        const stored = new ChatModel({messages:[saved]}).toObject().messages[0];
        assert.equal(stored.selectedModelA, data.selectedModelA);
        assert.equal(stored.selectedModelB, data.selectedModelB);
        assert.equal(stored.modelB, data.modelB);
        assert.equal(saved.modelA, data.modelA);
        assert.equal(saved.solution_1, data.solution_1);
        assert.equal(saved.requestId, 'req');
        return data;
    };
    const mixed = await send("cohere");
    assert.equal(mixed.modelA, "gemini");
    assert.equal(mixed.solution_1, "recovered");
    assert.equal(mixed.solution_2, "original");
    assert.equal(mixed.judgeWinner, "unscored");
    flash.mock.resetCalls();
    working.mock.resetCalls();
    const pair = await send('gemini');
    assert.equal(pair.solution_1, 'original');
    assert.equal(pair.modelA, 'cohere');
    assert.equal(pair.solution_2, 'recovered');
    assert.equal(pair.judgeWinner, 'unscored');
    assert.equal(flash.mock.callCount(), 2);
    working.mock.mockImplementation(async prompt => {
        if (prompt === 'hello') return {content:'original'};
        const input = JSON.parse(prompt.split('\n').at(-1));
        return {content: JSON.stringify({
            first:input.first === 'original' ? 9 : 5,
            second:input.second === 'original' ? 9 : 5,
            firstReason:'First explanation',secondReason:'Second explanation'
        })};
    });
    const scored = await send('cohere');
    assert.equal(scored.judge.model,'cohere');
    assert.equal(scored.judgeWinner,'B');
    assert.equal(scored.solution_1,'recovered');
    assert.equal(scored.solution_2,'original');
    const doc = new ChatModel(create.mock.calls.at(-1).arguments[0]);
    assert.equal(doc.toObject().messages[1].judge.model,'cohere');
    working.mock.resetCalls();
    status = 403;
    const partial = await send('cohere');
    assert.equal(partial.failedA, true);
    assert.doesNotMatch(partial.solution_1, /access|403/);
    assert.equal(partial.solution_2, 'original');
    assert.equal(partial.judgeWinner, 'unscored');
    assert.equal(working.mock.callCount(), 1);

    const streamed = await request('http://127.0.0.1:' + server.address().port + '/api/chat', {
        method: 'POST', headers: {'Content-Type':'application/json',Accept:'application/x-ndjson'},
        body: JSON.stringify({problem:'hello',modelA:'gemini',modelB:'mistral',requestId:'req'})
    });
    const events = (await streamed.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.ok(events.some(e => e.type === 'progress' && e.text === 'original'));
    assert.equal(events.at(-1).type, 'done');
    assert.equal(events.filter(e => e.type === 'done').length, 1);
    working.mock.mockImplementation(async () => ({ content: ' ' }));
    const exhausted = await send('cohere');
    assert.equal(exhausted.isError,true);
    assert.match(exhausted.content, /No model/);
    assert.equal(exhausted.judgeWinner,'unscored');
});
