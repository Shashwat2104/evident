/** Upload limits. Defaults match the spec (50 MB, 500 pages); both can be changed with env vars. */
export function limits() {
  const mb = Number(process.env.MAX_UPLOAD_MB);
  const pages = Number(process.env.MAX_PAGES);
  return {
    maxBytes: (mb > 0 ? mb : 50) * 1024 * 1024,
    maxPages: pages > 0 ? Math.floor(pages) : 500,
  };
}
