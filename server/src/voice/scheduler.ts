/**
 * One synthesis at a time, a short queue of distinct words, and sharing of
 * identical words. No I/O of its own: the worker call, the synthesis cap and
 * the timers are injected.
 *
 * - a word that is running or waiting is joined, not repeated (VOICE-6.2);
 * - at most `maxQueue` distinct words wait; a new word then gets `queue_full`;
 * - a waiting word gives up after `queueWaitMs` (`queue_timeout`);
 * - the synthesis cap is reserved when a call starts (`synth_cap` when spent);
 * - a call that takes longer than `callTimeoutMs` is aborted (`failed: timeout`).
 *
 * Refs: VOICE-6.1 to VOICE-6.5; design section 7.
 */

export type Clock = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export type FailReason = 'unreachable' | 'timeout' | 'status' | 'bad_audio';

/** Thrown by a `SynthRun` to say why it failed. Carries no message text. */
export class WorkerFailure extends Error {
  readonly reason: FailReason;
  constructor(reason: FailReason) {
    super(reason);
    this.name = 'WorkerFailure';
    this.reason = reason;
  }
}

export type SynthRun = (word: string, signal: AbortSignal) => Promise<Uint8Array>;

export type ScheduleResult =
  | { kind: 'ok'; bytes: Uint8Array; shared: boolean }
  | { kind: 'queue_full' }
  | { kind: 'queue_timeout' }
  | { kind: 'synth_cap' }
  | { kind: 'failed'; reason: FailReason };

export type Scheduler = {
  request(word: string): Promise<ScheduleResult>;
  readonly queued: number;
  readonly running: boolean;
};

type Waiting = { word: string; resolve: (r: ScheduleResult) => void; timer: unknown };

export function createScheduler(opts: {
  run: SynthRun;
  reserveSynth: () => boolean;
  maxQueue: number;
  queueWaitMs: number;
  callTimeoutMs: number;
  clock: Clock;
}): Scheduler {
  const { run, reserveSynth, maxQueue, queueWaitMs, callTimeoutMs, clock } = opts;
  const inflight = new Map<string, Promise<ScheduleResult>>();
  const queue: Waiting[] = [];
  let running: string | null = null;

  const finish = (word: string, result: ScheduleResult, resolve: (r: ScheduleResult) => void): void => {
    inflight.delete(word);
    running = null;
    resolve(result);
    next();
  };

  const start = (word: string, resolve: (r: ScheduleResult) => void): void => {
    running = word;
    if (!reserveSynth()) {
      finish(word, { kind: 'synth_cap' }, resolve);
      return;
    }
    const controller = new AbortController();
    let done = false;
    const settle = (result: ScheduleResult): void => {
      if (done) return;
      done = true;
      clock.clearTimeout(timer);
      finish(word, result, resolve);
    };
    const timer = clock.setTimeout(() => {
      controller.abort();
      settle({ kind: 'failed', reason: 'timeout' });
    }, callTimeoutMs);
    let call: Promise<Uint8Array>;
    try {
      call = run(word, controller.signal);
    } catch {
      settle({ kind: 'failed', reason: 'unreachable' });
      return;
    }
    call.then(
      (bytes) => settle({ kind: 'ok', bytes, shared: false }),
      (error: unknown) =>
        settle({
          kind: 'failed',
          reason: error instanceof WorkerFailure ? error.reason : controller.signal.aborted ? 'timeout' : 'unreachable',
        }),
    );
  };

  function next(): void {
    while (running === null) {
      const item = queue.shift();
      if (item === undefined) return;
      clock.clearTimeout(item.timer);
      start(item.word, item.resolve);
    }
  }

  return {
    get queued(): number {
      return queue.length;
    },
    get running(): boolean {
      return running !== null;
    },
    request(word: string): Promise<ScheduleResult> {
      const existing = inflight.get(word);
      if (existing !== undefined) {
        return existing.then((r) => (r.kind === 'ok' ? { ...r, shared: true } : r));
      }
      const idle = running === null && queue.length === 0;
      if (!idle && queue.length >= maxQueue) return Promise.resolve({ kind: 'queue_full' });

      let resolveFn: (r: ScheduleResult) => void = () => undefined;
      const promise = new Promise<ScheduleResult>((resolve) => {
        resolveFn = resolve;
      });
      inflight.set(word, promise);

      if (idle) {
        start(word, resolveFn);
      } else {
        const waiting: Waiting = { word, resolve: resolveFn, timer: null };
        waiting.timer = clock.setTimeout(() => {
          const i = queue.indexOf(waiting);
          if (i === -1) return;
          queue.splice(i, 1);
          inflight.delete(word);
          resolveFn({ kind: 'queue_timeout' });
        }, queueWaitMs);
        queue.push(waiting);
      }
      return promise;
    },
  };
}
