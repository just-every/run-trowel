// Crawlers, link previews, uptime checks and headless browsers that present a browser's user agent.
// "compatible;" is how a robot introduces itself, apart from two old browsers. A contact address is another sign.
const named = new RegExp([
  '(?<!cu)bot(?![a-z])', 'crawl', 'spider', 'slurp', 'archiver', 'externalhit', 'embedly', 'preview', 'headless', 'phantomjs',
  'puppeteer', 'playwright', 'selenium', 'webdriver', 'lighthouse', 'pagespeed', 'gtmetrix', 'pingdom', 'uptime', 'statuscake',
  'synthetics', 'site24x7', 'inspectiontool', 'feedfetcher', 'mediapartners', 'https?://', 'compatible;(?! (?:msie|konqueror))',
].join('|'), 'i')

/**
 * Whether a page request says or shows that no person sent it. It is read in memory only and never stored.
 * The page is served all the same. An agent that sends everything a browser sends still counts as a person.
 */
export function fromMachine({ headers, cf }: Request, local: boolean) {
  // Only plans with Bot Management carry these. A score of 0 means that Cloudflare did not judge the request.
  const { score = 0, verifiedBot = false } = (cf as IncomingRequestCfProperties | undefined)?.botManagement ?? {}
  // On a development copy they are a sample that says nothing about the visitor.
  if (!local && (verifiedBot || score > 0 && score < 30)) return true
  const agent = headers.get('User-Agent') ?? ''
  // Every browser opens with one of these names, asks for HTML and says which languages its reader wants.
  return !/^(?:Mozilla|Opera)\//.test(agent) || named.test(agent) ||
    !headers.get('Accept')?.includes('text/html') || !headers.get('Accept-Language')
}
