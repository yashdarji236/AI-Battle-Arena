import test from 'node:test';
import assert from 'node:assert/strict';
import { answerWithFallback } from '../src/ai/fallback.ts';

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
