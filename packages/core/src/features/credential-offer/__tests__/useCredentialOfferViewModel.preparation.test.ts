import { useConnectionById, useCredentialById, useCredentials } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import { CredentialOfferViewModelArgs, useCredentialOfferViewModel } from '../useCredentialOfferViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

let mockLanguage = 'en'
const mockTranslate = (key: string) => key
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate, i18n: { language: mockLanguage } }),
}))

const offer = (state = DidCommCredentialState.OfferReceived) => {
  const record = new DidCommCredentialExchangeRecord({
    id: 'offer',
    state,
    connectionId: 'the-connection',
    threadId: 'offer-thread',
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })
  record.metadata.set('_anoncreds/credential', { schemaId: 'the-schema', credentialDefinitionId: 'the-cred-def' })

  return record
}

const held = () => {
  const record = offer(DidCommCredentialState.CredentialReceived)
  record.credentials.push({ credentialRecordType: 'anoncreds', credentialRecordId: 'held' })
  return record
}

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

const fakeServices = () => ({
  acceptOffer: jest.fn().mockResolvedValue(undefined),
  declineOffer: jest.fn().mockResolvedValue(undefined),
  sendProblemReport: jest.fn().mockResolvedValue(undefined),
  findConnection: jest.fn().mockResolvedValue(undefined),
  getOfferFormatData: jest.fn().mockResolvedValue({}),
  fillCredentialMetadata: jest.fn().mockResolvedValue(false),
  setOfferAttributes: jest.fn(),
  resolveOcaBundle: jest.fn().mockResolvedValue({ presentationFields: [], metaOverlay: {} }),
  findGoalCode: jest.fn().mockResolvedValue(undefined),
})

describe('useCredentialOfferViewModel, preparing the offer', () => {
  let current: DidCommCredentialExchangeRecord | undefined
  let services: ReturnType<typeof fakeServices>
  let logger: MockLogger
  let checkNetwork: jest.Mock
  let onAccepted: jest.Mock
  let onDeclined: jest.Mock
  let onFailed: jest.Mock

  const args = (overrides: Partial<CredentialOfferViewModelArgs> = {}): CredentialOfferViewModelArgs => ({
    credentialId: 'offer',
    services,
    checkNetwork,
    onAccepted,
    onDeclined,
    onFailed,
    ...overrides,
  })

  const mount = async () => {
    const hook = renderHook((props: CredentialOfferViewModelArgs) => useCredentialOfferViewModel(props), {
      initialProps: args(),
    })
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof mount>>

  const update = async (hook: Hook, overrides?: Partial<CredentialOfferViewModelArgs>) => {
    hook.rerender(args(overrides))
    await settle()
  }

  const newRecord = async (hook: Hook, record: DidCommCredentialExchangeRecord | undefined = offer()) => {
    current = record
    await update(hook)
  }

  const recordGoes = async (hook: Hook) => {
    current = undefined
    await update(hook)
  }

  const accept = (hook: Hook) => act(() => hook.result.current.handleAccept())
  const toggleDecline = (hook: Hook) => act(() => hook.result.current.handleToggleDeclineConfirmation())
  const confirmDecline = (hook: Hook) => act(() => hook.result.current.handleConfirmDecline())

  // Starts a handler without waiting for it. The promise is boxed so that awaiting this doesn't wait for it.
  const start = async (handler: () => Promise<void>) => {
    let running!: Promise<void>
    await act(async () => {
      running = handler()
    })
    return [running]
  }

  const reports = () => onFailed.mock.calls.map(([failure]) => [failure.operation, failure.error.code])
  const notPrepared = ['load', 1051]
  const loggedNotPrepared = ['Failed to prepare the credential offer for display', { errorName: 'TypeError' }]

  const failPreparing = () => services.getOfferFormatData.mockRejectedValue(new TypeError('private detail'))
  const preparingWorks = () => services.getOfferFormatData.mockResolvedValue({})

  beforeEach(() => {
    jest.clearAllMocks()
    mockLanguage = 'en'
    current = offer()
    services = fakeServices()
    checkNetwork = jest.fn().mockReturnValue(true)
    onAccepted = jest.fn()
    onDeclined = jest.fn()
    onFailed = jest.fn()
    logger = new MockLogger()
    jest.mocked(useCredentialById).mockImplementation(() => current)
    jest.mocked(useCredentials).mockImplementation(() => ({ records: [], loading: false }))
    jest.mocked(useConnectionById).mockReturnValue(undefined)
    jest.mocked(useServices).mockReturnValue([logger] as never)
  })

  describe('a failure', () => {
    test.each(['getOfferFormatData', 'fillCredentialMetadata', 'setOfferAttributes', 'resolveOcaBundle'] as const)(
      'of %s leaves an offer that can be declined and not accepted',
      async (name) => {
        services.getOfferFormatData.mockResolvedValue({ offer: { anoncreds: {} }, offerAttributes: [] })
        services[name].mockImplementation(() => {
          throw new TypeError('private detail')
        })
        const hook = await mount()

        await accept(hook)

        expect(checkNetwork).not.toHaveBeenCalled()
        expect(services.acceptOffer).not.toHaveBeenCalled()
        expect(hook.result.current.isAcceptViewVisible).toBe(false)
        expect(hook.result.current.isLoading).toBe(false)
        expect(reports()).toEqual([notPrepared])

        toggleDecline(hook)
        await confirmDecline(hook)
        expect(services.declineOffer.mock.calls).toEqual([['offer']])
        expect(reports()).toEqual([notPrepared])
      }
    )

    test.each([
      ['an error', new TypeError('private detail'), 'TypeError'],
      ['a string', 'private detail', 'string'],
      ['nothing', undefined, 'undefined'],
    ])('that throws %s is reported with its class alone', async (_, thrown, message) => {
      services.getOfferFormatData.mockRejectedValue(thrown)

      await mount()

      const [[{ error }]] = onFailed.mock.calls
      expect(error).toBeInstanceOf(BifoldError)
      expect(error).toMatchObject({
        code: 1051,
        title: 'Error.Title1051',
        description: 'Error.Message1051',
        message,
      })
    })

    test('that throws an error of an anonymous class still has a technical message', async () => {
      class Anonymous extends Error {}
      // The test transform names every class, so the name is taken away by hand.
      Object.defineProperty(Anonymous, 'name', { value: '' })
      services.getOfferFormatData.mockRejectedValue(new Anonymous('private detail'))

      await mount()

      expect(onFailed.mock.calls[0][0].error.message).toBe('Error')
    })

    test('that throws a BifoldError is reported as that same error', async () => {
      const thrown = new BifoldError('title', 'description', 'message', 9999)
      services.getOfferFormatData.mockRejectedValue(thrown)

      await mount()

      expect(onFailed.mock.calls[0][0].error).toBe(thrown)
    })

    test('is reported once until preparing has worked again', async () => {
      failPreparing()
      const hook = await mount()
      await newRecord(hook)
      await update(hook, { onFailed: jest.fn() })
      expect(reports()).toEqual([notPrepared])

      preparingWorks()
      await newRecord(hook)
      expect(hook.result.current.isPrepared).toBe(true)
      expect(reports()).toEqual([notPrepared])

      failPreparing()
      await newRecord(hook)
      expect(reports()).toEqual([notPrepared, notPrepared])
    })

    test('followed by a run that works lets the offer be accepted', async () => {
      failPreparing()
      const hook = await mount()
      preparingWorks()
      mockLanguage = 'fr'
      await update(hook)

      await accept(hook)

      expect(services.acceptOffer.mock.calls).toEqual([['offer']])
    })

    test('of a run that ends after the record has gone is left to 1035', async () => {
      const call = deferred<unknown>()
      services.getOfferFormatData.mockReturnValue(call.promise)
      const hook = await mount()
      await recordGoes(hook)

      await act(async () => call.reject(new Error('failed')))

      expect(reports()).toEqual([['load', 1035]])
    })
  })

  test('leaves a failure that a new record overtakes in the same render to the newer run', async () => {
    const older = deferred<unknown>()
    const newer = deferred<unknown>()
    services.getOfferFormatData.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const hook = await mount()

    await act(async () => {
      older.reject(new Error('failed'))
      // Lets the rejection reach the hook before React renders either change.
      await new Promise((resolve) => setImmediate(resolve))
      current = offer()
      hook.rerender(args())
    })
    expect(reports()).toEqual([])

    await act(async () => newer.reject(new Error('failed')))

    expect(reports()).toEqual([notPrepared])
  })

  test('is not left loading by a record that becomes preparable in place', async () => {
    const record = offer(DidCommCredentialState.RequestSent)
    current = record
    const hook = await mount()

    record.state = DidCommCredentialState.OfferReceived
    await update(hook)

    expect(hook.result.current.isLoading).toBe(false)
    expect(hook.result.current.isPrepared).toBe(false)
    expect(services.getOfferFormatData).not.toHaveBeenCalled()
  })

  describe('a caller that builds its service functions on every render', () => {
    let runs: number

    // The four that preparing depends on, new on each call.
    const rebuilt = () => ({
      ...services,
      getOfferFormatData: (credentialId: string) => {
        runs += 1
        // A loop without end stops here, so that it fails the test and doesn't hang it.
        return runs > 50 ? new Promise<never>(() => {}) : services.getOfferFormatData(credentialId)
      },
      fillCredentialMetadata: () => services.fillCredentialMetadata(),
      setOfferAttributes: () => services.setOfferAttributes(),
      resolveOcaBundle: () => services.resolveOcaBundle(),
    })

    const settleAll = async () => {
      for (let i = 0; i < 20; i++) {
        await settle()
      }
    }

    const mountRebuilding = async () => {
      const hook = renderHook(() => useCredentialOfferViewModel(args({ services: rebuilt() })))
      await settleAll()
      return hook
    }

    beforeEach(() => {
      runs = 0
    })

    test.each([
      ['works', preparingWorks, true, []],
      ['fails', failPreparing, false, [notPrepared]],
    ])('prepares a few times and stops loading when preparing %s', async (_, arrange, isPrepared, expected) => {
      arrange()

      const hook = await mountRebuilding()

      expect(runs).toBe(5)
      expect(hook.result.current.isLoading).toBe(false)
      expect(hook.result.current.isPrepared).toBe(isPrepared)
      expect(reports()).toEqual(expected)
    })

    test('prepares again for a new record, and for a new language, a few times each', async () => {
      const hook = await mountRebuilding()

      current = offer()
      hook.rerender({})
      await settleAll()
      expect(runs).toBe(10)

      mockLanguage = 'fr'
      hook.rerender({})
      await settleAll()
      expect(runs).toBe(15)
      expect(hook.result.current.isLoading).toBe(false)
    })
  })

  describe('isPrepared', () => {
    test('is false, and Accept does nothing, while a step never answers', async () => {
      services.getOfferFormatData.mockReturnValue(new Promise(() => {}))
      const hook = await mount()

      await accept(hook)

      expect(hook.result.current.isPrepared).toBe(false)
      expect(services.acceptOffer).not.toHaveBeenCalled()
      expect(checkNetwork).not.toHaveBeenCalled()

      toggleDecline(hook)
      await confirmDecline(hook)
      expect(services.declineOffer.mock.calls).toEqual([['offer']])
      expect(reports()).toEqual([])
    })

    test.each([
      ['a new record', () => (current = offer())],
      ['a new language', () => (mockLanguage = 'fr')],
      ['a new service function', () => (services = { ...services, resolveOcaBundle: fakeServices().resolveOcaBundle })],
    ])('is false, and loading, in the very render that has %s', async (_, change) => {
      const renders: { isPrepared: boolean; isLoading: boolean }[] = []
      const hook = renderHook(
        (props: CredentialOfferViewModelArgs) => {
          const viewModel = useCredentialOfferViewModel(props)
          renders.push({ isPrepared: viewModel.isPrepared, isLoading: viewModel.isLoading })
          return viewModel
        },
        { initialProps: args() }
      )
      await settle()
      expect(renders[0]).toEqual({ isPrepared: false, isLoading: true })
      expect(hook.result.current.isPrepared).toBe(true)
      const before = renders.length

      change()
      await update(hook)

      expect(renders[before]).toEqual({ isPrepared: false, isLoading: true })
      expect(hook.result.current.isPrepared).toBe(true)
    })

    test('turns false, and Accept does nothing, once a new run is due for the same record', async () => {
      const hook = await mount()
      const resolveOcaBundle = jest.fn(() => new Promise<never>(() => {}))
      await update(hook, { services: { ...services, resolveOcaBundle } })

      await accept(hook)

      expect(hook.result.current.isPrepared).toBe(false)
      expect(services.acceptOffer).not.toHaveBeenCalled()
    })

    test('stays true, with no new run, once the offer is accepted', async () => {
      const hook = await mount()

      await newRecord(hook, offer(DidCommCredentialState.RequestSent))

      expect(hook.result.current.isPrepared).toBe(true)
      expect(services.getOfferFormatData).toHaveBeenCalledTimes(1)
    })

    test('turns true when a run still pending at the accept works', async () => {
      const call = deferred<unknown>()
      services.getOfferFormatData.mockReturnValue(call.promise)
      const hook = await mount()
      await newRecord(hook, offer(DidCommCredentialState.RequestSent))
      expect(hook.result.current.isPrepared).toBe(false)

      await act(async () => call.resolve({}))

      expect(hook.result.current.isPrepared).toBe(true)
    })

    test('is false without a record', async () => {
      const hook = await mount()
      expect(hook.result.current.isPrepared).toBe(true)

      await recordGoes(hook)

      expect(hook.result.current.isPrepared).toBe(false)
    })
  })

  describe('a failure during an accept or a decline', () => {
    test.each([
      ['an accept', 'acceptOffer', 'handleAccept', ['accept', 1024]],
      ['a decline', 'declineOffer', 'handleConfirmDecline', ['decline', 1025]],
    ] as const)('is only logged when %s then fails', async (_, service, handler, report) => {
      const call = deferred()
      services[service].mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current[handler])
      failPreparing()
      await newRecord(hook)
      expect(reports()).toEqual([])

      await act(async () => {
        call.reject(new Error('failed'))
        await running
      })
      await update(hook)

      expect(reports()).toEqual([report])
      expect(logger.error.mock.calls).toEqual([loggedNotPrepared])
      expect(hook.result.current.isPrepared).toBe(false)
    })

    test('is only logged when it arrives with the confirmation still open, and the decline fails', async () => {
      const preparing = deferred<unknown>()
      const declining = deferred()
      services.getOfferFormatData.mockReturnValue(preparing.promise)
      services.declineOffer.mockReturnValue(declining.promise)
      const hook = await mount()
      toggleDecline(hook)
      const [running] = await start(hook.result.current.handleConfirmDecline)

      await act(async () => preparing.reject(new Error('failed')))
      await act(async () => {
        declining.reject(new Error('failed'))
        await running
      })
      toggleDecline(hook)

      expect(reports()).toEqual([['decline', 1025]])
      expect(logger.error.mock.calls).toEqual([
        ['Failed to prepare the credential offer for display', { errorName: 'Error' }],
      ])
    })

    test.each([
      { service: 'acceptOffer', handler: 'handleAccept', report: ['accept', 1024], first: 'preparing' },
      { service: 'acceptOffer', handler: 'handleAccept', report: ['accept', 1024], first: 'operation' },
      { service: 'declineOffer', handler: 'handleConfirmDecline', report: ['decline', 1025], first: 'preparing' },
      { service: 'declineOffer', handler: 'handleConfirmDecline', report: ['decline', 1025], first: 'operation' },
    ] as const)(
      'is only logged when it fails in one batch with $service, the $first failing first',
      async ({ service, handler, report, first }) => {
        const call = deferred()
        services[service].mockReturnValue(call.promise)
        const hook = await mount()
        const [running] = await start(hook.result.current[handler])
        const preparing = deferred<unknown>()
        services.getOfferFormatData.mockReturnValueOnce(preparing.promise)
        await newRecord(hook)
        const ends = first === 'preparing' ? [preparing, call] : [call, preparing]

        await act(async () => {
          for (const end of ends) {
            end.reject(new TypeError('private detail'))
            // Lets one rejection reach the hook before the other, with no render between them.
            await new Promise((resolve) => setImmediate(resolve))
          }
          await running
        })

        expect(reports()).toEqual([report])

        failPreparing()
        await newRecord(hook)
        expect(reports()).toEqual([report, notPrepared])
      }
    )

    test('is only logged when it fails in the batch that starts a decline', async () => {
      const preparing = deferred<unknown>()
      const declining = deferred()
      services.getOfferFormatData.mockReturnValue(preparing.promise)
      services.declineOffer.mockReturnValue(declining.promise)
      const hook = await mount()
      let running!: Promise<void>

      await act(async () => {
        running = hook.result.current.handleConfirmDecline()
        preparing.reject(new Error('failed'))
        await new Promise((resolve) => setImmediate(resolve))
      })
      expect(reports()).toEqual([])
      await act(async () => {
        declining.reject(new Error('failed'))
        await running
      })

      expect(reports()).toEqual([['decline', 1025]])
    })

    test('is not reported after an accept that worked', async () => {
      const hook = await mount()
      await accept(hook)
      failPreparing()

      await newRecord(hook, held())

      expect(services.getOfferFormatData).toHaveBeenCalledTimes(2)
      expect(reports()).toEqual([])
    })

    test('does not use up the report of a later failure', async () => {
      const call = deferred()
      services.declineOffer.mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current.handleConfirmDecline)
      failPreparing()
      await newRecord(hook)
      await act(async () => {
        call.reject(new Error('failed'))
        await running
      })

      await newRecord(hook)

      expect(reports()).toEqual([['decline', 1025], notPrepared])
    })
  })

  describe('a failure while the decline confirmation is open', () => {
    // The confirmation is open, and then the only run fails.
    const failWithConfirmationOpen = async () => {
      const call = deferred<unknown>()
      services.getOfferFormatData.mockReturnValueOnce(call.promise)
      const hook = await mount()
      toggleDecline(hook)
      await act(async () => call.reject(new Error('failed')))

      return hook
    }

    test('is held, and the confirmation is left open', async () => {
      const hook = await failWithConfirmationOpen()

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      expect(hook.result.current.isLoading).toBe(false)
      expect(reports()).toEqual([])
    })

    test('is reported once, by the handler with which the user closes the confirmation', async () => {
      const hook = await failWithConfirmationOpen()

      act(() => {
        hook.result.current.handleToggleDeclineConfirmation()
        // Still inside the handler's tick: no effect has run yet.
        expect(reports()).toEqual([notPrepared])
      })
      toggleDecline(hook)
      toggleDecline(hook)
      failPreparing()
      await newRecord(hook)

      expect(reports()).toEqual([notPrepared])
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('is reported to the onFailed it was last given', async () => {
      const hook = await failWithConfirmationOpen()
      const later = jest.fn()
      await update(hook, { onFailed: later })

      toggleDecline(hook)

      expect(later).toHaveBeenCalledTimes(1)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('is reported once when a second run fails before the confirmation closes', async () => {
      const hook = await failWithConfirmationOpen()
      failPreparing()
      await newRecord(hook)

      toggleDecline(hook)

      expect(reports()).toEqual([notPrepared])
    })

    // A newer run is pending over the failure that is held.
    const failThenStartAgain = async () => {
      const hook = await failWithConfirmationOpen()
      const newer = deferred<unknown>()
      services.getOfferFormatData.mockReturnValueOnce(newer.promise)
      await newRecord(hook)

      return { hook, newer }
    }

    test('is dropped once a newer run starts, so closing the confirmation then reports nothing', async () => {
      const { hook } = await failThenStartAgain()

      toggleDecline(hook)

      expect(reports()).toEqual([])
    })

    test.each([
      ['fails', 'reject', [notPrepared]],
      ['works', 'resolve', []],
    ] as const)('leaves the report to a newer run, which %s after the close', async (_, end, expected) => {
      const { hook, newer } = await failThenStartAgain()
      toggleDecline(hook)
      expect(reports()).toEqual([])

      await act(async () => newer[end](end === 'reject' ? new Error('failed') : {}))

      expect(reports()).toEqual(expected)
    })

    test('is replaced by the failure of a newer run, reported once after the close', async () => {
      const { hook, newer } = await failThenStartAgain()
      const second = new BifoldError('title', 'description', 'the second failure', 9999)

      await act(async () => newer.reject(second))
      expect(reports()).toEqual([])
      toggleDecline(hook)
      toggleDecline(hook)
      toggleDecline(hook)

      expect(reports()).toEqual([['load', 9999]])
      expect(onFailed.mock.calls[0][0].error).toBe(second)
    })

    test('is dropped when a later run works', async () => {
      const hook = await failWithConfirmationOpen()
      await newRecord(hook)
      expect(hook.result.current.isPrepared).toBe(true)

      toggleDecline(hook)

      expect(reports()).toEqual([])
    })

    test('is dropped when the record goes, which 1035 covers', async () => {
      const hook = await failWithConfirmationOpen()
      await recordGoes(hook)

      toggleDecline(hook)

      expect(reports()).toEqual([['load', 1035]])
    })

    test('is dropped when the user confirms the decline', async () => {
      const hook = await failWithConfirmationOpen()

      await confirmDecline(hook)
      toggleDecline(hook)
      toggleDecline(hook)

      expect(reports()).toEqual([])
      expect(services.declineOffer.mock.calls).toEqual([['offer']])
    })

    test('is dropped when the confirmed decline fails, which closes the confirmation and reports 1025 alone', async () => {
      services.declineOffer.mockRejectedValue(new Error('failed'))
      const hook = await failWithConfirmationOpen()

      await confirmDecline(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(reports()).toEqual([['decline', 1025]])

      toggleDecline(hook)
      toggleDecline(hook)
      expect(reports()).toEqual([['decline', 1025]])

      failPreparing()
      await newRecord(hook)
      expect(reports()).toEqual([['decline', 1025], notPrepared])
    })
  })
})
