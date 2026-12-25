/** An error with an HTTP status. The app's error handler sends its message to the client (for 4xx). */
export class HttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
