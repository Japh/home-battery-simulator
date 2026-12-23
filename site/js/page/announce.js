// Announcements for screen readers, through one element with role="status".

const DELAY = 1000; // ms after the last change

export function createAnnouncer(node) {
  let sayTimer = null;
  let laterTimer = null;

  // After later(), this leaves what is to follow.
  function say(text) {
    clearTimeout(sayTimer);
    node.textContent = '';
    sayTimer = setTimeout(() => { node.textContent = text; }, 50);
  }

  function stop() {
    clearTimeout(sayTimer);
    clearTimeout(laterTimer);
    node.textContent = ''; // it may be about an earlier answer
  }

  return {
    say,
    // Says this instead of what the last edit changed.
    announce(text) {
      stop();
      say(text);
    },
    // Calls `work` once nothing has changed for a while, to say what did.
    later(work) {
      stop();
      laterTimer = setTimeout(work, DELAY);
    },
    stop
  };
}
