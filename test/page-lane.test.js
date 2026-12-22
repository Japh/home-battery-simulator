import test from 'node:test';
import assert from 'node:assert/strict';
import { createLane, STALE } from '../site/js/page/lane.js';

// Stands in for a Worker. Its jobs finish when the test says so.
function fakeWorkers() {
  const workers = [];
  const createWorker = () => {
    const listeners = {};
    const worker = {
      sent: [], isStopped: false,
      addEventListener: (type, listener) => { listeners[type] = listener; },
      postMessage: (message) => worker.sent.push(message),
      terminate: () => { worker.isStopped = true; },
      answer: (index, result) => listeners.message({ data: { number: worker.sent[index].number, result } }),
      break: () => listeners.error({})
    };
    workers.push(worker);
    return worker;
  };
  return { workers, createWorker };
}

test('a slow earlier job cannot answer after a later one', async () => {
  const { workers, createWorker } = fakeWorkers();
  const lane = createLane(createWorker);
  const jobs = ['a', 'b', 'c'].map((input) => lane.run('job', input));
  const [worker] = workers;
  assert.equal(worker.sent.length, 1);
  assert.equal(await jobs[1], STALE); // never started
  worker.answer(0, 'A');
  assert.equal(await jobs[0], STALE); // finished, but too late
  assert.deepEqual(worker.sent.map(({ input }) => input), ['a', 'c']);
  worker.answer(1, 'C');
  assert.equal((await jobs[2]).result, 'C');
  assert.equal(workers.length, 1);
});

test('stopping ends the running job, and a late message from it is ignored', async () => {
  const { workers, createWorker } = fakeWorkers();
  const lane = createLane(createWorker);
  const first = lane.run('job', 1);
  lane.stop();
  assert.equal(await first, STALE);
  assert.equal(workers[0].isStopped, true);
  const second = lane.run('job', 2);
  workers[0].answer(0, 'old');
  workers[1].answer(0, 'new');
  assert.equal((await second).result, 'new');
});

test('a worker that breaks gives an error, and the next job gets a new one', async () => {
  const { workers, createWorker } = fakeWorkers();
  const lane = createLane(createWorker);
  const first = lane.run('job', 1);
  workers[0].break();
  assert.equal((await first).error.code, null);
  const second = lane.run('job', 2);
  workers[1].answer(0, 'fine');
  assert.equal((await second).result, 'fine');
});
