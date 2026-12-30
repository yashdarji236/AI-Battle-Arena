// Send once. Race the normal response against the persisted reply, never a second POST.
export async function requestBattle(base, battle, signal, onProgress) {
  const requestId = crypto.randomUUID();
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timeout = setTimeout(stop, 120000);
  let timer;
  let failure;

  const checkSaved = async (resolve) => {
    if (controller.signal.aborted) return;
    try {
      const response = await fetch(
        `${base}/api/chats/${encodeURIComponent(battle.chatId)}/replies/${requestId}`,
        { signal: controller.signal, cache: 'no-store' }
      );
      if (response.status === 200) {
        const reply = await response.json();
        if (reply.requestId === requestId && reply.role === 'assistant') {
          resolve(reply);
          return;
        }
      }
    } catch {
      // A failed status check must not interrupt the original request.
    }
    if (!controller.signal.aborted) timer = setTimeout(checkSaved, 4000, resolve);
  };

  try {
    return await new Promise((resolve, reject) => {
      controller.signal.addEventListener('abort', () => {
        reject(failure || new Error('Timed out waiting for the battle result.'));
      }, { once: true });
      timer = setTimeout(checkSaved, 6000, resolve);
      fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
        body: JSON.stringify({ ...battle, requestId }),
        signal: controller.signal
      }).then(async response => {
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          const reason = new Error(error.error || `HTTP ${response.status}`);
          if ([502, 503, 504].includes(response.status)) throw reason;
          reject(reason);
          return;
        }
        const data = response.headers?.get('content-type')?.includes('application/x-ndjson')
          ? await readBattle(response, update => {
              if (!controller.signal.aborted) onProgress?.(update);
            })
          : await response.json();
        if (!data || (data.solution_1 == null && data.solution_2 == null)) {
          throw new Error('Incomplete battle response');
        }
        resolve(data);
      }).catch(error => { failure = error; });
    });
  } finally {
    clearTimeout(timeout);
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    stop();
  }
}

// Lines may cross network chunks, including inside a multibyte character.
async function readBattle(response, report) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += value ?? '';
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'progress') report(event);
        if (event.type === 'done') return event.data;
        if (event.type === 'error') throw new Error('Battle interrupted.');
      }
      if (done) throw new Error('Connection closed before the final result.');
    }
  } finally {
    reader.releaseLock();
  }
}
