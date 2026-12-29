// Send once. Race the normal response against the persisted reply, never a second POST.
export async function requestBattle(base, battle, signal) {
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...battle, requestId }),
        signal: controller.signal
      }).then(async response => {
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          const reason = new Error(error.details || error.error || `HTTP ${response.status}`);
          if ([502, 503, 504].includes(response.status)) throw reason;
          reject(reason);
          return;
        }
        const data = await response.json();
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
