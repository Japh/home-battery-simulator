// Does jobs away from the page. Only background.js may start it: from a blob, so that the page's content
// security policy covers it.

import { answerJob } from './jobs.js';

self.addEventListener('message', ({ data }) => answerJob(data, (reply) => self.postMessage(reply)));
