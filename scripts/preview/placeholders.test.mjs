import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { PACKAGES } from './packages.mjs'
import { createPlaceholders } from './placeholders.mjs'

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
    assert.ok(!args.includes('--dry-run'))
    assert.equal(manifest.version, '0.0.0')
    assert.match(manifest.description, /^Placeholder for the pilot previews/)
  }
  assert.deepEqual(
    deprecated(npm),
    rest.map((name) => `${name}@0.0.0`)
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
