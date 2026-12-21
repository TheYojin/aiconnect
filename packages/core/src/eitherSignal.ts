// One signal for two reasons to stop: the caller's own, such as the visitor's Stop, and one the SDK sets, such as a
// provider that went silent. `AbortSignal.any` joins them, but Safari has it only since 17.4, and a visitor on an
// older browser still has to get an answer, so a controller that follows both takes its place there.
// The browser holds a signal joined by `AbortSignal.any` weakly, so the caller's signal keeps nothing once the work
// that read it ended. The controller that takes its place is held by its listener on the caller's signal until one of
// the two aborts, so a page that passes one signal to every question would keep one listener per question: each join
// is released once the work that reads it ended.

/** The joined signal, and `release`, called once the work that reads the signal ended. */
export interface JoinedSignal {
  signal: AbortSignal;
  release: () => void;
}

const NOTHING_HELD = () => {};

/** A signal that aborts with the first of the two, with its reason, or `own` itself when the caller gave none. */
export function eitherSignal(callers: AbortSignal | undefined, own: AbortSignal): JoinedSignal {
  if (!callers) {
    return { signal: own, release: NOTHING_HELD };
  }
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([callers, own]), release: NOTHING_HELD };
  }
  const joined = new AbortController();
  // Aborting it takes the listeners off both signals.
  const listening = new AbortController();
  const stop = (reason: unknown) => {
    joined.abort(reason);
    listening.abort();
  };
  for (const signal of [callers, own]) {
    // A signal aborted before this one fires no further `abort` event.
    if (signal.aborted) {
      stop(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => stop(signal.reason), { signal: listening.signal });
  }
  return { signal: joined.signal, release: () => listening.abort() };
}
