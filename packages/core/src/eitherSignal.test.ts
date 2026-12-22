// The signal that follows the caller's stop and the SDK's own, read in a browser that has `AbortSignal.any` and in
// one that lacks it, as Safari before 17.4 does, a web account's answer without that method, and a page's signal,
// passed to every question, that keeps no listener once each question ended, while the visitor's Stop still
// reaches a question's request.

import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { eitherSignal } from './eitherSignal.ts';
import { createChatGuard } from './guards/chatGuard.ts';
import { runConversation } from './toolLoop.ts';
import type { ProviderSession } from './types.ts';
import { webSession } from './webAccounts/openAiCompatibleSession.ts';

function withoutAny(t: TestContext): void {
  const native = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
  Reflect.deleteProperty(AbortSignal, 'any');
  t.after(() => Object.defineProperty(AbortSignal, 'any', native));
}

const listeners = (signal: AbortSignal) => getEventListeners(signal, 'abort').length;

for (const browser of ['with AbortSignal.any', 'without AbortSignal.any']) {
  test(`${browser}, the first of the two to abort gives its reason, once`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    for (const first of ['callers', 'own'] as const) {
      const stops = { callers: new AbortController(), own: new AbortController() };
      const { signal } = eitherSignal(stops.callers.signal, stops.own.signal);
      let aborts = 0;
      signal.addEventListener('abort', () => {
        aborts += 1;
      });
      assert.equal(signal.aborted, false);
      stops[first].abort(`${first} stopped`);
      assert.equal(signal.reason, `${first} stopped`);
      // The signal that did not abort keeps no listener.
      assert.equal(listeners(stops[first === 'own' ? 'callers' : 'own'].signal), 0);
      stops.callers.abort('too late');
      stops.own.abort('too late');
      assert.equal(signal.reason, `${first} stopped`);
      assert.equal(aborts, 1);
    }
  });

  // Each listener reads the reason from its own signal: Node.js gives `event.currentTarget` only to a signal's first
  // listener, and `null` to the next ones.
  test(`${browser}, two joins on one signal both abort with its reason`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    const page = new AbortController();
    const first = eitherSignal(page.signal, new AbortController().signal);
    const second = eitherSignal(page.signal, new AbortController().signal);
    page.abort('Stop');
    assert.equal(first.signal.reason, 'Stop');
    assert.equal(second.signal.reason, 'Stop');
    assert.equal(listeners(page.signal), 0);
  });

  test(`${browser}, a signal aborted before counts at once, and no caller's signal leaves the SDK's own`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    const open = new AbortController().signal;
    assert.equal(eitherSignal(AbortSignal.abort('callers'), open).signal.reason, 'callers');
    assert.equal(eitherSignal(open, AbortSignal.abort('own')).signal.reason, 'own');
    assert.equal(listeners(open), 0);
    assert.equal(eitherSignal(AbortSignal.abort('callers'), AbortSignal.abort('own')).signal.reason, 'callers');
    assert.equal(eitherSignal(undefined, open).signal, open);
  });

  test(`${browser}, a released join keeps no listener on either signal, released once or twice`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    const stops = { callers: new AbortController(), own: new AbortController() };
    const { signal, release } = eitherSignal(stops.callers.signal, stops.own.signal);
    release();
    release();
    assert.equal(signal.aborted, false);
    assert.equal(listeners(stops.callers.signal), 0);
    assert.equal(listeners(stops.own.signal), 0);
    eitherSignal(undefined, stops.own.signal).release();
    assert.equal(stops.own.signal.aborted, false);
  });
}

function bookshop() {
  const answer = 'data: {"choices":[{"delta":{"content":"Try Piranesi."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  return webSession({
    providerId: 'openrouter',
    providerName: 'OpenRouter',
    model: 'openrouter/auto',
    endpoint: 'https://openrouter.test/v1/chat/completions',
    credential: async () => ({ account: 'openrouter', key: 'key-1' }),
    renew: async () => null,
    onRefused: () => undefined,
    fetch: async () => new Response(answer, { headers: { 'content-type': 'text/event-stream' } }),
  });
}

const messages = [{ role: 'user' as const, content: 'A calm book' }];

test('a web account answers a guarded question without AbortSignal.any', async (t) => {
  withoutAny(t);
  const { signal } = new AbortController();
  assert.deepEqual(await runConversation({ session: bookshop(), messages, signal, guard: createChatGuard() }), [
    { role: 'assistant', content: 'Try Piranesi.' },
  ]);
});

test('a page that passes one signal to every question keeps no listener on it, without AbortSignal.any', async (t) => {
  withoutAny(t);
  const session = bookshop();
  const page = new AbortController();
  for (let question = 0; question < 3; question += 1) {
    await runConversation({ session, messages, signal: page.signal, guard: createChatGuard() });
    await session.chat({ messages, signal: page.signal });
  }
  assert.equal(listeners(page.signal), 0);
});

test('the visitor\'s Stop reaches a guarded question\'s request while it waits, without AbortSignal.any', async (t) => {
  withoutAny(t);
  const sent: AbortSignal[] = [];
  const session: ProviderSession = {
    providerId: 'p',
    model: 'm',
    // A provider that has not answered yet: only the request's signal ends the wait.
    chat: (request) => new Promise((_resolve, reject) => {
      sent.push(request.signal!);
      request.signal?.addEventListener('abort', () => reject(request.signal?.reason));
    }),
  };
  const page = new AbortController();
  const run = runConversation({ session, messages, signal: page.signal, guard: createChatGuard() });
  await new Promise((resolve) => setImmediate(resolve));
  page.abort('Stop');
  await assert.rejects(run);
  assert.equal(sent[0].reason, 'Stop');
  assert.equal(listeners(page.signal), 0);
});
