import { Invalid } from '../model.ts'

/** What a picture may be. The base64 text of one stays well below the 2 MB a D1 row can hold. */
export const pictureLimit = 750_000
export const sideLimit = 4096
export const smallestSide = 16
export const pictureRules = 'PNG, JPEG or WebP, up to 750 KB and 4,096 pixels on each side'
const types = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const

export interface CleanPicture { type: typeof types[keyof typeof types], width: number, height: number, body: Uint8Array<ArrayBuffer> }

const damaged = () => new Invalid('This picture is damaged or incomplete. Save it again and choose the new file.')
const sideways = () => new Invalid('This picture is stored lying on its side with a note to turn it. Open it, save it upright and choose the new file.')
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const letters = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

function join(parts: Uint8Array[]) {
  const body = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) { body.set(part, at); at += part.length }
  return body
}

/** The orientation a camera noted, 1 to 8. Nothing else of the note is read. */
function orientation(tiff: Uint8Array): number {
  if (tiff.length < 14) return 1
  const order = letters(tiff, 0, 2)
  if (order !== 'II' && order !== 'MM') return 1
  const little = order === 'II', data = view(tiff)
  const directory = data.getUint32(4, little)
  if (directory + 2 > tiff.length) return 1
  const count = data.getUint16(directory, little)
  for (let i = 0; i < count; i++) {
    const at = directory + 2 + i * 12
    if (at + 12 > tiff.length) return 1
    if (data.getUint16(at, little) === 0x0112) {
      const value = data.getUint16(at + 8, little)
      return value >= 1 && value <= 8 ? value : 1
    }
  }
  return 1
}

// A turned photo stays a turned photo. This note holds the one number that says how, and nothing about who, where or when.
const turned = (value: number) => Uint8Array.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0])
const jfif = Uint8Array.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])

function jpeg(bytes: Uint8Array): CleanPicture {
  const parts: Uint8Array[] = []
  let at = 2, width = 0, height = 0, turn = 1, adobe: Uint8Array | null = null, scans = 0, tables = false
  for (;;) {
    if (bytes[at] !== 0xff) throw damaged()
    while (bytes[at + 1] === 0xff) at++ // Fill bytes before a marker.
    const marker = bytes[at + 1]
    if (marker === undefined) throw damaged()
    if (marker === 0xd9) break // The end. Whatever follows it is left out.
    if (at + 4 > bytes.length) throw damaged()
    const length = bytes[at + 2]! * 256 + bytes[at + 3]!, end = at + 2 + length
    if (length < 2 || end > bytes.length) throw damaged()
    const segment = bytes.subarray(at, end)
    if (marker === 0xe1 && letters(segment, 4, 6) === 'Exif\0\0') turn = orientation(segment.subarray(10))
    else if (marker === 0xee && length === 14 && letters(segment, 4, 5) === 'Adobe') adobe = segment // How its colours are mixed.
    else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (width || length < 8) throw damaged()
      height = segment[5]! * 256 + segment[6]!
      width = segment[7]! * 256 + segment[8]!
      parts.push(segment)
    } else if ([0xc4, 0xdb, 0xdd].includes(marker)) { // Tables the picture is decoded with.
      tables ||= marker === 0xdb
      parts.push(segment)
    } else if (marker === 0xda) {
      if (!width || !tables) throw damaged()
      let stop = end
      while (stop < bytes.length && !(bytes[stop] === 0xff && bytes[stop + 1] !== 0 && !(bytes[stop + 1]! >= 0xd0 && bytes[stop + 1]! <= 0xd7))) stop++
      if (stop >= bytes.length) throw damaged()
      parts.push(bytes.subarray(at, stop))
      scans++
      at = stop
      continue
    } else if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) throw new Invalid('This kind of JPEG is not supported. Save it as an ordinary JPEG or PNG.')
    at = end
  }
  if (!scans) throw damaged()
  const head = adobe ? [adobe] : [jfif]
  const onSide = turn >= 5
  return { type: types.jpeg, width: onSide ? height : width, height: onSide ? width : height,
    body: join([bytes.subarray(0, 2), ...head, ...(turn > 1 ? [turned(turn)] : []), ...parts, Uint8Array.of(0xff, 0xd9)]) }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function crc(bytes: Uint8Array) {
  let value = 0xffffffff
  for (let i = 0; i < bytes.length; i++) value = crcTable[(value ^ bytes[i]!) & 0xff]! ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

function png(bytes: Uint8Array): CleanPicture {
  const parts = [bytes.subarray(0, 8)], data = view(bytes)
  let at = 8, width = 0, height = 0, pixels = false
  for (;;) {
    if (at + 12 > bytes.length) throw damaged()
    const length = data.getUint32(at), end = at + 12 + length
    if (end > bytes.length) throw damaged()
    const name = letters(bytes, at + 4, 4)
    if ((at === 8) !== (name === 'IHDR')) throw damaged()
    if (name === 'IHDR') {
      if (length !== 13) throw damaged()
      width = data.getUint32(at + 8)
      height = data.getUint32(at + 12)
    }
    if (name === 'eXIf' && orientation(bytes.subarray(at + 8, end - 4)) > 1) throw sideways()
    // Text, time, camera notes and further frames are left out. These draw the picture.
    if (['IHDR', 'PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'IDAT', 'IEND'].includes(name)) {
      if (crc(bytes.subarray(at + 4, end - 4)) !== data.getUint32(end - 4)) throw damaged()
      pixels ||= name === 'IDAT'
      parts.push(bytes.subarray(at, end))
    } else if (/^[A-Z]/.test(name)) throw damaged() // A decoder must understand it, and none does.
    if (name === 'IEND') break
    at = end
  }
  if (!pixels) throw damaged()
  return { type: types.png, width, height, body: join(parts) }
}

function webp(bytes: Uint8Array): CleanPicture {
  const data = view(bytes), size = data.getUint32(4, true) + 8
  if (size > bytes.length) throw damaged()
  let extended: Uint8Array | null = null, alpha: Uint8Array | null = null, image: Uint8Array | null = null, width = 0, height = 0
  for (let at = 12; at + 8 <= size;) {
    const name = letters(bytes, at, 4), length = data.getUint32(at + 4, true), end = at + 8 + length
    if (end > size) throw damaged()
    const chunk = bytes.subarray(at, end), body = bytes.subarray(at + 8, end)
    if (name === 'VP8X') {
      if (length < 10) throw damaged()
      if (body[0]! & 2) throw new Invalid('This picture moves. Choose a still one.')
      extended = chunk
    } else if (name === 'ALPH') alpha = chunk
    else if (name === 'VP8 ') {
      if (image || length < 10 || body[3] !== 0x9d || body[4] !== 1 || body[5] !== 0x2a) throw damaged()
      image = chunk
      width = data.getUint16(at + 14, true) & 0x3fff
      height = data.getUint16(at + 16, true) & 0x3fff
    } else if (name === 'VP8L') {
      if (image || length < 5 || body[0] !== 0x2f) throw damaged()
      image = chunk
      const packed = data.getUint32(at + 9, true)
      width = (packed & 0x3fff) + 1
      height = (packed >>> 14 & 0x3fff) + 1
    } else if (name === 'EXIF') {
      const note = letters(body, 0, 6) === 'Exif\0\0' ? body.subarray(6) : body
      if (orientation(note) > 1) throw sideways()
    }
    at = end + length % 2
  }
  if (!image) throw damaged()
  // Only the picture and its transparency remain, so the header may announce nothing else.
  const header = alpha || extended && image[3] === 0x4c ? (() => {
    const chunk = new Uint8Array(18), out = view(chunk)
    chunk.set(new TextEncoder().encode('VP8X'))
    out.setUint32(4, 10, true)
    chunk[8] = alpha || (extended?.[8] ?? 0) & 0x10 ? 0x10 : 0
    for (const [offset, side] of [[12, width - 1], [15, height - 1]] as const) {
      chunk[offset] = side & 255; chunk[offset + 1] = side >> 8 & 255; chunk[offset + 2] = side >> 16
    }
    return chunk
  })() : null
  const chunks = [header, image[3] === 0x4c ? null : alpha, image].filter(chunk => chunk !== null)
    .flatMap(chunk => chunk.length % 2 ? [chunk, Uint8Array.of(0)] : [chunk])
  const body = join([bytes.slice(0, 12), ...chunks])
  view(body).setUint32(4, body.length - 8, true)
  return { type: types.webp, width, height, body }
}

/** The picture alone: checked part by part, without what a camera or program wrote beside it. */
export function cleanPicture(bytes: Uint8Array): CleanPicture {
  if (!bytes.length) throw new Invalid('Choose a picture')
  if (bytes.length > pictureLimit) throw new Invalid('This picture is larger than 750 KB. Save it smaller, for example 1,600 pixels wide.', 413)
  const starts = (...values: number[]) => values.every((value, i) => bytes[i] === value)
  const clean = starts(0xff, 0xd8, 0xff) ? jpeg(bytes) :
    starts(137, 80, 78, 71, 13, 10, 26, 10) ? png(bytes) :
    bytes.length > 20 && letters(bytes, 0, 4) === 'RIFF' && letters(bytes, 8, 4) === 'WEBP' ? webp(bytes) : null
  if (!clean) throw new Invalid('Choose a PNG, JPEG or WebP picture')
  if (Math.max(clean.width, clean.height) > sideLimit) throw new Invalid(`This picture is ${clean.width} × ${clean.height} pixels. The limit is 4,096 on each side.`)
  if (Math.min(clean.width, clean.height) < smallestSide) throw new Invalid('This picture is too small to be seen. Choose one of at least 16 pixels on each side.')
  return clean
}

export function fromBase64(text: string): Uint8Array {
  if (text.length > Math.ceil(pictureLimit / 3) * 4) throw new Invalid('This picture is larger than 750 KB. Save it smaller, for example 1,600 pixels wide.', 413)
  try { return Uint8Array.from(atob(text), letter => letter.charCodeAt(0)) }
  catch { throw new Invalid('Send the picture as base64 text') }
}
export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768))
  return btoa(text)
}
