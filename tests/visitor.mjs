// What every browser sends for a page or a form. Node's own fetch says that it is a script, and those are not counted.
export const browser = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-GB,en;q=0.9',
}
/** The same request from a person's browser, unless the test names a header itself. */
export function visitor(init = {}) {
  const headers = new Headers(browser)
  new Headers(init.headers).forEach((value, name) => headers.set(name, value))
  return { ...init, headers }
}
