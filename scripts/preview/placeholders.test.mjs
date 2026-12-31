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

const NAMES = PACKAGES.map((pkg) => pkg.name)
const STAGE = '0.0.0-stage'

const existing = (versionInfo = {}) => ({ 'dist-tags': { latest: '0.0.0' }, versions: { '0.0.0': versionInfo } })
// A name npm is still creating.
const staged = () => ({ 'dist-tags': { latest: STAGE }, versions: { [STAGE]: {} } })
const appears = (name, packages) => (packages[name] = existing())
// A name that is there, with no 0.0.0 to deprecate.
const empty = () => ({ 'dist-tags': { latest: '0.0.0' }, versions: {} })

function fakeFetch(packages, urls, answer) {
  return async (url) => {
    urls.push(url)
    const path = url.replace('https://registry.npmjs.org/', '').replace('?write=true', '')
    const name = path.replace('-/package/', '').replace('/dist-tags', '').replaceAll('%2F', '/')
    if (answer?.(name)) return answer(name)
    if (!packages[name]) return { status: 404 }
    const body = path.startsWith('-/') ? packages[name]['dist-tags'] : packages[name]
    return { status: 200, json: async () => structuredClone(body) }
  }
}

// Records every npm call, with the manifest it would publish, and serves a registry that follows them.
// `publishing` decides what a real publish does; by default the name is there at once.
function fakeNpm(initial = {}, { answer, publishing = appears, whoami = () => {} } = {}) {
  const calls = []
  const urls = []
  const packages = structuredClone(initial)
  const deprecate = (spec, message) => {
    const name = spec.slice(0, spec.lastIndexOf('@'))
    // The real npm exits 0 here and changes nothing, so the fake fails instead.
    const ready = packages[name]?.versions['0.0.0'] && packages[name]['dist-tags'].latest !== STAGE
    assert.ok(ready, `${name} was deprecated before it was ready`)
    packages[name].versions['0.0.0'].deprecated = message
  }
  const run = (command, args, { cwd } = {}) => {
    assert.equal(command, 'npm')
    const manifest = args[0] === 'publish' ? JSON.parse(readFileSync(join(cwd, 'package.json'))) : undefined
    calls.push({ args, manifest })
    if (args[0] === 'whoami') whoami()
    if (args[0] === 'deprecate') deprecate(args[1], args[2])
    if (manifest && !args.includes('--dry-run')) publishing(manifest.name, packages)
  }
  return { calls, urls, packages, run, fetch: fakeFetch(packages, urls, answer) }
}

// Records each wait. `onWait` gets the count so far, to change the registry between looks.
function fakeWait(onWait = () => {}) {
  const waits = []
  const wait = async (ms) => {
    waits.push(ms)
    onWait(waits.length)
  }
  return { waits, wait }
}

const create = (npm, options) =>
  createPlaceholders({ run: npm.run, fetch: npm.fetch, wait: async () => {}, ...options })
const published = (npm) => npm.calls.filter(({ args }) => args[0] === 'publish')
const deprecated = (npm) => npm.calls.filter(({ args }) => args[0] === 'deprecate').map(({ args }) => args[1])
const commands = (npm) => npm.calls.map(({ args }) => args[0])
const allDeprecated = () => Object.fromEntries(NAMES.map((name) => [name, existing({ deprecated: 'done' })]))
const specs = (names) => names.map((name) => `${name}@0.0.0`)

test('by default nothing is written: every publish is a dry run and nothing is deprecated', async () => {
  const npm = fakeNpm()
  await create(npm)
  assert.equal(published(npm).length, 7)
  assert.ok(published(npm).every(({ args }) => args.includes('--dry-run')))
  assert.deepEqual(deprecated(npm), [])
})

test('a real run publishes and deprecates an empty 0.0.0 for each missing name only', async () => {
  const [first, ...rest] = NAMES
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
  const npm = fakeNpm({ ...allDeprecated(), [NAMES[3]]: existing() })
  const { waits, wait } = fakeWait()
  await create(npm, { forReal: true, wait })
  assert.deepEqual(published(npm), [])
  assert.deepEqual(deprecated(npm), specs([NAMES[3]]))
  assert.deepEqual(waits, [])
})

test('an unclear answer about any name stops before anything is written', async () => {
  const npm = fakeNpm({}, { answer: (name) => name === NAMES.at(-1) && { status: 401 } })
  await assert.rejects(create(npm, { forReal: true }), /answered 401/)
  assert.deepEqual(commands(npm), ['whoami'])
})

test('a real run publishes all seven names before it deprecates any', async () => {
  const npm = fakeNpm()
  await create(npm, { forReal: true })
  assert.deepEqual(commands(npm), ['whoami', ...Array(7).fill('publish'), ...Array(7).fill('deprecate')])
})

test('no name is deprecated before npm shows it, and the seven share the wait', async () => {
  const npm = fakeNpm({}, { publishing: () => {} })
  const { waits, wait } = fakeWait((count) => {
    if (count === 2) NAMES.forEach((name) => (npm.packages[name] = staged()))
    if (count === 4) NAMES.forEach((name) => appears(name, npm.packages))
  })
  await create(npm, { forReal: true, wait })
  assert.deepEqual(deprecated(npm), specs(NAMES))
  assert.equal(waits.length, 4)
})

test('a registry error or a missing 0.0.0 during the wait means look again', async () => {
  let down = false
  const publishing = (name, packages) => {
    down = true
    packages[name] = empty()
  }
  const npm = fakeNpm({}, { publishing, answer: () => down && { status: 503 } })
  const { waits, wait } = fakeWait((count) => {
    if (count === 2) down = false
    if (count === 4) NAMES.forEach((name) => appears(name, npm.packages))
  })
  await create(npm, { forReal: true, wait })
  assert.deepEqual(deprecated(npm), specs(NAMES))
  assert.equal(waits.length, 4)
})

test('a name found while npm is still creating it is not published, and is deprecated once ready', async () => {
  const name = NAMES[2]
  const npm = fakeNpm({ ...allDeprecated(), [name]: staged() })
  const { waits, wait } = fakeWait((count) => {
    // 0.0.0 can be listed while latest still points at the stub.
    if (count === 1) npm.packages[name].versions['0.0.0'] = {}
    if (count === 2) appears(name, npm.packages)
  })
  await create(npm, { forReal: true, wait })
  assert.deepEqual(published(npm), [])
  assert.deepEqual(deprecated(npm), specs([name]))
  assert.equal(waits.length, 2)
})

test('a name found without a 0.0.0 is not published, and is deprecated once 0.0.0 appears', async () => {
  const name = NAMES[2]
  const npm = fakeNpm({ ...allDeprecated(), [name]: empty() })
  const { waits, wait } = fakeWait((count) => count === 2 && appears(name, npm.packages))
  await create(npm, { forReal: true, wait })
  assert.deepEqual(published(npm), [])
  assert.deepEqual(deprecated(npm), specs([name]))
  assert.equal(waits.length, 2)
})

test('a name that never shows a 0.0.0 fails the run after the full wait', async () => {
  const name = NAMES[2]
  const npm = fakeNpm({ ...allDeprecated(), [name]: empty() })
  const { waits, wait } = fakeWait()
  const reason = new RegExp(`still does not have: ${name}\\. Run this again`)
  await assert.rejects(create(npm, { forReal: true, wait }), reason)
  assert.deepEqual(commands(npm), ['whoami'])
  assert.deepEqual(waits, Array(40).fill(15_000))
})

test('a rerun with one name staged and the others missing finishes with all seven deprecated', async () => {
  const [first] = NAMES
  const publishing = (name, packages) => {
    if (name === first) throw new Error('409 Cannot publish over previously staged version')
    appears(name, packages)
  }
  const npm = fakeNpm({}, { publishing })
  const { wait } = fakeWait((count) => count === 3 && appears(first, npm.packages))
  await create(npm, { forReal: true, wait })
  assert.equal(published(npm).length, 7)
  assert.deepEqual(deprecated(npm), specs(NAMES))
})

test('publishes that really failed end the run after one ten minute wait', async () => {
  const publishing = () => {
    throw new Error('publish failed')
  }
  const npm = fakeNpm({}, { publishing })
  const { waits, wait } = fakeWait()
  await assert.rejects(create(npm, { forReal: true, wait }), /still does not have.*fix the error.*run this again/)
  assert.equal(published(npm).length, 7)
  assert.deepEqual(deprecated(npm), [])
  assert.deepEqual(waits, Array(40).fill(15_000))
})

test('a failure that did not come from npm is printed with the name it stopped', async (t) => {
  const { TMPDIR } = process.env
  t.after(() => (TMPDIR === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = TMPDIR)))
  process.env.TMPDIR = join(tmpdir(), 'preview-no-such-folder')
  const npm = fakeNpm()
  const write = t.mock.method(process.stdout, 'write')
  await assert.rejects(create(npm, { forReal: true }), /fix the error above/)
  const lines = write.mock.calls.map((call) => String(call.arguments[0]))
  for (const name of NAMES)
    assert.ok(
      lines.some((line) => line.startsWith(`${name}: ENOENT`)),
      name
    )
  assert.deepEqual(commands(npm), ['whoami'])
})

test('the names that did publish are deprecated, and the run fails naming the rest', async () => {
  const good = NAMES.slice(0, 3)
  const publishing = (name, packages) => {
    if (!good.includes(name)) throw new Error('publish failed')
    appears(name, packages)
  }
  const npm = fakeNpm({}, { publishing })
  await assert.rejects(create(npm, { forReal: true }), (error) => {
    for (const name of NAMES) assert.equal(error.message.includes(name), !good.includes(name), name)
    return true
  })
  assert.deepEqual(deprecated(npm), specs(good))
})

test('with all seven deprecated, a real run only checks the login', async () => {
  const npm = fakeNpm(allDeprecated())
  const { waits, wait } = fakeWait()
  await create(npm, { forReal: true, wait })
  assert.deepEqual(commands(npm), ['whoami'])
  assert.deepEqual(waits, [])
})

test('a real run that is not logged in stops before looking up or publishing anything', async () => {
  const whoami = () => {
    throw new Error('E401')
  }
  const npm = fakeNpm({}, { whoami })
  const { waits, wait } = fakeWait()
  await assert.rejects(create(npm, { forReal: true, wait }), /run `npm login`/)
  assert.deepEqual(commands(npm), ['whoami'])
  assert.deepEqual(npm.urls, [])
  assert.deepEqual(waits, [])
})

test('every look at a package asks for the uncached copy', async () => {
  const npm = fakeNpm()
  await create(npm, { forReal: true })
  const documents = npm.urls.filter((url) => !url.endsWith('/dist-tags'))
  // Seven lookups before publishing and seven while waiting.
  assert.equal(documents.length, 14)
  assert.ok(documents.every((url) => url.endsWith('?write=true')))
})

test('a dry run never checks the login or waits, even with a name npm is still creating', async () => {
  const npm = fakeNpm({ [NAMES[0]]: staged() })
  await create(npm, { wait: async () => assert.fail('a dry run waited') })
  assert.equal(published(npm).length, 6)
  assert.ok(npm.calls.every(({ args }) => args[0] === 'publish' && args.includes('--dry-run')))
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
