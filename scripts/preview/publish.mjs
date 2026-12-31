// Publishes the tarballs from prepare.mjs. A published version cannot be taken back, so every check runs first.
// Dry run unless --publish-for-real is given.
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import {
  DIST_TAG,
  PACKAGES,
  PREVIEW_SCOPE,
  REGISTRY_ARGS,
  REPOSITORY_URL,
  STAGE_VERSION,
  VERSION_PATTERN,
  extractPackage,
  isMain,
  listTarballs,
  lookupPackage,
  lookupTags,
  print,
  run as runCommand,
  unknownFields,
  waitForNpm,
} from './packages.mjs'

// Trusted publishing needs it.
const MINIMUM_NPM = '11.5.1'

// The only call that publishes a preview, so a move to staged publishing is made here.
// npm reads `.npmrc` from where it runs, so `cwd` is a folder no tarball was unpacked into.
function npmPublish(run, folder, { tag, dryRun, cwd }) {
  const args = ['publish', folder, '--tag', tag, '--access', 'public', '--ignore-scripts', ...REGISTRY_ARGS]
  args.push(dryRun ? '--dry-run' : '--provenance')
  run('npm', args, { cwd })
}

const problemsIn = (rules) => rules.filter(([broken]) => broken).map(([, problem]) => problem)
const bifoldKeys = (record = {}) => Object.keys(record).filter((key) => key.startsWith('@bifold/'))

function checkNames(manifests) {
  const found = manifests.map((manifest) => manifest.name).sort()
  const expected = PACKAGES.map((pkg) => pkg.name).sort()
  const outside = found.filter((name) => !name.startsWith(PREVIEW_SCOPE))
  return [
    ...problemsIn([[found.join() !== expected.join(), `expected ${expected.join(', ')}; found ${found.join(', ')}`]]),
    ...outside.map((name) => `${name} is not in ${PREVIEW_SCOPE}`),
  ]
}

function checkRun(version, { env, dryRun }) {
  const { GITHUB_RUN_NUMBER: number, GITHUB_RUN_ATTEMPT: attempt, GITHUB_REPOSITORY: repository } = env
  const inRun = number && attempt
  return problemsIn([
    [!inRun && !dryRun, 'a real publish runs only in the workflow'],
    [
      inRun && !version?.endsWith(`-pilot.${number}.${attempt}`),
      `${version} was not built by run ${number} attempt ${attempt}; use "Re-run all jobs"`,
    ],
    [
      repository && REPOSITORY_URL !== `git+https://github.com/${repository}.git`,
      `${repository} is not the repository the previews name`,
    ],
  ])
}

function checkLinks(manifest, version) {
  const { name, peerDependencies } = manifest
  const peers = bifoldKeys(peerDependencies).sort()
  const wanted = PACKAGES.find((pkg) => pkg.name === name)?.internalPeers ?? []
  return [
    ...['dependencies', 'optionalDependencies', 'devDependencies'].flatMap((field) =>
      bifoldKeys(manifest[field]).map((key) => `${name}: ${field} has ${key}`)
    ),
    ...problemsIn([[peers.join() !== wanted.join(), `${name}: @bifold peers are [${peers}], expected [${wanted}]`]]),
    ...peers
      .filter((peer) => peerDependencies[peer] !== version)
      .map((peer) => `${name}: the ${peer} peer is not ${version}`),
  ]
}

const isMap = (value = {}) => typeof value === 'object' && value !== null && !Array.isArray(value)

function checkManifest(manifest, version) {
  const { name, publishConfig, repository } = manifest
  return [
    ...problemsIn([
      // publishConfig can override the tag and the registry, so nothing but access is allowed in it.
      [JSON.stringify(publishConfig) !== '{"access":"public"}', `${name}: publishConfig must only set public access`],
      [repository?.url !== REPOSITORY_URL, `${name}: repository.url is not ${REPOSITORY_URL}`],
    ]),
    // npm turns a list or a string of dependencies into other entries as it publishes.
    ...['dependencies', 'devDependencies', 'peerDependencies']
      .filter((field) => !isMap(manifest[field]))
      .map((field) => `${name}: ${field} must be an object`),
    ...checkLinks(manifest, version),
    ...unknownFields(manifest).map((field) => `${name}: ${field} is not an allowed field`),
  ]
}

export function checkTarballs(manifests, { tag, env = {}, dryRun = true }) {
  const versions = [...new Set(manifests.map((manifest) => manifest.version))]
  const [version] = versions
  const problems = [
    ...checkNames(manifests),
    ...problemsIn([
      [tag !== DIST_TAG, `the tag must be ${DIST_TAG}, not ${tag}`],
      [versions.length !== 1, `the versions differ: ${versions.join(', ')}`],
      [!VERSION_PATTERN.test(version), `${version} is not a pilot prerelease`],
    ]),
    ...checkRun(version, { env, dryRun }),
    ...manifests.flatMap((manifest) => checkManifest(manifest, version)),
  ]
  if (problems.length > 0) throw new Error(['Not publishing:', ...problems].join('\n  '))
  return version
}

async function checkPackage(name, version, fetch) {
  const found = await lookupPackage(name, fetch)
  if (!found) return { problems: [`${name} is not on npm yet; create its placeholder first`] }
  const tags = await lookupTags(name, fetch)
  const { latest } = tags
  const problems = problemsIn([
    [Object.hasOwn(found.versions, version), `${name}@${version} exists; use "Re-run all jobs"`],
    [!latest || latest.includes('-pilot.'), `${name}: latest is ${latest ?? 'missing'}`],
    [latest === STAGE_VERSION, `${name}: npm is still creating it; try again in a few minutes`],
  ])
  return { tags, problems }
}

// A dry run only reports these, as it has to work before the names exist. Tarball problems always stop.
async function checkRegistry({ version, dryRun, run, fetch }) {
  const problems = []
  const before = {}
  const npm = run('npm', ['--version'], { capture: true }).trim()
  if (npm.localeCompare(MINIMUM_NPM, undefined, { numeric: true }) < 0) {
    problems.push(`npm ${npm} is older than ${MINIMUM_NPM}`)
  }
  for (const { name } of PACKAGES) {
    try {
      const checked = await checkPackage(name, version, fetch)
      before[name] = checked.tags
      problems.push(...checked.problems)
    } catch (error) {
      problems.push(`${name} could not be checked: ${error.message}`)
    }
  }
  if (problems.length > 0 && !dryRun) throw new Error(['Not publishing:', ...problems].join('\n  '))
  return { problems, before }
}

// One look for `waitForNpm`: true once pilot shows the new version with latest where it was.
async function confirmTags(name, { version, latest, fetch }) {
  const tags = await lookupTags(name, fetch).catch(() => undefined)
  if (!tags || tags.latest === STAGE_VERSION) return false
  if (tags.latest !== latest) return `${name}: latest moved from ${latest} to ${tags.latest}`
  return tags[DIST_TAG] === version
}

async function confirmAll({ version, before, fetch, wait }) {
  const { problems, waiting } = await waitForNpm(
    PACKAGES.map(({ name }) => name),
    (name) => confirmTags(name, { version, latest: before[name].latest, fetch }),
    wait
  )
  const unconfirmed = [
    ...problems,
    ...waiting.map((name) => `${name}: could not confirm that ${DIST_TAG} is ${version}; check with npm view`),
  ]
  if (unconfirmed.length > 0) throw new Error(['Published, but:', ...unconfirmed].join('\n  '))
}

function report(env, lines) {
  const text = `${lines.join('\n')}\n`
  print(text)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text)
}

const partialPublish = (published, before, version) => [
  `## Publishing ${version} did not finish`,
  `Published: ${published.join(', ') || 'none confirmed'}. A publish that failed may still have gone through.`,
  'Tags before this run:',
  ...PACKAGES.map(
    ({ name }) => `- ${name}: ${DIST_TAG} ${before[name]?.[DIST_TAG] ?? 'unset'}, latest ${before[name]?.latest}`
  ),
  'See docs/preview-packages.md, "After a partial failure".',
]

const dryRunSummary = (version, problems) => [
  `## Dry run of pilot previews ${version}`,
  'Nothing was published.',
  problems.length > 0 ? 'A real publish would be refused:' : 'The registry checks passed.',
  ...problems.map((problem) => `- ${problem}`),
]

const publishedSummary = (version) => [
  `## Published pilot previews ${version}`,
  'Alias every Bifold package the wallet uses, all at this version:',
  '```json',
  ...PACKAGES.map(({ source, name }) => `"${source}": "npm:${name}@${version}",`),
  '```',
]

async function publishFolders(unpacked, { tag, dryRun, run, fetch, env, wait, cwd }) {
  const version = checkTarballs(
    unpacked.map(({ manifest }) => manifest),
    { tag, env, dryRun }
  )
  const { problems, before } = await checkRegistry({ version, dryRun, run, fetch })

  const published = []
  try {
    for (const { name } of PACKAGES) {
      const { dir } = unpacked.find(({ manifest }) => manifest.name === name)
      npmPublish(run, dir, { tag, dryRun, cwd })
      published.push(name)
    }
    if (!dryRun) await confirmAll({ version, before, fetch, wait })
  } catch (error) {
    if (!dryRun) report(env, partialPublish(published, before, version))
    throw error
  }
  report(env, dryRun ? dryRunSummary(version, problems) : publishedSummary(version))
}

export async function publishAll({
  dir,
  tag = DIST_TAG,
  dryRun = true,
  run,
  fetch = globalThis.fetch,
  env = process.env,
  wait = sleep,
}) {
  const work = mkdtempSync(join(tmpdir(), 'preview-publish-'))
  try {
    // npm publishes these folders, not the tarballs, which it can read differently from system tar.
    const unpacked = listTarballs(dir).map((file, index) => extractPackage(file, join(work, String(index))))
    await publishFolders(unpacked, { tag, dryRun, run, fetch, env, wait, cwd: work })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

// parseArgs is strict: a mistyped flag fails the run instead of passing as a dry run.
export function commandLine(args) {
  const options = { 'publish-for-real': { type: 'boolean' } }
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true })
  if (positionals.length !== 1) throw new Error('usage: publish.mjs <dir> [--publish-for-real]')
  return { dir: positionals[0], dryRun: values['publish-for-real'] !== true }
}

if (isMain(import.meta.url)) await publishAll({ ...commandLine(process.argv.slice(2)), run: runCommand })
