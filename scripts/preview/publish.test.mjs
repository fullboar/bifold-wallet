import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { gzipSync } from 'node:zlib'

import { commandLine, publishAll } from './publish.mjs'
import { readTarballManifest } from './tarball.mjs'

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

const EMPTY_BLOCK = Buffer.alloc(512)

// Written by hand, because `tar` will not produce most of the layouts that have to be refused.
function tarEntry(path, content, { type = '0', link = '', mode } = {}) {
  const header = Buffer.alloc(512)
  header.write(path, 0)
  header.write('000644 \0', 100)
  if (mode) header.set(mode, 100)
  header.write(`${Buffer.byteLength(content).toString(8).padStart(11, '0')} `, 124)
  header.fill(' ', 148, 156)
  header.write(type, 156)
  header.write(link, 157)
  header.write('ustar\x0000', 257)
  header.write(
    `${header
      .reduce((sum, byte) => sum + byte, 0)
      .toString(8)
      .padStart(6, '0')} \0`,
    148
  )
  const body = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512)
  body.write(content)
  return Buffer.concat([header, body])
}

const writeTarball = (file, blocks) =>
  writeFileSync(file, gzipSync(Buffer.concat([...blocks, EMPTY_BLOCK, EMPTY_BLOCK])))

// `change` edits the list of seven good manifests before they are packed.
function tarballDir(change = () => {}, extraBlocks = []) {
  const manifests = ORDER.map(manifestFor)
  change(manifests, (name) => manifests.find((manifest) => manifest.name === `@fullboar/bifold-${name}`))
  const dir = mkdtempSync(join(temporary, 'tarballs-'))
  manifests.forEach((manifest, index) => {
    const entry = tarEntry('package/package.json', JSON.stringify(manifest))
    writeTarball(join(dir, `${index}.tgz`), index === 0 ? [entry, ...extraBlocks] : [entry])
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

// Stands in for npm and the registry. `calls` holds the arguments of every `npm publish`.
function fakeNpm({ missing = [], existing = {}, npmVersion = '11.6.0', failOn, onPublish, answer } = {}) {
  const calls = []
  const packages = Object.fromEntries(
    ORDER.filter((name) => !missing.includes(name)).map((name) => [
      name,
      { 'dist-tags': { latest: '0.0.0' }, versions: { '0.0.0': {}, ...existing[name] } },
    ])
  )
  const publishTarball = (args) => {
    calls.push(args)
    const { name, version } = readTarballManifest(args[1])
    if (name === failOn) throw new Error('publish failed')
    if (args.includes('--dry-run')) return
    packages[name]['dist-tags'].pilot = version
    onPublish?.(name, packages)
  }
  const run = (command, args) => {
    assert.equal(command, 'npm')
    if (args[0] === '--version') return `${npmVersion}\n`
    assert.equal(args[0], 'publish')
    publishTarball(args)
  }
  return { calls, run, fetch: fakeFetch(packages, answer) }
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
    npm.calls.map((args) => readTarballManifest(args[1]).name),
    ORDER
  )
  for (const [, file, ...flags] of npm.calls) {
    assert.match(file, /\.tgz$/)
    assert.deepEqual(flags, [
      '--tag',
      'pilot',
      '--access',
      'public',
      '--ignore-scripts',
      '--registry=https://registry.npmjs.org/',
      '--@fullboar:registry=https://registry.npmjs.org/',
    ])
  }
})

test('a dry run is the default and passes --dry-run on every call', async () => {
  const npm = fakeNpm({ missing: ORDER })
  await publishAll({ dir: tarballDir(), env: {}, run: npm.run, fetch: npm.fetch })
  assert.equal(npm.calls.length, 7)
  assert.ok(npm.calls.every((args) => args.at(-1) === '--dry-run'))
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
  ['a loose peer range', (get) => (get('core').peerDependencies['@bifold/react-hooks'] = '^3.0.22'), /peer is not/],
  ['a missing peer', (get) => delete get('remote-logs').peerDependencies, /expected \[@bifold\/core\]/],
  ['an unexpected peer', (get) => (get('oca').peerDependencies = { '@bifold/core': VERSION }), /expected \[\]/],
]) {
  test(`one tarball with ${title} stops all seven`, async () => {
    await assertRefused(
      tarballDir((_, get) => change(get)),
      reason
    )
  })
}

const OTHER = JSON.stringify({ ...manifestFor(ORDER[0]), version: '9.9.9-pilot.1.1' })
const NOT_PLAIN = /not a plain file/
const OUTSIDE = /is not a file under package\//

for (const [title, blocks, reason] of [
  ['a manifest in another folder', [tarEntry('x/package.json', OTHER)], OUTSIDE],
  ['a second package/package.json', [tarEntry('package/package.json', OTHER)], /package\.json is in it twice/],
  ['a path with a . segment', [tarEntry('package/./package.json', OTHER)], OUTSIDE],
  ['a path with a .. segment', [tarEntry('package/x/../package.json', OTHER)], OUTSIDE],
  ['a path with an empty segment', [tarEntry('package//package.json', OTHER)], OUTSIDE],
  ['a manifest after one empty block', [EMPTY_BLOCK, tarEntry('x/package.json', OTHER)], /data after the end/],
  ['a link', [tarEntry('package/a', '', { type: '2', link: 'b' })], NOT_PLAIN],
  ['an extended header', [tarEntry('package/a', '22 path=x/package.json\n', { type: 'x' })], NOT_PLAIN],
  ['a file with a link name', [tarEntry('package/a', '', { link: 'b' })], NOT_PLAIN],
  ['a header npm cannot parse', [tarEntry('package/a', '', { mode: [0x81] })], NOT_PLAIN],
]) {
  test(`a tarball with ${title} stops all seven`, async () => {
    await assertRefused(
      tarballDir(() => {}, blocks),
      reason
    )
  })
}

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
