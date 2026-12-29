import test from 'node:test';
import assert from 'node:assert/strict';
import { answerWithFallback, askFlashDirect } from '../src/ai/fallback.ts';

for (const [title, failures, expected, calls] of [
    ['both succeed', [], ['mistral', 'cohere'], 0],
    ['only A fails', ['mistral'], ['gemini', 'cohere'], 1],
    ['only B fails', ['cohere'], ['mistral', 'gemini'], 1],
    ['both fail', ['mistral', 'cohere'], ['gemini', 'gemini'], 2]
]) {
    test(title, async () => {
        const seen = [];
        const invoke = async id => {
            seen.push(id);
            if (failures.includes(id)) throw new Error('402 billing_no_api_budget_configured');
            return id + ' answer';
        };
        const run = () => Promise.all(['mistral', 'cohere'].map(id => answerWithFallback(id, invoke)));
        const results = await run();
        assert.deepEqual(results.map(r => r.model), expected);
        assert.deepEqual(results.map(r => r.text), expected.map(id => id + ' answer'));
        assert.deepEqual(seen, ['mistral', 'cohere', ...Array(calls).fill('gemini')]);
        seen.length = 0;
        await run();
        assert.deepEqual(seen.slice(0, 2), ['mistral', 'cohere']);
    });
}

test('empty response also triggers fallback', async () => {
    const result = await answerWithFallback('gpt', async id => id === 'gpt' ? ' ' : 'answer');
    assert.deepEqual(result, { model: 'gemini', text: 'answer', failed: false });
});

for (const selected of ['gemini', 'mistral']) {
    test(selected + ' with unavailable Gemini stops safely', async () => {
        const seen = [];
        const result = await answerWithFallback(selected, async id => {
            seen.push(id);
            throw new Error('402 billing details');
        });
        assert.deepEqual(seen, selected === 'gemini' ? ['gemini'] : ['mistral', 'gemini']);
        assert.equal(result.failed, true);
        assert.doesNotMatch(result.text, /402|billing/);
    });
}

test('direct Flash receives the original question only for the failed side', async t => {
    const question = 'What is React?';
    const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.match(url, /gemini-flash-latest:generateContent$/);
        assert.equal(JSON.parse(options.body).contents[0].parts[0].text, question);
        return Response.json({ candidates: [{ content: { parts: [
            { thought: true, text: 'internal' }, { text: 'React is ' }, { text: 'a library.' }
        ] } }] });
    });
    const invoke = async id => {
        if (id === 'cohere') return 'original';
        throw new Error('provider unavailable');
    };
    const retry = () => askFlashDirect(question, 'test-key');
    const [a, b] = await Promise.all(['mistral', 'cohere'].map(id => answerWithFallback(id, invoke, retry)));
    assert.deepEqual(a, { model: 'gemini', text: 'React is a library.', failed: false });
    assert.equal(b.text, 'original');
    assert.equal(fetch.mock.callCount(), 1);
});

test('an empty SDK reply triggers one direct request and handles exhausted quota', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }));
    const result = await answerWithFallback('gemini', async () => '', () => askFlashDirect('Hi', 'test'));
    assert.equal(result.failed, true);
    assert.equal(fetch.mock.callCount(), 1);
});
