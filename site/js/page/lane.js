// Hands jobs to a worker so that only the latest one counts. A slow earlier job can never answer after
// a later one: its promise gives STALE, whenever it finishes.

export const STALE = Symbol('stale');

export function createLane(createWorker) {
  let worker = null;
  let count = 0;
  let running = null; // { number, settle }
  let waiting = null; // { number, settle, job, input }

  function start(task) {
    running = task;
    if (!worker) {
      worker = createWorker();
      const own = worker;
      worker.addEventListener('message', ({ data }) => { if (own === worker && data.number === running?.number) finish(data); });
      worker.addEventListener('error', () => { if (own === worker) fail(); });
      worker.addEventListener('messageerror', () => { if (own === worker) fail(); });
    }
    worker.postMessage({ number: task.number, job: task.job, input: task.input });
  }

  // The worker could not be loaded or ran out of memory.
  function fail() {
    worker.terminate();
    worker = null;
    finish({ error: { name: 'Error', code: null, details: {} } });
  }

  function finish(outcome) {
    const { settle } = running;
    running = null;
    if (waiting) {
      const next = waiting;
      waiting = null;
      settle(STALE);
      start(next);
    } else {
      settle(outcome);
    }
  }

  return {
    // Gives { result }, { error: { name, code, details } } or STALE.
    run(job, input) {
      return new Promise((settle) => {
        const task = { number: ++count, settle, job, input };
        waiting?.settle(STALE);
        waiting = null;
        if (running) waiting = task;
        else start(task);
      });
    },
    // Stops everything at once.
    stop() {
      worker?.terminate();
      worker = null;
      waiting?.settle(STALE);
      running?.settle(STALE);
      waiting = null;
      running = null;
    }
  };
}
