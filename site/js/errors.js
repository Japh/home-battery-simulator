// A problem with what the user supplied. `code` is stable and the page turns it into words;
// `details` holds what those words need, such as line, column or value.
export class InputError extends Error {
  constructor(code, details = {}) {
    super(`${code} ${JSON.stringify(details)}`);
    this.name = 'InputError';
    this.code = code;
    this.details = details;
  }
}
