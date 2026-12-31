import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { PACKAGES, listTarballs, readTarballManifest, run } from './packages.mjs'
import { assertKnownReferences, listFiles, prepare, rewriteManifest } from './prepare.mjs'

const VERSION = '3.1.6-pilot.12.1'
const temporary = mkdtempSync(join(tmpdir(), 'preview-prepare-test-'))
after(() => rmSync(temporary, { recursive: true, force: true }))

const realManifest = (dir) => JSON.parse(readFileSync(new URL(`../../packages/${dir}/package.json`, import.meta.url)))
const rewritten = (dir) => rewriteManifest(realManifest(dir), { version: VERSION, dir })

test('every real manifest is renamed, described as a preview and pointed at the fork', () => {
  for (const { dir } of PACKAGES) {
    const manifest = rewritten(dir)
    assert.equal(manifest.name, `@fullboar/bifold-${dir}`)
    assert.equal(manifest.version, VERSION)
    assert.match(manifest.description, /Pilot preview .*Not an official Bifold release/)
    assert.equal(manifest.repository.url, 'git+https://github.com/fullboar/bifold-wallet.git')
    assert.equal(manifest.repository.directory, `packages/${dir}`)
    assert.deepEqual(manifest.publishConfig, { access: 'public' })
  }
})

test('development dependencies stay, and only peers name a Bifold package', () => {
  const isBifold = (name) => name.startsWith('@bifold/')
  for (const { dir } of PACKAGES) {
    const { dependencies = {}, optionalDependencies = {}, devDependencies = {} } = rewritten(dir)
    const source = Object.entries(realManifest(dir).devDependencies ?? {})
    assert.deepEqual(devDependencies, Object.fromEntries(source.filter(([name]) => !isBifold(name))))
    assert.deepEqual(Object.keys({ ...dependencies, ...optionalDependencies, ...devDependencies }).filter(isBifold), [])
  }
  assert.ok(rewritten('core').devDependencies['@babel/runtime'])
})

test('remote-logs takes core as a peer, so installing it brings in no published @bifold/core', () => {
  const manifest = rewritten('remote-logs')
  assert.equal(manifest.dependencies?.['@bifold/core'], undefined)
  assert.equal(manifest.peerDependencies['@bifold/core'], VERSION)
})

test('the react-hooks peer is the exact preview version', () => {
  for (const dir of ['core', 'verifier']) {
    assert.equal(rewritten(dir).peerDependencies['@bifold/react-hooks'], VERSION)
  }
})

test('a Bifold name with no preview, or left in an unhandled field, stops the run', () => {
  const rewrite = (extra) =>
    rewriteManifest({ name: '@bifold/oca', version: '3.1.6', ...extra }, { version: VERSION, dir: 'oca' })
  assert.throws(() => rewrite({ dependencies: { '@bifold/unknown': '1.0.0' } }), /dependencies has @bifold\/unknown/)
  assert.throws(() => rewrite({ jest: { preset: '@bifold/core' } }), /jest still mentions/)
  assert.throws(() => rewrite({ dependencies: { core: 'npm:@bifold/core@3.1.6' } }), /dependencies still mentions/)
})

test('a manifest field that no preview needs stops the run', () => {
  const manifest = { name: '@bifold/oca', version: '3.1.6', tag: 'latest', private: true }
  assert.throws(
    () => rewriteManifest(manifest, { version: VERSION, dir: 'oca' }),
    /tag, private is not an allowed field/
  )
})

test('a build file that names a package with no preview stops the run', () => {
  const file = join(temporary, 'index.js')
  writeFileSync(file, "require('@bifold/new-package')\n")
  assert.throws(() => assertKnownReferences([file]), /mentions @bifold\/new-package/)
})

function fixtureRepository(versionOf = () => '3.1.6') {
  const root = mkdtempSync(join(temporary, 'repository-'))
  writeFileSync(join(root, 'LICENSE'), 'licence text\n')
  for (const { dir, source, internalPeers } of PACKAGES) {
    const build = join(root, 'packages', dir, 'build')
    mkdirSync(build, { recursive: true })
    const manifest = { name: source, version: versionOf(dir), main: 'build/index.js', files: ['build'] }
    const field = dir === 'remote-logs' ? 'dependencies' : 'peerDependencies'
    manifest[field] = Object.fromEntries(internalPeers.map((peer) => [peer, '3.1.6']))
    writeFileSync(join(root, 'packages', dir, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(build, 'index.js'), '')
  }
  return root
}

const snapshot = (dir) => listFiles(dir).map((file) => [file, readFileSync(join(dir, file), 'utf8')])

test('prepare packs renamed copies and leaves the source as it was', () => {
  const repoRoot = fixtureRepository()
  const outDir = join(temporary, 'out')
  const before = snapshot(repoRoot)

  prepare({ repoRoot, outDir, version: VERSION })

  assert.deepEqual(snapshot(repoRoot), before)
  const tarballs = listTarballs(outDir)
  assert.equal(tarballs.length, PACKAGES.length)
  for (const tarball of tarballs) {
    const read = (file) => execFileSync('tar', ['-xzOf', tarball, `package/${file}`], { encoding: 'utf8' })
    assert.match(readTarballManifest(tarball).name, /^@fullboar\//)
    assert.equal(read('LICENSE'), 'licence text\n')
    const { name } = readTarballManifest(tarball)
    const readme = read('README.md')
    assert.match(readme, /^> \*\*Pilot preview\.\*\*/)
    assert.ok(readme.includes(`"${name.replace('@fullboar/bifold-', '@bifold/')}": "npm:${name}@${VERSION}"`))
    assert.ok(readme.includes('https://github.com/fullboar/bifold-wallet/blob/main/docs/preview-packages.md'))
  }
})

// Puts one field or file of the first package wrong, then expects prepare to stop.
function assertStops(reason, { fields = {}, build, ...options }) {
  const repoRoot = fixtureRepository()
  const dir = join(repoRoot, 'packages', 'react-hooks')
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...manifest, ...fields }))
  if (build) writeFileSync(join(dir, 'build', 'index.js'), build)
  const outDir = mkdtempSync(join(temporary, 'stopped-'))
  assert.throws(() => prepare({ repoRoot, outDir, version: VERSION, ...options }), reason)
  assert.deepEqual(readdirSync(outDir), [])
}

test('an entry point that names a missing file stops the run', () => {
  const missing = './build/missing.js'
  for (const fields of [
    { main: missing },
    { module: missing },
    { types: missing },
    { 'react-native': missing },
    { exports: { '.': './build/index.js', './other': { import: missing } } },
  ]) {
    assertStops(/build\/missing\.js is missing/, { fields })
  }
})

test('prepare stops at a build file that names a package with no preview', () => {
  assertStops(/mentions @bifold\/new-package/, { build: "require('@bifold/new-package')\n" })
})

test('a preview whose build files differ from the source package stops the run', () => {
  const tampered = (command, args, options) => {
    if (command === 'npm' && options.cwd.endsWith('staged')) {
      writeFileSync(join(options.cwd, 'build', 'index.js'), 'changed\n')
    }
    return run(command, args, options)
  }
  assertStops(/build\/index\.js differs/, { run: tampered })
})

test('an eighth package stops the run', () => {
  const repoRoot = fixtureRepository()
  mkdirSync(join(repoRoot, 'packages', 'extra'))
  writeFileSync(join(repoRoot, 'packages', 'extra', 'package.json'), '{}')
  assert.throws(() => prepare({ repoRoot, outDir: join(temporary, 'eighth'), version: VERSION }), /extra/)
})

test('packages at different versions stop the run', () => {
  const repoRoot = fixtureRepository((dir) => (dir === 'oca' ? '3.2.0' : '3.1.6'))
  assert.throws(() => prepare({ repoRoot, outDir: join(temporary, 'mixed'), version: VERSION }), /different versions/)
})

test('a version that is not a pilot of the source version stops the run', () => {
  const repoRoot = fixtureRepository()
  for (const version of ['3.1.6', '3.1.7-pilot.1.1', '3.1.6-rc.1', '3.1.6-pilot.1', '3.1.6-pilot.1.x']) {
    assert.throws(() => prepare({ repoRoot, outDir: join(temporary, 'version'), version }), /is not 3\.1\.6-pilot/)
  }
})

test('an output directory that already holds something stops the run', () => {
  const outDir = mkdtempSync(join(temporary, 'used-'))
  writeFileSync(join(outDir, 'old.tgz'), '')
  assert.throws(() => prepare({ repoRoot: fixtureRepository(), outDir, version: VERSION }), /not empty/)
  assert.deepEqual(readdirSync(outDir), ['old.tgz'])
})
