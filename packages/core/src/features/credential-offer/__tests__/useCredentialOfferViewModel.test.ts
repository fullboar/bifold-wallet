import { useConnectionById, useCredentialById, useCredentials } from '@bifold/react-hooks'
import { Agent } from '@credo-ts/core'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialPreviewAttribute,
  DidCommCredentialPreviewAttributeOptions,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
} from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import { ensureCredentialMetadata } from '../../../utils/credential'
import { CredentialOfferViewModelArgs, useCredentialOfferViewModel } from '../useCredentialOfferViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

let mockLanguage = 'en'
const translateToKey = (key: string) => key
let mockTranslate = translateToKey
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate, i18n: { language: mockLanguage } }),
}))

const metadataKey = '_anoncreds/credential'
const identifiers = { schemaId: 'the-schema', credentialDefinitionId: 'the-cred-def' }
const offerAttributes = [
  { name: 'given_name', value: 'Ada' },
  { name: 'nickname', value: '' },
]

type RecordOptions = {
  id?: string
  state?: DidCommCredentialState
  connectionId?: string | null
  metadata?: Record<string, unknown>
}

const offer = ({
  id = 'offer',
  state = DidCommCredentialState.OfferReceived,
  connectionId = 'the-connection',
  metadata = {},
}: RecordOptions = {}) => {
  const record = new DidCommCredentialExchangeRecord({
    id,
    state,
    connectionId: connectionId ?? undefined,
    threadId: `${id}-thread`,
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })
  record.metadata.set(metadataKey, { ...identifiers, ...metadata })

  return record
}

const connection = (theirLabel?: string) =>
  new DidCommConnectionRecord({
    id: 'the-connection',
    theirLabel,
    outOfBandId: 'the-invitation',
    role: DidCommDidExchangeRole.Requester,
    state: DidCommDidExchangeState.Completed,
  })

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

const writeAttributes = (
  record: DidCommCredentialExchangeRecord,
  attributes: DidCommCredentialPreviewAttributeOptions[]
) => {
  record.credentialAttributes = attributes.map((item) => new DidCommCredentialPreviewAttribute(item))
}

const fakeServices = () => ({
  acceptOffer: jest.fn().mockResolvedValue(undefined),
  declineOffer: jest.fn().mockResolvedValue(undefined),
  sendProblemReport: jest.fn().mockResolvedValue(undefined),
  findConnection: jest.fn().mockResolvedValue(undefined),
  getOfferFormatData: jest.fn().mockResolvedValue({ offer: { anoncreds: {} }, offerAttributes }),
  fillCredentialMetadata: jest.fn().mockResolvedValue(false),
  setOfferAttributes: jest.fn(writeAttributes),
  resolveOcaBundle: jest.fn(async ({ attributes }) => ({
    presentationFields: attributes,
    metaOverlay: { name: 'Bundle Name', issuer: 'Bundle Issuer' },
  })) as jest.Mock,
  findGoalCode: jest.fn().mockResolvedValue('aries.vc.issue'),
})

describe('useCredentialOfferViewModel', () => {
  let current: DidCommCredentialExchangeRecord | undefined
  let contact: DidCommConnectionRecord | undefined
  let isListLoading: boolean
  let logger: MockLogger
  let services: ReturnType<typeof fakeServices>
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

  const mount = async (overrides?: Partial<CredentialOfferViewModelArgs>) => {
    const hook = renderHook((props: CredentialOfferViewModelArgs) => useCredentialOfferViewModel(props), {
      initialProps: args(overrides),
    })
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof mount>>

  const update = async (hook: Hook, overrides?: Partial<CredentialOfferViewModelArgs>) => {
    hook.rerender(args(overrides))
    await settle()
  }

  const accept = (hook: Hook) => act(() => hook.result.current.handleAccept())
  const toggleDecline = (hook: Hook) => act(() => hook.result.current.handleToggleDeclineConfirmation())
  const confirmDecline = (hook: Hook) => act(() => hook.result.current.handleConfirmDecline())
  const decline = async (hook: Hook) => {
    toggleDecline(hook)
    await confirmDecline(hook)
  }

  // Starts a handler without waiting for it. The promise is boxed so that awaiting this doesn't wait for it.
  const start = async (handler: () => Promise<void>) => {
    let running!: Promise<void>
    await act(async () => {
      running = handler()
    })
    return [running]
  }

  const result = { credentialId: 'offer', credentialName: 'Bundle Name', contactName: 'Faber College' }
  const values = (hook: Hook) => hook.result.current.fields.map((field) => (field as { value?: unknown }).value)

  const expectNoOutcome = () => {
    expect(onAccepted).not.toHaveBeenCalled()
    expect(onDeclined).not.toHaveBeenCalled()
  }

  const expectOneFailure = (operation: 'accept' | 'decline', message: string) => {
    const code = operation === 'accept' ? 1024 : 1025
    expect(onFailed).toHaveBeenCalledTimes(1)
    const [failure] = onFailed.mock.calls[0]
    expect(failure.operation).toBe(operation)
    expect(failure.error).toBeInstanceOf(BifoldError)
    expect(failure.error).toMatchObject({
      code,
      title: `Error.Title${code}`,
      description: `Error.Message${code}`,
      message,
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockLanguage = 'en'
    mockTranslate = translateToKey
    current = offer()
    contact = connection('Faber College')
    isListLoading = false
    logger = new MockLogger()
    services = fakeServices()
    checkNetwork = jest.fn().mockReturnValue(true)
    onAccepted = jest.fn()
    onDeclined = jest.fn()
    onFailed = jest.fn()
    jest.mocked(useCredentialById).mockImplementation(() => current)
    jest.mocked(useCredentials).mockImplementation(() => ({ records: [], loading: isListLoading }))
    jest.mocked(useConnectionById).mockImplementation((id) => (id === contact?.id ? contact : undefined))
    jest.mocked(useServices).mockReturnValue([logger] as never)
  })

  test('reads the offer by id and hands back that record object', async () => {
    const hook = await mount()

    expect(jest.mocked(useCredentialById).mock.calls[0]).toEqual(['offer'])
    expect(hook.result.current.credential).toBe(current)
  })

  describe('accept', () => {
    test('shows the accept view at the press, and reports accepted only when the call resolves', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValue(call.promise)
      const hook = await mount()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)

      const [running] = await start(hook.result.current.handleAccept)

      expect(hook.result.current.isAcceptViewVisible).toBe(true)
      expect(services.acceptOffer.mock.calls).toEqual([['offer']])
      expect(onAccepted).not.toHaveBeenCalled()

      await act(async () => {
        call.resolve()
        await running
      })

      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(onDeclined).not.toHaveBeenCalled()
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('asks the network on each press', async () => {
      const hook = await mount()

      await accept(hook)
      await accept(hook)

      expect(checkNetwork).toHaveBeenCalledTimes(2)
    })

    test('asks the network check it was last given, when nothing else has changed', async () => {
      const hook = await mount()
      const offline = jest.fn().mockReturnValue(false)
      await update(hook, { checkNetwork: offline })

      await accept(hook)

      expect(offline).toHaveBeenCalledTimes(1)
      expect(services.acceptOffer).not.toHaveBeenCalled()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
    })

    test('does nothing and reports nothing when the network check says no', async () => {
      checkNetwork.mockReturnValue(false)
      const hook = await mount()

      await accept(hook)

      expect(hook.result.current.isAcceptViewVisible).toBe(false)
      expect(services.acceptOffer).not.toHaveBeenCalled()
      expect(onFailed).not.toHaveBeenCalled()
      expectNoOutcome()
    })

    test('does nothing without a record, and does not ask the network', async () => {
      current = undefined
      const hook = await mount()
      onFailed.mockClear()

      await accept(hook)

      expect(checkNetwork).not.toHaveBeenCalled()
      expect(services.acceptOffer).not.toHaveBeenCalled()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('reports a rejected call once as 1024, and closes the accept view', async () => {
      services.acceptOffer.mockRejectedValue(new Error('accept failed'))
      const hook = await mount()

      await accept(hook)

      expectOneFailure('accept', 'accept failed')
      expectNoOutcome()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
    })

    test.each([
      ['no route', 'no route'],
      [undefined, ''],
    ])('reports a thrown value that is not an error as the message: %s', async (thrown, message) => {
      services.acceptOffer.mockRejectedValue(thrown)
      const hook = await mount()

      await accept(hook)

      expectOneFailure('accept', message)
    })

    test('reports a failed network check as a failed accept', async () => {
      checkNetwork.mockImplementation(() => {
        throw new Error('no network service')
      })
      const hook = await mount()

      await accept(hook)

      expectOneFailure('accept', 'no network service')
      expect(services.acceptOffer).not.toHaveBeenCalled()
    })

    test('reports one failure when the record moved on before the call rejected', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current.handleAccept)

      current = offer({ state: DidCommCredentialState.RequestSent })
      await update(hook)
      await act(async () => {
        call.reject(new Error('send failed'))
        await running
      })

      expectOneFailure('accept', 'send failed')
      expectNoOutcome()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
    })

    test('closes the accept view when the credential arrived before the failure was reported', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current.handleAccept)

      current = offer({ state: DidCommCredentialState.CredentialReceived })
      await update(hook)
      expect(hook.result.current.isAcceptViewVisible).toBe(true)
      await act(async () => {
        call.reject(new Error('send failed'))
        await running
      })

      expectOneFailure('accept', 'send failed')
      expectNoOutcome()
      expect(hook.result.current.isAcceptViewVisible).toBe(false)
    })

    test('accepts again after a failure', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValueOnce(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current.handleAccept)
      expect(hook.result.current.isAcceptViewVisible).toBe(true)

      await act(async () => {
        call.reject(new Error('accept failed'))
        await running
      })
      expect(hook.result.current.isAcceptViewVisible).toBe(false)

      await accept(hook)

      expect(services.acceptOffer.mock.calls).toEqual([['offer'], ['offer']])
      expect(hook.result.current.isAcceptViewVisible).toBe(true)
      expect(onFailed).toHaveBeenCalledTimes(1)
      expect(onAccepted.mock.calls).toEqual([[result]])
    })

    test('has closed the accept view even when onFailed throws', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValue(call.promise)
      onFailed.mockImplementation(() => {
        throw new Error('bug in the app')
      })
      const hook = await mount()
      const [running] = await start(hook.result.current.handleAccept)
      expect(hook.result.current.isAcceptViewVisible).toBe(true)

      await act(async () => {
        call.reject(new Error('accept failed'))
        await expect(running).rejects.toThrow('bug in the app')
      })

      expect(hook.result.current.isAcceptViewVisible).toBe(false)
    })

    test('still reports a failed accept once after the feature is removed', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current.handleAccept)

      hook.unmount()
      await act(async () => {
        call.reject(new Error('accept failed'))
        await running
      })

      expectOneFailure('accept', 'accept failed')
      expectNoOutcome()
    })

    test('does not report a throwing onAccepted as a failed accept', async () => {
      onAccepted.mockImplementation(() => {
        throw new Error('bug in the app')
      })
      const hook = await mount()

      await expect(accept(hook)).rejects.toThrow('bug in the app')

      expect(onFailed).not.toHaveBeenCalled()
    })
  })

  describe('decline', () => {
    test('opens and closes the confirmation, and calls nothing', async () => {
      const hook = await mount()

      toggleDecline(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)

      toggleDecline(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      expect(services.findConnection).not.toHaveBeenCalled()
      expect(services.declineOffer).not.toHaveBeenCalled()
    })

    test('declines, looks the connection up, closes, reports declined, then reports the problem', async () => {
      services.findConnection.mockResolvedValue(contact)
      const hook = await mount()

      await decline(hook)
      await settle()

      expect(services.findConnection.mock.calls).toEqual([['the-connection']])
      expect(services.declineOffer.mock.calls).toEqual([['offer']])
      expect(services.sendProblemReport.mock.calls).toEqual([['offer', 'CredentialOffer.Declined']])
      expect(onDeclined.mock.calls).toEqual([[result]])
      const order = [services.declineOffer, services.findConnection, onDeclined, services.sendProblemReport].map(
        (call) => call.mock.invocationCallOrder[0]
      )
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(onAccepted).not.toHaveBeenCalled()
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('sends no problem report without a connection', async () => {
      const hook = await mount()

      await decline(hook)

      expect(services.declineOffer).toHaveBeenCalledTimes(1)
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(onDeclined).toHaveBeenCalledTimes(1)
    })

    test('looks up an empty id for an offer without a connection', async () => {
      current = offer({ connectionId: null })
      const hook = await mount()

      await decline(hook)

      expect(services.findConnection.mock.calls).toEqual([['']])
    })

    test('does nothing without a record', async () => {
      current = undefined
      const hook = await mount()
      onFailed.mockClear()

      await decline(hook)

      expect(services.findConnection).not.toHaveBeenCalled()
      expect(services.declineOffer).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
      expectNoOutcome()
    })

    test('reports a rejected declineOffer once as 1025, closes the confirmation, and tells the issuer nothing', async () => {
      services.findConnection.mockResolvedValue(contact)
      services.declineOffer.mockRejectedValue(new Error('declineOffer failed'))
      const hook = await mount()

      await decline(hook)
      await settle()

      expectOneFailure('decline', 'declineOffer failed')
      expectNoOutcome()
      expect(services.declineOffer.mock.calls).toEqual([['offer']])
      expect(services.findConnection).not.toHaveBeenCalled()
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('declines and reports on a retry after a failure', async () => {
      services.declineOffer.mockRejectedValueOnce(new Error('decline failed'))
      const hook = await mount()
      await decline(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      toggleDecline(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      await confirmDecline(hook)

      expect(services.declineOffer).toHaveBeenCalledTimes(2)
      expect(onDeclined.mock.calls).toEqual([[result]])
      expect(onFailed).toHaveBeenCalledTimes(1)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('has closed the confirmation even when onFailed throws', async () => {
      services.declineOffer.mockRejectedValue(new Error('decline failed'))
      onFailed.mockImplementation(() => {
        throw new Error('bug in the app')
      })
      const hook = await mount()
      toggleDecline(hook)

      await act(async () => {
        await expect(hook.result.current.handleConfirmDecline()).rejects.toThrow('bug in the app')
      })

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    const expectDeclined = (hook: Hook) => {
      expect(onDeclined.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    }

    const report = [['offer', 'CredentialOffer.Declined']]
    const notTold = 'Failed to tell the issuer the offer was declined'
    const otherLevels = () => [
      logger.test,
      logger.trace,
      logger.debug,
      logger.info,
      logger.error,
      logger.fatal,
      logger.report,
    ]
    const throwing = () => {
      throw new Error('private detail')
    }

    test.each([
      ['lookup that rejects', () => services.findConnection.mockRejectedValue(new Error('private detail')), []],
      ['lookup that throws', () => services.findConnection.mockImplementation(throwing), []],
      ['report that rejects', () => services.sendProblemReport.mockRejectedValue(new Error('private detail')), report],
      ['report that throws', () => services.sendProblemReport.mockImplementation(throwing), report],
      [
        'translation that throws',
        () => {
          mockTranslate = (key) => (key === 'CredentialOffer.Declined' ? throwing() : key)
        },
        [],
      ],
    ])('logs only the class of a %s, and the offer is still declined', async (_, arrange, reports) => {
      services.findConnection.mockResolvedValue(contact)
      arrange()
      const hook = await mount()

      await decline(hook)
      await settle()

      expectDeclined(hook)
      expect(services.declineOffer.mock.calls).toEqual([['offer']])
      expect(services.findConnection.mock.calls).toEqual([['the-connection']])
      expect(services.sendProblemReport.mock.calls).toEqual(reports)
      expect(logger.warn.mock.calls).toEqual([[notTold, { errorName: 'Error' }]])
      otherLevels().forEach((level) => expect(level).not.toHaveBeenCalled())
    })

    test('logs the class of an Error subclass', async () => {
      class LookupError extends Error {}
      services.findConnection.mockRejectedValue(new LookupError('private detail'))
      const hook = await mount()

      await decline(hook)
      await settle()

      expect(logger.warn.mock.calls).toEqual([[notTold, { errorName: 'LookupError' }]])
    })

    // A later render's services, so a test can tell them from the ones Confirm was pressed with.
    const moveOn = async (hook: Hook) => {
      const later = { ...services, findConnection: jest.fn(), sendProblemReport: jest.fn() }
      current = offer({ id: 'next-offer', connectionId: 'next-connection' })
      await update(hook, { credentialId: 'next-offer', services: later })
      return later
    }

    test('does not wait for the lookup', async () => {
      const lookup = deferred<unknown>()
      services.findConnection.mockReturnValue(lookup.promise)
      const hook = await mount()
      toggleDecline(hook)
      let settled = false

      await act(async () => {
        hook.result.current.handleConfirmDecline().then(() => {
          settled = true
        })
      })

      expect(settled).toBe(true)
      expectDeclined(hook)
      expect(services.findConnection.mock.calls).toEqual([['the-connection']])
      expect(services.sendProblemReport).not.toHaveBeenCalled()

      const later = await moveOn(hook)
      await act(async () => lookup.resolve(contact))

      expect(services.sendProblemReport.mock.calls).toEqual(report)
      expect(later.findConnection).not.toHaveBeenCalled()
      expect(later.sendProblemReport).not.toHaveBeenCalled()
      expect(onDeclined).toHaveBeenCalledTimes(1)
    })

    test('starts nothing until the decline resolves', async () => {
      const call = deferred()
      services.declineOffer.mockReturnValue(call.promise)
      services.findConnection.mockResolvedValue(contact)
      const hook = await mount()
      toggleDecline(hook)
      const [running] = await start(hook.result.current.handleConfirmDecline)
      const later = await moveOn(hook)

      expect(services.declineOffer.mock.calls).toEqual([['offer']])
      expect(services.findConnection).not.toHaveBeenCalled()
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expectNoOutcome()
      expect(onFailed).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)

      await act(async () => {
        call.resolve()
        await running
      })

      expectDeclined(hook)
      expect(services.findConnection.mock.calls).toEqual([['the-connection']])
      expect(services.sendProblemReport.mock.calls).toEqual(report)
      expect(later.findConnection).not.toHaveBeenCalled()
      expect(later.sendProblemReport).not.toHaveBeenCalled()
      const order = [services.findConnection, onDeclined, services.sendProblemReport].map(
        (mock) => mock.mock.invocationCallOrder[0]
      )
      expect(order).toEqual([...order].sort((a, b) => a - b))
    })

    test('logs a report that rejects after the screen has moved on, and reports nothing more', async () => {
      const sending = deferred()
      services.findConnection.mockResolvedValue(contact)
      services.sendProblemReport.mockReturnValue(sending.promise)
      const hook = await mount()
      toggleDecline(hook)

      // Not awaited, so a handler that waits for the report fails here and doesn't hang the tests after it.
      await start(hook.result.current.handleConfirmDecline)

      expectDeclined(hook)
      expect(services.sendProblemReport.mock.calls).toEqual(report)
      expect(logger.warn).not.toHaveBeenCalled()

      const laterLogger = new MockLogger()
      jest.mocked(useServices).mockReturnValue([laterLogger] as never)
      current = offer({ state: DidCommCredentialState.Declined })
      await update(hook)
      await act(async () => sending.reject(new Error('report failed')))

      expect(logger.warn.mock.calls).toEqual([[notTold, { errorName: 'Error' }]])
      expect(laterLogger.warn).not.toHaveBeenCalled()
      expect(onDeclined).toHaveBeenCalledTimes(1)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test.each([
      ['findConnection', [['the-connection']]],
      ['sendProblemReport', report],
    ] as const)('uses the %s it was last given, when nothing else has changed', async (name, calls) => {
      services.findConnection.mockResolvedValue(contact)
      const hook = await mount()
      const next = jest.fn().mockResolvedValue(contact)
      await update(hook, { services: { ...services, [name]: next } })

      await decline(hook)
      await settle()

      expect(next.mock.calls).toEqual(calls)
      expect(services[name]).not.toHaveBeenCalled()
    })

    test('words the report with the translation it was last given, when nothing else has changed', async () => {
      services.findConnection.mockResolvedValue(contact)
      const hook = await mount()
      mockTranslate = (key) => `later ${key}`
      await update(hook)

      await decline(hook)
      await settle()

      expect(services.sendProblemReport.mock.calls).toEqual([['offer', 'later CredentialOffer.Declined']])
    })

    test.each([
      ['cancelled', 'resolves', [false]],
      ['cancelled and opened again', 'resolves', [false, true]],
      ['cancelled', 'rejects', [false]],
      ['cancelled and opened again', 'rejects', [false, true]],
    ] as const)('is closed when it was %s during a decline that %s', async (_, outcome, visibleAfterEachPress) => {
      const call = deferred()
      services.declineOffer.mockReturnValue(call.promise)
      const hook = await mount()
      toggleDecline(hook)
      const [running] = await start(hook.result.current.handleConfirmDecline)

      for (const visible of visibleAfterEachPress) {
        toggleDecline(hook)
        expect(hook.result.current.isDeclineConfirmationVisible).toBe(visible)
      }
      expect(onDeclined).not.toHaveBeenCalled()
      await act(async () => {
        if (outcome === 'resolves') {
          call.resolve()
        } else {
          call.reject(new Error('decline failed'))
        }
        await running
      })

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      if (outcome === 'resolves') {
        expect(onDeclined).toHaveBeenCalledTimes(1)
        expect(onFailed).not.toHaveBeenCalled()
      } else {
        expectOneFailure('decline', 'decline failed')
        expectNoOutcome()
      }
    })

    test('has closed by the time onDeclined runs, and does not report a throwing one as a failure', async () => {
      onDeclined.mockImplementation(() => {
        throw new Error('bug in the app')
      })
      services.findConnection.mockResolvedValue(contact)
      const hook = await mount()
      toggleDecline(hook)

      await act(async () => {
        await expect(hook.result.current.handleConfirmDecline()).rejects.toThrow('bug in the app')
      })

      await settle()

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
      expect(services.sendProblemReport.mock.calls).toEqual(report)
    })
  })

  describe('what a handler returns and holds', () => {
    test.each([
      ['handleAccept', 'acceptOffer', 'resolves', () => onAccepted],
      ['handleAccept', 'acceptOffer', 'rejects', () => onFailed],
      ['handleConfirmDecline', 'declineOffer', 'resolves', () => onDeclined],
      ['handleConfirmDecline', 'declineOffer', 'rejects', () => onFailed],
    ] as const)('%s stays pending until %s %s and that is reported', async (handler, service, outcome, report) => {
      const call = deferred()
      services[service].mockReturnValue(call.promise)
      const hook = await mount()
      let reportsWhenSettled: number | undefined

      await act(async () => {
        hook.result.current[handler]().then(() => {
          reportsWhenSettled = report().mock.calls.length
        })
      })
      expect(reportsWhenSettled).toBeUndefined()

      await act(async () => {
        if (outcome === 'resolves') {
          call.resolve()
        } else {
          call.reject(new Error('failed'))
        }
      })

      expect(reportsWhenSettled).toBe(1)
    })

    test('uses the services, network check and callbacks of the render it was pressed in', async () => {
      const hook = await mount()
      const next = {
        services: { ...fakeServices(), findConnection: jest.fn().mockResolvedValue(contact) },
        checkNetwork: jest.fn().mockReturnValue(true),
        onAccepted: jest.fn(),
        onDeclined: jest.fn(),
        onFailed: jest.fn(),
      }
      await update(hook, next)

      await accept(hook)
      await decline(hook)
      await settle()

      expect(next.checkNetwork).toHaveBeenCalledTimes(1)
      expect(next.services.acceptOffer).toHaveBeenCalledTimes(1)
      expect(next.services.findConnection).toHaveBeenCalledTimes(1)
      expect(next.services.declineOffer).toHaveBeenCalledTimes(1)
      expect(next.services.sendProblemReport).toHaveBeenCalledTimes(1)
      expect(next.onAccepted).toHaveBeenCalledTimes(1)
      expect(next.onDeclined).toHaveBeenCalledTimes(1)
      expectNoOutcome()

      next.services.acceptOffer.mockRejectedValue(new Error('accept failed'))
      next.services.declineOffer.mockRejectedValue(new Error('decline failed'))
      await accept(hook)
      await decline(hook)

      expect(next.onFailed).toHaveBeenCalledTimes(2)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test.each([
      ['handleAccept', 'acceptOffer', 'onAccepted'],
      ['handleConfirmDecline', 'declineOffer', 'onDeclined'],
    ] as const)('%s keeps the callback it was pressed with', async (handler, service, callback) => {
      const call = deferred()
      services[service].mockReturnValue(call.promise)
      const hook = await mount()
      const pressedWith = args()[callback] as jest.Mock
      const [running] = await start(hook.result.current[handler])
      const later = jest.fn()

      await update(hook, { [callback]: later })
      await act(async () => {
        call.resolve()
        await running
      })

      expect(pressedWith).toHaveBeenCalledTimes(1)
      expect(later).not.toHaveBeenCalled()
    })

    test.each([
      ['handleAccept', 'acceptOffer', () => onAccepted, { lookups: [], problemReports: [] }],
      [
        'handleConfirmDecline',
        'declineOffer',
        () => onDeclined,
        { lookups: [['the-connection']], problemReports: [['offer', 'CredentialOffer.Declined']] },
      ],
    ] as const)(
      '%s still reports when the feature is removed during the call',
      async (handler, service, report, { lookups, problemReports }) => {
        const call = deferred()
        services[service].mockReturnValue(call.promise)
        services.findConnection.mockResolvedValue(contact)
        const hook = await mount()
        const [running] = await start(hook.result.current[handler])

        hook.unmount()
        expect(services.findConnection).not.toHaveBeenCalled()
        await act(async () => {
          call.resolve()
          await running
        })

        expect(report().mock.calls).toEqual([[result]])
        expect(services.findConnection.mock.calls).toEqual(lookups)
        expect(services.sendProblemReport.mock.calls).toEqual(problemReports)
      }
    )

    test.each([
      ['handleAccept', 'acceptOffer', () => onAccepted],
      ['handleConfirmDecline', 'declineOffer', () => onDeclined],
    ] as const)(
      '%s reports what it was pressed for when another offer takes its place',
      async (handler, service, report) => {
        const call = deferred()
        services[service].mockReturnValue(call.promise)
        // Without a bundle name, the credential name comes from the record.
        services.resolveOcaBundle.mockResolvedValueOnce({ presentationFields: [], metaOverlay: {} })
        current = offer({ metadata: { credDefTag: 'First Tag' } })
        const hook = await mount()
        const [running] = await start(hook.result.current[handler])

        contact = connection('Other College')
        services.resolveOcaBundle.mockResolvedValue({
          presentationFields: [{ name: 'course', value: 'Maths' }],
          metaOverlay: { name: 'Other Bundle' },
        })
        current = offer({ id: 'next-offer', metadata: { credDefTag: 'Next Tag' } })
        await update(hook, { credentialId: 'next-offer' })
        expect(hook.result.current.contactName).toBe('Other College')
        expect(values(hook)).toEqual(['Maths'])

        await act(async () => {
          call.resolve()
          await running
        })

        expect(report().mock.calls).toEqual([[{ ...result, credentialName: 'First Tag' }]])
      }
    )
  })

  describe('the names in a result', () => {
    const unnamedBundle = () => services.resolveOcaBundle.mockResolvedValue({ presentationFields: [], metaOverlay: {} })

    test.each([
      ['the credential definition tag', { credDefTag: 'Tag Name', schemaName: 'Schema Name' }, 'Tag Name'],
      ['the schema name', { schemaName: 'Schema Name' }, 'Schema Name'],
      ['the default', {}, 'Credential'],
    ])('falls back from the bundle name to %s', async (_, metadata, credentialName) => {
      unnamedBundle()
      current = offer({ metadata })
      const hook = await mount()

      await accept(hook)

      expect(onAccepted).toHaveBeenCalledWith({ ...result, credentialName })
    })

    test.each([
      ['acceptOffer', 'handleAccept', () => onAccepted],
      ['declineOffer', 'handleConfirmDecline', () => onDeclined],
    ] as const)('reads the credential name once %s has resolved', async (service, handler, report) => {
      unnamedBundle()
      const call = deferred()
      services[service].mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current[handler])

      current!.metadata.set(metadataKey, { ...identifiers, schemaName: 'Late Name' })
      await act(async () => {
        call.resolve()
        await running
      })

      expect(report().mock.calls).toEqual([[{ ...result, credentialName: 'Late Name' }]])
    })

    test('names the contact by the bundle issuer when the connection has no name', async () => {
      contact = connection()
      const hook = await mount()

      expect(hook.result.current.contactName).toBe('Bundle Issuer')
      expect(hook.result.current.headerContactName).toBe('Bundle Issuer')
      await accept(hook)
      expect(onAccepted).toHaveBeenCalledWith({ ...result, contactName: 'Bundle Issuer' })
    })

    test('has what is known before the bundle loads', async () => {
      services.getOfferFormatData.mockReturnValue(new Promise(() => {}))
      contact = connection()
      current = offer({ metadata: { schemaName: 'Schema Name' } })
      const hook = await mount()

      await decline(hook)

      expect(onDeclined).toHaveBeenCalledWith({
        credentialId: 'offer',
        credentialName: 'Schema Name',
        contactName: 'the-connection',
      })
    })

    describe.each([
      ['a credential definition tag', { credDefTag: 5 }],
      ['a schema name', { schemaName: { secret: 'private' } }],
    ])('with %s that is not a string', (_, metadata) => {
      beforeEach(() => {
        unnamedBundle()
        current = offer({ metadata })
      })

      test.each([
        ['accepted', accept, () => onAccepted],
        ['declined', decline, () => onDeclined],
      ])('still reports %s, under the default name, and logs only the class', async (_, press, report) => {
        const hook = await mount()

        await press(hook)

        expect(report()).toHaveBeenCalledWith({ ...result, credentialName: 'Credential' })
        expect(onFailed).not.toHaveBeenCalled()
        expect(logger.warn.mock.calls).toEqual([['Failed to read the credential name', { errorName: 'TypeError' }]])
      })
    })
  })

  test.each([
    ['accept', () => services.acceptOffer, accept],
    ['decline', () => services.declineOffer, decline],
  ])('reports a BifoldError from %s as that same error', async (operation, service, press) => {
    const error = new BifoldError('title', 'description', 'message', 9999)
    service().mockRejectedValue(error)
    const hook = await mount()

    await press(hook)

    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(onFailed.mock.calls[0][0].operation).toBe(operation)
    expect(onFailed.mock.calls[0][0].error).toBe(error)
  })

  describe('a missing record', () => {
    const reports = () => onFailed.mock.calls.map(([failure]) => [failure.operation, failure.error.code])
    const missing = ['load', 1035]

    const recordGoes = async (hook: Hook) => {
      current = undefined
      await update(hook)
    }

    test('is reported once as a failed load, once the list has loaded', async () => {
      current = undefined
      isListLoading = true
      const hook = await mount()
      expect(onFailed).not.toHaveBeenCalled()

      isListLoading = false
      await update(hook)
      await update(hook)

      expect(onFailed).toHaveBeenCalledTimes(1)
      const [failure] = onFailed.mock.calls[0]
      expect(failure.operation).toBe('load')
      expect(failure.error).toBeInstanceOf(BifoldError)
      expect(failure.error).toMatchObject({
        code: 1035,
        title: 'Error.Title1035',
        description: 'Error.Message1035',
        message: 'CredentialOffer.CredentialNotFound',
      })
    })

    test('is not reported when the record arrives with the list', async () => {
      current = undefined
      isListLoading = true
      const formatData = deferred<unknown>()
      services.getOfferFormatData.mockReturnValue(formatData.promise)
      const hook = await mount()
      expect(hook.result.current.isLoading).toBe(true)

      current = offer()
      isListLoading = false
      await update(hook)
      expect(hook.result.current.isLoading).toBe(true)

      await act(async () => formatData.resolve({ offer: { anoncreds: {} }, offerAttributes }))

      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('is reported once across a new onFailed and a new language', async () => {
      current = undefined
      const hook = await mount()
      const next = jest.fn()

      await update(hook, { onFailed: next })
      mockLanguage = 'fr'
      mockTranslate = (key) => `fr ${key}`
      await update(hook, { onFailed: next })

      expect(onFailed).toHaveBeenCalledTimes(1)
      expect(next).not.toHaveBeenCalled()
    })

    test('is reported for another id that is missing too', async () => {
      current = undefined
      const hook = await mount()

      await update(hook, { credentialId: 'next-offer' })

      expect(reports()).toEqual([missing, missing])
    })

    test('is reported when a record goes', async () => {
      const hook = await mount()
      expect(onFailed).not.toHaveBeenCalled()

      await recordGoes(hook)

      expect(reports()).toEqual([missing])
    })

    test('closes an open confirmation for good when the record goes', async () => {
      const hook = await mount()
      toggleDecline(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)

      await recordGoes(hook)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      current = offer()
      await update(hook)

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      expect(reports()).toEqual([missing])
    })

    test('is not reported when the record goes during an accept that succeeds', async () => {
      const call = deferred()
      services.acceptOffer.mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current.handleAccept)

      await recordGoes(hook)

      expect(onFailed).not.toHaveBeenCalled()
      expect(onAccepted).not.toHaveBeenCalled()
      expect(hook.result.current.isAcceptViewVisible).toBe(true)

      await act(async () => {
        call.resolve()
        await running
      })
      await update(hook)

      expect(onAccepted.mock.calls).toEqual([[result]])
      expect(hook.result.current.isAcceptViewVisible).toBe(true)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('is not reported when the record goes during a decline that succeeds', async () => {
      const call = deferred()
      services.declineOffer.mockReturnValue(call.promise)
      const lookup = deferred<unknown>()
      services.findConnection.mockReturnValue(lookup.promise)
      const hook = await mount()
      toggleDecline(hook)
      const [running] = await start(hook.result.current.handleConfirmDecline)

      await recordGoes(hook)

      expect(onFailed).not.toHaveBeenCalled()
      expectNoOutcome()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      await act(async () => {
        call.resolve()
        await running
      })

      expect(onDeclined.mock.calls).toEqual([[result]])
      expect(onFailed).not.toHaveBeenCalled()

      await act(async () => lookup.resolve(contact))
      await update(hook)

      expect(services.findConnection).toHaveBeenCalledTimes(1)
      expect(onDeclined).toHaveBeenCalledTimes(1)
      expect(onFailed).not.toHaveBeenCalled()
    })

    const failedAccept = { service: 'acceptOffer', handler: 'handleAccept', report: ['accept', 1024] } as const
    const failedDecline = {
      service: 'declineOffer',
      handler: 'handleConfirmDecline',
      report: ['decline', 1025],
    } as const

    test.each([
      ['an accept', failedAccept],
      ['a decline', failedDecline],
    ])('follows the error of %s that fails after the record went', async (_, { service, handler, report }) => {
      const call = deferred()
      services[service].mockReturnValue(call.promise)
      const hook = await mount()
      const [running] = await start(hook.result.current[handler])

      await recordGoes(hook)
      expect(onFailed).not.toHaveBeenCalled()

      await act(async () => {
        call.reject(new Error('failed'))
        await running
      })
      await update(hook)

      expect(reports()).toEqual([report, missing])
    })

    // Confirm, Cancel, Decline, Confirm, with both calls still pending when the record goes.
    const declineTwiceThenLoseTheRecord = async () => {
      const first = deferred()
      const second = deferred()
      services.declineOffer.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const hook = await mount()
      toggleDecline(hook)
      const [firstRun] = await start(hook.result.current.handleConfirmDecline)
      toggleDecline(hook)
      toggleDecline(hook)
      const [secondRun] = await start(hook.result.current.handleConfirmDecline)
      expect(services.declineOffer.mock.calls).toEqual([['offer'], ['offer']])
      await recordGoes(hook)

      const settleCall = async (call: typeof first, running: Promise<void>, outcome: 'resolves' | 'rejects') => {
        await act(async () => {
          if (outcome === 'resolves') {
            call.resolve()
          } else {
            call.reject(new Error('failed'))
          }
          await running
        })
        await update(hook)
      }

      return {
        first: (outcome: 'resolves' | 'rejects') => settleCall(first, firstRun, outcome),
        second: (outcome: 'resolves' | 'rejects') => settleCall(second, secondRun, outcome),
      }
    }
    const failed = ['decline', 1025]

    test('is not reported when the first of two declines fails and the second succeeds', async () => {
      const settles = await declineTwiceThenLoseTheRecord()

      await settles.first('rejects')
      expect(reports()).toEqual([failed])
      expectNoOutcome()

      await settles.second('resolves')
      expect(reports()).toEqual([failed])
      expect(onDeclined.mock.calls).toEqual([[result]])
    })

    test('is not reported when the first of two declines succeeds and the second fails', async () => {
      const settles = await declineTwiceThenLoseTheRecord()

      await settles.first('resolves')
      expect(reports()).toEqual([])
      expect(onDeclined.mock.calls).toEqual([[result]])

      await settles.second('rejects')
      expect(reports()).toEqual([failed])
      expect(onDeclined).toHaveBeenCalledTimes(1)
    })

    test('is reported once, after the second error, when both of two declines fail', async () => {
      const settles = await declineTwiceThenLoseTheRecord()

      await settles.first('rejects')
      expect(reports()).toEqual([failed])

      await settles.second('rejects')
      expect(reports()).toEqual([failed, failed, missing])
      expectNoOutcome()
    })

    test.each([
      ['an accept', failedAccept],
      ['a decline', failedDecline],
    ])('is reported when the record goes after %s has failed', async (_, { service, handler, report }) => {
      services[service].mockRejectedValue(new Error('failed'))
      const hook = await mount()
      await act(() => hook.result.current[handler]())
      expect(reports()).toEqual([report])

      await recordGoes(hook)

      expect(reports()).toEqual([report, missing])
    })

    test('is reported when the record goes after a failed decline whose onFailed threw', async () => {
      services.declineOffer.mockRejectedValue(new Error('failed'))
      onFailed.mockImplementationOnce(() => {
        throw new Error('bug in the app')
      })
      const hook = await mount()
      await act(() => expect(hook.result.current.handleConfirmDecline()).rejects.toThrow('bug in the app'))

      await recordGoes(hook)

      expect(reports()).toEqual([failedDecline.report, missing])
    })

    test('is reported when the record goes after an accept the network check refused', async () => {
      checkNetwork.mockReturnValue(false)
      const hook = await mount()
      await accept(hook)

      await recordGoes(hook)

      expect(reports()).toEqual([missing])
    })
  })

  describe('preparing the offer', () => {
    const prepareCalls = () => [
      services.getOfferFormatData,
      services.fillCredentialMetadata,
      services.setOfferAttributes,
      services.resolveOcaBundle,
    ]

    test('calls nothing and stops loading for a record that is not a valid offer', async () => {
      current = offer({ state: DidCommCredentialState.RequestSent })

      const hook = await mount()

      prepareCalls().forEach((call) => expect(call).not.toHaveBeenCalled())
      expect(hook.result.current.isLoading).toBe(false)
      expect(hook.result.current.isPrepared).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('calls nothing without a record, and is loading only while the list is', async () => {
      current = undefined
      isListLoading = true
      const hook = await mount()
      expect(hook.result.current.isLoading).toBe(true)

      isListLoading = false
      await update(hook)

      expect(hook.result.current.isLoading).toBe(false)
      prepareCalls().forEach((call) => expect(call).not.toHaveBeenCalled())
    })

    test('fills the metadata, writes the offered values, then resolves the bundle from the record', async () => {
      const anoncreds = { schema_id: 'offered-schema', cred_def_id: 'offered-cred-def', nonce: 'unused' }
      services.getOfferFormatData.mockResolvedValue({ offer: { anoncreds }, offerAttributes })

      const hook = await mount()

      expect(services.getOfferFormatData.mock.calls).toEqual([['offer']])
      expect(services.fillCredentialMetadata.mock.calls).toEqual([
        [current, { schema_id: 'offered-schema', cred_def_id: 'offered-cred-def' }],
      ])
      expect(services.fillCredentialMetadata.mock.calls[0][0]).toBe(current)
      expect(services.setOfferAttributes.mock.calls).toEqual([[current, offerAttributes]])
      expect(services.setOfferAttributes.mock.calls[0][0]).toBe(current)
      const [{ identifiers: asked, attributes, language }] = services.resolveOcaBundle.mock.calls[0]
      expect(asked).toEqual(identifiers)
      expect(attributes).toMatchObject(offerAttributes)
      expect(language).toBe('en')
      const order = prepareCalls().map((call) => call.mock.invocationCallOrder[0])
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(values(hook)).toEqual(['Ada'])
      expect(hook.result.current.isLoading).toBe(false)
    })

    test.each([
      [
        'anoncreds before indy',
        { anoncreds: { schema_id: 'anoncreds' }, indy: { schema_id: 'indy' } },
        [{ schema_id: 'anoncreds' }],
      ],
      ['indy without anoncreds', { indy: { schema_id: 'indy' } }, [{ schema_id: 'indy' }]],
      ['nothing without either', {}, []],
      ['nothing without an offer', undefined, []],
    ])('fills the metadata from %s', async (_, offered, expected) => {
      services.getOfferFormatData.mockResolvedValue({ offer: offered })

      const hook = await mount()

      expect(services.fillCredentialMetadata.mock.calls.map(([, ids]) => ids)).toEqual(expected)
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('writes no values when the offer has none', async () => {
      services.getOfferFormatData.mockResolvedValue({})

      await mount()

      expect(services.setOfferAttributes).not.toHaveBeenCalled()
    })

    test('has no fields, and stops loading, without a bundle', async () => {
      services.resolveOcaBundle.mockResolvedValue(undefined)

      const hook = await mount()

      expect(hook.result.current.fields).toEqual([])
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('asks for the bundle in the current language, and again when it changes', async () => {
      const hook = await mount()
      mockLanguage = 'fr'

      await update(hook)

      expect(services.resolveOcaBundle.mock.calls.map(([params]) => params.language)).toEqual(['en', 'fr'])
    })

    test.each([
      ['is pending', () => new Promise(() => {}), true],
      ['fails', () => Promise.reject(new Error('no format data')), false],
    ])('runs again for a new record object, and keeps the fields while that run %s', async (_, formatData, loading) => {
      const hook = await mount()
      services.getOfferFormatData.mockImplementation(formatData)
      current = offer()

      await update(hook)

      expect(services.getOfferFormatData).toHaveBeenCalledTimes(2)
      expect(hook.result.current.isLoading).toBe(loading)
      expect(values(hook)).toEqual(['Ada'])
    })

    test('keeps what it prepared, and does not load again, once the offer is accepted', async () => {
      const hook = await mount()
      current = offer({ state: DidCommCredentialState.RequestSent })

      await update(hook)

      expect(services.getOfferFormatData).toHaveBeenCalledTimes(1)
      expect(hook.result.current.isLoading).toBe(false)
      expect(values(hook)).toEqual(['Ada'])
    })

    test('runs for a record that already holds its credential', async () => {
      current = offer({ state: DidCommCredentialState.Done })
      current.credentials.push({ credentialRecordType: 'anoncreds', credentialRecordId: 'held' })

      const hook = await mount()

      prepareCalls().forEach((call) => expect(call).toHaveBeenCalledTimes(1))
      expect(hook.result.current.isLoading).toBe(false)
    })

    test.each(['getOfferFormatData', 'fillCredentialMetadata', 'setOfferAttributes', 'resolveOcaBundle'] as const)(
      'runs again when %s is replaced',
      async (name) => {
        const hook = await mount()
        const next = { ...services, [name]: fakeServices()[name] }

        await update(hook, { services: next })

        expect(next[name]).toHaveBeenCalledTimes(1)
      }
    )

    test('does not run again for a new services object with the same functions', async () => {
      const hook = await mount()

      await update(hook, { services: { ...services } })
      await update(hook)

      prepareCalls().forEach((call) => expect(call).toHaveBeenCalledTimes(1))
    })

    test('stops preparing once there is nothing new to save', async () => {
      current = offer()
      current.metadata.delete(metadataKey)
      let stored = current.clone()
      // Delivered by hand, one to a render, so the test can't loop by itself.
      const saved: DidCommCredentialExchangeRecord[] = []
      const credentials = {
        findById: jest.fn(async (id: string) => (id === stored.id ? stored.clone() : null)),
        update: jest.fn(async (next: DidCommCredentialExchangeRecord) => {
          stored = next.clone()
          saved.push(next.clone())
        }),
      }
      const anoncreds = {
        getSchema: jest.fn().mockRejectedValue(new Error('no ledger')),
        getCredentialDefinition: jest.fn().mockRejectedValue(new Error('no ledger')),
      }
      const agent = { modules: { anoncreds, didcomm: { credentials } } } as unknown as Agent
      services.fillCredentialMetadata.mockImplementation((record, ids) => ensureCredentialMetadata(record, agent, ids))
      const offered = { schema_id: identifiers.schemaId, cred_def_id: identifiers.credentialDefinitionId }
      services.getOfferFormatData.mockResolvedValue({ offer: { anoncreds: offered }, offerAttributes })

      const hook = await mount()
      for (let render = 0; render < 4; render += 1) {
        current = saved.shift() ?? current
        await update(hook)
      }

      expect(credentials.update).toHaveBeenCalledTimes(1)
      expect(services.getOfferFormatData).toHaveBeenCalledTimes(2)
      expect(hook.result.current.isLoading).toBe(false)
      expect(hook.result.current.credential?.credentialAttributes).toMatchObject(offerAttributes)
    })

    test.each(['getOfferFormatData', 'fillCredentialMetadata', 'setOfferAttributes', 'resolveOcaBundle'] as const)(
      'ends loading, reports 1051 once and logs only the class when %s fails',
      async (name) => {
        const error = new TypeError('private detail')
        if (name === 'setOfferAttributes') {
          services.setOfferAttributes.mockImplementation(() => {
            throw error
          })
        } else {
          services[name].mockRejectedValue(error)
        }

        const hook = await mount()

        expect(hook.result.current.isLoading).toBe(false)
        expect(hook.result.current.isPrepared).toBe(false)
        expect(onFailed.mock.calls.map(([failure]) => [failure.operation, failure.error.code])).toEqual([
          ['load', 1051],
        ])
        expectNoOutcome()
        expect(logger.error.mock.calls).toEqual([
          ['Failed to prepare the credential offer for display', { errorName: 'TypeError' }],
        ])
      }
    )

    const bundleWith = (value: string) => ({ presentationFields: [{ name: 'given_name', value }] })
    const preparingFailed = ['Failed to prepare the credential offer for display', { errorName: 'TypeError' }]

    // Both runs are left pending at the bundle lookup.
    const startTwoRuns = async () => {
      const older = deferred<unknown>()
      const newer = deferred<unknown>()
      services.resolveOcaBundle.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
      const hook = await mount()
      current = offer()
      await update(hook)
      expect(services.resolveOcaBundle).toHaveBeenCalledTimes(2)

      return { hook, older, newer }
    }

    test.each([
      ['a new record object', () => (current = offer()), ['en', 'en']],
      ['a new language', () => (mockLanguage = 'fr'), ['en', 'fr']],
      [
        'a new bundle resolver',
        () => (services = { ...services, resolveOcaBundle: jest.fn(services.resolveOcaBundle) }),
        ['en', 'en'],
      ],
    ])('ignores an older run that finishes after the one %s started', async (_, change, languages) => {
      const older = deferred<unknown>()
      const { resolveOcaBundle } = services
      resolveOcaBundle.mockReturnValueOnce(older.promise).mockResolvedValueOnce(bundleWith('Newer'))
      const hook = await mount()
      expect(resolveOcaBundle).toHaveBeenCalledTimes(1)
      expect(hook.result.current.isLoading).toBe(true)

      change()
      await update(hook)
      expect(resolveOcaBundle.mock.calls.map(([params]) => params.language)).toEqual(languages)
      expect(values(hook)).toEqual(['Newer'])
      expect(hook.result.current.isLoading).toBe(false)

      await act(async () => older.resolve(bundleWith('Older')))

      expect(values(hook)).toEqual(['Newer'])
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('stays loading until the newest run finishes', async () => {
      const { hook, older, newer } = await startTwoRuns()

      await act(async () => older.resolve(bundleWith('Older')))

      expect(hook.result.current.isLoading).toBe(true)
      expect(values(hook)).toEqual([])

      await act(async () => newer.resolve(bundleWith('Newer')))

      expect(values(hook)).toEqual(['Newer'])
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('a replaced run that fails changes nothing and is logged once, by class', async () => {
      const older = deferred<unknown>()
      services.resolveOcaBundle.mockReturnValueOnce(older.promise).mockResolvedValueOnce(bundleWith('Newer'))
      const hook = await mount()
      current = offer()
      await update(hook)
      expect(values(hook)).toEqual(['Newer'])
      expect(logger.error).not.toHaveBeenCalled()

      await act(async () => older.reject(new TypeError('private detail')))

      expect(values(hook)).toEqual(['Newer'])
      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
      expect(logger.error.mock.calls).toEqual([preparingFailed])
    })

    test('an older run that fails while the newest is pending leaves it to finish', async () => {
      const { hook, older, newer } = await startTwoRuns()

      await act(async () => older.reject(new TypeError('private detail')))

      expect(hook.result.current.isLoading).toBe(true)
      expect(values(hook)).toEqual([])
      expect(logger.error.mock.calls).toEqual([preparingFailed])

      await act(async () => newer.resolve(bundleWith('Newer')))

      expect(values(hook)).toEqual(['Newer'])
      expect(hook.result.current.isLoading).toBe(false)
      expect(logger.error.mock.calls).toEqual([preparingFailed])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('an older run that succeeds after the newest one failed changes nothing', async () => {
      const { hook, older, newer } = await startTwoRuns()
      await act(async () => newer.reject(new TypeError('private detail')))
      expect(logger.error.mock.calls).toEqual([preparingFailed])

      await act(async () => older.resolve(bundleWith('Older')))

      expect(hook.result.current.isLoading).toBe(false)
      expect(values(hook)).toEqual([])
      expect(logger.error.mock.calls).toEqual([preparingFailed])
      expect(onFailed).toHaveBeenCalledTimes(1)
    })

    test('a run replaced before its first step still makes its calls', async () => {
      const first = deferred<unknown>()
      const olderIds = { schema_id: 'older-schema', cred_def_id: 'older-cred-def' }
      const olderAttributes = [{ name: 'given_name', value: 'Older' }]
      services.getOfferFormatData.mockReturnValueOnce(first.promise).mockResolvedValueOnce({
        offer: { anoncreds: { schema_id: 'newer-schema', cred_def_id: 'newer-cred-def' } },
        offerAttributes: [{ name: 'given_name', value: 'Newer' }],
      })
      const hook = await mount()
      const replaced = current
      current = offer()
      await update(hook)
      const laterSteps = prepareCalls().slice(1)
      laterSteps.forEach((call) => expect(call).toHaveBeenCalledTimes(1))
      expect(values(hook)).toEqual(['Newer'])

      await act(async () => first.resolve({ offer: { anoncreds: olderIds }, offerAttributes: olderAttributes }))

      laterSteps.forEach((call) => expect(call).toHaveBeenCalledTimes(2))
      expect(services.fillCredentialMetadata.mock.calls[1]).toEqual([replaced, olderIds])
      expect(services.fillCredentialMetadata.mock.calls[1][0]).toBe(replaced)
      expect(services.setOfferAttributes.mock.calls[1]).toEqual([replaced, olderAttributes])
      expect(services.setOfferAttributes.mock.calls[1][0]).toBe(replaced)
      expect(services.resolveOcaBundle.mock.calls[1][0].attributes).toMatchObject(olderAttributes)
      const order = laterSteps.map((call) => call.mock.invocationCallOrder[1])
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(values(hook)).toEqual(['Newer'])
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('a run still pending when the offer is accepted finishes and ends loading', async () => {
      const formatData = deferred<unknown>()
      services.getOfferFormatData.mockReturnValueOnce(formatData.promise)
      const hook = await mount()
      current = offer({ state: DidCommCredentialState.RequestSent })
      await update(hook)
      expect(services.resolveOcaBundle).not.toHaveBeenCalled()
      expect(hook.result.current.isLoading).toBe(true)

      await act(async () => formatData.resolve({ offer: { anoncreds: {} }, offerAttributes }))

      expect(values(hook)).toEqual(['Ada'])
      expect(hook.result.current.isLoading).toBe(false)
      expect(services.getOfferFormatData).toHaveBeenCalledTimes(1)
    })
  })

  describe('the connection alert and header', () => {
    test.each([
      ['aries.vc.issue', true],
      ['aries.vc.verify', false],
      [undefined, false],
    ])('for the goal code %s, shows the alert: %s', async (goalCode, shown) => {
      services.findGoalCode.mockResolvedValue(goalCode)

      const hook = await mount()

      expect(services.findGoalCode.mock.calls).toEqual([['the-invitation']])
      expect(hook.result.current.showsConnectionAlert).toBe(shown)
    })

    test('shows no alert without a contact name', async () => {
      const lookup = deferred<string>()
      services.findGoalCode.mockReturnValue(lookup.promise)
      const hook = await mount()
      current = undefined
      await update(hook)

      await act(async () => lookup.resolve('aries.vc.issue'))

      expect(hook.result.current.showsConnectionAlert).toBe(false)
    })

    test('names the contact, or "a contact" without one', async () => {
      const hook = await mount()
      expect(hook.result.current.contactName).toBe('Faber College')
      expect(hook.result.current.headerContactName).toBe('Faber College')

      current = undefined
      await update(hook)

      expect(hook.result.current.contactName).toBe('')
      expect(hook.result.current.headerContactName).toBe('ContactDetails.AContact')
    })
  })
})
