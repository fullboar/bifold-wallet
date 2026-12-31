// Packs the seven packages under their preview names. Only copies outside the repository are rewritten.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  FORK_URL,
  PACKAGES,
  REPOSITORY_URL,
  VERSION_PATTERN,
  isMain,
  print,
  run as runCommand,
  unknownFields,
} from './packages.mjs'

const CHANGEABLE_FILES = ['package.json', 'LICENSE', 'README.md']
const isPreviewSource = (name) => PACKAGES.some((pkg) => pkg.source === name)

// Peers, so that the app's own alias supplies each one: as a dependency, Yarn installs a second copy.
function linkAsPeers(manifest, version) {
  const peers = { ...manifest.peerDependencies }
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      if (!name.startsWith('@bifold/')) continue
      if (!isPreviewSource(name)) throw new Error(`${manifest.name}: ${field} has ${name}, which has no preview`)
      if (field !== 'peerDependencies') delete manifest[field][name]
      peers[name] = version
    }
  }
  if (Object.keys(peers).length > 0) manifest.peerDependencies = peers
}

// The rest stay, as in the official packages: a wallet's Metro config may read this list to find shared modules.
function dropSourceDevDependencies({ devDependencies = {} }) {
  for (const name of Object.keys(devDependencies)) {
    if (name.startsWith('@bifold/')) delete devDependencies[name]
  }
}

// Peer names keep @bifold/, since the app aliases them; the description names the source on purpose.
function assertNoSourceNames(manifest, packageName) {
  const peerRanges = Object.values(manifest.peerDependencies ?? {})
  const fields = { ...manifest, description: '', peerDependencies: peerRanges }
  for (const [field, value] of Object.entries(fields)) {
    if (JSON.stringify({ [field]: value }).includes('@bifold/')) {
      throw new Error(`${packageName}: ${field} still mentions @bifold/`)
    }
  }
}

export function rewriteManifest(manifest, { version, dir }) {
  const { name, source } = PACKAGES.find((pkg) => pkg.dir === dir)
  const notice = `Pilot preview of ${source} from the fullboar/bifold-wallet fork. Not an official Bifold release.`
  const result = structuredClone(manifest)
  Object.assign(result, {
    name,
    version,
    description: [notice, manifest.description].filter(Boolean).join(' '),
    license: manifest.license ?? 'Apache-2.0',
    // Provenance is rejected unless this names the repository that publishes.
    repository: { type: 'git', url: REPOSITORY_URL, directory: `packages/${dir}` },
    homepage: `${FORK_URL}#readme`,
    bugs: { url: `${FORK_URL}/issues` },
    publishConfig: { access: 'public' },
  })
  dropSourceDevDependencies(result)
  linkAsPeers(result, version)
  assertNoSourceNames(result, name)
  const unknown = unknownFields(result)
  if (unknown.length > 0) throw new Error(`${name}: ${unknown.join(', ')} is not an allowed field`)
  return result
}

export function assertKnownReferences(files) {
  for (const file of files.filter((path) => /\.(js|ts|json)$/.test(path))) {
    for (const [name] of readFileSync(file, 'utf8').matchAll(/@bifold\/[a-z0-9-]+/g)) {
      if (!isPreviewSource(name)) throw new Error(`${file} mentions ${name}, which has no preview`)
    }
  }
}

export const listFiles = (dir) =>
  readdirSync(dir, { recursive: true }).filter((path) => statSync(join(dir, path)).isFile())

function pack(run, fromDir, toDir) {
  mkdirSync(toDir, { recursive: true })
  const args = ['pack', '--ignore-scripts', '--loglevel=warn', '--pack-destination', toDir]
  run('npm', args, { cwd: fromDir, capture: true })
  return join(toDir, readdirSync(toDir)[0])
}

function unpack(run, tarball, toDir) {
  mkdirSync(toDir, { recursive: true })
  run('tar', ['-xzf', tarball, '-C', toDir])
  return join(toDir, 'package')
}

const contentsOf = (path) => (existsSync(path) ? readFileSync(path, 'latin1') : undefined)

function assertSamePayload(before, after) {
  for (const file of new Set([...listFiles(before), ...listFiles(after)])) {
    if (CHANGEABLE_FILES.includes(file)) continue
    if (contentsOf(join(before, file)) !== contentsOf(join(after, file))) {
      throw new Error(`${file} differs between the source package and its preview`)
    }
  }
}

function addLicenceAndNotice(staged, { repoRoot, version, dir }) {
  const { name, source } = PACKAGES.find((pkg) => pkg.dir === dir)
  if (!existsSync(join(staged, 'LICENSE'))) cpSync(join(repoRoot, 'LICENSE'), join(staged, 'LICENSE'))
  const notice = [
    `> **Pilot preview.** This is \`${name}\`, a preview build of \`${source}\` from the [fullboar/bifold-wallet](${FORK_URL}) fork. It is not an official Bifold release.`,
    '>',
    `> Install it under its Bifold name, \`"${source}": "npm:${name}@${version}"\`, as [preview packages](${FORK_URL}/blob/main/docs/preview-packages.md) describes.`,
    '',
    '',
  ].join('\n')
  const readme = join(staged, 'README.md')
  writeFileSync(readme, notice + (existsSync(readme) ? readFileSync(readme, 'utf8') : ''))
}

const pathsIn = (value) => (typeof value === 'string' ? [value] : Object.values(value || {}).flatMap(pathsIn))

// A skipped or failed build still packs, so the entry points are checked.
function assertEntryPoints(staged, manifest) {
  const { name, main, module, types, exports, 'react-native': reactNative } = manifest
  for (const entry of pathsIn([main, module, types, reactNative, exports])) {
    if (!existsSync(join(staged, entry))) throw new Error(`${name}: ${entry} is missing; build first`)
  }
}

function packPreview({ repoRoot, workDir, outDir, version, dir, run }) {
  const work = join(workDir, dir)
  const source = pack(run, join(repoRoot, 'packages', dir), join(work, 'original-tarball'))
  const original = unpack(run, source, join(work, 'original'))
  const staged = join(work, 'staged')
  cpSync(original, staged, { recursive: true })

  const manifestPath = join(staged, 'package.json')
  const manifest = rewriteManifest(JSON.parse(readFileSync(manifestPath, 'utf8')), { version, dir })
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  addLicenceAndNotice(staged, { repoRoot, version, dir })
  assertEntryPoints(staged, manifest)
  assertKnownReferences(listFiles(staged).map((file) => join(staged, file)))

  const tarball = pack(run, staged, join(work, 'preview-tarball'))
  assertSamePayload(original, unpack(run, tarball, join(work, 'preview')))
  cpSync(tarball, join(outDir, basename(tarball)))
  const links = Object.entries(manifest.peerDependencies ?? {}).filter(([name]) => name.startsWith('@bifold/'))
  print(`${basename(tarball)} internal peers: ${JSON.stringify(Object.fromEntries(links))}`)
}

function sourceVersion(repoRoot) {
  const packagesDir = join(repoRoot, 'packages')
  const found = readdirSync(packagesDir).filter((dir) => existsSync(join(packagesDir, dir, 'package.json')))
  const expected = PACKAGES.map((pkg) => pkg.dir)
  if (found.sort().join() !== [...expected].sort().join()) {
    throw new Error(`packages/ holds ${found.join(', ')}; the previews cover ${expected.join(', ')}`)
  }
  const manifests = PACKAGES.map(({ dir, source }) => {
    const manifest = JSON.parse(readFileSync(join(packagesDir, dir, 'package.json'), 'utf8'))
    if (manifest.name !== source) throw new Error(`packages/${dir} is named ${manifest.name}, not ${source}`)
    return manifest
  })
  const versions = [...new Set(manifests.map((manifest) => manifest.version))]
  if (versions.length !== 1) throw new Error(`the packages are at different versions: ${versions.join(', ')}`)
  return versions[0]
}

export function prepare({ repoRoot, outDir, version, run = runCommand }) {
  const base = sourceVersion(repoRoot)
  if (!VERSION_PATTERN.test(version) || !version.startsWith(`${base}-pilot.`)) {
    throw new Error(`${version} is not ${base}-pilot.<run number>.<run attempt>`)
  }
  mkdirSync(outDir, { recursive: true })
  if (readdirSync(outDir).length > 0) throw new Error(`${outDir} is not empty`)

  const workDir = mkdtempSync(join(tmpdir(), 'preview-pack-'))
  try {
    for (const { dir } of PACKAGES) packPreview({ repoRoot, workDir, outDir, version, dir, run })
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
  const count = readdirSync(outDir).length
  if (count !== PACKAGES.length) throw new Error(`${outDir} holds ${count} files, not ${PACKAGES.length}`)
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, version: { type: 'string' } } })
  if (!values.out || !values.version) throw new Error('usage: prepare.mjs --out <dir> --version <version>')
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
  prepare({ repoRoot, outDir: resolve(values.out), version: values.version })
}
