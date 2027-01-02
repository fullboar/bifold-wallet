import { act, render, renderHook } from '@testing-library/react-native'
import React, { useState } from 'react'

import { useServices } from '../../../container-api'
import { OpenIDCredentialRecord } from '../../../modules/openid/credentialRecord'
import { OpenId4VPRequestRecord } from '../../../modules/openid/types'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import { commitGap, settle as realSettle } from '../../proof-request/__fixtures__/commitGap'
import { OpenIDLoadingViewModelArgs, useOpenIDLoadingViewModel } from '../useOpenIDLoadingViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const OFFER = 'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fissuer.example%2Foffer'
const REQUEST = 'openid4vp://?request_uri=https%3A%2F%2Fverifier.example%2Frequest'
const credential = { id: 'offered' } as OpenIDCredentialRecord
const request = { type: 'OpenId4VPRequestRecord' } as OpenId4VPRequestRecord

const settle = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(0)
  })

const held = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useOpenIDLoadingViewModel', () => {
  let logger: MockLogger
  let openOffer: jest.Mock
  let openPresentationRequest: jest.Mock
  let onOfferReady: jest.Mock
  let onProofRequestReady: jest.Mock
  let onFailed: jest.Mock

  const offerArgs = (overrides: Partial<OpenIDLoadingViewModelArgs> = {}) =>
    ({
      openIDUri: OFFER,
      services: { openOffer, openPresentationRequest },
      onOfferReady,
      onProofRequestReady,
      onFailed,
      ...overrides,
    }) as OpenIDLoadingViewModelArgs
  const requestArgs = (overrides: Partial<OpenIDLoadingViewModelArgs> = {}) =>
    ({
      ...offerArgs(),
      openIDUri: undefined,
      openIDPresentationUri: REQUEST,
      ...overrides,
    }) as OpenIDLoadingViewModelArgs

  const mount = async (args: OpenIDLoadingViewModelArgs, wrapper?: React.ComponentType<React.PropsWithChildren>) => {
    const hook = renderHook((props: OpenIDLoadingViewModelArgs) => useOpenIDLoadingViewModel(props), {
      initialProps: args,
      wrapper,
    })
    await settle()
    return hook
  }

  const reports = () => [onOfferReady, onProofRequestReady, onFailed].flatMap((report) => report.mock.calls)

  beforeEach(() => {
    jest.useFakeTimers()
    logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger] as never)
    openOffer = jest.fn(async () => credential)
    openPresentationRequest = jest.fn(async () => request)
    onOfferReady = jest.fn()
    onProofRequestReady = jest.fn()
    onFailed = jest.fn()
  })

  afterEach(() => jest.useRealTimers())

  test('an offer link is opened once and reports the credential, once', async () => {
    await mount(offerArgs())

    expect(openOffer.mock.calls).toEqual([[OFFER]])
    expect(openPresentationRequest).not.toHaveBeenCalled()
    expect(reports()).toEqual([[{ credential }]])
    expect(onOfferReady.mock.calls[0][0].credential).toBe(credential)
  })

  test('a request link is opened once and reports the request, once', async () => {
    await mount(requestArgs())

    expect(openPresentationRequest.mock.calls).toEqual([[REQUEST]])
    expect(openOffer).not.toHaveBeenCalled()
    expect(reports()).toEqual([[{ request }]])
    expect(onProofRequestReady.mock.calls[0][0].request).toBe(request)
  })

  test.each([
    ['an offer', offerArgs, () => openOffer, '1024'],
    ['a request', requestArgs, () => openPresentationRequest, '1043'],
  ])('%s that cannot be opened reports 1043 once and nothing else', async (_, args, open, text) => {
    open().mockRejectedValue(new Error('refused'))
    await mount(args())

    expect(reports()).toHaveLength(1)
    expect(onFailed.mock.calls[0][0]).toMatchObject({
      operation: 'load',
      error: { code: 1043, title: `Error.Title${text}`, description: `Error.Message${text}`, message: 'refused' },
    })
    expect(onFailed.mock.calls[0][0].error).toBeInstanceOf(BifoldError)
    expect(open()).toHaveBeenCalledTimes(1)
  })

  test('an error thrown by a callback is not reported as a failed load', async () => {
    const thrown = new Error('app')
    onOfferReady.mockImplementation(() => {
      throw thrown
    })
    // Nothing awaits the load, so the test takes its rejection as the load is started.
    const rejections: unknown[] = []
    const RealPromise = global.Promise
    global.Promise = new Proxy(RealPromise, {
      construct: (_, [executor]) => {
        const promise = new RealPromise(executor)
        promise.catch((error) => rejections.push(error))
        return promise
      },
    })
    const mounted = mount(offerArgs())
    global.Promise = RealPromise
    await mounted

    expect(onFailed).not.toHaveBeenCalled()
    expect(rejections).toEqual([thrown])
  })

  test('a service that throws before it returns a promise is a failed load', async () => {
    openOffer.mockImplementation(() => {
      throw new Error('sync')
    })
    await mount(offerArgs())

    expect(reports()).toEqual([[{ operation: 'load', error: expect.objectContaining({ code: 1043 }) }]])
  })

  test('a thrown BifoldError is passed on', async () => {
    const error = new BifoldError('title', 'description', 'message', 2000)
    openOffer.mockRejectedValue(error)
    await mount(offerArgs())

    expect(onFailed.mock.calls).toEqual([[{ operation: 'load', error }]])
    // `toEqual` compares errors by their message alone.
    expect(onFailed.mock.calls[0][0].error).toBe(error)
  })

  test('in strict mode one mounting still loads one link, once', async () => {
    await mount(offerArgs(), React.StrictMode)

    expect(openOffer.mock.calls).toEqual([[OFFER]])
    expect(reports()).toEqual([[{ credential }]])
  })

  test('one mounting loads one link, once, and the result goes to the newest callbacks', async () => {
    const pending = held<OpenIDCredentialRecord>()
    openOffer.mockReturnValue(pending.promise)
    const hook = await mount(offerArgs())
    const newer = { openOffer: jest.fn(), openPresentationRequest: jest.fn() }
    const newerReady = jest.fn()

    hook.rerender(offerArgs({ services: newer, onOfferReady: newerReady, openIDUri: 'another' } as never))
    await settle()
    pending.resolve(credential)
    await settle()

    expect(openOffer.mock.calls).toEqual([[OFFER]])
    expect(newer.openOffer).not.toHaveBeenCalled()
    expect(newerReady.mock.calls).toEqual([[{ credential }]])
    expect(onOfferReady).not.toHaveBeenCalled()
  })

  test.each([
    ['a result', (p: ReturnType<typeof held<OpenIDCredentialRecord>>) => p.resolve(credential)],
    ['a failure', (p: ReturnType<typeof held<OpenIDCredentialRecord>>) => p.reject(new Error('late'))],
  ])('%s that arrives after the feature is removed reports nothing', async (_, arrive) => {
    const pending = held<OpenIDCredentialRecord>()
    openOffer.mockReturnValue(pending.promise)
    const hook = await mount(offerArgs())

    hook.unmount()
    arrive(pending)
    await settle()

    expect(reports()).toEqual([])
  })

  test('a failure dropped after removal is logged by class name only', async () => {
    const pending = held<OpenIDCredentialRecord>()
    openOffer.mockReturnValue(pending.promise)
    const hook = await mount(offerArgs())
    hook.unmount()
    pending.reject(new TypeError('secret text'))
    await settle()

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('secret text')
    expect(logger.warn.mock.calls[0][1]).toEqual({ errorName: 'TypeError' })
  })

  describe('a result that settles between a commit and its passive effects', () => {
    // Renders outside `act`, which would flush the passive effects before the result could settle.
    const mountWithGap = async () => {
      jest.useRealTimers()
      const pending = held<OpenIDCredentialRecord>()
      openOffer.mockReturnValue(pending.promise)
      let renders = 1
      const gap = commitGap(() => renders)
      let setArgs!: (args?: OpenIDLoadingViewModelArgs) => void

      const Feature = ({ args }: { args: OpenIDLoadingViewModelArgs }) => {
        useOpenIDLoadingViewModel(args)
        return null
      }
      const App = () => {
        const [args, set] = useState<OpenIDLoadingViewModelArgs | undefined>(offerArgs)
        setArgs = set
        gap.useGap()
        return args ? React.createElement(Feature, { args }) : null
      }
      render(React.createElement(App))
      await realSettle()

      const changeThenSettle = (args?: OpenIDLoadingViewModelArgs) =>
        gap.changeThenSettle(
          () => {
            renders = 2
            setArgs(args)
          },
          () => pending.resolve(credential)
        )

      return { changeThenSettle, order: gap.order }
    }

    test('goes to the callbacks of that commit', async () => {
      const { changeThenSettle, order } = await mountWithGap()
      const newerReady = jest.fn()

      await changeThenSettle(offerArgs({ onOfferReady: newerReady }))

      expect(order).toEqual(['microtasks', 'passive effects'])
      expect(newerReady.mock.calls).toEqual([[{ credential }]])
      expect(onOfferReady).not.toHaveBeenCalled()
    })

    test('goes nowhere when that commit removes the feature', async () => {
      const { changeThenSettle, order } = await mountWithGap()

      await changeThenSettle(undefined)

      expect(order).toEqual(['microtasks', 'passive effects'])
      expect(reports()).toEqual([])
    })
  })

  test('a link that never answers reports nothing', async () => {
    openOffer.mockReturnValue(new Promise(() => {}))
    await mount(offerArgs())
    await act(async () => {
      await jest.advanceTimersByTimeAsync(600_000)
    })

    expect(reports()).toEqual([])
  })
})
