/** The AI provider refused the call because a rate limit or daily quota is used up. Retry later. */
export class QuotaError extends Error {
  /** true = it was the user's OWN key that ran out, not the project's shared key. */
  constructor(
    message = "AI quota reached",
    public ownKey = false,
  ) {
    super(message);
  }
}
