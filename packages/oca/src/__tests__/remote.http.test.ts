import fs from 'fs'
import http from 'http'
import { AddressInfo } from 'net'

import { RemoteOCABundleResolver } from '../legacy/resolver/remote-oca'

// axios is not mocked here: these tests make real requests to a local server.
const mockFiles = new Map<string, string>()

jest.mock('react-native-fs', () => ({
  CachesDirectoryPath: '/caches',
  exists: jest.fn(async (path: string) => path === '/caches/oca' || mockFiles.has(path)),
  mkdir: jest.fn(async () => undefined),
  readFile: jest.fn(async (path: string) => mockFiles.get(path)),
  writeFile: jest.fn(async (path: string, data: string) => {
    mockFiles.set(path, data)
  }),
  unlink: jest.fn(async (path: string) => {
    mockFiles.delete(path)
  }),
}))

type Route = { status: number; body?: string; headers?: http.OutgoingHttpHeaders }

const bundle = fs.readFileSync(`${__dirname}/fixtures/bundle.json`, 'utf8')
const index = {
  'cred-def-a': { path: 'OCABundles/schema/a/OCABundle.json', sha256: 'sha-a' },
  'schema-a': { path: 'OCABundles/schema/a/OCABundle.json', sha256: 'sha-a' },
  'cred-def-b': { path: 'OCABundles/schema/b/OCABundle.json', sha256: 'sha-b' },
}
const indexRoute: Route = { status: 200, body: JSON.stringify(index), headers: { ETag: 'W/"index-v1"' } }
const bundleRoute: Route = { status: 200, body: bundle }

const proxyVariable = /^(npm_config_)?(http|https|all|no)_proxy$/i

const listen = (server: http.Server) =>
  new Promise<string>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/bundles/`)
    })
  })

const close = (server: http.Server) => {
  server.closeAllConnections()
  return new Promise((resolve) => server.close(resolve))
}

const savedFiles = () => [...mockFiles.keys()].sort()

describe('RemoteOCABundleResolver over HTTP', () => {
  let server: http.Server
  let baseUrl: string
  let routes: Record<string, Route>
  let requested: string[]
  let proxies: [string, string | undefined][]

  beforeEach(async () => {
    proxies = Object.entries(process.env).filter(([name]) => proxyVariable.test(name))
    proxies.forEach(([name]) => delete process.env[name])
    requested = []
    routes = {
      '/bundles/ocabundles.json': indexRoute,
      '/bundles/OCABundles/schema/a/OCABundle.json': bundleRoute,
      '/bundles/OCABundles/schema/b/OCABundle.json': bundleRoute,
    }
    server = http.createServer((req, res) => {
      requested.push(`${req.method} ${req.url}`)
      const route = routes[req.url ?? ''] ?? { status: 404 }
      res.writeHead(route.status, { 'Content-Type': 'application/json', ...route.headers })
      res.end(route.body)
    })
    baseUrl = await listen(server)
  })

  afterEach(async () => {
    await close(server)
    mockFiles.clear()
    proxies.forEach(([name, value]) => (process.env[name] = value))
  })

  const createResolver = (url: string) => {
    const errors: string[] = []
    const resolver = new RemoteOCABundleResolver(url)
    resolver.log = {
      info: () => undefined,
      warn: () => undefined,
      error: (message: string) => errors.push(message),
    }
    return { resolver, errors }
  }

  it('downloads the index and each bundle it lists', async () => {
    const { resolver, errors } = createResolver(baseUrl)

    await resolver.checkForUpdates()

    expect(requested.sort()).toEqual([
      'GET /bundles/OCABundles/schema/a/OCABundle.json',
      'GET /bundles/OCABundles/schema/b/OCABundle.json',
      'GET /bundles/ocabundles.json',
    ])
    expect(savedFiles()).toEqual([
      '/caches/oca/oca.json',
      '/caches/oca/ocabundles.json',
      '/caches/oca/sha-a',
      '/caches/oca/sha-b',
    ])
    expect(JSON.parse(mockFiles.get('/caches/oca/sha-a')!)).toEqual(JSON.parse(bundle))
    expect(JSON.parse(mockFiles.get('/caches/oca/sha-b')!)).toEqual(JSON.parse(bundle))
    expect(JSON.parse(mockFiles.get('/caches/oca/ocabundles.json')!)).toEqual(index)
    expect(JSON.parse(mockFiles.get('/caches/oca/oca.json')!).indexFileEtag).toEqual('W/"index-v1"')
    expect(resolver.indexFileEtag).toEqual('W/"index-v1"')
    expect(errors).toEqual([])
  })

  it('does not download the bundles again while the ETag is unchanged', async () => {
    const { resolver } = createResolver(baseUrl)
    await resolver.checkForUpdates()
    requested = []

    await resolver.checkForUpdates()

    expect(requested).toEqual(['GET /bundles/ocabundles.json'])
  })

  it('keeps the bundles it could download when one is missing', async () => {
    delete routes['/bundles/OCABundles/schema/b/OCABundle.json']
    const { resolver } = createResolver(baseUrl)

    await resolver.checkForUpdates()

    expect(requested).toContain('GET /bundles/OCABundles/schema/b/OCABundle.json')
    expect(savedFiles()).toEqual(['/caches/oca/oca.json', '/caches/oca/ocabundles.json', '/caches/oca/sha-a'])
  })

  it('saves nothing when the index is missing', async () => {
    delete routes['/bundles/ocabundles.json']
    const { resolver } = createResolver(baseUrl)

    await expect(resolver.checkForUpdates()).resolves.toBeUndefined()

    expect(requested).toEqual(['GET /bundles/ocabundles.json'])
    expect(savedFiles()).toEqual([])
  })

  it('saves nothing when the server cannot be reached', async () => {
    const closed = http.createServer()
    const closedUrl = await listen(closed)
    await close(closed)
    const { resolver, errors } = createResolver(closedUrl)

    await expect(resolver.checkForUpdates()).resolves.toBeUndefined()

    expect(errors).toEqual(['Failed to fetch OCA index ocabundles.json'])
    expect(savedFiles()).toEqual([])
  })
})
