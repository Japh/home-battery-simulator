import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackground } from '../site/js/page/background.js';
import { answerJob } from '../site/js/page/jobs.js';
import { createLane, STALE } from '../site/js/page/lane.js';

// Stands in for a worker that is started from a blob.
function fakeWorker() {
  const listeners = {};
  const fake = {
    sent: [], isStopped: false, isForgotten: false,
    emit: (type, data) => listeners[type]({ data }),
    worker: {
      addEventListener: (type, listener) => { listeners[type] = listener; },
      postMessage: (message) => fake.sent.push(message),
      terminate: () => { fake.isStopped = true; }
    },
    forget: () => { fake.isForgotten = true; }
  };
  return fake;
}
const onPage = ({ number, input }, reply) => reply({ number, result: `page ${input}` });

test('messages wait until the worker is ready', async () => {
  const fake = fakeWorker();
  const lane = createLane(createBackground({ open: () => fake, answer: onPage }));
  const job = lane.run('read', 1);
  assert.deepEqual([fake.sent.length, fake.isForgotten], [0, false]);
  fake.emit('message', 'ready');
  assert.deepEqual([fake.sent.map(({ input }) => input), fake.isForgotten], [[1], true]);
  fake.emit('message', { number: fake.sent[0].number, result: 'worker 1' });
  assert.equal((await job).result, 'worker 1');
});

test('a worker that cannot start leaves its job to the page, and so do later ones', async () => {
  const failures = {
    import: (fake) => fake.emit('message', 'failed'), blocked: (fake) => fake.emit('error'), slow: () => {}, refused: () => {}
  };
  for (const [name, fail] of Object.entries(failures)) {
    const fakes = [];
    const open = () => {
      const fake = fakeWorker();
      fakes.push(fake);
      if (name === 'refused') throw new Error('no workers here');
      return fake;
    };
    const createWorker = createBackground({ open, answer: onPage, patience: name === 'slow' ? 5 : 60000 });
    const lane = createLane(createWorker);
    const job = lane.run('read', 1);
    fail(fakes[0]);
    assert.equal((await job).result, 'page 1', name);
    if (name !== 'refused') assert.deepEqual([fakes[0].isStopped, fakes[0].isForgotten], [true, true], name);
    assert.equal((await createLane(createWorker).run('read', 2)).result, 'page 2', name);
    assert.equal(fakes.length, 1, name);
  }
});

test('on the page too, only the latest job counts and stopped ones stay silent', async () => {
  const open = () => { throw new Error('no workers here'); };
  const lane = createLane(createBackground({ open, answer: onPage }));
  const jobs = [1, 2, 3].map((input) => lane.run('read', input));
  assert.deepEqual([await jobs[0], await jobs[1], (await jobs[2]).result], [STALE, STALE, 'page 3']);
  const stopped = lane.run('read', 4);
  lane.stop();
  assert.equal(await stopped, STALE);
  assert.equal((await lane.run('read', 5)).result, 'page 5');
});

test('a worker that breaks after it started is an error, not a reason to repeat the job on the page', async () => {
  const fake = fakeWorker();
  const lane = createLane(createBackground({ open: () => fake, answer: onPage }));
  const job = lane.run('read', 1);
  fake.emit('message', 'ready');
  fake.emit('error');
  assert.equal((await job).error.code, null);
});

test('errors keep their code and details', async () => {
  const replies = [];
  await answerJob({ number: 7, job: 'read', input: { id: 1, file: { text: async () => '' }, zone: 'UTC' } }, (reply) => replies.push(reply));
  assert.deepEqual(replies, [{ number: 7, error: { name: 'InputError', code: 'empty-file', details: {} } }]);
});

test('work that can be left out gives an error when no worker can start, and never runs on the page', async () => {
  const create = createBackground({ open: () => { throw new Error('blocked'); }, answer: () => assert.fail('it ran on the page') });
  for (let i = 0; i < 2; i++) assert.ok((await createLane(() => create({ orPage: false })).run('exampleYear', {})).error);
});
