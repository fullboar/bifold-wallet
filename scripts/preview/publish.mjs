// Publishes the tarballs from prepare.mjs. A published version cannot be taken back, so every check runs first.
// Dry run unless --publish-for-real is given.
import { appendFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import {
  DIST_TAG,
  PACKAGES,
  PREVIEW_SCOPE,
  REGISTRY_ARGS,
  REPOSITORY_URL,
  VERSION_PATTERN,
  isMain,
  listTarballs,
  lookupPackage,
  lookupTags,
  print,
  run as runCommand,
} from './packages.mjs'
import { readTarballManifest } from './tarball.mjs'

// Trusted publishing needs it.
const MINIMUM_NPM = '11.5.1'
const CONFIRM_ATTEMPTS = 6

// The only call that publishes a preview, so a move to staged publishing is made here.
function npmPublish(run, tarball, { tag, dryRun }) {
  const args = ['publish', tarball, '--tag', tag, '--access', 'public', '--ignore-scripts', ...REGISTRY_ARGS]
  if (dryRun) args.push('--dry-run')
  run('npm', args, { cwd: dirname(tarball) })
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
    ...['dependencies', 'optionalDependencies'].flatMap((field) =>
      bifoldKeys(manifest[field]).map((key) => `${name}: ${field} has ${key}`)
    ),
    ...problemsIn([[peers.join() !== wanted.join(), `${name}: @bifold peers are [${peers}], expected [${wanted}]`]]),
    ...peers
      .filter((peer) => peerDependencies[peer] !== version)
      .map((peer) => `${name}: the ${peer} peer is not ${version}`),
  ]
}

function checkManifest(manifest, version) {
  const { name, publishConfig, repository } = manifest
  return [
    ...problemsIn([
      // publishConfig can override the tag and the registry, so nothing but access is allowed in it.
      [JSON.stringify(publishConfig) !== '{"access":"public"}', `${name}: publishConfig must only set public access`],
      [repository?.url !== REPOSITORY_URL, `${name}: repository.url is not ${REPOSITORY_URL}`],
    ]),
    ...checkLinks(manifest, version),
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

// Returns what is wrong, or nothing once pilot shows the new version and latest has not moved.
async function confirmTags(name, { version, latest, fetch, wait }) {
  for (let attempt = 1; attempt <= CONFIRM_ATTEMPTS; attempt++) {
    const tags = await lookupTags(name, fetch).catch(() => undefined)
    if (tags && tags.latest !== latest) return `${name}: latest moved from ${latest} to ${tags.latest}`
    if (tags?.[DIST_TAG] === version) return undefined
    if (attempt < CONFIRM_ATTEMPTS) await wait(10_000)
  }
  return `${name}: could not confirm that ${DIST_TAG} is ${version}; check with npm view`
}

async function confirmAll({ version, before, fetch, wait }) {
  const unconfirmed = []
  for (const { name } of PACKAGES) {
    const problem = await confirmTags(name, { version, latest: before[name].latest, fetch, wait })
    if (problem) unconfirmed.push(problem)
  }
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

export async function publishAll({
  dir,
  tag = DIST_TAG,
  dryRun = true,
  run,
  fetch = globalThis.fetch,
  env = process.env,
  wait = sleep,
}) {
  const tarballs = listTarballs(dir).map((file) => ({ file, manifest: readTarballManifest(file) }))
  const manifests = tarballs.map((tarball) => tarball.manifest)
  const version = checkTarballs(manifests, { tag, env, dryRun })

  const { problems, before } = await checkRegistry({ version, dryRun, run, fetch })

  const published = []
  try {
    for (const { name } of PACKAGES) {
      npmPublish(run, tarballs.find((tarball) => tarball.manifest.name === name).file, { tag, dryRun })
      published.push(name)
    }
    if (!dryRun) await confirmAll({ version, before, fetch, wait })
  } catch (error) {
    if (!dryRun) report(env, partialPublish(published, before, version))
    throw error
  }
  report(env, dryRun ? dryRunSummary(version, problems) : publishedSummary(version))
}

// parseArgs is strict: a mistyped flag fails the run instead of passing as a dry run.
export function commandLine(args) {
  const options = { 'publish-for-real': { type: 'boolean' } }
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true })
  if (positionals.length !== 1) throw new Error('usage: publish.mjs <dir> [--publish-for-real]')
  return { dir: positionals[0], dryRun: values['publish-for-real'] !== true }
}

if (isMain(import.meta.url)) await publishAll({ ...commandLine(process.argv.slice(2)), run: runCommand })
