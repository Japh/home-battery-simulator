// The details behind one battery's charts, worked out apart from the answer so that it does not have to wait for them.

import { STALE } from './lane.js';

// The quote that the charts are about: the chosen one, or the one the headline is about.
export function shownQuote({ quotes, words }, { quoteId }) {
  return quotes.find(({ id }) => id === quoteId) ?? words.featured;
}

// Gives a function that has what examineBattery() says about a quote of an answer, as { details } or { failed: true }, or
// null while that is being worked out. `done` is called when it is there.
export function createCloseUps(lane, done) {
  const known = new WeakMap(); // answer -> Map: id of a quote -> what was found
  let asked = null; // { answer, id }

  async function work(answer, { id, capacity, power, best }) {
    asked = { answer, id };
    const { exam: { readings, coverage, zone }, plan, efficiency, ownUse, reserve } = answer.inputs;
    const outcome = await lane.run('examine', { readings, coverage, zone, plan, efficiency, ownUse, reserve, battery: { capacity, power }, strategy: best });
    if (outcome === STALE) return;
    asked = null;
    known.get(answer).set(id, outcome.error ? { failed: true } : { details: outcome.result });
    done();
  }

  return (answer, quote) => {
    if (!known.has(answer)) known.set(answer, new Map());
    const found = known.get(answer).get(quote.id) ?? null;
    if (!found && !(asked?.answer === answer && asked.id === quote.id)) work(answer, quote);
    return found;
  };
}
