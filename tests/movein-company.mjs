// An invented heating company on the day it leaves Unbounce, Google Search Console and a spreadsheet.
// Every name, address, count and price is made up. Nothing here is read by the product.
// Write its export files: node tests/movein-company.mjs <folder>. The same files come out every time.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const day = 86400000
// SQLite keeps the real time, so the move lies ahead of the calendar and goes on by whole weeks once it is past.
const planned = Date.parse('2027-09-10')
export const moveDay = new Date(planned + Math.max(0, Math.ceil((Date.now() - planned) / (7 * day)) * 7 * day)).toISOString().slice(0, 10)
export const plus = (days, from = moveDay) => new Date(Date.parse(from) + days * day).toISOString().slice(0, 10)

export const company = {
  name: 'Pennant Heat', site: 'https://www.pennantheat.example.org/', pages: 'https://go.pennantheat.example.org',
  sells: 'boiler service, new boilers, heat pumps, heating repairs, a yearly cover plan and landlord gas checks in Leeds and York',
  people: {
    owner: 'Marta Oduya. Signs in as the owner, pays for the tools, approves prices.',
    marketing: 'Deniz Karlsen. Builds the Unbounce pages, keeps the sheet, exports Search Console every first Monday.',
    intake: 'Priya Lund. Rings everyone who fills in a form, from the Leads tab, newest first, at half past eight.',
    ads: 'Joss Whitby. Freelance. Runs the search ads that point at the Unbounce addresses.',
  },
  // Nobody wrote these down. The agent has to ask, or trips over them.
  habits: [
    'Priya types an email address into the Leads tab when somebody rings back, to see which page they came from and when.',
    'XX in the sheet means it was tried and it failed. "NIE" is what Ola wrote for the same thing.',
    'Deniz compares each month with the same month last year, never with the month before. Heating is seasonal.',
    'Joss never edits a running ad. An edit sends it back to review.',
    'A variant called "old" is the last champion. Deniz keeps it in case Marta asks to go back.',
    'The Polish page is Ola\'s. She left in spring. Nobody else reads Polish.',
  ],
  open: [
    'new-boiler-quote has an A/B test running since 23 August, 50/50, no winner yet.',
    'Three people filled in a form since Thursday evening and nobody has rung them yet.',
    'Variant C of emergency-repair is half finished and was never published.',
    'Deniz means to put the price in the headline of the boiler service page. The sheet says that failed in February.',
  ],
}

/** A repeatable source of chance, so two people get the same files. */
function chance(seed) {
  let state = seed
  return () => {
    state = state + 0x6D2B79F5 | 0
    let value = Math.imul(state ^ state >>> 15, 1 | state)
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value
    return ((value ^ value >>> 14) >>> 0) / 4294967296
  }
}

const page = (slug, path, leads, variants, columns, copy, extra = {}) => ({ slug, path, url: company.pages + path, leads, variants, columns, copy, ...extra })
// variants: name, visitors, conversions, state in Unbounce
export const pages = [
  page('boiler-service', '/boiler-service/', 412, [['A', 6120, 301, 'champion'], ['B', 2980, 111, 'inactive'], ['old', 3410, 130, 'inactive']],
    ['Email', 'Name', 'Phone', 'Postcode', 'Boiler Make'], ['Boiler service in Leeds and York', 'Book your yearly boiler service. £95, usually within five working days.', 'Book a service'], { zone: ' UTC' }),
  page('heat-pump-grant', '/hp-grant-2026/', 238, [['A', 3904, 142, 'inactive'], ['B', 4015, 96, 'inactive'], ['C', 1822, 71, 'champion']],
    ['Email Address', 'Full Name', 'Phone', 'Postcode', 'Property type', 'Message'], ['Is your home ready for a heat pump?', 'We check your home and help you apply for the grant.', 'Check my home'], { zone: ' UTC' }),
  page('new-boiler-quote', '/new-boiler-quote/', 305, [['A', 1204, 47, 'champion'], ['B', 1188, 58, 'challenger'], ['old', 5230, 199, 'inactive']],
    ['email', 'first_name', 'last_name', 'phone', 'postcode', 'bedrooms', 'utm_source', 'utm_campaign', 'gclid'], ['A fixed price for your new boiler', 'Tell us about your home. A heating engineer replies with a fixed price.', 'Get my price'], { zone: '+01:00', test: true }),
  page('emergency-repair', '/no-heating/', 171, [['A', 2210, 171, 'champion'], ['C', null, null, 'draft']],
    ['Email', 'Name', 'Phone', 'Postcode', 'What has happened?'], ['No heating today?', 'We repair boilers in Leeds and York. A first visit costs £80.', 'Ask for a repair'], { zone: ' UTC' }),
  page('radiator-balancing', '/cold-radiators/', 64, [['A', 1480, 41, 'champion'], ['B', 1391, 23, 'inactive']],
    ['Email', 'Name', 'Phone'], ['Some radiators stay cold?', 'We balance the whole system in one visit.', 'Ask about balancing'], { zone: ' UTC' }),
  page('cover-plan', '/cover-plan-spring/', 128, [['A', 3066, 128, 'champion'], ['B', 0, 0, 'inactive']],
    ['Email', 'Name', 'Phone', 'Postcode', 'Boiler age', 'Boiler Age (OLD)'], ['One yearly price for boiler care', 'The plan includes one service and all repair visits.', 'Ask about the plan'], { zone: ' UTC' }),
  page('landlord-gas-check', '/landlords/', 59, [['A', 1105, 40, 'champion'], ['B', 1090, 19, 'inactive']],
    ['Email', 'Company', 'Name', 'Phone', 'Number of properties'], ['Gas safety checks for landlords', 'We check boilers in rented homes and send the certificate the same day.', 'Ask for a date'], { zone: '' }),
  page('serwis-kotla', '/serwis-kotla/', 23, [['A', 402, 23, 'champion']],
    ['E-mail', 'Imię', 'Telefon', 'Wiadomość'], ['Serwis kotła w Leeds i Yorku', 'Roczny przegląd kotła. Mówimy po polsku.', 'Zamów przegląd'], { zone: ' UTC' }),
]
export const test = { slug: 'new-boiler-quote', started: plus(-18), champion: 'A', challenger: 'B' }

// The published HTML of a variant, as the browser shows it under View source. One page carries a pasted style sheet.
export function html({ slug, url, columns, copy }, variant) {
  const [heading, text, button] = copy
  const said = variant === 'A' ? heading : `${heading} (${variant})`
  const styles = columns.map((_, i) => `#lp-pom-text-${i + 20}{left:${i * 12}px;top:${i * 40}px;z-index:${i + 5};width:${300 + i}px;position:absolute}`).join('\n')
  const pasted = slug === 'heat-pump-grant' && variant === 'C' ? Array.from({ length: 1800 }, (_, i) => `.carousel-${i} .slide{transform:translateX(${i}%);opacity:.${i % 10}}`).join('\n') : ''
  return `<!DOCTYPE html>
<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<title>${said} | Pennant Heat</title>
<meta name="description" content="${text}"><link rel="canonical" href="${url}">
<style title="page-styles" type="text/css">${styles}\n${pasted}</style>
<script src="https://tags.example.net/gtm.js?id=GTM-MADEUP"></script>
</head><body class="lp-pom-body"><div class="lp-element lp-pom-root" id="lp-pom-root">
<div class="lp-element lp-pom-text nlh" id="lp-pom-text-20"><h1><span>${said}</span></h1></div>
<div class="lp-element lp-pom-text nlh" id="lp-pom-text-21"><p>${text}</p></div>
<div class="lp-element lp-pom-image" id="lp-pom-image-30"><img src="//assets.example.net/${slug}/hero.png" alt="Heating engineer at work"></div>
<div class="lp-element lp-pom-form" id="lp-pom-form-40"><form action="/fsg?pageId=made-up-${slug}&amp;variant=${variant.toLowerCase()}" method="POST">
${columns.map(name => `<input name="${name.toLowerCase().replaceAll(' ', '_')}" type="${/mail/i.test(name) ? 'email' : 'text'}">`).join('\n')}
<button type="submit">${button}</button></form></div></div></body></html>\n`
}

const cell = value => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
export const csv = rows => rows.map(row => row.map(value => cell(String(value ?? ''))).join(',')).join('\r\n') + '\r\n'
const first = ['Alma', 'Bram', 'Chidi', 'Dorota', 'Elif', 'Fergus', 'Zażółcia', 'Hanne', 'Ivo', 'Јована', 'Kofi', 'Lúcia', 'Mei', 'Noor', 'Oisín', 'Petra']
const last = ['Aldercott', 'Birkmoor', 'Cawl-Venn', "O'Harrowgate", 'Dunmere', 'Eskholt', 'Faircloth-Ng', 'Grzędowska', 'Holmbeck', 'Ingleton', 'Jarrowby', 'Kettlewick']

/** The leads one page collected, newest first, as its Leads tab downloads them. */
export function leads(item) {
  const random = chance(item.leads * 7 + item.slug.length)
  const pick = list => list[Math.floor(random() * list.length)]
  const rows = []
  // Four lines of the file are not a new person: a double click, a reply without an address and two broken ones.
  const spoiled = { 'boiler-service': ['double', 'double', 'none', 'dash'], 'new-boiler-quote': ['double', 'broken'], 'landlord-gas-check': ['double'], 'emergency-repair': ['none'] }[item.slug] ?? []
  const people = item.leads - spoiled.filter(kind => kind === 'double').length
  for (let i = 0; i < people; i++) {
    const back = i < 2 && item.slug === 'emergency-repair' || i === 0 && item.slug === 'boiler-service' ? 0.5 + i * 0.2 : 1.5 + i * 480 / people + random() * 0.5
    const at = new Date(Date.parse(moveDay) + 8 * 3600000 - back * day)
    const zone = item.zone === '+01:00' ? 1 : 0
    const shown = new Date(+at + zone * 3600000).toISOString().slice(0, 19).replace('T', ' ') + (zone ? ' +01:00' : item.zone)
    const name = pick(first) + ' ' + pick(last)
    const email = `${item.slug.slice(0, 3)}.${i}.${pick(last).toLowerCase().replace(/[^a-z]/g, '')}@mail.example.net`
    const variants = item.variants.filter(([, visits]) => visits)
    const row = { variant: pick(variants)[0].toLowerCase(), at: shown, email, name }
    const kind = spoiled.filter(value => value !== 'double')[i - 5]
    if (kind === 'none') row.email = ''
    if (kind === 'broken') row.email = email.replace('@', ' at ')
    if (kind === 'dash') row.name = '-'
    rows.push(row)
  }
  spoiled.filter(kind => kind === 'double').forEach((_, i) => rows.splice(20 + i * 9, 0, rows[20 + i * 9]))
  const value = (column, row, i) => /mail/i.test(column) ? row.email : /company/i.test(column) ? 'Lettings ' + i : /first/i.test(column) ? row.name.split(' ')[0]
    : /last/i.test(column) ? row.name.split(' ').slice(1).join(' ') : /name|imi/i.test(column) ? row.name : /phone|telefon/i.test(column) ? '+44 7700 900' + String(i % 1000).padStart(3, '0')
    : /postcode/i.test(column) ? (i % 3 ? 'LS' : 'YO') + (1 + i % 28) + ' 0AA' : /OLD/.test(column) ? '' : /message|happened|wiado/i.test(column) ? (i % 4 ? 'Please ring after 5,\nthe dog barks "a lot"' : '')
    : /utm_source/.test(column) ? 'google' : /utm_campaign/.test(column) ? 'boiler-2027' : /gclid/.test(column) ? 'made-up-' + i : String(1 + i % 5)
  return [['Variant', 'Date Submitted', ...item.columns], ...rows.map((row, i) => [row.variant, row.at, ...item.columns.map(column => value(column, row, i))])]
}

const topics = ['boiler service', 'boiler repair', 'new boiler', 'heat pump', 'heat pump grant', 'radiator cold', 'landlord gas check', 'boiler cover', 'gas engineer', 'no hot water']
const places = ['leeds', 'york', 'near me', 'wakefield', 'harrogate', 'selby', 'bradford', 'uk', 'headingley', 'otley']
const askers = ['', ' cost', ' price', ' cheap', ' how long', ' reviews', ' today', ' emergency', ' same day', ' how often', ' who pays']
const known = [
  ['pennant heat', 9120, 4210, 1.1], ['how often should a boiler be serviced', 41800, 212, 9.4], ['boiler service leeds', 38650, 1410, 3.8],
  ['is my house suitable for a heat pump', 27310, 96, 12.6], ['radiators cold at bottom', 22480, 71, 14.9], ['boiler service cost leeds', 12940, 402, 5.2],
  ['serwis kotła leeds', 940, 88, 1.9],
]
/** One Performance export: a table per tab, each cut at 1,000 rows, and a daily chart that counts what no row names. */
export function searchExport(start, end, scale) {
  const days = Math.round((Date.parse(end) - Date.parse(start)) / day) + 1
  const random = chance(days)
  const queries = known.map(([query, shown, clicks, position]) => [query, Math.round(clicks * scale), Math.round(shown * scale), position])
  outer: for (const ask of askers) for (const place of places) for (const topic of topics) {
    if (queries.length === (days > 100 ? 1000 : 640)) break outer
    const query = topic + ' ' + place + ask
    if (known.some(([value]) => value === query)) continue
    const shown = Math.max(1, Math.round(9000 * scale / (queries.length + 2) ** 0.62 * (0.7 + random() * 0.6) * 4))
    queries.push([query, Math.round(shown * random() * 0.05), shown, Math.round((2 + random() * 60) * 10) / 10])
  }
  const sum = (rows, at) => rows.reduce((total, row) => total + row[at], 0)
  // Queries typed by very few people have no row. They are in the chart.
  const total = { clicks: Math.round(sum(queries, 1) * 1.38), impressions: Math.round(sum(queries, 2) * 1.61) }
  const weight = Array.from({ length: days }, (_, i) => 1 + 0.6 * Math.cos((Date.parse(start) / day + i - 15) / 365 * 2 * Math.PI) + random() * 0.2)
  const all = weight.reduce((a, b) => a + b)
  const spread = value => { let left = value; return weight.map((share, i) => { const part = i === days - 1 ? left : Math.min(left, Math.round(value * share / all)); left -= part; return part }) }
  const clicks = spread(total.clicks), shown = spread(total.impressions)
  const rate = (part, whole) => (whole ? Math.round(part / whole * 10000) / 100 : 0) + '%'
  const table = (title, rows) => csv([[title, 'Clicks', 'Impressions', 'CTR', 'Position'], ...rows.map(([key, c, i, p]) => [key, c, i, rate(c, i), p])])
  const site = company.site
  const paths = [['', .22, .3], ['boiler-service', .2, .18], ['new-boilers', .1, .12], ['heat-pumps', .12, .2], ['repairs', .15, .1], ['radiators', .06, .12], ['cover', .05, .06], ['landlords', .04, .04]]
  const pageRows = [...paths.map(([path, c, i], n) => [site + path, Math.round(total.clicks * c), Math.round(total.impressions * i * 1.09), 6.1 + n]),
    [company.pages + '/serwis-kotla/', Math.round(total.clicks * .03), Math.round(total.impressions * .02), 2.2]]
  const split = (names, shares) => names.map((name, i) => [name, Math.round(total.clicks * shares[i]), Math.round(total.impressions * shares[i]), 9 + i])
  return { total, files: {
    'Queries.csv': table('Top queries', queries), 'Pages.csv': table('Top pages', pageRows),
    'Countries.csv': table('Country', split(['United Kingdom', 'Ireland', 'Poland'], [.97, .02, .01])),
    'Devices.csv': table('Device', split(['Mobile', 'Desktop', 'Tablet'], [.66, .3, .04])),
    'Search appearance.csv': table('Search Appearance', [['Review snippet', 40, 900, 7.1]]),
    'Chart.csv': table('Date', clicks.map((value, i) => [plus(i, start), value, shown[i], Math.round((9 + random() * 3) * 10) / 10])),
    'Filters.csv': csv([['Filter', 'Value'], ['Search type', 'Web'], ['Date', days > 100 ? 'Last 16 months' : 'Custom']]),
  } }
}
export const reports = [
  { folder: 'search-console-16-months', start: plus(-487), end: plus(-2), scale: 1 },
  { folder: 'search-console-last-28-days', start: plus(-29), end: plus(-2), scale: .055 },
  { folder: 'search-console-28-days-a-year-ago', start: plus(-29 - 364), end: plus(-2 - 364), scale: .049 },
]

/** Deniz's sheet. Three kinds of row in one tab, British dates, half of it blank, two languages. */
export function sheet() {
  const british = date => date.split('-').reverse().join('/')
  const random = chance(41)
  const tried = [
    [-205, 'boiler-service', 'boiler service cost leeds', 'Price in the headline ("Boiler service £95")', 'XX leads fell from 11 to 6 a week, put back after 3 weeks', 'Deniz'],
    [-340, 'heat-pump-grant', 'heat pump grant', 'Headline names the grant amount', 'XX 42 leads against 71, people asked for the money and not the heat pump', 'Deniz'],
    [-298, 'heat-pump-grant', 'is my house suitable for a heat pump', 'Headline asks whether the home is ready (variant C)', 'Better. 3.9% against 2.4%', 'Deniz'],
    [-160, 'cover-plan', 'boiler cover leeds', 'Shorter form without boiler age', 'NIE - telefony bez wieku kotła, Priya musiała pytać', 'Ola'],
    [-96, 'emergency-repair', 'no heating leeds', 'Visit price shown above the form', 'Fewer junk calls, kept', 'Deniz'],
    [-18, 'new-boiler-quote', 'new boiler leeds', 'Test: B says a named engineer replies', 'running', 'Deniz'],
    [-131, 'landlord-gas-check', 'landlord gas check leeds', 'Second form field for number of properties', '', 'Deniz'],
  ].map(([ago, slug, keyword, what, result, who]) => [keyword, pages.find(item => item.slug === slug).url, british(plus(ago)), what, result, who, ''])
  const small = ['New photo', 'Phone number bigger', 'Button colour', 'Fixed a typo', 'Review quote changed', 'Opening hours updated', 'Tracking tag updated']
  const minor = Array.from({ length: 74 }, (_, i) => ['', pages[i % 8].url, british(plus(-470 + i * 6)), small[i % 7], i % 5 ? '' : 'no difference', i < 45 && i % 3 === 0 ? 'Ola' : 'Deniz', i % 9 ? '' : 'ask Marta'])
  const wanted = Array.from({ length: 58 }, (_, i) => [topics[i % 10] + ' ' + places[Math.floor(i / 10)], i % 6 ? pages[i % 8].url : '', '', '', '', '', Math.round(random() * 900) || ''])
  return [['Keyword', 'Target page', 'Date', 'What changed', 'Result', 'Who', 'notes / vol??'], ...[...tried, ...minor].sort((a, b) => a[2].split('/').reverse().join().localeCompare(b[2].split('/').reverse().join())), ['', '', '', '', '', '', ''], ...wanted]
}

export function files() {
  const out = {}
  for (const item of pages) {
    out[`unbounce/leads/${item.path.replaceAll('/', '')}-leads.csv`] = '\ufeff' + csv(leads(item))
    for (const [variant, , , state] of item.variants) if (state !== 'draft') out[`unbounce/pages/${item.path.replaceAll('/', '')}/${variant}.html`] = html(item, variant)
  }
  // Unbounce has no file for test results. Marta reads these off the Page Overview and Deniz types them once.
  out['unbounce/page-overview.csv'] = csv([['Page', 'URL', 'Variant', 'State', 'Visitors', 'Conversions'],
    ...pages.flatMap(item => item.variants.map(([name, visits, conversions, state]) => [item.slug, item.url, name, state, visits, conversions]))])
  for (const { folder, start, end, scale } of reports) for (const [name, text] of Object.entries(searchExport(start, end, scale).files)) out[folder + '/' + name] = text
  out['sheet/SEO + landing pages - Sheet1.csv'] = csv(sheet())
  return out
}

if (process.argv[1]?.endsWith('movein-company.mjs')) {
  const folder = process.argv[2]
  if (!folder) throw new Error('Name a folder for the files')
  for (const [name, text] of Object.entries(files())) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
}
