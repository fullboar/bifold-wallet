import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PREVIEW_SCOPE = '@fullboar/'
export const DIST_TAG = 'pilot'
export const FORK_URL = 'https://github.com/fullboar/bifold-wallet'
export const REPOSITORY_URL = `git+${FORK_URL}.git`
export const VERSION_PATTERN = /^\d+\.\d+\.\d+-pilot\.\d+\.\d+$/
// What `latest` can show while npm is still creating a package.
export const STAGE_VERSION = '0.0.0-stage'

const REGISTRY = 'https://registry.npmjs.org/'
// npm prefers a configured scope registry over --registry, so both are passed.
export const REGISTRY_ARGS = [`--registry=${REGISTRY}`, `--@fullboar:registry=${REGISTRY}`]

const preview = (dir, internalPeers = []) => ({
  dir,
  source: `@bifold/${dir}`,
  name: `${PREVIEW_SCOPE}bifold-${dir}`,
  internalPeers: internalPeers.map((peer) => `@bifold/${peer}`),
})

// In publish order: a package comes after the ones it peers on.
export const PACKAGES = [
  preview('react-hooks'),
  preview('oca'),
  preview('verifier', ['react-hooks']),
  preview('core', ['react-hooks']),
  preview('remote-logs', ['core']),
  preview('react-native-attestation'),
  preview('expo-attestation'),
]

// The only fields the rewritten manifests use. npm obeys others, such as `tag`, over its command line.
const MANIFEST_FIELDS = new Set([
  'name',
  'version',
  'description',
  'license',
  'author',
  'keywords',
  'repository',
  'homepage',
  'bugs',
  'publishConfig',
  'files',
  'bin',
  'main',
  'module',
  'types',
  'react-native',
  'exports',
  'source',
  'engines',
  'scripts',
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'installConfig',
  'codegenConfig',
  'react-native-builder-bob',
  'commitlint',
  'jest',
  'prettier',
])

export const unknownFields = (manifest) => Object.keys(manifest).filter((field) => !MANIFEST_FIELDS.has(field))

export const print = (line) => process.stdout.write(`${line}\n`)

export const run = (command, args, { cwd, capture = false } = {}) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' })

export const isMain = (moduleUrl) =>
  Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(moduleUrl)

export const listTarballs = (dir) =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.tgz'))
    .map((file) => join(resolve(dir), file))

/**
 * Unpacks into `toDir` with system tar and reads the manifest that landed there, so what is checked is the
 * file npm later packs from that folder.
 * @throws when `package` is not a real folder or its package.json not a regular file, as with a link.
 */
export function extractPackage(tarball, toDir) {
  mkdirSync(toDir, { recursive: true })
  run('tar', ['-xzf', tarball, '-C', toDir])
  const dir = join(toDir, 'package')
  const manifest = join(dir, 'package.json')
  if (!lstatSync(dir).isDirectory() || !lstatSync(manifest).isFile()) {
    throw new Error(`${basename(tarball)}: package/package.json is not a plain file in a plain folder`)
  }
  return { dir, manifest: JSON.parse(readFileSync(manifest, 'utf8')) }
}

export function readTarballManifest(tarball) {
  const scratch = mkdtempSync(join(tmpdir(), 'preview-read-'))
  try {
    return extractPackage(tarball, scratch).manifest
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const get = (path, fetch) => fetch(`${REGISTRY}${path}`, { signal: AbortSignal.timeout(30_000) })

/**
 * `fresh` asks for the uncached copy, the one npm's write commands read.
 * @returns null when the registry answers 404.
 * @throws on any other answer that is not a readable package, so that nothing is published on a guess.
 */
export async function lookupPackage(name, fetch, { fresh = false } = {}) {
  const response = await get(`${name.replaceAll('/', '%2F')}${fresh ? '?write=true' : ''}`, fetch)
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error(`the registry answered ${response.status} for ${name}`)
  const { 'dist-tags': tags, versions } = await response.json()
  if (!tags || !versions) throw new Error(`the registry answer for ${name} has no tags or versions`)
  return { tags, versions }
}

/** For a package known to exist. Unlike the plain package document, the registry's CDN does not cache this. */
export async function lookupTags(name, fetch) {
  const response = await get(`-/package/${name.replaceAll('/', '%2F')}/dist-tags`, fetch)
  if (response.status !== 200) throw new Error(`the registry answered ${response.status} for the tags of ${name}`)
  return response.json()
}

const POLL_SECONDS = 15
const POLL_ROUNDS = 40

/**
 * Looks at every name, then again every 15 seconds for up to ten minutes, until all settle in one round.
 * `look(name)` answers true when the name is settled, false to look again, or a string that says
 * what is wrong. A problem ends the wait after that round.
 * @returns the problems, and the names not settled in the last round.
 */
export async function waitForNpm(names, look, wait) {
  for (let round = 1; ; round++) {
    const problems = []
    const waiting = []
    // A settled name is looked at again, as it can change while another is still unsettled.
    for (const name of names) {
      const answer = await look(name)
      if (typeof answer === 'string') problems.push(answer)
      else if (!answer) waiting.push(name)
    }
    if (waiting.length === 0 || problems.length > 0 || round > POLL_ROUNDS) return { problems, waiting }
    print(`Waiting for npm, ${round * POLL_SECONDS} s of ${POLL_ROUNDS * POLL_SECONDS} s: ${waiting.join(', ')}`)
    await wait(POLL_SECONDS * 1000)
  }
}
