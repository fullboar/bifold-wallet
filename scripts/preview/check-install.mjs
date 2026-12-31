// Installs the preview tarballs in a throwaway project the way an app would. Fails on a second or missing copy,
// on anything from @bifold, and on an import between the previews that does not resolve to one of them.
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import { PACKAGES, isMain, listTarballs, print, run } from './packages.mjs'
import { listFiles } from './prepare.mjs'
import { readTarballManifest } from './tarball.mjs'

// Yarn's global folder is kept local because it caches registry answers across projects.
const YARNRC = `nodeLinker: node-modules
enableScripts: false
enableImmutableInstalls: false
enableGlobalCache: false
enableMirror: false
enableTelemetry: false
globalFolder: ./yarn-global
`

function installedPackages(nodeModules) {
  if (!existsSync(nodeModules)) return []
  return readdirSync(nodeModules)
    .filter((entry) => !entry.startsWith('.'))
    .flatMap((entry) => {
      const path = join(nodeModules, entry)
      return entry.startsWith('@') ? readdirSync(path).map((child) => join(path, child)) : [path]
    })
    .flatMap((dir) => {
      const manifest = join(dir, 'package.json')
      const own = existsSync(manifest) ? [{ dir, name: JSON.parse(readFileSync(manifest, 'utf8')).name }] : []
      return [...own, ...installedPackages(join(dir, 'node_modules'))]
    })
}

function checkCopies(installed) {
  const problems = []
  for (const { name } of PACKAGES) {
    const copies = installed.filter((pkg) => pkg.name === name).map((pkg) => pkg.dir)
    if (copies.length !== 1) problems.push(`${copies.length} copies of ${name}: ${copies.join(', ')}`)
  }
  for (const pkg of installed) {
    if (pkg.name?.startsWith('@bifold/')) problems.push(`${pkg.name} is installed at ${pkg.dir}`)
  }
  return problems
}

const checkLockfile = (lockfile) =>
  [...lockfile.matchAll(/resolution: "(@bifold\/[^"@]+@npm:[^"]*)"/g)].map(([, entry]) => `npm supplied ${entry}`)

// Resolves every cross-package import from the package that makes it.
function checkImports(projectDir, installed) {
  const problems = []
  let imports = 0
  for (const pkg of installed.filter(({ name }) => PACKAGES.some((preview) => preview.name === name))) {
    const from = createRequire(join(pkg.dir, 'package.json'))
    const scripts = listFiles(pkg.dir).filter((file) => file.endsWith('.js') && !file.includes('node_modules'))
    const specifiers = new Set(
      scripts.flatMap((file) =>
        [...readFileSync(join(pkg.dir, file), 'utf8').matchAll(/['"](@bifold\/[a-z0-9-]+(\/[\w./-]+)?)['"]/g)].map(
          (match) => match[1]
        )
      )
    )
    for (const specifier of specifiers) {
      imports++
      const home = join(projectDir, 'node_modules', ...specifier.split('/').slice(0, 2)) + sep
      try {
        const resolved = from.resolve(specifier)
        if (!resolved.startsWith(home)) problems.push(`${pkg.name} gets ${specifier} from ${resolved}`)
      } catch (error) {
        problems.push(`${pkg.name} cannot resolve ${specifier}: ${error.code}`)
      }
    }
  }
  if (imports === 0) problems.push('found no cross-package imports to resolve')
  print(`resolved ${imports} cross-package imports`)
  return problems
}

export function checkInstall(dir) {
  const dependencies = {}
  for (const tarball of listTarballs(dir)) {
    const { name } = readTarballManifest(tarball)
    const preview = PACKAGES.find((pkg) => pkg.name === name)
    if (!preview) throw new Error(`${tarball} holds ${name}, which is not a preview package`)
    dependencies[preview.source] = `file:${tarball}`
  }

  const project = realpathSync(mkdtempSync(join(tmpdir(), 'preview-install-')))
  try {
    const manifest = { name: 'preview-install-check', private: true, packageManager: 'yarn@4.9.2', dependencies }
    writeFileSync(join(project, 'package.json'), JSON.stringify(manifest, null, 2))
    writeFileSync(join(project, '.yarnrc.yml'), YARNRC)
    writeFileSync(join(project, 'yarn.lock'), '')
    run('yarn', ['install'], { cwd: project })

    const installed = installedPackages(join(project, 'node_modules'))
    const problems = [
      ...checkCopies(installed),
      ...checkLockfile(readFileSync(join(project, 'yarn.lock'), 'utf8')),
      ...checkImports(project, installed),
    ]
    if (problems.length > 0) throw new Error(['The install is wrong:', ...problems].join('\n  '))
    print(`one copy of each of the ${PACKAGES.length} previews, and no @bifold package from npm`)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
}

if (isMain(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('usage: check-install.mjs <dir>')
  checkInstall(process.argv[2])
}
