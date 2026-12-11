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

/** The server has no working AI key or model access. The user can fix it by adding their own API key. */
export class NeedsKeyError extends Error {
  constructor(message = "This app has no working AI key right now.") {
    super(message);
  }
}
