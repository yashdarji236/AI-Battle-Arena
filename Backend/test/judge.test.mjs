import test from 'node:test';
import assert from 'node:assert/strict';
import {judgeBattle} from '../src/ai/judge.ts';
import {Declined} from '../src/ai/rotation.ts';
const battle = { problem:'question', solution_1:'one', solution_2:'two',
    modelA:'mistral', modelB:'cohere', attempted:['mistral','cohere','deepseek'] };
const ids = ['gemini','mistral','deepseek','groq','cohere'];
const valid = JSON.stringify({first:8,second:5,firstReason:'accurate',secondReason:'incomplete'});

test('unavailable Gemini switches to an independent judge and restores original order',async () => {
    const calls=[];
    const result=await judgeBattle(battle,ids,async (id,prompt)=>{
        calls.push({id,prompt});
        if(id==='gemini') throw new Error('503');
        return '```json\n'+valid+'\n```';
    },true);
    assert.deepEqual(calls.map(c=>c.id),['gemini','groq']);
    assert.doesNotMatch(calls[1].prompt,/mistral|cohere/);
    assert.equal(result.model,'groq');
    assert.equal(result.solution_1_score,5);
    assert.equal(result.solution_1_reasoing,'incomplete');
    assert.equal(result.solution_2_score,8);
});

test('contestant takes over only after independent judges fail validation',async () => {
    const calls=[];
    const result=await judgeBattle(battle,ids,async id=>{
        calls.push(id);
        if(id==='gemini') return valid.replace('8','11');
        if(id==='groq') return valid.replace('accurate',' ');
        if(id==='mistral') return 'Not JSON';
        return valid;
    },false);
    assert.deepEqual(calls,['gemini','groq','mistral','cohere']);
    assert.equal(result.model,'cohere');
    assert.equal(result.solution_1_score,8);
});

test('timeout aborts stuck judge and advances',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    let signal;
    const pending=judgeBattle(battle,ids,async (id,s,abort)=>{
        if(id==='gemini'){signal=abort;return new Promise(()=>{});}
        return valid;
    });
    t.mock.timers.tick(7500);
    assert.equal((await pending).model,'groq');
    assert.ok(signal.aborted);
});

test('exhaustion leaves both answers unscored and explicit declines stop rotation',async ()=>{
    assert.equal(await judgeBattle(battle,ids,async()=>''),null);
    let count=0;
    assert.equal(await judgeBattle(battle,ids,async()=>{count++;throw new Declined();}),null);
    assert.equal(count,1);
});
