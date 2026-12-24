/** A problem with the imported file or the request. The message is shown to the user, so it never holds internals. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}
