import test from 'node:test';
import assert from 'node:assert/strict';
import {runPair, Declined} from '../src/ai/rotation.ts';

const ids = ['gemini','groq','cohere','mistral','deepseek','gpt','claude'];
test('402 and 503 followed by blank and status text rotate only the failed side',async () => {
    const calls = [];
    const [a,b] = await runPair('mistral','cohere',ids,async id => {
        calls.push(id);
        if (id === 'mistral' || id === 'gemini') throw new Error('API error');
        if (id === 'groq') return ' ';
        if (id === 'deepseek') return '[DEEPSEEK Model Status]: API error';
        return 'ok';
    });
    assert.equal(a.model,'gpt');
    assert.equal(b.model,'cohere');
    assert.deepEqual(calls,['mistral','cohere','gemini','groq','deepseek','gpt']);
});

test('both sides share a finite list of unique replacements',async () => {
    const calls = [];
    const results = await runPair('mistral','cohere',ids,async id => {
        calls.push(id);
        throw new Error('offline');
    });
    assert.equal(calls.length,ids.length);
    assert.equal(new Set(calls).size,ids.length);
    assert.ok(results.every(r => r.failed));
});

test('no keys and policy declines stop safely',async () => {
    let count = 0;
    const decline = async () => { count++; throw new Declined(); };
    await runPair('cohere','groq',[],decline);
    assert.equal(count,0);
    await runPair('cohere','groq',ids,decline);
    assert.equal(count,2);
});

test('hung requests are aborted while the other reply appears immediately',async t => {
    t.mock.timers.enable({apis:['setTimeout']});
    let signal;
    const events = [];
    const pending = runPair('mistral','cohere',ids,async (id,s) => {
        if (id === 'mistral') { signal = s; return new Promise(()=>{}); }
        return id;
    },e=>events.push(e));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(events.at(-1).text,'cohere');
    t.mock.timers.tick(10000);
    const [a,b] = await pending;
    assert.ok(signal.aborted);
    assert.equal(a.model,'gemini');
    assert.equal(b.text,'cohere');
});
