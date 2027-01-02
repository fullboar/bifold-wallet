import { act, render, renderHook } from '@testing-library/react-native'
import React, { useState } from 'react'
import { inspect } from 'util'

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

  const expectFixedError = (text: '1024' | '1043', message: string) => {
    expect(reports()).toHaveLength(1)
    const [[failure]] = onFailed.mock.calls
    const { error } = failure

    expect(failure.operation).toBe('load')
    expect(error).toBeInstanceOf(BifoldError)
    expect(error).toMatchObject({
      code: 1043,
      title: `Error.Title${text}`,
      description: `Error.Message${text}`,
      message,
    })
    expect(error).not.toHaveProperty('cause')
    expect([JSON.stringify(failure), error.message, error.stack].join()).not.toContain('marker text')
    const logged = Object.values(logger).flatMap((method) => (jest.isMockFunction(method) ? method.mock.calls : []))
    expect(inspect(logged, { depth: null })).not.toContain('marker text')
  }

  test.each([
    ['an offer', offerArgs, () => openOffer, '1024' as const],
    ['a request', requestArgs, () => openPresentationRequest, '1043' as const],
  ])(
    '%s that cannot be opened reports 1043 once, with a fixed message, and nothing else',
    async (_, args, open, text) => {
      open().mockRejectedValue(new Error('marker text'))
      await mount(args())

      expectFixedError(text, 'Error')
      expect(open()).toHaveBeenCalledTimes(1)
    }
  )

  test.each([
    ['onOfferReady', offerArgs, () => onOfferReady],
    ['onProofRequestReady', requestArgs, () => onProofRequestReady],
  ])('an error thrown by %s is not reported as a failed load', async (_, args, callback) => {
    const thrown = new Error('app')
    callback().mockImplementation(() => {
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
    const mounted = mount(args())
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

  test("an error whose class has no name is reported with the message 'Error'", async () => {
    class Nameless extends Error {}
    Object.defineProperty(Nameless, 'name', { value: '' })
    openOffer.mockRejectedValue(new Nameless('marker text'))
    await mount(offerArgs())

    expectFixedError('1024', 'Error')
  })

  test('a thrown BifoldError is reported with the fixed error too', async () => {
    const thrown = new BifoldError('marker text', 'marker text', 'marker text', 2000)
    openOffer.mockRejectedValue(thrown)
    await mount(offerArgs())

    expectFixedError('1024', 'BifoldError')
    expect(onFailed.mock.calls[0][0].error).not.toBe(thrown)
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

  describe('a load that ends while the screen is hidden', () => {
    const never = new Promise<never>(() => {})
    const Suspends = (): null => {
      throw never
    }
    const Feature = ({ args }: { args: OpenIDLoadingViewModelArgs }) => {
      useOpenIDLoadingViewModel(args)
      return null
    }
    // Suspense hides the feature and keeps it mounted.
    const screen = (args: OpenIDLoadingViewModelArgs, isHidden: boolean) =>
      React.createElement(
        React.Suspense,
        { fallback: null },
        React.createElement(Feature, { args }),
        isHidden && React.createElement(Suspends)
      )

    afterEach(() => jest.restoreAllMocks())

    test.each([
      {
        outcome: 'a result',
        callback: 'onOfferReady',
        arrive: (p: ReturnType<typeof held<OpenIDCredentialRecord>>) => p.resolve(credential),
        reported: { credential },
      },
      {
        outcome: 'a failure',
        callback: 'onFailed',
        arrive: (p: ReturnType<typeof held<OpenIDCredentialRecord>>) => p.reject(new Error('late')),
        reported: {
          operation: 'load',
          error: expect.objectContaining({
            code: 1043,
            title: 'later Error.Title1024',
            description: 'later Error.Message1024',
          }),
        },
      },
    ])(
      '$outcome is reported once, to the newest callbacks, when the screen shows again',
      async ({ callback, arrive, reported }) => {
        const pending = held<OpenIDCredentialRecord>()
        openOffer.mockReturnValue(pending.promise)
        const newer = jest.fn()
        const shownAgain = offerArgs({ [callback]: newer })
        const tree = render(screen(offerArgs(), false))
        const draw = async (args: OpenIDLoadingViewModelArgs, isHidden: boolean) => {
          tree.rerender(screen(args, isHidden))
          await settle()
        }

        await draw(offerArgs(), true)
        arrive(pending)
        await settle()
        expect(reports()).toEqual([])

        // A new function, as after a change of language.
        jest
          .spyOn(jest.requireActual('react-i18next'), 'useTranslation')
          .mockReturnValue({ t: (key: string) => `later ${key}` } as never)
        await draw(shownAgain, false)
        expect(newer.mock.calls).toEqual([[reported]])

        await draw(shownAgain, true)
        await draw(shownAgain, false)
        expect(newer).toHaveBeenCalledTimes(1)
        expect(reports()).toEqual([])
        expect(openOffer).toHaveBeenCalledTimes(1)
      }
    )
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
