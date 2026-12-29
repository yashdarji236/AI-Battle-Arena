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

test('long quota waits do not cause immediate retries', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429, headers: { 'Retry-After': '60' } }));
    const result = await answerWithFallback('gemini', async () => '', () => askFlashDirect('Hi', 'test'));
    assert.equal(result.failed, true);
    assert.equal(fetch.mock.callCount(), 1);
});

test('model alias missing uses a pinned Flash version', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async url => url.includes('latest')
        ? Response.json({}, {status: 404})
        : Response.json({candidates:[{content:{parts:[{text:'ok'}]}}]}));
    assert.equal(await askFlashDirect('Hi', 'test'), 'ok');
    assert.match(fetch.mock.calls[1].arguments[0], /gemini-3.6-flash/);
});

test('503 retries the identical prompt on another Flash model', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async url => url.includes('flash-latest')
        ? Response.json({}, {status:503})
        : Response.json({candidates:[{content:{parts:[{text:'recovered'}]}}]}));
    assert.equal(await askFlashDirect('hello', 'test'), 'recovered');
    assert.equal(fetch.mock.callCount(), 2);
    const [first, next] = fetch.mock.calls;
    assert.match(next.arguments[0], /gemini-3\.6-flash:generateContent$/);
    assert.equal(first.arguments[1].body, next.arguments[1].body);
});

test('no key means no network call by default', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
    await assert.rejects(askFlashDirect('hello', ' '), /missing/);
    assert.equal(fetch.mock.callCount(), 0);
});

test('explicit alternative Flash route uses its own key and original question', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (!url.includes('openrouter.ai')) return Response.json({}, {status:403});
        assert.equal(options.headers.Authorization, 'Bearer secondary');
        assert.equal(JSON.parse(options.body).messages[0].content, 'hello');
        return Response.json({choices:[{message:{content:'backup answer'}}]});
    });
    assert.equal(await askFlashDirect('hello','primary',undefined,'secondary'), 'backup answer');
    assert.equal(fetch.mock.callCount(), 2);
});

test('blocked content is never forwarded', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({promptFeedback:{blockReason:'SAFETY'}}));
    await assert.rejects(askFlashDirect('hello','primary',undefined,'secondary'), /declined/);
    assert.equal(fetch.mock.callCount(), 1);
});

test('two 503s stop after two attempts and preserve the other model', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}, {status:503}));
    const run = id => answerWithFallback(id, async () => 'original', () => askFlashDirect('hi','test','gemini-3.6-flash'));
    const [a,b] = await Promise.all([run('gemini'),run('cohere')]);
    assert.equal(a.failed, true);
    assert.equal(b.text, 'original');
    assert.equal(fetch.mock.callCount(), 2);
    assert.match(fetch.mock.calls[1].arguments[0], /gemini-3\.7-flash:/);
});

test('a long 503 Retry-After avoids an early second call', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({}, {status:503, headers:{'Retry-After':'60'}}));
    await assert.rejects(askFlashDirect('hi', 'test'), /temporarily/);
    assert.equal(fetch.mock.callCount(), 1);
});
