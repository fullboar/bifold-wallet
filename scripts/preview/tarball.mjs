import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { gunzipSync } from 'node:zlib'

const BLOCK = 512
const isZero = (bytes) => bytes.every((byte) => byte === 0)

function text(header, start, size) {
  const field = header.subarray(start, start + size)
  const end = field.indexOf(0)
  if (end === -1) return field.toString('latin1')
  if (!isZero(field.subarray(end))) throw new Error('it has a header with text after a NUL')
  return field.toString('latin1', 0, end)
}

function octal(header, start, size) {
  const digits = /^([0-7]+)[ \0]+$/.exec(header.toString('latin1', start, start + size))
  return digits ? parseInt(digits[1], 8) : NaN
}

// The checksum field itself counts as spaces.
const checksumOf = (header) => header.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0)

const isFileHeader = (header) =>
  header.toString('latin1', 257, 265) === 'ustar\x0000' &&
  header.toString('latin1', 156, 157) === '0' &&
  isZero(header.subarray(157, 257))

// npm skips a header it cannot parse and then reads that entry's body as more headers.
const isParsable = (header) =>
  header.every((byte) => byte < 128) &&
  octal(header, 148, 8) === checksumOf(header) &&
  !Number.isNaN(octal(header, 124, 12))

function isUnderPackage(path) {
  const [top, ...rest] = path.split('/')
  const plain = rest.every((part) => !['', '.', '..'].includes(part))
  return top === 'package' && rest.length > 0 && plain && /^[ -~]+$/.test(path)
}

function pathOf(header) {
  if (!isFileHeader(header) || !isParsable(header)) throw new Error('it has an entry that is not a plain file')
  const name = text(header, 0, 100)
  const prefix = text(header, 345, 155)
  const path = prefix ? `${prefix}/${name}` : name
  if (!isUnderPackage(path)) throw new Error(`${JSON.stringify(path)} is not a file under package/`)
  return path
}

function filesIn(tar) {
  const files = new Map()
  let at = 0
  while (at < tar.length && !isZero(tar.subarray(at, at + BLOCK))) {
    const header = tar.subarray(at, at + BLOCK)
    const path = pathOf(header)
    if (files.has(path)) throw new Error(`${path} is in it twice`)
    const size = octal(header, 124, 12)
    files.set(path, tar.subarray(at + BLOCK, at + BLOCK + size))
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
  }
  // npm reads on past a single empty block, where other tar programs stop.
  if (!isZero(tar.subarray(at))) throw new Error('it has data after the end of the archive')
  return files
}

// npm takes the manifest from any `<folder>/package.json` and reads entries that system `tar` hides.
// So the bytes are read here, and only the plain layout `npm pack` writes is accepted.
export function readTarballManifest(tarball) {
  try {
    const manifest = filesIn(gunzipSync(readFileSync(tarball))).get('package/package.json')
    if (!manifest) throw new Error('it has no package/package.json')
    return JSON.parse(manifest)
  } catch (error) {
    throw new Error(`${basename(tarball)} is refused: ${error.message}`, { cause: error })
  }
}
