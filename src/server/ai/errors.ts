/** The AI provider refused the call because a rate limit or daily quota is used up. Retry later. */
export class QuotaError extends Error {
  constructor(message = "AI quota reached") {
    super(message);
  }
}
