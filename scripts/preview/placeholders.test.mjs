import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { PACKAGES } from './packages.mjs'
import { commandLine, createPlaceholders } from './placeholders.mjs'

const REGISTRY_ARGS = ['--registry=https://registry.npmjs.org/', '--@fullboar:registry=https://registry.npmjs.org/']

// Records every npm call, with the manifest it would publish, and serves a registry that follows them.
function fakeNpm(initial = {}, answer) {
  const calls = []
  const packages = structuredClone(initial)
  const run = (command, args, { cwd } = {}) => {
    assert.equal(command, 'npm')
    const manifest = args[0] === 'publish' ? JSON.parse(readFileSync(join(cwd, 'package.json'))) : undefined
    calls.push({ args, manifest })
    if (manifest && !args.includes('--dry-run')) {
      packages[manifest.name] = { 'dist-tags': { latest: manifest.version }, versions: { [manifest.version]: {} } }
    }
  }
  const fetch = async (url) => {
    const path = url.replace('https://registry.npmjs.org/', '')
    const name = path.replace('-/package/', '').replace('/dist-tags', '').replaceAll('%2F', '/')
    if (answer?.(name)) return answer(name)
    if (!packages[name]) return { status: 404 }
    return { status: 200, json: async () => (path.startsWith('-/') ? packages[name]['dist-tags'] : packages[name]) }
  }
  return { calls, run, fetch }
}

const create = (npm, options) =>
  createPlaceholders({ run: npm.run, fetch: npm.fetch, wait: async () => {}, ...options })
const published = (npm) => npm.calls.filter(({ args }) => args[0] === 'publish')
const deprecated = (npm) => npm.calls.filter(({ args }) => args[0] === 'deprecate').map(({ args }) => args[1])
const existing = (versionInfo = {}) => ({ 'dist-tags': { latest: '0.0.0' }, versions: { '0.0.0': versionInfo } })

test('by default nothing is written: every publish is a dry run and nothing is deprecated', async () => {
  const npm = fakeNpm()
  await create(npm)
  assert.equal(published(npm).length, 7)
  assert.ok(published(npm).every(({ args }) => args.includes('--dry-run')))
  assert.deepEqual(deprecated(npm), [])
})

test('a real run publishes and deprecates an empty 0.0.0 for each missing name only', async () => {
  const [first, ...rest] = PACKAGES.map((pkg) => pkg.name)
  const npm = fakeNpm({ [first]: existing({ deprecated: 'done' }) })
  await create(npm, { forReal: true })

  assert.deepEqual(
    published(npm).map(({ manifest }) => manifest.name),
    rest
  )
  for (const { args, manifest } of published(npm)) {
    assert.deepEqual(args, ['publish', '--access', 'public', '--ignore-scripts', ...REGISTRY_ARGS])
    assert.equal(manifest.version, '0.0.0')
    assert.match(manifest.description, /^Placeholder for the pilot previews/)
  }
  const message = 'Placeholder only. Install a pilot preview by exact version.'
  assert.deepEqual(
    npm.calls.filter(({ args }) => args[0] === 'deprecate').map(({ args }) => args),
    rest.map((name) => ['deprecate', `${name}@0.0.0`, message, ...REGISTRY_ARGS])
  )
})

test('a placeholder that was published but not deprecated is only deprecated', async () => {
  const all = Object.fromEntries(PACKAGES.map(({ name }) => [name, existing({ deprecated: 'done' })]))
  all[PACKAGES[3].name] = existing()
  const npm = fakeNpm(all)
  await create(npm, { forReal: true })
  assert.deepEqual(published(npm), [])
  assert.deepEqual(deprecated(npm), [`${PACKAGES[3].name}@0.0.0`])
})

test('an unclear answer about any name stops before anything is written', async () => {
  const npm = fakeNpm({}, (name) => name === PACKAGES.at(-1).name && { status: 401 })
  await assert.rejects(create(npm, { forReal: true }), /answered 401/)
  assert.deepEqual(npm.calls, [])
})

test('the command line is a dry run unless --publish-for-real is given, and a mistyped flag stops', () => {
  assert.deepEqual(commandLine([]), { forReal: false })
  assert.deepEqual(commandLine(['--publish-for-real']), { forReal: true })
  assert.throws(() => commandLine(['--publish-for-reel']), /Unknown option/)
})

test('started with no flag, the script only asks npm for dry runs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-placeholders-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = join(dir, 'calls')
  writeFileSync(join(dir, 'npm'), '#!/bin/sh\necho "$@" >> "$NPM_CALLS"\n')
  chmodSync(join(dir, 'npm'), 0o755)
  // PATH holds only the stub, so the real npm cannot be reached, and lookups are answered in the process.
  const env = { PATH: dir, NPM_CALLS: calls, TMPDIR: dir }
  const registry = `globalThis.fetch = async (url) =>
    url.endsWith('dist-tags') ? { status: 200, json: async () => ({}) } : { status: 404 }`
  const offline = `data:text/javascript,${encodeURIComponent(registry)}`
  const script = fileURLToPath(new URL('placeholders.mjs', import.meta.url))

  execFileSync(process.execPath, ['--import', offline, script], { env, stdio: 'pipe', timeout: 60_000 })

  const lines = readFileSync(calls, 'utf8').trim().split('\n')
  assert.equal(lines.length, 7)
  assert.ok(lines.every((line) => line.startsWith('publish ') && line.endsWith(' --dry-run')))
})
