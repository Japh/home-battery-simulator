// Choosing, reading and converting a file: the actions of `app` for them. `app` is described in main.js.

import { describeSentHours, downloadName } from './conversion.js';
import { tryOut } from './convert-columns.js';
import { fileDoubt, startAnswers, startAuroraAnswers } from './convert-entry.js';
import { placeChanged } from './converter.js';
import { el } from './dom.js';
import { visit } from './flow.js';
import { middleCut, plural } from './format.js';
import { STALE } from './lane.js';
import { describeReadings } from './meter-entry.js';
import { derive, keepPrevious, setAside, startReading, takeFile } from './page-state.js';
import { fillInTimes } from './plan-times.js';
import { refusedText, severalFiles } from './words.js';

const CONVERT_DELAY = 300; // ms after the last change

// `lane` runs the work and `announce` tells a screen reader.
export function addFileActions(app, { lane, announce }) {
  let heldTable = null; // id of the table that the worker has
  let nextId = 1;
  let convertTimer = null;

  // ---- Reading

  // A file is never read into the example.
  function startOwn(name) {
    if (app.state.example) app.closeExample();
    startReading(app.state, name);
  }

  async function readFile(file) {
    const { name } = file;
    startOwn(name);
    const { state } = app;
    const { reading } = state;
    app.stopReading();
    app.show();
    const slow = setTimeout(() => announce(`Reading ${middleCut(name)}.`), 300);
    const id = nextId++;
    const outcome = await lane.run('read', { id, file, zone: state.meter.zone });
    clearTimeout(slow);
    if (outcome === STALE || app.state !== state || state.reading !== reading) return;
    if (outcome.error) refuse({ ...refusedText(outcome.error, name), name });
    else if (outcome.result.kind === 'nem12') useFile({ id, name, data: outcome.result.data, converted: null });
    else {
      heldTable = id;
      openConverter({ id, name, ...outcome.result });
    }
  }

  // Someone who went on to another step meanwhile stays there.
  const isWaiting = () => app.state.screen === 'meter';

  function showNews(text, isToShow = isWaiting()) {
    if (isToShow) app.show();
    else app.render();
    announce(text);
  }

  function refuse(words) {
    Object.assign(app.state, { reading: null, refused: words });
    showNews(`${words.title} ${words.text}`.trim());
  }

  function useFile(file) {
    const { state } = app;
    takeFile(state, file);
    const isFilled = fillInTimes(state);
    const { cannot, meter } = derive(state);
    const isToShow = isWaiting();
    if (cannot && isToShow) visit(state, 'answer');
    const questions = meter.problems.length;
    const found = cannot ? 'There is not enough data to give you an answer.' : questions > 0 ? `${plural(questions, 'question')} to answer.` : `${describeReadings(meter.exam)}.`;
    showNews(`${middleCut(file.name)} read. ${found}${isFilled && state.plan.type !== 'flat' ? ' Times for your plan are filled in.' : ''}`, isToShow);
  }

  app.takeFiles = (list) => {
    if (list.length === 1) readFile(list[0]);
    else if (list.length > 1) {
      startOwn('');
      app.stopReading();
      refuse({ ...severalFiles(), name: `${plural(list.length, 'file')} were dropped here` });
    }
  };

  app.stopReading = () => {
    lane.stop();
    heldTable = null;
  };

  // Goes back to the file before, if there was one. This shows nothing yet.
  app.giveUpFile = () => {
    const { state } = app;
    app.stopReading();
    state.reading = null;
    if (!state.previous) return;
    keepPrevious(state);
    fillInTimes(state);
  };

  // Cancels reading a file, or keeps the one before, and returns to where the new one was chosen.
  app.keepPrevious = () => {
    app.giveUpFile();
    visit(app.state, app.state.from);
    app.show();
  };

  // ---- The converter

  function openConverter({ id, name, table, aurora, suggestion }) {
    const { state } = app;
    if (aurora) Object.assign(state.meter, { place: 'tas', zone: 'Australia/Hobart' });
    state.reading = null;
    const started = aurora ? startAuroraAnswers(table) : startAnswers(table, state.meter.zone, suggestion);
    state.converter = {
      id, name, table, aurora, answers: started, doubt: aurora ? null : fileDoubt(table, started), dates: null, datesUnsure: false, datesMatter: false, datesSample: null, midnight: null, asked: false, touched: new Set(),
      opened: new Set(), kept: new Set(), all: false, trial: null, view: 0, result: null, downloaded: false, next: null
    };
    showNews(aurora ? 'Check your file to continue.' : 'Convert your file to continue.');
    convertSoon(0);
  }

  app.reopenConverter = () => {
    const { state } = app;
    const { converted } = state.file;
    setAside(state);
    state.from = 'meter';
    state.converter = { ...converted, answers: { ...converted.answers, roles: new Map(converted.answers.roles) }, asked: false, next: null };
    app.show();
    convertSoon(0);
  };

  app.convertEdit = (change) => {
    const { id } = document.activeElement;
    app.state.converter.next = null;
    change();
    app.render();
    // A setting that turns into a question moves, and the focus goes with it.
    if (id && document.activeElement.id !== id) app.focus(id);
    convertSoon();
  };

  // Another place can change which clock the file uses.
  app.convertAt = (isMoved) => app.convertEdit(() => { if (isMoved) tryOut(app.state.converter, 'convert-place', () => placeChanged(app.state)); });

  // Work that was stopped for the example goes on.
  app.resumeConverter = () => { if (app.state.converter) convertSoon(0); };

  function convertSoon(delay = CONVERT_DELAY) {
    clearTimeout(convertTimer);
    convertTimer = setTimeout(convertNow, delay);
  }

  async function convertNow() {
    clearTimeout(convertTimer);
    const { state: { converter }, converting } = app;
    if (!converter || !converting.mapping || converting.value || converting.error) return;
    const { mapping, key, aurora } = converting;
    const outcome = await lane.run('convert', { id: converter.id, table: heldTable === converter.id ? null : converter.table, mapping, aurora, dates: converter.dates });
    if (outcome === STALE || app.state.converter !== converter) return;
    heldTable = outcome.error && !outcome.error.code ? null : converter.id;
    converter.result = { key, value: outcome.result ?? null, error: outcome.error ?? null };
    if (outcome.result) {
      converter.midnight = outcome.result.summary.midnight;
      if (aurora) {
        const { datesUnsure, datesSample, datesMoved } = outcome.result;
        Object.assign(converter, { datesUnsure, datesSample, datesMatter: datesMoved || (datesUnsure && converter.dates !== 'written') });
      }
    }
    app.render();
    if (converter.next) converter.next();
    else announce(outcome.result ? `Preview: ${describeSentHours(outcome.result.usualDay.export, converter.answers.kind).text}` : app.converting.problems.at(-1)?.text ?? '');
  }

  // Goes on with a finished conversion, or shows what is in the way. If it is still running, goes on after it.
  function withConversion(action) {
    const { converter } = app.state;
    converter.asked = true;
    converter.next = null;
    app.render();
    const { problems, value } = app.converting;
    if (problems.length > 0) {
      app.show(); // from the top, where they are listed
    } else if (value) {
      action(converter, value);
    } else {
      converter.next = () => withConversion(action);
      convertNow();
    }
  }

  app.useConversion = () => withConversion((converter, value) => {
    const { id, name } = converter;
    // Its own id, as the same file may be converted again in another way.
    useFile({ id: `${id}-${nextId++}`, name, data: value.data, converted: {
      ...converter, separateRows: value.summary.rows.leftOut.separate, warnings: value.issues.filter(({ code }) => code === 'extra-cells')
    } });
  });

  app.downloadConversion = () => withConversion((converter, { nem12 }) => {
    const name = downloadName(converter.name);
    const url = URL.createObjectURL(new Blob([nem12], { type: 'text/csv' }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    converter.downloaded = true;
    app.render();
    announce(`Downloaded ${name}.`);
  });
}
