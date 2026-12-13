import { encoder } from './input.ts'

const crcTable = new Uint32Array(256)
for (let index = 0; index < crcTable.length; index++) {
  let crc = index
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  crcTable[index] = crc
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

// A deterministic ZIP with UTF-8 names and stored entries.
export function zip(files: Map<string, Uint8Array>): string {
  const entries = Array.from(files, ([name, bytes]) => ({ name: encoder.encode(name), bytes, crc: crc32(bytes) }))
  const local = entries.reduce((size, entry) => size + 30 + entry.name.length + entry.bytes.length, 0)
  const central = entries.reduce((size, entry) => size + 46 + entry.name.length, 0)
  const result = new Uint8Array(local + central + 22)
  const view = new DataView(result.buffer)
  const word = (offset: number, value: number) => view.setUint16(offset, value, true)
  const long = (offset: number, value: number) => view.setUint32(offset, value, true)
  let offset = 0
  let directory = local
  for (const { name, bytes, crc } of entries) {
    long(offset, 0x04034b50)
    word(offset + 4, 20)
    word(offset + 6, 0x0800)
    word(offset + 12, 33)
    long(offset + 14, crc)
    long(offset + 18, bytes.length)
    long(offset + 22, bytes.length)
    word(offset + 26, name.length)
    result.set(name, offset + 30)
    result.set(bytes, offset + 30 + name.length)

    long(directory, 0x02014b50)
    word(directory + 4, 20)
    word(directory + 6, 20)
    word(directory + 8, 0x0800)
    word(directory + 14, 33)
    long(directory + 16, crc)
    long(directory + 20, bytes.length)
    long(directory + 24, bytes.length)
    word(directory + 28, name.length)
    long(directory + 42, offset)
    result.set(name, directory + 46)

    offset += 30 + name.length + bytes.length
    directory += 46 + name.length
  }
  long(directory, 0x06054b50)
  word(directory + 8, entries.length)
  word(directory + 10, entries.length)
  long(directory + 12, central)
  long(directory + 16, local)
  let binary = ''
  for (let cursor = 0; cursor < result.length; cursor += 0x8000) {
    binary += String.fromCharCode(...result.subarray(cursor, cursor + 0x8000))
  }
  return btoa(binary)
}
