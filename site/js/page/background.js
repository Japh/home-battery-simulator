// Starts the workers that read files and work out answers, for lane.js.
//
// The page promises that nothing in a meter file is sent anywhere, and its content security policy enforces
// that. A worker started from its own address would not be under the page's policy. One started from a blob is,
// so worker.js is only ever loaded from inside a blob. If a browser cannot do that, the jobs run on the page
// itself, which is slower to respond but under the same policy.

import { answerJob } from './jobs.js';

const PATIENCE = 10000; // ms for a worker to start

function openWorker() {
  const address = JSON.stringify(new URL('worker.js', import.meta.url).href);
  // A plain `import ... from` does not work inside a blob in every browser.
  const source = `import(${address}).then(() => postMessage('ready'), () => postMessage('failed'));`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const forget = () => URL.revokeObjectURL(url);
  try {
    return { worker: new Worker(url, { type: 'module' }), forget };
  } catch (error) {
    forget();
    throw error;
  }
}

// Gives a function that makes something with the parts of a Worker that lane.js uses. Once a worker could not
// be started, every later one runs on the page.
export function createBackground({ open = openWorker, answer = answerJob, patience = PATIENCE } = {}) {
  let isPageOnly = false;

  // With `orPage` false nothing runs on the page: without a worker there is an error instead. That is for what can be left out.
  return function createWorker({ orPage = true } = {}) {
    const listeners = { message: [], error: [], messageerror: [] };
    const tell = (type, event) => { if (!isStopped) for (const listener of listeners[type]) listener(event); };
    let isStopped = false;
    let waiting = []; // messages from before it was ready, or null
    let send = null;
    let opened = null;
    let timer = null;

    function begin(how) {
      send = how;
      clearTimeout(timer);
      opened?.forget();
      const held = waiting;
      waiting = null;
      held.forEach(send);
    }

    // The pause lets the page show what it is doing before a long job.
    const runOnPage = (message) => setTimeout(() => {
      if (isStopped) return;
      if (orPage) answer(message, (data) => tell('message', { data }));
      else tell('error', {});
    });

    function giveUp() {
      if (!waiting || isStopped) return;
      opened?.worker.terminate();
      isPageOnly = true;
      begin(runOnPage);
    }

    if (isPageOnly) {
      begin(runOnPage);
    } else {
      try {
        opened = open();
        const { worker } = opened;
        worker.addEventListener('message', (event) => {
          if (!waiting) tell('message', event);
          else if (event.data === 'ready') begin((message) => worker.postMessage(message));
          else giveUp();
        });
        for (const type of ['error', 'messageerror']) {
          worker.addEventListener(type, (event) => (waiting ? giveUp() : tell(type, event)));
        }
        timer = setTimeout(giveUp, patience);
      } catch {
        giveUp();
      }
    }

    return {
      addEventListener: (type, listener) => listeners[type].push(listener),
      postMessage: (message) => (waiting ? waiting.push(message) : send(message)),
      terminate() {
        isStopped = true;
        clearTimeout(timer);
        opened?.worker.terminate();
        opened?.forget();
      }
    };
  };
}
