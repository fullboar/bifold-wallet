import axios from 'axios'
import http from 'http'
import { AddressInfo } from 'net'

import { lokiTransport, LokiTransportProps } from '../transports/loki'

// axios is not mocked here: these tests make real requests to a local server.
type Received = { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }

const proxyVariable = /^(npm_config_)?(http|https|all|no)_proxy$/i

const within = <T>(wait: Promise<T>, what: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${what}`)), 2000)
  })
  return Promise.race([wait, limit]).finally(() => clearTimeout(timer))
}

describe('lokiTransport over HTTP', () => {
  let server: http.Server
  let port: number
  let status: number
  let received: Promise<Received>
  let proxies: [string, string | undefined][]

  const props = (): LokiTransportProps => ({
    msg: 'test message',
    rawMsg: [{ message: 'test message', data: { attempt: 1 } }],
    level: { severity: 1, text: 'info' },
    options: {
      lokiUrl: `http://user:pass@127.0.0.1:${port}/loki/api/v1/push`,
      lokiLabels: { app: 'test-app' },
      job: 'test-job',
    },
  })

  beforeEach(async () => {
    proxies = Object.entries(process.env).filter(([name]) => proxyVariable.test(name))
    proxies.forEach(([name]) => delete process.env[name])
    status = 204
    let resolveReceived: (value: Received) => void
    received = new Promise((resolve) => (resolveReceived = resolve))
    server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        res.writeHead(status)
        res.end()
        resolveReceived({ method: req.method, url: req.url, headers: req.headers, body })
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    proxies.forEach(([name, value]) => (process.env[name] = value))
  })

  it('posts the log line as JSON with basic auth and no credentials in the URL', async () => {
    const post = jest.spyOn(axios, 'post')

    lokiTransport(props())

    const request = await within(received, 'the request')
    // The server sees only the path, and axios's fetch adapter strips URL credentials itself.
    expect(post.mock.calls[0][0]).toEqual(`http://127.0.0.1:${port}/loki/api/v1/push`)
    expect(request.method).toEqual('POST')
    expect(request.url).toEqual('/loki/api/v1/push')
    expect(request.headers['content-type']).toEqual('application/json')
    expect(request.headers.authorization).toEqual(`Basic ${Buffer.from('user:pass').toString('base64')}`)
    const { streams } = JSON.parse(request.body)
    expect(streams[0].stream).toEqual({ job: 'test-job', level: 'info', app: 'test-app' })
    expect(streams[0].values[0][1]).toEqual('{"message":"test message","data":{"attempt":1}}')
  })

  it('reports a rejected push without throwing', async () => {
    status = 401
    const reported = new Promise<string>((resolve) => {
      jest.spyOn(console, 'error').mockImplementation((message: string) => resolve(message))
    })

    expect(() => lokiTransport(props())).not.toThrow()

    expect(await within(reported, 'console.error')).toEqual(
      'Error while sending to Loki, AxiosError: Request failed with status code 401'
    )
  })
})
