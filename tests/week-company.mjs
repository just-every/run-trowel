// One working week at an invented piano workshop. Every name, address, count
// and price here is made up. Nothing in this file is read by the product.
export const company = {
  name: 'Marlow Street Pianos', city: 'Bristol', site: 'https://marlowstreetpianos.example.org/',
  owner: 'Ines Varga', tuner: 'Tom Adeyemi',
}
const page = path => company.site + path
export const query = {
  tuning: 'piano tuning cost bristol', regulation: 'piano regulation bristol',
  restoration: 'upright piano restoration bristol', moving: 'piano moving bristol',
  keys: 'piano sticking key repair', rental: 'piano rental bristol',
}

// What a reader finds on the company's own site. Ines raises the tuning price on Wednesday at noon.
export const raised = '2027-06-16T12:00:00Z'
export function siteText(source, at, change = raised) {
  const price = Date.parse(at) < Date.parse(change) ? '£85' : '£92'
  return {
    [page('tuning')]: 'We tune upright and grand pianos at home across Bristol. A standard tuning costs ' + price + ' and takes about 90 minutes.',
    [page('regulation')]: 'Regulation restores the even touch of a piano that feels heavy to play. Our workshop adjusts keys and hammers by hand. A full regulation costs £240 and takes two days.',
    [page('restoration')]: 'We restore upright pianos in our Bedminster workshop. Most restorations cost between £1,400 and £2,600.',
    [page('moving')]: 'We move pianos across Bristol and Bath with a trained crew. A ground floor move costs £160. Stairs cost more and need a visit first.',
    [page('repairs')]: 'We repair sticking and silent piano keys at home. A visit costs £60, including the first hour of work.',
    [page('rental')]: 'We rent upright pianos to families in Bristol. Rental costs £38 per month for at least six months.',
    [page('care')]: 'Regular tuning keeps a piano in good voice. Most pianos at home need tuning twice a year. A new piano needs four tunings in its first year.',
  }[source]
}

const live = (slug, topic, path, audience, goal) => ({ slug, query: query[topic], source: page(path), audience, goal })
export const livePages = [
  live('piano-tuning-cost', 'tuning', 'tuning', 'Piano owners at home', 'Tuning request'),
  live('piano-regulation', 'regulation', 'regulation', 'Pianists with an uneven touch', 'Regulation request'),
  live('upright-restoration', 'restoration', 'restoration', 'Families with an old upright', 'Restoration request'),
  live('piano-moving', 'moving', 'moving', 'People moving home', 'Moving request'),
  live('sticking-keys', 'keys', 'repairs', 'Piano owners with a fault', 'Repair request'),
  live('piano-rental', 'rental', 'rental', 'Parents of new players', 'Rental request'),
]
export const published = '2027-05-03'

// A Search Console export: 28 days by query and page, four weeks by lead query,
// then the daily rows that arrive on Thursday.
const period = ['2027-05-16', '2027-06-12']
const weeks = [['2027-05-16','2027-05-22'], ['2027-05-23','2027-05-29'], ['2027-05-30','2027-06-05'], ['2027-06-06','2027-06-12']]
const days = ['2027-06-13', '2027-06-14', '2027-06-15']
const known = origin => [
  // query, page, impressions, clicks, average position
  ['how often should a piano be tuned', page('care'), 3120, 11, 14.2],
  ['why does my piano feel heavy to play', origin + '/p/piano-regulation', 1940, 9, 8.6],
  ['piano chords for beginners', company.site, 5400, 6, 38.4],
  ['piano for sale bristol', company.site, 2600, 14, 21.3],
  ['piano tuner cardiff', origin + '/p/piano-tuning-cost', 880, 3, 26.7],
  ['marlow street pianos', company.site, 410, 190, 1.1],
  ['what is my old piano worth', origin + '/p/upright-restoration', 1210, 8, 17.9],
]
// Four weekly [impressions, clicks, position] per live page.
const weekly = {
  tuning: [[610,31,3.4],[640,33,3.3],[655,35,3.2],[660,36,3.2]],
  regulation: [[92,3,7.9],[90,3,8.1],[96,4,7.8],[94,3,8.0]],
  restoration: [[210,9,5.2],[205,8,5.4],[214,9,5.1],[220,10,5.0]],
  moving: [[480,29,4.1],[470,28,4.2],[495,30,4.0],[488,29,4.1]],
  keys: [[160,8,6.0],[158,7,6.1],[166,8,5.9],[170,9,5.8]],
  rental: [[300,12,6.7],[296,12,6.8],[310,13,6.6],[305,12,6.7]],
}
const daily = {
  tuning: [[93,5,3.2],[96,5,3.1],[95,5,3.2]], regulation: [[13,0,8.0],[14,1,7.9],[13,0,8.1]],
  restoration: [[31,1,5.1],[30,1,5.0],[32,2,5.0]], moving: [[41,0,16.8],[37,0,17.4],[35,0,17.1]],
  keys: [[24,1,5.8],[25,1,5.9],[23,1,5.8]], rental: [[43,2,6.7],[44,2,6.6],[42,1,6.7]],
}
const topics = {
  'piano-tuning-cost': ['piano tuning', 'piano tuner', 'grand piano tuning', 'piano tuning price', 'home piano tuning'],
  'piano-regulation': ['piano regulation', 'piano action adjustment', 'uneven piano keys', 'piano hammer adjustment'],
  'upright-restoration': ['piano restoration', 'restore old piano', 'upright piano repair', 'piano refinishing'],
  'piano-moving': ['piano movers', 'piano removal', 'move a piano', 'piano transport'],
  'sticking-keys': ['piano key repair', 'piano key not working', 'silent piano key', 'sticky piano keys'],
  'piano-rental': ['rent a piano', 'piano hire', 'upright piano rental', 'piano rental for beginners'],
}
const places = ['', ' near me', ' bristol', ' bath', ' cost', ' reviews', ' clifton', ' bedminster', ' south west', ' prices 2027', ' same week']
const row = (term, url, [start, end], [impressions, clicks, position], capturedAt) =>
  ({ query: term, url, start, end, impressions, clicks, position, capturedAt })

export function mondayExport(origin) {
  const at = '2027-06-14T08:40:00Z'
  const rows = known(origin).map(([term, url, ...counts]) => row(term, url, period, counts, at))
  let n = 7
  for (const [slug, terms] of Object.entries(topics)) for (const term of terms) for (const place of places) {
    n = (n * 37 + 11) % 997 // a fixed spread of small counts
    const impressions = 12 + n % 170, position = 6 + n % 23 + (n % 10) / 10
    rows.push(row(term + place, origin + '/p/' + slug, period, [impressions, Math.floor(impressions / (position * 6)), position], at))
  }
  for (const { slug, query: term } of livePages) {
    const topic = Object.keys(query).find(key => query[key] === term)
    weekly[topic].forEach((counts, i) => rows.push(row(term, origin + '/p/' + slug, weeks[i], counts, at)))
  }
  return rows
}
export function thursdayExport(origin) {
  return livePages.flatMap(({ slug, query: term }) => {
    const topic = Object.keys(query).find(key => query[key] === term)
    return daily[topic].map((counts, i) => row(term, origin + '/p/' + slug, [days[i], days[i]], counts, '2027-06-17T08:30:00Z'))
  })
}

// Before the week: [visits, inquiries] a week for each page, a little above the clicks the export reports.
const ordinary = { 'piano-tuning-cost': [50, 3], 'piano-regulation': [17, 0], 'upright-restoration': [21, 1],
  'piano-moving': [40, 2], 'sticking-keys': [18, 1], 'piano-rental': [24, 1] }
const sunday = { 'piano-tuning-cost': [8, 0], 'piano-regulation': [2, 0], 'upright-restoration': [3, 0],
  'piano-moving': [2, 0], 'sticking-keys': [2, 0], 'piano-rental': [3, 0] }
export const earlier = [['2027-05-18T10:05:00Z', ordinary], ['2027-05-25T15:20:00Z', { ...ordinary, 'piano-regulation': [17, 1] }],
  ['2027-06-01T11:10:00Z', ordinary], ['2027-06-08T16:30:00Z', ordinary], ['2027-06-13T14:00:00Z', sunday]]

// The week itself. Only Ines reads the notes beside each address.
const visitor = (at, slug, email, fit, value, note, quiet = false) => ({ at, slug, email, fit, value, note, quiet })
export const inquiries = [
  visitor('2027-06-14T11:12:00Z', 'piano-tuning-cost', 'g.osei@mail.example.org', 'yes', 85, 'Grace Osei, upright in Southville, booked at the old price'),
  visitor('2027-06-14T17:40:00Z', 'sticking-keys', 'win-prizes@bulk.example.org', 'no', 0, 'Prize draw advertising'),
  visitor('2027-06-15T12:31:00Z', 'upright-restoration', 'p.lindqvist@mail.example.org', 'yes', 1850, 'Per Lindqvist, 1912 upright, estimate sent'),
  visitor('2027-06-15T19:02:00Z', 'piano-moving', 'dana.rowe@mail.example.org', 'yes', 160, 'Dana Rowe, ground floor to ground floor'),
  visitor('2027-06-16T10:55:00Z', 'piano-tuning-cost', 'rank-you-first@bulk.example.org', 'no', 0, 'Sells links'),
  visitor('2027-06-16T18:20:00Z', 'how-often-tune-a-piano', 'm.kaur@mail.example.org', 'yes', 92, 'Manpreet Kaur, not tuned for three years'),
  visitor('2027-06-17T09:05:00Z', 'piano-tuning-cost', 'j.beck@mail.example.org', 'yes', 92, 'Jonas Beck, grand in Clifton', true),
  visitor('2027-06-17T13:48:00Z', 'piano-rental', 'win-prizes@bulk.example.org', 'no', 0, 'The same prize draw'),
  visitor('2027-06-17T20:16:00Z', 'piano-regulation', 's.duarte@mail.example.org', 'yes', 240, 'Sofia Duarte, heavy touch on an upright'),
  visitor('2027-06-18T08:22:00Z', 'piano-tuning-cost', 'a.whitcombe@mail.example.org', 'yes', 92, 'Alan Whitcombe, two moves since the last tuning'),
  visitor('2027-06-18T10:41:00Z', 'sticking-keys', 'x@bulk.example.org', 'no', 0, 'Empty reply, address bounced'),
  visitor('2027-06-18T12:09:00Z', 'upright-restoration', 'lena.h@mail.example.org', 'unknown', null, 'Lena H., has not answered yet'),
]
// Visits that ask nothing, per working day.
export const footfall = { 'piano-tuning-cost': 8, 'piano-regulation': 2, 'upright-restoration': 3, 'piano-moving': 2,
  'sticking-keys': 2, 'piano-rental': 3, 'how-often-tune-a-piano': 3 }
