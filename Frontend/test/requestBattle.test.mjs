import test from 'node:test';
import assert from 'node:assert/strict';
import { requestBattle } from '../src/utils/requestBattle.mjs';

const battle = { chatId: 'chat_1', problem: 'hello' };
const result = { role: 'assistant', solution_1: 'A', solution_2: 'B' };

test('renders the POST result without waiting for a status check', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  assert.deepEqual(await requestBattle('', battle, new AbortController().signal), result);
  assert.equal(fetch.mock.callCount(), 1);
});

for (const stalled of [true, false]) {
  test('recovers only this submission after a ' + (stalled ? 'stalled' : 'lost') + ' response', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let id, posts = 0, checks = 0;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      if (options.method === 'POST') {
        posts++;
        id = JSON.parse(options.body).requestId;
        if (stalled) return new Promise(() => {});
        throw new Error('disconnected');
      }
      assert.equal(url, '/api/chats/chat_1/replies/' + id);
      return Response.json({ ...result, requestId: ++checks === 1 ? 'previous' : id });
    });
    const pending = requestBattle('', battle, new AbortController().signal);
    t.mock.timers.tick(6000);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(4000);
    assert.deepEqual(await pending, { ...result, requestId: id });
    assert.equal(posts, 1);
    assert.equal(checks, 2);
  });
}

test('cancel stops the outstanding request', async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const pending = requestBattle('', battle, controller.signal);
  controller.abort();
  await assert.rejects(pending);
  assert.ok(fetch.mock.calls[0].arguments[1].signal.aborted);
});

test('validation errors surface immediately', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Invalid prompt' }, { status: 400 }));
  await assert.rejects(requestBattle('', battle, new AbortController().signal), /Invalid prompt/);
});

test('a split UTF-8 answer arrives before the final verdict', async t => {
  let stream;
  const body = new ReadableStream({start(controller){stream = controller;}});
  t.mock.method(globalThis, 'fetch', async () => new Response(body,{headers:{'content-type':'application/x-ndjson'}}));
  const events = [];
  const pending = requestBattle('',battle,new AbortController().signal,e=>events.push(e));
  const encoder = new TextEncoder();
  const line = encoder.encode(JSON.stringify({type:'progress',side:'B',model:'groq',text:'hello 👋'})+'\n');
  stream.enqueue(line.slice(0,-5));
  stream.enqueue(line.slice(-5));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(events[0].text,'hello 👋');
  stream.enqueue(encoder.encode(JSON.stringify({type:'done',data:result})+'\n'));
  stream.close();
  assert.deepEqual(await pending,result);
});
