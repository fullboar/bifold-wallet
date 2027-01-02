import { act, renderHook } from '@testing-library/react-native'

import { drivingLicence, undisplayable } from '../../../../__tests__/screens/fixtures/openid-credentials'
import { testW3cCredentialRecord } from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import { OpenIDCredentialOfferServices } from '../createOpenIDCredentialOfferServices'
import {
  OpenIDCredentialOfferViewModelArgs,
  useOpenIDCredentialOfferViewModel,
} from '../useOpenIDCredentialOfferViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const credential = testW3cCredentialRecord
const result = { credentialId: credential.id }
const fields = [{ name: 'email', value: 'test@email.com' }]

const deferred = <T = void>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })

  return { promise, resolve, reject }
}

const settle = () => act(async () => {})

class Anonymous extends Error {}
// The test transform names every class, so the name is taken away by hand.
Object.defineProperty(Anonymous, 'name', { value: '' })

const fakeServices = () => ({
  saveCredential: jest.fn<Promise<void>, [unknown]>().mockResolvedValue(undefined),
  declineCredential: jest.fn<Promise<void>, [unknown]>().mockResolvedValue(undefined),
  resolveBundle: jest.fn().mockResolvedValue({ presentationFields: fields }),
})

describe('useOpenIDCredentialOfferViewModel', () => {
  let services: ReturnType<typeof fakeServices>
  let logger: MockLogger
  let onAccepted: jest.Mock
  let onDeclined: jest.Mock
  let onFailed: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    services = fakeServices()
    logger = new MockLogger()
    onAccepted = jest.fn()
    onDeclined = jest.fn()
    onFailed = jest.fn()
    jest.mocked(useServices).mockReturnValue([logger])
  })

  const args = (overrides: Partial<OpenIDCredentialOfferViewModelArgs> = {}): OpenIDCredentialOfferViewModelArgs => ({
    credential,
    services: services as OpenIDCredentialOfferServices,
    onAccepted,
    onDeclined,
    onFailed,
    ...overrides,
  })

  const render = async (overrides: Partial<OpenIDCredentialOfferViewModelArgs> = {}) => {
    const hook = renderHook((props: OpenIDCredentialOfferViewModelArgs) => useOpenIDCredentialOfferViewModel(props), {
      initialProps: args(overrides),
    })
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof render>>

  const accept = (hook: Hook) => act(async () => void hook.result.current.handleAccept())
  const toggle = (hook: Hook) => act(async () => hook.result.current.handleToggleDeclineConfirmation())
  const confirm = (hook: Hook) => act(async () => void hook.result.current.handleConfirmDecline())

  const expectEnabled = (hook: Hook, isAcceptEnabled: boolean, isDeclineEnabled: boolean) => {
    expect(hook.result.current).toMatchObject({ isAcceptEnabled, isDeclineEnabled })
  }

  const expectNoReports = () => {
    expect(onAccepted).not.toHaveBeenCalled()
    expect(onDeclined).not.toHaveBeenCalled()
    expect(onFailed).not.toHaveBeenCalled()
  }

  const expectLoadFailure = (errorName = 'Error') => {
    expect(onFailed).toHaveBeenCalledTimes(1)
    const [[{ operation, error }]] = onFailed.mock.calls
    expect(operation).toBe('load')
    expect(error).toBeInstanceOf(BifoldError)
    expect(error).toMatchObject({
      code: 1053,
      title: 'Error.Title1053',
      description: 'Error.Message1053',
      message: errorName,
    })
  }

  const holdSave = () => {
    const held = deferred()
    services.saveCredential.mockReturnValueOnce(held.promise)
    return held
  }

  const holdDecline = () => {
    const held = deferred()
    services.declineCredential.mockReturnValueOnce(held.promise)
    return held
  }

  const holdLookup = () => {
    const held = deferred<{ presentationFields?: typeof fields }>()
    services.resolveBundle.mockReturnValueOnce(held.promise)
    return held
  }

  const lookupFailure = new TypeError('private detail')
  const lookupFailureLog = [['Failed to prepare the OpenID credential offer for display', { errorName: 'TypeError' }]]
  const saveFailureReport = [{ operation: 'accept', error: expect.objectContaining({ code: 1024 }) }]

  describe('the offer', () => {
    test('gives the display, the fields and the issuer', async () => {
      const hook = await render()

      expect(hook.result.current.credentialDisplay?.id).toContain(credential.id)
      expect(hook.result.current.fields).toBe(fields)
      expect(hook.result.current.issuerName).toBe(hook.result.current.credentialDisplay?.display.issuer.name)
      expect(hook.result.current.headerIssuerName).toBe(hook.result.current.issuerName)
      expect(services.resolveBundle.mock.calls).toEqual([[credential]])
      expectEnabled(hook, true, true)
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expectNoReports()
    })

    test('looks the bundle up once, although `services` is new on every render', async () => {
      const hook = await render()

      hook.rerender(args({ services: { ...services, resolveBundle: jest.fn(services.resolveBundle) } }))
      hook.rerender(args({ services: { ...services } }))
      await settle()

      expect(services.resolveBundle).toHaveBeenCalledTimes(1)
    })
  })

  describe('Accept', () => {
    test('reports accepted only once the credential is saved, then shows the accept view', async () => {
      const save = holdSave()
      const hook = await render()

      await accept(hook)

      expect(services.saveCredential.mock.calls).toEqual([[credential]])
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
      expectEnabled(hook, false, false)
      expectNoReports()

      await act(async () => save.resolve())

      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(hook.result.current.isAcceptViewVisible).toBe(true)
      expectEnabled(hook, false, false)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test.each([
      ['an Error subclass', new TypeError('marker-text'), 'TypeError'],
      ['a string', 'marker-text', 'string'],
      ['an error of an anonymous class', new Anonymous('marker-text'), 'Error'],
      ['a BifoldError', new BifoldError('marker-text', 'marker-text', 'marker-text', 9999), 'BifoldError'],
    ])('reports a save that rejects with %s as 1024, and then works again', async (_, thrown, message) => {
      services.saveCredential.mockRejectedValueOnce(thrown)
      const hook = await render()

      await accept(hook)

      expect(onFailed).toHaveBeenCalledTimes(1)
      expect(onFailed.mock.calls[0][0]).toMatchObject({
        operation: 'accept',
        error: {
          code: 1024,
          title: 'Error.Title1024',
          description: 'Error.Message1024',
          message,
        },
      })
      const [[{ error }]] = onFailed.mock.calls
      expect(error).toBeInstanceOf(BifoldError)
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('marker-text')
      expect(onAccepted).not.toHaveBeenCalled()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
      expectEnabled(hook, true, true)

      await accept(hook)

      expect(services.saveCredential.mock.calls).toEqual([[credential], [credential]])
      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(onFailed).toHaveBeenCalledTimes(1)
    })

    test('saves once for two presses in one tick, and nothing after success', async () => {
      const save = holdSave()
      const hook = await render()

      await act(async () => {
        void hook.result.current.handleAccept()
        void hook.result.current.handleAccept()
      })
      await act(async () => save.resolve())
      await accept(hook)

      expect(services.saveCredential).toHaveBeenCalledTimes(1)
      expect(onAccepted).toHaveBeenCalledTimes(1)
    })

    test('turns Accept and Decline off while saving, and on again after a failure', async () => {
      const save = holdSave()
      const hook = await render()

      await accept(hook)
      expectEnabled(hook, false, false)

      await act(async () => save.reject(new Error('store failed')))
      expectEnabled(hook, true, true)
    })
  })

  describe('Decline', () => {
    test('opens and closes the confirmation, and neither button looks disabled', async () => {
      const hook = await render()

      await toggle(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      expectEnabled(hook, true, true)

      await toggle(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expectEnabled(hook, true, true)
      expect(services.declineCredential).not.toHaveBeenCalled()
      expectNoReports()
    })

    test('clears the offer, then reports declined once', async () => {
      const decline = holdDecline()
      const hook = await render()
      await toggle(hook)

      await confirm(hook)

      expect(services.declineCredential.mock.calls).toEqual([[credential]])
      expect(onDeclined).not.toHaveBeenCalled()

      await act(async () => decline.resolve())

      expect(onDeclined.mock.calls).toEqual([[result]])
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      await confirm(hook)
      await accept(hook)

      expect(onDeclined).toHaveBeenCalledTimes(1)
      expect(services.declineCredential).toHaveBeenCalledTimes(1)
      expect(services.saveCredential).not.toHaveBeenCalled()
      expect(onAccepted).not.toHaveBeenCalled()
    })

    test('does nothing on Confirm while the confirmation is closed', async () => {
      const hook = await render()

      await confirm(hook)

      expect(services.declineCredential).not.toHaveBeenCalled()
      expectNoReports()
    })

    test('still reports declined when clearing the offer throws, and logs only the class name', async () => {
      services.declineCredential.mockImplementationOnce(() => {
        throw new TypeError('private detail')
      })
      const error = jest.spyOn(logger, 'error')
      const hook = await render()
      await toggle(hook)

      await confirm(hook)

      expect(onDeclined.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()
      expect(error.mock.calls).toEqual([['Failed to clear a declined replacement', { errorName: 'TypeError' }]])
    })
  })

  describe('competing operations', () => {
    test('does not save while the confirmation is open', async () => {
      const hook = await render()
      await toggle(hook)

      await accept(hook)

      expect(services.saveCredential).not.toHaveBeenCalled()
      expectNoReports()
    })

    test('does not save when Decline and Accept are pressed in one tick', async () => {
      const hook = await render()

      await act(async () => {
        hook.result.current.handleToggleDeclineConfirmation()
        void hook.result.current.handleAccept()
      })

      expect(services.saveCredential).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      expectNoReports()
    })

    test('does not decline when Cancel and Confirm are pressed in one tick', async () => {
      const hook = await render()
      await toggle(hook)

      await act(async () => {
        hook.result.current.handleToggleDeclineConfirmation()
        void hook.result.current.handleConfirmDecline()
      })

      expect(services.declineCredential).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expectNoReports()
    })

    test('neither saves, declines again nor closes the confirmation during a decline', async () => {
      const decline = holdDecline()
      const hook = await render()
      await toggle(hook)

      await act(async () => {
        void hook.result.current.handleConfirmDecline()
        void hook.result.current.handleConfirmDecline()
      })
      await accept(hook)
      await toggle(hook)

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      expect(services.declineCredential).toHaveBeenCalledTimes(1)
      expect(services.saveCredential).not.toHaveBeenCalled()

      await act(async () => decline.resolve())
      await toggle(hook)

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(onDeclined).toHaveBeenCalledTimes(1)
      expect(services.saveCredential).not.toHaveBeenCalled()
    })

    test('opens no confirmation and declines nothing during a save or after it', async () => {
      const save = holdSave()
      const hook = await render()
      await accept(hook)

      await toggle(hook)
      await confirm(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      await act(async () => save.resolve())
      await toggle(hook)
      await confirm(hook)

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(services.declineCredential).not.toHaveBeenCalled()
      expect(onDeclined).not.toHaveBeenCalled()
    })

    test('reports accepted for a save that works after the feature is removed', async () => {
      const save = holdSave()
      const hook = await render()
      await accept(hook)

      hook.unmount()
      await act(async () => save.resolve())

      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('reports 1024 for a save that fails after the feature is removed', async () => {
      const save = holdSave()
      const hook = await render()
      await accept(hook)

      hook.unmount()
      await act(async () => save.reject(new Error('stub')))

      expect(onFailed.mock.calls).toEqual([saveFailureReport])
      expect(onAccepted).not.toHaveBeenCalled()
    })

    test('reports a decline once, although the feature is removed', async () => {
      const decline = holdDecline()
      const hook = await render()
      await toggle(hook)
      await confirm(hook)

      hook.unmount()
      await act(async () => decline.resolve())

      expect(onDeclined.mock.calls).toEqual([[result]])
    })
  })

  describe('an offer that cannot be prepared', () => {
    test.each([
      { name: 'a display that cannot be built', record: undisplayable },
      { name: 'an mdoc that cannot be parsed', record: drivingLicence },
    ])('reports $name once, looks nothing up, and can only be declined', async ({ record }) => {
      const hook = await render({ credential: record })
      hook.rerender(args({ credential: record, onFailed }))
      await settle()

      expect(onFailed).toHaveBeenCalledTimes(1)
      expect(onFailed.mock.calls[0][0]).toMatchObject({ operation: 'load', error: { code: 1053 } })
      expect(services.resolveBundle).not.toHaveBeenCalled()
      expect(hook.result.current.credentialDisplay).toBeUndefined()
      expect(hook.result.current.headerIssuerName).toBe('ContactDetails.AContact')
      expectEnabled(hook, false, true)

      await accept(hook)
      expect(services.saveCredential).not.toHaveBeenCalled()

      await toggle(hook)
      await confirm(hook)
      expect(onDeclined.mock.calls).toEqual([[{ credentialId: record.id }]])
      expect(onFailed).toHaveBeenCalledTimes(1)
    })

    test('reports a rejected lookup once, keeps the card and turns Accept off', async () => {
      services.resolveBundle.mockRejectedValueOnce(lookupFailure)
      const error = jest.spyOn(logger, 'error')
      const hook = await render()
      hook.rerender(args())
      await settle()

      expectLoadFailure('TypeError')
      expect(hook.result.current.credentialDisplay).toBeDefined()
      expect(hook.result.current.fields).toEqual([])
      expectEnabled(hook, false, true)
      expect(error.mock.calls).toEqual([
        ['Failed to prepare the OpenID credential offer for display', { errorName: 'TypeError' }],
      ])

      await accept(hook)
      expect(services.saveCredential).not.toHaveBeenCalled()
    })

    test('still gives a technical message for an error of an anonymous class', async () => {
      services.resolveBundle.mockRejectedValueOnce(new Anonymous('private detail'))

      await render()

      expectLoadFailure()
    })

    test('treats a lookup that throws before its promise as a rejection', async () => {
      services.resolveBundle.mockImplementationOnce(() => {
        throw lookupFailure
      })

      await render()

      expectLoadFailure('TypeError')
    })

    test('works with a lookup that returns no fields', async () => {
      services.resolveBundle.mockResolvedValueOnce({})

      const hook = await render()

      expect(hook.result.current.fields).toEqual([])
      expectEnabled(hook, true, true)
      expectNoReports()
    })

    test('leaves Accept and Decline on while a lookup never answers', async () => {
      services.resolveBundle.mockReturnValue(new Promise(() => {}))
      const hook = await render()
      expectEnabled(hook, true, true)

      await toggle(hook)
      await toggle(hook)
      await accept(hook)

      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('does the same for a decline while a lookup never answers', async () => {
      services.resolveBundle.mockReturnValue(new Promise(() => {}))
      const hook = await render()

      await toggle(hook)
      await confirm(hook)

      expect(onDeclined.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('logs and does not report a failure during a save that works', async () => {
      const lookup = holdLookup()
      const save = holdSave()
      const error = jest.spyOn(logger, 'error')
      const hook = await render()
      await accept(hook)

      await act(async () => lookup.reject(lookupFailure))
      await act(async () => save.resolve())

      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledTimes(1)
    })

    test('does not report a failure during a save that fails, before or after', async () => {
      const lookup = holdLookup()
      const save = holdSave()
      const error = jest.spyOn(logger, 'error')
      const hook = await render()
      await accept(hook)

      await act(async () => lookup.reject(lookupFailure))
      await act(async () => save.reject(new Error('stub')))
      await toggle(hook)
      await toggle(hook)

      expect(onFailed.mock.calls.map(([failure]) => failure.operation)).toEqual(['accept'])
      expect(error).toHaveBeenCalledTimes(1)
      expectEnabled(hook, false, true)
    })

    test.each(['lookup', 'save'] as const)(
      'reports only the save when both fail in one tick, the %s first',
      async (first) => {
        const lookup = holdLookup()
        const save = holdSave()
        const rejections = { lookup: () => lookup.reject(lookupFailure), save: () => save.reject(new Error('stub')) }
        const error = jest.spyOn(logger, 'error')
        const hook = await render()
        await accept(hook)

        await act(async () => {
          rejections[first]()
          rejections[first === 'lookup' ? 'save' : 'lookup']()
        })

        expect(onFailed.mock.calls).toEqual([saveFailureReport])
        expect(error.mock.calls).toEqual(lookupFailureLog)
        expectEnabled(hook, false, true)
      }
    )

    test('only logs a failure that arrives after a save has failed', async () => {
      const lookup = holdLookup()
      const save = holdSave()
      const error = jest.spyOn(logger, 'error')
      const hook = await render()
      await accept(hook)
      await act(async () => save.reject(new Error('stub')))

      await act(async () => lookup.reject(lookupFailure))

      expect(onFailed.mock.calls).toEqual([saveFailureReport])
      expect(error.mock.calls).toEqual(lookupFailureLog)
      expectEnabled(hook, false, true)
    })

    test('still reports 1053 after a press of Accept that started no save', async () => {
      const lookup = holdLookup()
      const error = jest.spyOn(logger, 'error')
      const hook = await render()
      await toggle(hook)
      await accept(hook)
      await act(async () => lookup.reject(lookupFailure))

      await toggle(hook)

      expectLoadFailure('TypeError')
      expect(error.mock.calls).toEqual(lookupFailureLog)
      expect(services.saveCredential).not.toHaveBeenCalled()
    })

    test('waits for the confirmation to close before it reports', async () => {
      const lookup = holdLookup()
      const hook = await render()
      await toggle(hook)

      await act(async () => lookup.reject(lookupFailure))
      expect(onFailed).not.toHaveBeenCalled()

      await toggle(hook)
      expectLoadFailure('TypeError')

      await toggle(hook)
      await toggle(hook)
      expect(onFailed).toHaveBeenCalledTimes(1)
    })

    test('drops the held report when the user confirms', async () => {
      const lookup = holdLookup()
      const decline = holdDecline()
      const hook = await render()
      await toggle(hook)
      await act(async () => lookup.reject(lookupFailure))

      await confirm(hook)
      hook.rerender(args())
      await act(async () => decline.resolve())
      await settle()

      expect(onDeclined).toHaveBeenCalledTimes(1)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('reports nothing for a lookup that ends after the feature is removed', async () => {
      const lookup = holdLookup()
      const hook = await render()

      hook.unmount()
      await act(async () => lookup.reject(lookupFailure))

      expectNoReports()
    })
  })
})
