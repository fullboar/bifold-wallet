import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { commandLine, publishAll } from './publish.mjs'

const VERSION = '3.1.6-pilot.12.1'
const WORKFLOW = { GITHUB_RUN_NUMBER: '12', GITHUB_RUN_ATTEMPT: '1', GITHUB_REPOSITORY: 'fullboar/bifold-wallet' }
const ORDER = [
  'react-hooks',
  'oca',
  'verifier',
  'core',
  'remote-logs',
  'react-native-attestation',
  'expo-attestation',
].map((dir) => `@fullboar/bifold-${dir}`)
const PEERS = {
  '@fullboar/bifold-core': '@bifold/react-hooks',
  '@fullboar/bifold-verifier': '@bifold/react-hooks',
  '@fullboar/bifold-remote-logs': '@bifold/core',
}

const temporary = mkdtempSync(join(tmpdir(), 'preview-publish-test-'))
after(() => rmSync(temporary, { recursive: true, force: true }))

const manifestFor = (name) => ({
  name,
  version: VERSION,
  publishConfig: { access: 'public' },
  repository: { type: 'git', url: 'git+https://github.com/fullboar/bifold-wallet.git' },
  ...(PEERS[name] && { peerDependencies: { [PEERS[name]]: VERSION } }),
})

// `change` edits the list of seven good manifests, and `arrange` the files of the first, before packing.
function tarballDir(change = () => {}, arrange = () => {}) {
  const manifests = ORDER.map(manifestFor)
  change(manifests, (name) => manifests.find((manifest) => manifest.name === `@fullboar/bifold-${name}`))
  const dir = mkdtempSync(join(temporary, 'tarballs-'))
  manifests.forEach((manifest, index) => {
    const staging = mkdtempSync(join(temporary, 'staging-'))
    mkdirSync(join(staging, 'package'))
    writeFileSync(join(staging, 'package', 'package.json'), JSON.stringify(manifest))
    if (index === 0) arrange(staging)
    execFileSync('tar', ['-czf', join(dir, `${index}.tgz`), '-C', staging, ...readdirSync(staging)])
  })
  return dir
}

// `answer` can override what the registry says about one name.
function fakeFetch(packages, answer) {
  return async (url) => {
    const path = url.replace('https://registry.npmjs.org/', '')
    const tagsOf = path.match(/^-\/package\/(.+)\/dist-tags$/)
    const name = (tagsOf ? tagsOf[1] : path).replaceAll('%2F', '/')
    const forced = answer?.(name)
    if (forced) return forced
    if (!packages[name]) return { status: 404 }
    const body = tagsOf ? packages[name]['dist-tags'] : packages[name]
    return { status: 200, json: async () => structuredClone(body) }
  }
}

const manifestIn = (folder) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))

// Stands in for npm and the registry. `calls` holds the arguments of every `npm publish`, and `published`
// what each folder held at the time of the call.
function fakeNpm({ missing = [], existing = {}, npmVersion = '11.6.0', failOn, onPublish, answer } = {}) {
  const calls = []
  const published = []
  const packages = Object.fromEntries(
    ORDER.filter((name) => !missing.includes(name)).map((name) => [
      name,
      { 'dist-tags': { latest: '0.0.0' }, versions: { '0.0.0': {}, ...existing[name] } },
    ])
  )
  const publishFolder = (args, cwd) => {
    calls.push(args)
    const { name, version } = manifestIn(args[1])
    published.push({ name, version, folder: args[1], cwd })
    if (name === failOn) throw new Error('publish failed')
    if (args.includes('--dry-run')) return
    packages[name]['dist-tags'].pilot = version
    onPublish?.(name, packages)
  }
  const run = (command, args, { cwd } = {}) => {
    assert.equal(command, 'npm')
    if (args[0] === '--version') return `${npmVersion}\n`
    assert.equal(args[0], 'publish')
    publishFolder(args, cwd)
  }
  return { calls, published, run, fetch: fakeFetch(packages, answer) }
}

const publish = (dir, npm, options = {}) =>
  publishAll({ dir, dryRun: false, env: WORKFLOW, wait: async () => {}, run: npm.run, fetch: npm.fetch, ...options })

async function assertRefused(dir, reason, { npm = fakeNpm(), ...options } = {}) {
  await assert.rejects(publish(dir, npm, options), reason)
  assert.equal(npm.calls.length, 0)
}

test('seven good tarballs are published in order under the pilot tag', async () => {
  const npm = fakeNpm()
  await publish(tarballDir(), npm)

  assert.deepEqual(
    npm.published.map(({ name }) => name),
    ORDER
  )
  for (const [, , ...flags] of npm.calls) {
    assert.deepEqual(flags, [
      '--tag',
      'pilot',
      '--access',
      'public',
      '--ignore-scripts',
      '--registry=https://registry.npmjs.org/',
      '--@fullboar:registry=https://registry.npmjs.org/',
      '--provenance',
    ])
  }
})

test('a dry run is the default and passes --dry-run on every call', async () => {
  const npm = fakeNpm({ missing: ORDER })
  await publishAll({ dir: tarballDir(), env: {}, run: npm.run, fetch: npm.fetch })
  assert.equal(npm.calls.length, 7)
  assert.ok(npm.calls.every((args) => args.at(-1) === '--dry-run' && !args.includes('--provenance')))
})

test('a name outside @fullboar is refused', async () => {
  const dir = tarballDir((_, get) => (get('core').name = '@bifold/core'))
  await assertRefused(dir, /@bifold\/core is not in @fullboar\//)
})

test('a missing, extra or repeated package is refused', async () => {
  await assertRefused(
    tarballDir((all) => all.pop()),
    /expected/
  )
  await assertRefused(
    tarballDir((all) => all.push(manifestFor('@fullboar/bifold-extra'))),
    /expected/
  )
  await assertRefused(
    tarballDir((all) => all.push(manifestFor(ORDER[0]))),
    /expected/
  )
})

test('the latest tag is refused', async () => {
  await assertRefused(tarballDir(), /the tag must be pilot, not latest/, { tag: 'latest' })
})

for (const [title, change, reason] of [
  ['a publishConfig that sets a tag', (get) => (get('oca').publishConfig.tag = 'latest'), /publishConfig/],
  ['a different version', (get) => (get('oca').version = '3.1.6-pilot.11.1'), /versions differ/],
  ['another repository', (get) => (get('oca').repository.url = 'git+https://github.com/x/y.git'), /repository/],
  ['a Bifold dependency', (get) => (get('oca').dependencies = { '@bifold/core': VERSION }), /dependencies has/],
  [
    'a Bifold dev dependency',
    (get) => (get('oca').devDependencies = { '@bifold/core': VERSION }),
    /devDependencies has/,
  ],
  [
    'a list of dev dependencies',
    (get) => (get('oca').devDependencies = ['x@1.0.0']),
    /devDependencies must be an object/,
  ],
  ['a loose peer range', (get) => (get('core').peerDependencies['@bifold/react-hooks'] = '^3.0.22'), /peer is not/],
  ['a missing peer', (get) => delete get('remote-logs').peerDependencies, /expected \[@bifold\/core\]/],
  ['an unexpected peer', (get) => (get('oca').peerDependencies = { '@bifold/core': VERSION }), /expected \[\]/],
  ['a top-level tag', (get) => (get('expo-attestation').tag = 'latest'), /tag is not an allowed field/],
  ['private set', (get) => (get('expo-attestation').private = true), /private is not an allowed field/],
  [
    'a list of dependencies',
    (get) => (get('oca').dependencies = ['some-package@1.0.0']),
    /dependencies must be an object/,
  ],
]) {
  test(`one tarball with ${title} stops all seven`, async () => {
    await assertRefused(
      tarballDir((_, get) => change(get)),
      reason
    )
  })
}

test('npm is given the unpacked folder that was checked, from a working folder outside it', async () => {
  // npm takes the manifest of a tarball from any folder in it, so it must not be handed the tarball.
  const stray = (staging) => {
    mkdirSync(join(staging, 'x'))
    writeFileSync(join(staging, 'x', 'package.json'), JSON.stringify({ name: ORDER[0], version: '9.9.9-pilot.1.1' }))
  }
  const npm = fakeNpm()
  await publish(
    tarballDir(() => {}, stray),
    npm
  )

  assert.equal(npm.published.length, 7)
  for (const { version, folder, cwd } of npm.published) {
    assert.equal(version, VERSION)
    assert.match(relative(folder, cwd), /^\.\./)
    assert.ok(!existsSync(folder), 'the unpacked folders are removed')
  }
})

for (const [title, arrange] of [
  [
    'package.json that is a link',
    (staging) => {
      renameSync(join(staging, 'package', 'package.json'), join(staging, 'real.json'))
      symlinkSync('../real.json', join(staging, 'package', 'package.json'))
    },
  ],
  [
    'package folder that is a link',
    (staging) => {
      renameSync(join(staging, 'package'), join(staging, 'real'))
      symlinkSync('real', join(staging, 'package'))
    },
  ],
]) {
  test(`a tarball with a ${title} stops all seven`, async () => {
    await assertRefused(
      tarballDir(() => {}, arrange),
      /not a plain file in a plain folder/
    )
  })
}

test('started with no flag, the script only asks npm for dry runs', () => {
  const bin = mkdtempSync(join(temporary, 'bin-'))
  const calls = join(bin, 'calls')
  const stub = '#!/bin/sh\nif [ "$1" = --version ]; then echo 11.6.0; else echo "$@" >> "$NPM_CALLS"; fi\n'
  writeFileSync(join(bin, 'npm'), stub, { mode: 0o755 })
  // PATH holds the stub and the two programs that unpack, so the real npm cannot be reached.
  for (const program of ['tar', 'gzip']) {
    const found = execFileSync('/bin/sh', ['-c', `command -v ${program}`], { encoding: 'utf8' })
    symlinkSync(found.trim(), join(bin, program))
  }
  // The registry and the run are ready for a real publish, so only the missing flag holds it back.
  const registry = `globalThis.fetch = async (url) => ({ status: 200, json: async () =>
    url.endsWith('dist-tags') ? { latest: '0.0.0', pilot: '${VERSION}' } : { 'dist-tags': {}, versions: {} } })`
  const offline = `data:text/javascript,${encodeURIComponent(registry)}`
  const script = fileURLToPath(new URL('publish.mjs', import.meta.url))
  const env = { PATH: bin, NPM_CALLS: calls, TMPDIR: temporary, ...WORKFLOW }

  execFileSync(process.execPath, ['--import', offline, script, tarballDir()], { env, stdio: 'pipe', timeout: 60_000 })

  const lines = readFileSync(calls, 'utf8').trim().split('\n')
  assert.equal(lines.length, 7)
  assert.ok(lines.every((line) => line.startsWith('publish ') && line.endsWith(' --dry-run')))
})

test('the command line is a dry run unless --publish-for-real is given, and a mistyped flag stops', () => {
  assert.deepEqual(commandLine(['out']), { dir: 'out', dryRun: true })
  assert.deepEqual(commandLine(['out', '--publish-for-real']), { dir: 'out', dryRun: false })
  assert.throws(() => commandLine(['out', '--publish-for-reel']), /Unknown option/)
})

test('a version that is not a pilot prerelease is refused', async () => {
  const dir = tarballDir((all) => all.forEach((manifest) => (manifest.version = '3.1.6')))
  await assertRefused(dir, /not a pilot prerelease/)
})

test('tarballs from another run or attempt are refused, as is a real publish outside the workflow', async () => {
  await assertRefused(tarballDir(), /Re-run all jobs/, { env: { ...WORKFLOW, GITHUB_RUN_ATTEMPT: '2' } })
  await assertRefused(tarballDir(), /was not built by run 13/, { env: { ...WORKFLOW, GITHUB_RUN_NUMBER: '13' } })
  await assertRefused(tarballDir(), /only in the workflow/, { env: {} })
  await assertRefused(tarballDir(), /is not the repository/, { env: { ...WORKFLOW, GITHUB_REPOSITORY: 'x/y' } })
})

test('a real publish is refused unless the registry is ready for all seven', async () => {
  const last = ORDER.at(-1)
  const cases = [
    [{ missing: [last] }, /is not on npm yet/],
    [{ existing: { [last]: { [VERSION]: {} } } }, /exists; use "Re-run all jobs"/],
    [{ npmVersion: '10.8.2' }, /older than 11\.5\.1/],
    [{ answer: (name) => name === last && { status: 503 } }, /could not be checked: the registry answered 503/],
    [{ answer: (name) => name === last && { status: 200, json: async () => ({}) } }, /no tags or versions/],
  ]
  for (const [options, reason] of cases) await assertRefused(tarballDir(), reason, { npm: fakeNpm(options) })
})

test('a latest that is already a preview is refused', async () => {
  const npm = fakeNpm()
  const fetch = async (url) => {
    const response = await npm.fetch(url)
    if (!url.endsWith('/dist-tags')) return response
    return { status: 200, json: async () => ({ latest: '3.1.6-pilot.1.1' }) }
  }
  await assertRefused(tarballDir(), /latest is 3\.1\.6-pilot\.1\.1/, { npm: { ...npm, fetch } })
})

test('a failure partway stops there and reports what was published', async () => {
  const npm = fakeNpm({ failOn: ORDER[2] })
  const summary = join(temporary, 'summary.md')
  await assert.rejects(publish(tarballDir(), npm, { env: { ...WORKFLOW, GITHUB_STEP_SUMMARY: summary } }), /failed/)
  assert.equal(npm.calls.length, 3)
  const text = readFileSync(summary, 'utf8')
  assert.match(text, new RegExp(`Published: ${ORDER[0]}, ${ORDER[1]}\\.`))
  assert.match(text, /pilot unset, latest 0\.0\.0/)
})

test('a latest that moves during the publish fails the run', async () => {
  const npm = fakeNpm({ onPublish: (name, all) => (all[name]['dist-tags'].latest = VERSION) })
  await assert.rejects(publish(tarballDir(), npm), /latest moved from 0\.0\.0 to 3\.1\.6-pilot\.12\.1/)
  assert.equal(npm.calls.length, 7)
})

test('a pilot tag that never shows the new version fails the run', async () => {
  const npm = fakeNpm({ onPublish: (name, all) => delete all[name]['dist-tags'].pilot })
  await assert.rejects(publish(tarballDir(), npm), /could not confirm that pilot is/)
  assert.equal(npm.calls.length, 7)
})
