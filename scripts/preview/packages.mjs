import { execFileSync } from 'node:child_process'
import { readdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PREVIEW_SCOPE = '@fullboar/'
export const DIST_TAG = 'pilot'
export const FORK_URL = 'https://github.com/fullboar/bifold-wallet'
export const REPOSITORY_URL = `git+${FORK_URL}.git`
export const VERSION_PATTERN = /^\d+\.\d+\.\d+-pilot\.\d+\.\d+$/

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

export const print = (line) => process.stdout.write(`${line}\n`)

export const run = (command, args, { cwd, capture = false } = {}) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' })

export const isMain = (moduleUrl) =>
  Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(moduleUrl)

export const listTarballs = (dir) =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.tgz'))
    .map((file) => join(resolve(dir), file))

export const readTarballManifest = (tarball) =>
  JSON.parse(execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }))

const get = (path, fetch) => fetch(`${REGISTRY}${path}`, { signal: AbortSignal.timeout(30_000) })

/**
 * @returns null when the registry answers 404.
 * @throws on any other answer that is not a readable package, so that nothing is published on a guess.
 */
export async function lookupPackage(name, fetch) {
  const response = await get(name.replaceAll('/', '%2F'), fetch)
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error(`the registry answered ${response.status} for ${name}`)
  const { 'dist-tags': tags, versions } = await response.json()
  if (!tags || !versions) throw new Error(`the registry answer for ${name} has no tags or versions`)
  return { tags, versions }
}

/** For a package known to exist. Unlike the package document, this answer is not cached by the registry's CDN. */
export async function lookupTags(name, fetch) {
  const response = await get(`-/package/${name.replaceAll('/', '%2F')}/dist-tags`, fetch)
  if (response.status !== 200) throw new Error(`the registry answered ${response.status} for the tags of ${name}`)
  return response.json()
}
