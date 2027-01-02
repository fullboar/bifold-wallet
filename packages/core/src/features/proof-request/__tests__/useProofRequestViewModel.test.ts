import { useConnectionById, useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { DidCommProofState } from '@credo-ts/didcomm'
import { act, fireEvent, render, renderHook } from '@testing-library/react-native'
import { createElement, Fragment, startTransition, Suspense, use, useLayoutEffect, useState } from 'react'
import { Button } from 'react-native'
import { inspect } from 'util'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import { CredentialDataForProof } from '../../../types/proof-items'
import { connectionRecord, deferred, proofRecord, requestData, walletCredential } from '../__fixtures__/proofRequest'
import {
  ChooseCredentialReply,
  ProofRequestViewModel,
  ProofRequestViewModelArgs,
  useProofRequestViewModel,
} from '../useProofRequestViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

jest.mock('react-i18next', () => {
  // The options are part of the text, so that a message holding the state can be told apart.
  const t = (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key)
  const translation = { t, i18n: { language: 'en' } }
  return { useTranslation: () => translation, initReactI18next: { type: '3rdParty', init: jest.fn() } }
})

const { RequestReceived, PresentationSent, PresentationReceived, Declined, Abandoned, Done } = DidCommProofState
const { ProposalSent, ProposalReceived, RequestSent } = DidCommProofState

const marker = 'private-marker'

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const anoncredsShare = (colourId = 'paint-new') => {
  const { attributes, predicates } = requestData().retrievedCredentials!
  return {
    anoncreds: {
      attributes: { colour: attributes.colour.find((match) => match.credentialId === colourId) },
      predicates: { shelf: predicates.shelf[0] },
      selfAttestedAttributes: {},
    },
  }
}

const w3cData = (records: string[] = ['paint-new', 'library']): CredentialDataForProof =>
  requestData({
    descriptorMetadata: {
      colour: [{ record: { id: 'paint-old' } as any }, { record: { id: records[0] } as any }],
      shelf: [{ record: { id: records[1] } as any }],
    } as any,
  })

type Operation = 'share' | 'decline' | 'cancel'

const press: Record<Operation, (model: ProofRequestViewModel) => Promise<void>> = {
  share: (model) => model.handleShare(),
  decline: (model) => model.handleConfirmDecline(),
  cancel: (model) => model.handleCancel(),
}

type Call = 'getRequestFormatData' | 'acceptRequest' | 'findConnection' | 'sendProblemReport' | 'declineRequest'

// The service calls of each operation, in order. Deleting a one-time connection isn't listed.
const callsOf: Record<Operation, Call[]> = {
  share: ['getRequestFormatData', 'acceptRequest'],
  decline: ['declineRequest', 'findConnection', 'sendProblemReport'],
  cancel: ['sendProblemReport', 'declineRequest'],
}

// The calls whose rejection fails the operation. The others are best effort.
const endingCallsOf: Record<Operation, Call[]> = {
  share: ['getRequestFormatData', 'acceptRequest'],
  decline: ['declineRequest'],
  cancel: ['declineRequest'],
}

const bestEffortCallsOf: Record<'decline' | 'cancel', Call[]> = {
  decline: ['findConnection', 'sendProblemReport'],
  cancel: ['sendProblemReport'],
}

const verifierNotTold = '[ProofRequest] Failed to tell the verifier the request was declined'

const answers: Partial<Record<Call, unknown>> = {
  getRequestFormatData: { request: { anoncreds: {} } },
  findConnection: connectionRecord(),
}

describe('useProofRequestViewModel', () => {
  let logger: MockLogger
  let proofId: string
  let proof: ReturnType<typeof proofRecord> | undefined
  let connection: ReturnType<typeof connectionRecord> | undefined
  let wallet: { records: ReturnType<typeof walletCredential>[] }
  let goalCode: string | undefined
  let services: { [Name in keyof ProofRequestViewModelArgs['services']]: jest.Mock }
  let callbacks: {
    checkNetwork: jest.Mock
    onShared: jest.Mock
    onDeclined: jest.Mock
    onCancelled: jest.Mock
    onEndedElsewhere: jest.Mock
    onFailed: jest.Mock
    onChooseCredential: jest.Mock | undefined
    onViewJson: jest.Mock | undefined
  }
  let workflowInProgress: boolean
  let contactNames: Record<string, string>
  let isListLoading: boolean

  beforeEach(() => {
    jest.clearAllMocks()
    logger = new MockLogger()
    proofId = 'proof-id'
    proof = proofRecord()
    connection = connectionRecord()
    wallet = { records: [] }
    goalCode = 'aries.vc.verify'
    workflowInProgress = false
    contactNames = {}
    services = {
      getCredentialsForRequest: jest.fn(async () => requestData()),
      getRequestFormatData: jest.fn(async () => ({ request: { anoncreds: {} } })),
      acceptRequest: jest.fn(async () => {}),
      declineRequest: jest.fn(async () => {}),
      sendProblemReport: jest.fn(async () => {}),
      findConnection: jest.fn(async (id: string) => (id === connection?.id ? connection : undefined)),
      deleteConnection: jest.fn(async () => {}),
      resolveOcaBundle: jest.fn(async () => undefined),
      findGoalCode: jest.fn(async () => goalCode),
      findInvitation: jest.fn(async () => undefined),
    }
    callbacks = {
      checkNetwork: jest.fn(() => true),
      onShared: jest.fn(),
      onDeclined: jest.fn(),
      onCancelled: jest.fn(),
      onEndedElsewhere: jest.fn(),
      onFailed: jest.fn(),
      onChooseCredential: jest.fn(async () => ({ status: 'chosen', credentialId: 'paint-old' })),
      onViewJson: jest.fn(),
    }
    jest.mocked(useServices).mockReturnValue([logger] as any)
    jest.mocked(useProofById).mockImplementation((id) => (id === proof?.id ? proof : undefined))
    jest.mocked(useConnectionById).mockImplementation((id) => (id === connection?.id ? connection : undefined))
    jest.mocked(useCredentials).mockImplementation(() => wallet as any)
    isListLoading = false
    jest.mocked(useProofs).mockImplementation(() => ({ records: [], loading: isListLoading }))
  })

  // A new `services` object on every render, as a caller that builds it in place would pass.
  const useHook = () =>
    useProofRequestViewModel({
      proofId,
      services: { ...(services as unknown as ProofRequestViewModelArgs['services']) },
      contactNames,
      workflowInProgress,
      ...(callbacks as unknown as Omit<
        ProofRequestViewModelArgs,
        'proofId' | 'services' | 'contactNames' | 'workflowInProgress'
      >),
    })

  const mount = async () => {
    const hook = renderHook(useHook)
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof mount>>

  const rerender = async (hook: Hook) => {
    hook.rerender({})
    await settle()
  }

  const moveTo = async (hook: Hook, state: DidCommProofState) => {
    proof = proofRecord(state)
    await rerender(hook)
  }

  const run = async (hook: Hook, handler: (model: ProofRequestViewModel) => Promise<void> | void) => {
    await act(async () => handler(hook.result.current))
    await settle()
  }

  // A press that is not waited for, for a step that is held back.
  const start = async (hook: Hook, handler: (model: ProofRequestViewModel) => Promise<void> | void) => {
    let pending: Promise<void> | void
    let hasSettled = false
    await act(async () => {
      pending = handler(hook.result.current)
      Promise.resolve(pending).then(
        () => (hasSettled = true),
        () => (hasSettled = true)
      )
    })
    return { settled: () => act(async () => pending), hasSettled: () => hasSettled }
  }

  const ask = (model: ProofRequestViewModel) => model.heldCards[0].handleChooseCredential?.()

  const heldIds = (hook: Hook) => hook.result.current.heldCards.map((card) => card.item.credId)

  const failure = () => {
    expect(callbacks.onFailed).toHaveBeenCalledTimes(1)
    return callbacks.onFailed.mock.calls[0][0] as { operation: string; error: BifoldError }
  }

  // `inspect`, because JSON writes an Error as `{}`.
  const loggedText = () =>
    inspect(
      Object.values(logger)
        .filter(jest.isMockFunction)
        .map((fn) => fn.mock.calls),
      { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity }
    )

  const result = { proofId: 'proof-id', connectionId: 'connection-id', contactName: 'Library Desk' }

  const reportOf: Record<Operation, object> = {
    share: { ...result, format: 'anoncreds' },
    decline: result,
    cancel: result,
  }

  // Each call in `made` once, for the request that was pressed, and the operation's other calls not at all.
  const expectCallsFor = (operation: Operation, made: Call[]) => {
    for (const name of callsOf[operation]) {
      const id = name === 'findConnection' ? 'connection-id' : 'proof-id'
      expect(services[name].mock.calls.map(([first]) => first)).toEqual(made.includes(name) ? [id] : [])
    }
  }

  // Puts another request, with new callbacks, where the pressed one was.
  const showAnotherRequest = async (hook: Hook) => {
    const pressedWith = callbacks
    callbacks = {
      ...callbacks,
      onShared: jest.fn(),
      onDeclined: jest.fn(),
      onCancelled: jest.fn(),
      onFailed: jest.fn(),
    }
    proofId = 'another-proof-id'
    proof = proofRecord(RequestReceived, { id: proofId, connectionId: 'another-connection' })
    // The first request's connection is still in the wallet, as the report that follows its decline needs it.
    const known = [connection, connectionRecord('another-connection')]
    services.findConnection.mockImplementation(async (id: string) => known.find((record) => record?.id === id))
    connection = known[1]
    contactNames = { 'another-connection': 'Another Desk' }
    await rerender(hook)
    expect(hook.result.current.contactName).toBe('Another Desk')
    return pressedWith
  }

  describe('the record', () => {
    test.each([Declined, Abandoned] as const)(
      'a record that is already %s when opened is reported as ended elsewhere',
      async (state) => {
        proof = proofRecord(state)

        const { result: hook } = await mount()

        expect(callbacks.onEndedElsewhere.mock.calls).toEqual([[{ ...result, state }]])
        expect(hook.current.isStateErrorVisible).toBe(false)
      }
    )

    test('a connectionless request is reported with no connection or contact', async () => {
      proof = proofRecord(Abandoned, { connectionId: undefined })

      await mount()

      expect(callbacks.onEndedElsewhere.mock.calls).toEqual([[{ proofId: 'proof-id', state: Abandoned }]])
    })

    test.each([
      ['another record object in the same state', [Declined, Declined]],
      ['declined then abandoned', [Declined, Abandoned]],
      ['declined again after waiting for an answer', [Declined, RequestReceived, Declined]],
    ])('reports the end at most once: %s', async (_, states) => {
      const report = callbacks.onEndedElsewhere
      const hook = await mount()

      for (const state of states) {
        await moveTo(hook, state)
      }

      expect(report).toHaveBeenCalledTimes(1)
    })

    test('reports the end once when the callback is new on every render', async () => {
      const first = callbacks.onEndedElsewhere
      const hook = await mount()
      await moveTo(hook, Abandoned)
      callbacks.onEndedElsewhere = jest.fn()
      await rerender(hook)

      expect(first).toHaveBeenCalledTimes(1)
      expect(callbacks.onEndedElsewhere).not.toHaveBeenCalled()
    })

    test('reports the end of another request shown in its place', async () => {
      const hook = await mount()
      await moveTo(hook, Declined)

      proofId = 'another-proof-id'
      proof = proofRecord(Declined, { id: proofId })
      await rerender(hook)

      expect(callbacks.onEndedElsewhere.mock.calls.map(([report]) => report.proofId)).toEqual([
        'proof-id',
        'another-proof-id',
      ])
    })

    test.each([ProposalSent, ProposalReceived, RequestSent, PresentationReceived])(
      'a record that moves to %s shows the state error',
      async (state) => {
        const hook = await mount()
        expect(hook.result.current.isStateErrorVisible).toBe(false)

        await moveTo(hook, state)

        expect(hook.result.current.isStateErrorVisible).toBe(true)
        expect(hook.result.current.stateErrorMessage).toBe(`ProofRequest.ProofRequestStateError {"state":"${state}"}`)
      }
    )

    test('an open state error stays through states that raise none, and hides for a new request', async () => {
      const hook = await mount()
      await moveTo(hook, PresentationReceived)

      for (const state of [PresentationSent, Done, Declined]) {
        await moveTo(hook, state)
        expect(hook.result.current.isStateErrorVisible).toBe(true)
      }

      await moveTo(hook, RequestReceived)
      expect(hook.result.current.isStateErrorVisible).toBe(false)
    })

    test.each([PresentationSent, Done])('a record already %s when opened shows no state error', async (state) => {
      proof = proofRecord(state)

      const { result: hook } = await mount()

      expect(hook.current).toMatchObject({ isStateErrorVisible: false, isShareBlocked: true })
    })

    test.each([PresentationSent, Done])('a record answered elsewhere as %s shows no state error', async (state) => {
      const hook = await mount()

      await moveTo(hook, state)

      expect(hook.result.current).toMatchObject({ isStateErrorVisible: false, isShareBlocked: true })
    })

    test('a share that succeeded shows no state error as the record is sent, then done', async () => {
      const hook = await mount()
      await run(hook, press.share)

      for (const state of [PresentationSent, Done]) {
        await moveTo(hook, state)
        expect(hook.result.current.isStateErrorVisible).toBe(false)
      }

      expect(callbacks.onFailed).not.toHaveBeenCalled()
    })

    test.each([PresentationSent, Done])(
      'a share that fails after the record has moved to %s shows error 1027 alone',
      async (state) => {
        const held = deferred()
        services.acceptRequest.mockReturnValue(held.promise)
        const hook = await mount()
        const pending = await start(hook, press.share)
        await moveTo(hook, state)

        held.reject(new Error('no route'))
        await pending.settled()

        expect(failure()).toMatchObject({ operation: 'share', error: { code: 1027 } })
        expect(hook.result.current.isStateErrorVisible).toBe(false)
      }
    )

    test.each([PresentationSent, Done])(
      'a record that moves to %s after a share failed adds no state error to 1027',
      async (state) => {
        services.acceptRequest.mockRejectedValueOnce(new Error('no route'))
        const hook = await mount()
        await run(hook, press.share)

        await moveTo(hook, state)

        expect(failure()).toMatchObject({ operation: 'share', error: { code: 1027 } })
        expect(hook.result.current.isStateErrorVisible).toBe(false)
      }
    )

    test('the state error button hides the error and cancels', async () => {
      const hook = await mount()
      await moveTo(hook, PresentationReceived)

      await run(hook, (model) => model.handleRetryAfterStateError())

      expect(hook.result.current.isStateErrorVisible).toBe(false)
      expect(hook.result.current.isCancelledViewVisible).toBe(true)
      expect(services.declineRequest).toHaveBeenCalledWith('proof-id')
      expect(callbacks.onCancelled.mock.calls).toEqual([[result]])
    })

    test.each(['decline', 'cancel'] as const)(
      'its own %s is not reported as ended elsewhere, until the record waits for an answer again',
      async (operation) => {
        const hook = await mount()

        await run(hook, press[operation])
        await moveTo(hook, Done)
        await moveTo(hook, Declined)
        expect(callbacks.onEndedElsewhere).not.toHaveBeenCalled()

        await moveTo(hook, RequestReceived)
        await moveTo(hook, Abandoned)
        expect(callbacks.onEndedElsewhere).toHaveBeenCalledTimes(1)
      }
    )

    test.each(['decline', 'cancel'] as const)(
      'a rebuilt callback during its own %s does not lose the mark',
      async (operation) => {
        const held = deferred()
        services.declineRequest.mockReturnValue(held.promise)
        const hook = await mount()

        const pending = await start(hook, press[operation])
        callbacks.onEndedElsewhere = jest.fn()
        await rerender(hook)
        await moveTo(hook, Declined)
        held.resolve()
        await pending.settled()

        expect(callbacks.onEndedElsewhere).not.toHaveBeenCalled()
      }
    )
  })

  const failureCodes = () =>
    callbacks.onFailed.mock.calls.map(([{ operation: failed, error }]) => `${failed} ${error.code}`)
  const ends = () => callbacks.onEndedElsewhere.mock.calls.map(([report]) => report)
  const ended = (state: DidCommProofState) => [{ ...result, state }]
  // The order of every report, across the callbacks.
  const reports = () =>
    [
      ...callbacks.onFailed.mock.invocationCallOrder.map((order, call) => ({ order, name: failureCodes()[call] })),
      ...callbacks.onEndedElsewhere.mock.invocationCallOrder.map((order) => ({ order, name: 'ended' })),
      ...callbacks.onDeclined.mock.invocationCallOrder.map((order) => ({ order, name: 'declined' })),
      ...callbacks.onCancelled.mock.invocationCallOrder.map((order) => ({ order, name: 'cancelled' })),
    ]
      .sort((one, two) => one.order - two.order)
      .map(({ name }) => name)

  describe.each(['decline', 'cancel'] as const)('a request that ends around its own %s', (operation) => {
    const outcome = () => (operation === 'decline' ? callbacks.onDeclined : callbacks.onCancelled)

    const recordGoes = async (hook: Hook) => {
      proof = undefined
      await rerender(hook)
    }

    // Pressed, and waiting for `declineRequest`.
    const pressAndHold = async (hook: Hook) => {
      const held = deferred()
      services.declineRequest.mockReturnValueOnce(held.promise)
      const pending = await start(hook, press[operation])
      await settle()
      return { held, pending }
    }

    const fail = async (hook: Hook) => {
      services.declineRequest.mockRejectedValueOnce(new Error('no route'))
      await run(hook, press[operation])
    }

    test.each([Declined, Abandoned] as const)('is reported once when it is %s after the failure', async (state) => {
      const hook = await mount()
      await fail(hook)
      expect(reports()).toEqual([`${operation} 1028`])

      await moveTo(hook, state)
      await moveTo(hook, Abandoned)
      await rerender(hook)

      expect(reports()).toEqual([`${operation} 1028`, 'ended'])
      expect(ends()).toEqual(ended(state))
    })

    test('is reported once, after the failure, when it ended while the call was running', async () => {
      const hook = await mount()
      const { held, pending } = await pressAndHold(hook)
      await moveTo(hook, Abandoned)
      expect(reports()).toEqual([])

      held.reject(new Error('not waiting for an answer'))
      await pending.settled()
      await rerender(hook)

      expect(reports()).toEqual([`${operation} 1028`, 'ended'])
      expect(ends()).toEqual(ended(Abandoned))
    })

    test('is reported after a failure whose onFailed threw', async () => {
      callbacks.onFailed.mockImplementationOnce(() => {
        throw new Error('the app threw')
      })
      const hook = await mount()
      const held = deferred()
      services.declineRequest.mockReturnValueOnce(held.promise)
      const pending = await start(hook, (model) => press[operation](model).catch(() => {}))
      await settle()
      await moveTo(hook, Abandoned)

      held.reject(new Error('not waiting for an answer'))
      await pending.settled()
      await rerender(hook)

      expect(reports()).toEqual([`${operation} 1028`, 'ended'])
    })

    test.each(['before', 'with', 'after'])(
      'is not reported when the record is declined %s the call succeeds, or abandoned later',
      async (when) => {
        const hook = await mount()
        const { held, pending } = await pressAndHold(hook)

        if (when === 'before') {
          await moveTo(hook, Declined)
        }
        await act(async () => {
          held.resolve()
          if (when === 'with') {
            proof = proofRecord(Declined)
            hook.rerender({})
          }
        })
        await pending.settled()
        if (when === 'after') {
          await moveTo(hook, Declined)
        }
        await moveTo(hook, Abandoned)
        await rerender(hook)

        expect(reports()).toEqual([operation === 'decline' ? 'declined' : 'cancelled'])
      }
    )

    test('a second try after a failure that succeeds is not reported as ended elsewhere', async () => {
      const hook = await mount()
      await fail(hook)

      await run(hook, press[operation])
      await moveTo(hook, Declined)
      await moveTo(hook, Abandoned)

      expect(reports()).toEqual([`${operation} 1028`, operation === 'decline' ? 'declined' : 'cancelled'])
      expect(outcome().mock.calls).toEqual([[result]])
    })

    test('is reported once when a second try fails too', async () => {
      const hook = await mount()
      await fail(hook)
      const { held, pending } = await pressAndHold(hook)
      await moveTo(hook, Abandoned)
      expect(reports()).toEqual([`${operation} 1028`])

      held.reject(new Error('not waiting for an answer'))
      await pending.settled()
      await rerender(hook)

      expect(reports()).toEqual([`${operation} 1028`, `${operation} 1028`, 'ended'])
    })

    test('is reported, and a record that then goes is not', async () => {
      const hook = await mount()
      await fail(hook)
      await moveTo(hook, Abandoned)

      await recordGoes(hook)
      await rerender(hook)

      expect(reports()).toEqual([`${operation} 1028`, 'ended'])
    })

    test('is not reported when the record has gone by the time the call fails: 1034 follows instead', async () => {
      const hook = await mount()
      const { held, pending } = await pressAndHold(hook)
      await moveTo(hook, Abandoned)
      await recordGoes(hook)

      held.reject(new Error('not waiting for an answer'))
      await pending.settled()
      await rerender(hook)

      expect(reports()).toEqual([`${operation} 1028`, 'load 1034'])
    })
  })

  test('a request that ends while cancel’s report is still being sent is reported after the cancel fails', async () => {
    const report = deferred()
    const decline = deferred()
    services.sendProblemReport.mockReturnValueOnce(report.promise)
    services.declineRequest.mockReturnValueOnce(decline.promise)
    const hook = await mount()
    const pending = await start(hook, press.cancel)
    await moveTo(hook, Abandoned)
    expect(services.declineRequest).not.toHaveBeenCalled()
    expect(reports()).toEqual([])

    await act(async () => report.resolve())
    await rerender(hook)
    expect(services.declineRequest.mock.calls).toEqual([['proof-id']])
    expect(reports()).toEqual([])

    decline.reject(new Error('not waiting for an answer'))
    await pending.settled()
    await rerender(hook)

    expect(reports()).toEqual(['cancel 1028', 'ended'])
    expect(ends()).toEqual(ended(Abandoned))
  })

  describe('what is shown', () => {
    test('the loading view follows the lookup or the workflow, and isLoading the lookup alone', async () => {
      const lookup = deferred<CredentialDataForProof>()
      services.getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()

      expect(hook.result.current).toMatchObject({ isLoading: true, isLoadingViewVisible: true })

      await act(async () => lookup.resolve(requestData()))
      await settle()
      expect(hook.result.current).toMatchObject({ isLoading: false, isLoadingViewVisible: false })

      workflowInProgress = true
      await rerender(hook)
      expect(hook.result.current).toMatchObject({ isLoading: false, isLoadingViewVisible: true })
    })

    test('counts the shown credentials and lets a request that can be answered be shared', async () => {
      const { result: hook } = await mount()

      expect(hook.current).toMatchObject({
        connectionId: 'connection-id',
        credentialCount: 2,
        hasMatches: true,
        isShareBlocked: false,
        isSendingViewVisible: false,
        isDeclineConfirmationVisible: false,
        isCancelledViewVisible: false,
        isStateErrorVisible: false,
        isShareBlockedDetailsVisible: false,
        hasSensitiveAttributes: false,
      })
    })

    test('counts a missing credential too', async () => {
      const missing = { credId: 'Garden pass', credName: 'Garden pass', altCredentials: ['Garden pass'] }
      const data = requestData()
      services.getCredentialsForRequest.mockResolvedValue({ ...data, groupedProof: [data.groupedProof[0], missing] })

      const { result: hook } = await mount()

      expect(hook.current.missingCards).toHaveLength(1)
      expect(hook.current.credentialCount).toBe(2)
    })

    test('names the contact by the given name, the connection, the invitation, then "a contact"', async () => {
      contactNames = { 'connection-id': 'The library' }
      proof = proofRecord(RequestReceived, { parentThreadId: 'invitation-id' })
      services.findInvitation.mockResolvedValue({ label: 'Front desk' })
      const hook = await mount()

      const names = () => [hook.result.current.headerContactName, hook.result.current.contactName]
      expect(services.findInvitation).toHaveBeenCalledWith('invitation-id')
      expect(names()).toEqual(['The library', 'The library'])

      contactNames = {}
      await rerender(hook)
      expect(names()).toEqual(['Library Desk', 'Library Desk'])

      connection = undefined
      await rerender(hook)
      expect(names()).toEqual(['Front desk', ''])
    })

    test('says "a contact" when nothing names one, and asks for no invitation without its id', async () => {
      connection = undefined

      const { result: hook } = await mount()

      expect(hook.current.headerContactName).toBe('ContactDetails.AContact')
      expect(services.findInvitation).not.toHaveBeenCalled()
    })

    test('logs a failed invitation lookup by class name only', async () => {
      proof = proofRecord(RequestReceived, { parentThreadId: 'invitation-id' })
      services.findInvitation.mockRejectedValue(new TypeError(marker))

      await mount()

      expect(logger.warn.mock.calls).toEqual([
        ['[ProofRequest] Failed to look up the invitation', { errorName: 'TypeError' }],
      ])
    })

    test.each([
      ['aries.vc.verify', true],
      ['aries.vc.verify.once', false],
      [undefined, false],
    ])('the connection alert for goal code %s shows: %s', async (code, shown) => {
      goalCode = code

      const { result: hook } = await mount()

      expect(hook.current.showsConnectionAlert).toBe(shown)
    })

    test('no connection alert while loading', async () => {
      services.getCredentialsForRequest.mockReturnValue(deferred().promise)

      const { result: hook } = await mount()

      expect(hook.current.showsConnectionAlert).toBe(false)
    })

    test('lists every reason Share is blocked, with the state in it', async () => {
      const data = requestData()
      data.retrievedCredentials!.attributes.colour = []
      data.retrievedCredentials!.predicates.shelf[0].credentialInfo.attributes = { shelf: '1' }
      services.getCredentialsForRequest.mockResolvedValue(data)
      const hook = await mount()
      await moveTo(hook, Done)

      expect(hook.result.current.isShareBlocked).toBe(true)
      expect(hook.result.current.shareBlockedMessage).toBe(
        'ProofRequest.YouCantRespondReasons\n' +
          '\n \u2022 ProofRequest.CredentialIsMissing' +
          '\n \u2022 ProofRequest.ProofRequestPredicateError' +
          '\n \u2022 ProofRequest.ProofRequestStateError {"state":"done"}' +
          '\n\nProofRequest.PleaseAddress'
      )

      act(() => hook.result.current.handleShowShareBlockedDetails())
      expect(hook.result.current.isShareBlockedDetailsVisible).toBe(true)
      act(() => hook.result.current.handleHideShareBlockedDetails())
      expect(hook.result.current.isShareBlockedDetailsVisible).toBe(false)
    })

    test('gives the revocation reason for a credential revoked before the time asked about', async () => {
      const data = requestData()
      data.groupedProof[0].attributes![0].nonRevoked = { to: 4102444800 }
      wallet = { records: [walletCredential('paint-new', { revocationDate: '2025-03-01T00:00:00Z' })] }
      services.getCredentialsForRequest.mockImplementation(async (_, fullCredentials) => ({
        ...data,
        fullCredentials,
      }))

      const { result: hook } = await mount()

      expect(hook.current.isShareBlocked).toBe(true)
      expect(hook.current.shareBlockedMessage).toContain('ProofRequest.CredentialForProofIsRevoked')
    })

    test('turns the sensitive warning on from the resolver it was given', async () => {
      const data = requestData()
      services.getCredentialsForRequest.mockResolvedValue(data)
      services.resolveOcaBundle.mockResolvedValue({ bundle: { flaggedAttributes: ['colour'] } })

      const { result: hook } = await mount()

      expect(hook.current.hasSensitiveAttributes).toBe(true)
    })

    test('without the actions, no card offers a change and there is no raw data handler', async () => {
      callbacks.onChooseCredential = undefined
      callbacks.onViewJson = undefined

      const { result: hook } = await mount()

      expect(hook.current.heldCards.map((card) => card.handleChooseCredential)).toEqual([undefined, undefined])
      expect(hook.current.handleViewJson).toBeUndefined()
    })

    test('hands over the record and the chosen matches as text', async () => {
      const hook = await mount()

      await run(hook, (model) => model.handleViewJson?.())

      const matches = requestData().retrievedCredentials!
      const chosen = { ...matches, attributes: { colour: [matches.attributes.colour[0]] } }
      expect(callbacks.onViewJson?.mock.calls).toEqual([
        [`"proof":${JSON.stringify(proof, null, 2)}\n"retrievedCredentials":${JSON.stringify(chosen, null, 2)}`],
      ])
    })

    test('does not start another lookup for a new services object', async () => {
      const hook = await mount()
      await rerender(hook)

      expect(services.getCredentialsForRequest).toHaveBeenCalledTimes(1)
    })
  })

  describe('share', () => {
    test.each([
      ['there is no record', () => (proof = undefined), 0],
      ['there is no network', () => callbacks.checkNetwork.mockReturnValue(false), 1],
    ])('does nothing when %s, and an open question stays open', async (_, arrange, networkChecks) => {
      const reply = deferred<ChooseCredentialReply>()
      callbacks.onChooseCredential?.mockReturnValue(reply.promise)
      const hook = await mount()
      await run(hook, ask)

      arrange()
      await rerender(hook)
      callbacks.onFailed.mockClear()
      await run(hook, press.share)

      expect(callbacks.checkNetwork).toHaveBeenCalledTimes(networkChecks)
      expect(hook.result.current.isSendingViewVisible).toBe(false)
      expect(services.getRequestFormatData).not.toHaveBeenCalled()
      expect(services.acceptRequest).not.toHaveBeenCalled()
      expect(callbacks.onShared).not.toHaveBeenCalled()
      expect(callbacks.onFailed).not.toHaveBeenCalled()

      proof = proofRecord()
      await rerender(hook)
      reply.resolve({ status: 'chosen', credentialId: 'paint-old' })
      await settle()
      expect(heldIds(hook)).toEqual(['paint-old', 'library'])
    })

    test('shows the sending view at the press and reports only once the request is accepted', async () => {
      const held = deferred()
      services.acceptRequest.mockReturnValue(held.promise)
      const hook = await mount()

      const pending = await start(hook, press.share)

      expect(hook.result.current.isSendingViewVisible).toBe(true)
      expect(callbacks.onShared).not.toHaveBeenCalled()
      expect(services.getRequestFormatData).toHaveBeenCalledWith('proof-id')

      held.resolve()
      await pending.settled()

      expect(callbacks.onShared.mock.calls).toEqual([[{ ...result, format: 'anoncreds' }]])
      expect(hook.result.current.isSendingViewVisible).toBe(true)
    })

    test.each([
      ['anoncreds', { anoncreds: {} }],
      ['indy', { indy: {} }],
    ])('sends one match for each referent under %s', async (format, request) => {
      services.getRequestFormatData.mockResolvedValue({ request })
      const hook = await mount()

      await run(hook, press.share)

      expect(services.acceptRequest.mock.calls).toEqual([['proof-id', { [format]: anoncredsShare().anoncreds }]])
      expect(callbacks.onShared.mock.calls).toEqual([[{ ...result, format }]])
    })

    test('sends the chosen credential', async () => {
      const hook = await mount()
      await run(hook, ask)

      await run(hook, press.share)

      expect(services.acceptRequest.mock.calls).toEqual([['proof-id', anoncredsShare('paint-old')]])
    })

    test('sends one record for each descriptor of a presentation exchange request', async () => {
      services.getRequestFormatData.mockResolvedValue({ request: { presentationExchange: {} } })
      services.getCredentialsForRequest.mockResolvedValue(w3cData())
      const hook = await mount()

      await run(hook, press.share)

      expect(services.acceptRequest.mock.calls).toEqual([
        [
          'proof-id',
          {
            presentationExchange: {
              credentials: {
                colour: [{ claimFormat: 'jwt_vc', credentialRecord: { id: 'paint-new' } }],
                shelf: [{ claimFormat: 'jwt_vc', credentialRecord: { id: 'library' } }],
              },
            },
          },
        ],
      ])
      expect(callbacks.onShared.mock.calls).toEqual([[{ ...result, format: 'presentationExchange' }]])
    })

    test('after a choice, sends the chosen record for its descriptor in a presentation exchange request', async () => {
      services.getRequestFormatData.mockResolvedValue({ request: { presentationExchange: {} } })
      // The records are listed as in the case above, so only the choice changes what is sent.
      services.getCredentialsForRequest.mockResolvedValue(w3cData())
      const hook = await mount()
      await run(hook, ask)

      await run(hook, press.share)

      expect(services.acceptRequest.mock.calls).toEqual([
        [
          'proof-id',
          {
            presentationExchange: {
              credentials: {
                colour: [{ claimFormat: 'jwt_vc', credentialRecord: { id: 'paint-old' } }],
                shelf: [{ claimFormat: 'jwt_vc', credentialRecord: { id: 'library' } }],
              },
            },
          },
        ],
      ])
    })

    test('an older lookup that finishes last does not undo a choice', async () => {
      const hook = await mount()
      const older = deferred<CredentialDataForProof>()
      services.getCredentialsForRequest.mockReturnValueOnce(older.promise)
      wallet = { records: [] }
      await rerender(hook)
      wallet = { records: [] }
      await rerender(hook)
      await run(hook, ask)
      await act(async () => older.resolve(requestData()))
      await settle()

      await run(hook, press.share)

      expect(services.acceptRequest.mock.calls).toEqual([['proof-id', anoncredsShare('paint-old')]])
    })

    const preferOldPaint = (data: CredentialDataForProof) => ({
      ...data,
      groupedProof: data.groupedProof.map((item) =>
        item.credId.startsWith('paint') ? { ...item, altCredentials: ['paint-old', 'paint-new'] } : item
      ),
    })
    const newerRecord = (id: string) => ({ record: { id, revision: 2 } as any })

    test.each([
      {
        name: 'anoncreds',
        request: { anoncreds: {} },
        shownAtPress: requestData(),
        shownLater: preferOldPaint(requestData()),
        sent: anoncredsShare('paint-new'),
      },
      {
        name: 'presentation exchange',
        request: { presentationExchange: {} },
        shownAtPress: w3cData(),
        shownLater: {
          ...preferOldPaint(w3cData()),
          descriptorMetadata: {
            colour: [newerRecord('paint-old'), newerRecord('paint-new')],
            shelf: [newerRecord('library')],
          },
        },
        sent: {
          presentationExchange: {
            credentials: {
              colour: [{ claimFormat: 'jwt_vc', credentialRecord: { id: 'paint-new' } }],
              shelf: [{ claimFormat: 'jwt_vc', credentialRecord: { id: 'library' } }],
            },
          },
        },
      },
    ])(
      'sends what was shown at the press when the cards change before the $name format data arrives',
      async ({ request, shownAtPress, shownLater, sent }) => {
        services.getCredentialsForRequest.mockResolvedValue(shownAtPress)
        const held = deferred<unknown>()
        services.getRequestFormatData.mockReturnValue(held.promise)
        const hook = await mount()
        const pending = await start(hook, press.share)

        services.getCredentialsForRequest.mockResolvedValue(shownLater)
        await showAnotherRequest(hook)
        expect(heldIds(hook)).toEqual(['paint-old', 'library'])
        held.resolve({ request })
        await pending.settled()

        expect(services.acceptRequest.mock.calls).toEqual([['proof-id', sent]])
      }
    )

    test('after a failed refresh, sends the earlier selection', async () => {
      const hook = await mount()
      await run(hook, ask)
      services.getCredentialsForRequest.mockRejectedValue(new Error(marker))
      await moveTo(hook, RequestReceived)

      await run(hook, press.share)

      expect(services.acceptRequest.mock.calls).toEqual([['proof-id', anoncredsShare('paint-old')]])
    })

    const expectShareFailed = (hook: Hook, message: string) => {
      expect(failure()).toMatchObject({
        operation: 'share',
        error: { code: 1027, title: 'Error.Title1027', description: 'Error.Message1027', message },
      })
      expect(hook.result.current.isSendingViewVisible).toBe(false)
      expect(callbacks.onShared).not.toHaveBeenCalled()
    }

    test('fails before reading the format data when nothing was retrieved', async () => {
      services.getCredentialsForRequest.mockResolvedValue(undefined)
      const hook = await mount()
      expect(hook.result.current.hasMatches).toBe(false)

      await run(hook, press.share)

      expectShareFailed(hook, 'ProofRequest.RequestedCredentialsCouldNotBeFound')
      expect(services.getRequestFormatData).not.toHaveBeenCalled()
    })

    test.each([
      ['there is no descriptor data', requestData(), 'ProofRequest.PresentationMetadataNotFound'],
      [
        'a descriptor has no shown record',
        w3cData(['paint-new', 'elsewhere']),
        'ProofRequest.CredentialMetadataNotFound',
      ],
    ])('fails a presentation exchange share when %s', async (_, data, message) => {
      services.getRequestFormatData.mockResolvedValue({ request: { presentationExchange: {} } })
      services.getCredentialsForRequest.mockResolvedValue(data)
      const hook = await mount()

      await run(hook, press.share)

      expectShareFailed(hook, message)
      expect(services.acceptRequest).not.toHaveBeenCalled()
    })

    test.each(['getRequestFormatData', 'acceptRequest'] as const)(
      'reports a rejected %s once, and a retry works',
      async (service) => {
        services[service].mockRejectedValueOnce(new Error('no route'))
        const hook = await mount()

        await run(hook, press.share)
        expectShareFailed(hook, 'no route')

        await run(hook, press.share)
        expect(callbacks.onShared).toHaveBeenCalledTimes(1)
        expect(callbacks.onFailed).toHaveBeenCalledTimes(1)
      }
    )

    test('deletes nothing after a failure, and once after the retry that works', async () => {
      goalCode = 'aries.vc.verify.once'
      services.acceptRequest.mockRejectedValueOnce(new Error('no route'))
      const hook = await mount()

      await run(hook, press.share)
      expect(services.deleteConnection).not.toHaveBeenCalled()

      await run(hook, press.share)
      expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
    })

    test('passes a thrown BifoldError on, and gives a thrown string its text', async () => {
      const error = new BifoldError('title', 'description', 'message', 2000)
      services.acceptRequest.mockRejectedValueOnce(error)
      const hook = await mount()

      await run(hook, press.share)
      expect(failure().error).toBe(error)

      callbacks.onFailed.mockClear()
      services.acceptRequest.mockRejectedValueOnce('no route')
      await run(hook, press.share)
      expect(failure().error).toMatchObject({ code: 1027, message: 'no route' })
    })
  })

  describe('Share does nothing while the proof request is loading', () => {
    const expectNothingDone = (hook: Hook) => {
      expect(callbacks.checkNetwork).not.toHaveBeenCalled()
      expectCallsFor('share', [])
      expect(hook.result.current.isSendingViewVisible).toBe(false)
      expect(callbacks.onShared).not.toHaveBeenCalled()
      expect(callbacks.onFailed).not.toHaveBeenCalled()
    }

    const expectShares = async (hook: Hook) => {
      await run(hook, press.share)

      expectCallsFor('share', ['getRequestFormatData', 'acceptRequest'])
      expect(callbacks.onShared.mock.calls).toEqual([[reportOf.share]])
    }

    test('while the credentials are being read', async () => {
      const lookup = deferred<CredentialDataForProof>()
      services.getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()
      expect(hook.result.current.isLoadingViewVisible).toBe(true)

      await run(hook, press.share)
      expectNothingDone(hook)

      await act(async () => lookup.resolve(requestData()))
      await settle()
      await expectShares(hook)
    })

    test('while the credentials are being read again', async () => {
      const hook = await mount()
      const { handleShare } = hook.result.current
      const lookup = deferred<CredentialDataForProof>()
      services.getCredentialsForRequest.mockReturnValue(lookup.promise)
      wallet = { records: [walletCredential('paint-old')] }
      await rerender(hook)
      expect(services.getCredentialsForRequest).toHaveBeenCalledTimes(2)

      await run(hook, () => handleShare())
      expectNothingDone(hook)

      const { groupedProof, retrievedCredentials } = requestData()
      const { attributes, predicates } = retrievedCredentials!
      await act(async () =>
        lookup.resolve(
          requestData({
            groupedProof: groupedProof.filter(({ credId }) => credId !== 'paint-new'),
            retrievedCredentials: { attributes: { colour: attributes.colour.slice(1) }, predicates },
          })
        )
      )
      await settle()
      await expectShares(hook)
      expect(services.acceptRequest.mock.calls).toEqual([['proof-id', anoncredsShare('paint-old')]])
    })

    test('while a workflow is in progress', async () => {
      workflowInProgress = true
      const hook = await mount()
      expect(hook.result.current).toMatchObject({ isLoading: false, isLoadingViewVisible: true })

      await run(hook, press.share)
      expectNothingDone(hook)

      workflowInProgress = false
      await rerender(hook)
      await expectShares(hook)
    })

    test('with a handler from an earlier render', async () => {
      const hook = await mount()
      const { handleShare } = hook.result.current
      workflowInProgress = true
      await rerender(hook)

      await run(hook, () => handleShare())

      expectNothingDone(hook)
    })

    test('during the update that draws it', async () => {
      const earlier: Partial<Pick<ProofRequestViewModel, 'handleShare'>> = {}
      // Rendered after the hook, so this runs in the same commit, after the hook's own layout effects.
      const Presser = (): null => {
        useLayoutEffect(() => {
          if (workflowInProgress) {
            earlier.handleShare?.()
          }
        })
        return null
      }
      const hook = renderHook(useHook, {
        wrapper: ({ children }) => createElement(Fragment, null, children, createElement(Presser)),
      })
      await settle()
      earlier.handleShare = hook.result.current.handleShare

      workflowInProgress = true
      await rerender(hook)

      expectNothingDone(hook)
    })
  })

  test('Share follows what is drawn, not a render that was never committed', async () => {
    const never = new Promise<never>(() => {})
    const Suspends = (): null => use(never)
    let startWorkflow!: () => void
    let hasRenderedLoading = false
    const Screen = () => {
      const [isWorking, setWorking] = useState(false)
      startWorkflow = () => startTransition(() => setWorking(true))
      workflowInProgress = isWorking
      const { isLoadingViewVisible, handleShare } = useHook()
      hasRenderedLoading ||= isLoadingViewVisible

      return createElement(
        Fragment,
        null,
        !isLoadingViewVisible && createElement(Button, { testID: 'share', title: 'share', onPress: handleShare }),
        // React keeps the screen before a transition that suspends.
        isWorking && createElement(Suspends)
      )
    }
    const tree = render(createElement(Suspense, { fallback: null }, createElement(Screen)))
    await settle()
    hasRenderedLoading = false

    await act(async () => startWorkflow())
    expect(hasRenderedLoading).toBe(true)
    await act(async () => fireEvent.press(tree.getByTestId('share')))
    await settle()

    expectCallsFor('share', ['getRequestFormatData', 'acceptRequest'])
  })

  describe('decline', () => {
    test('opens and closes the confirmation', async () => {
      const hook = await mount()

      act(() => hook.result.current.handleToggleDeclineConfirmation())
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      act(() => hook.result.current.handleToggleDeclineConfirmation())
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('looks for the connection only once the decline has resolved', async () => {
      const decline = deferred()
      services.declineRequest.mockReturnValue(decline.promise)
      const hook = await mount()

      const pending = await start(hook, press.decline)
      await settle()
      expect(services.declineRequest.mock.calls).toEqual([['proof-id']])
      for (const later of [services.findConnection, services.sendProblemReport, callbacks.onDeclined]) {
        expect(later).not.toHaveBeenCalled()
      }

      decline.resolve()
      await pending.settled()

      expect(services.findConnection.mock.calls).toEqual([['connection-id']])
      expect(callbacks.onDeclined.mock.calls).toEqual([[result]])
    })

    test('reports the decline and settles while the lookup runs, then sends the report, then removes a one-time connection', async () => {
      goalCode = 'aries.vc.verify.once'
      const lookup = deferred<unknown>()
      const report = deferred()
      services.findConnection.mockReturnValue(lookup.promise)
      services.sendProblemReport.mockReturnValue(report.promise)
      const hook = await mount()

      const pending = await start(hook, press.decline)
      await settle()
      expect(pending.hasSettled()).toBe(true)
      expect(callbacks.onDeclined.mock.calls).toEqual([[result]])
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(services.deleteConnection).not.toHaveBeenCalled()

      lookup.resolve(connection)
      await settle()
      expect(services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
      expect(services.deleteConnection).not.toHaveBeenCalled()

      report.resolve()
      await settle()
      expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
      const order = [
        services.declineRequest,
        services.findConnection,
        callbacks.onDeclined,
        services.sendProblemReport,
        services.deleteConnection,
      ].map((fn) => fn.mock.invocationCallOrder[0])
      expect(order).toEqual([...order].sort((a, b) => a - b))
    })

    test('an onDeclined that throws stops neither the report nor the removal of a one-time connection', async () => {
      goalCode = 'aries.vc.verify.once'
      callbacks.onDeclined.mockImplementation(() => {
        throw new Error('the app threw')
      })
      const hook = await mount()

      await act(async () => {
        await press.decline(hook.result.current).catch(() => {})
      })
      await settle()

      expect(services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
      expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
    })

    test.each([
      ['another connection record', connectionRecord('looked-up'), 1],
      ['nothing', undefined, 0],
    ])('removes the connection the request names when the lookup answers with %s', async (_, found, reports) => {
      goalCode = 'aries.vc.verify.once'
      services.findConnection.mockResolvedValue(found)
      const hook = await mount()

      await run(hook, press.decline)

      expect(services.sendProblemReport).toHaveBeenCalledTimes(reports)
      expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
    })

    test('finishes with the services it was pressed with after the feature is removed', async () => {
      goalCode = 'aries.vc.verify.once'
      const lookup = deferred<unknown>()
      services.findConnection.mockReturnValue(lookup.promise)
      const pressedWith = { ...services }
      const hook = await mount()
      await start(hook, press.decline)
      await settle()
      const reportedBeforeRemoval = callbacks.onDeclined.mock.calls.length

      services = { ...services, sendProblemReport: jest.fn(async () => {}), deleteConnection: jest.fn(async () => {}) }
      await rerender(hook)
      hook.unmount()
      lookup.resolve(connection)
      await settle()

      expect(reportedBeforeRemoval).toBe(1)
      expect(pressedWith.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
      expect(pressedWith.deleteConnection.mock.calls).toEqual([['connection-id']])
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(services.deleteConnection).not.toHaveBeenCalled()
    })

    test.each([
      ['findConnection', 'rejects'],
      ['findConnection', 'throws at once'],
      ['sendProblemReport', 'rejects'],
      ['sendProblemReport', 'throws at once'],
    ] as const)(
      'when %s %s, the decline still counts and the one-time connection is still removed',
      async (call, how) => {
        goalCode = 'aries.vc.verify.once'
        if (how === 'rejects') {
          services[call].mockRejectedValue(new TypeError(marker))
        } else {
          services[call].mockImplementation(() => {
            throw new TypeError(marker)
          })
        }
        const hook = await mount()

        await run(hook, press.decline)

        expect(callbacks.onDeclined.mock.calls).toEqual([[result]])
        expect(callbacks.onFailed).not.toHaveBeenCalled()
        expect(services.sendProblemReport).toHaveBeenCalledTimes(call === 'sendProblemReport' ? 1 : 0)
        expect(logger.warn.mock.calls).toEqual([[verifierNotTold, { errorName: 'TypeError' }]])
        expect(loggedText()).not.toContain(marker)
        expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
      }
    )

    test('sends no problem report for a request without a connection', async () => {
      proof = proofRecord(RequestReceived, { connectionId: undefined })
      const hook = await mount()

      await run(hook, press.decline)

      expect(services.findConnection.mock.calls).toEqual([['']])
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(callbacks.onDeclined.mock.calls).toEqual([[{ proofId: 'proof-id' }]])
    })

    test('leaves a closed confirmation closed after declining', async () => {
      const hook = await mount()

      await run(hook, press.decline)

      expect(callbacks.onDeclined.mock.calls).toEqual([[result]])
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('leaves the confirmation closed after declining when it was closed during the decline', async () => {
      const held = deferred()
      services.declineRequest.mockReturnValue(held.promise)
      const hook = await mount()
      act(() => hook.result.current.handleToggleDeclineConfirmation())
      const pending = await start(hook, press.decline)

      act(() => hook.result.current.handleToggleDeclineConfirmation())
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      held.resolve()
      await pending.settled()

      expect(callbacks.onDeclined.mock.calls).toEqual([[result]])
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('a press on the open confirmation that is handled after a failed decline closed it opens nothing', async () => {
      services.declineRequest.mockRejectedValueOnce(new Error('no route'))
      const hook = await mount()
      act(() => hook.result.current.handleToggleDeclineConfirmation())
      const pressedWhileOpen = hook.result.current.handleToggleDeclineConfirmation
      await run(hook, press.decline)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

      act(() => pressedWhileOpen())

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('closes an open confirmation after declining', async () => {
      const hook = await mount()
      act(() => hook.result.current.handleToggleDeclineConfirmation())

      await run(hook, press.decline)

      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test.each([
      ['open', true],
      ['closed', false],
    ])('a rejected decline changes nothing, and a confirmation that was %s is closed', async (_, isOpen) => {
      goalCode = 'aries.vc.verify.once'
      services.declineRequest.mockRejectedValue(new Error('no route'))
      const hook = await mount()
      if (isOpen) {
        act(() => hook.result.current.handleToggleDeclineConfirmation())
      }

      await run(hook, press.decline)

      expect(failure()).toMatchObject({
        operation: 'decline',
        error: { code: 1028, title: 'Error.Title1028', description: 'Error.Message1028', message: 'no route' },
      })
      for (const name of ['findConnection', 'sendProblemReport', 'deleteConnection'] as const) {
        expect(services[name]).not.toHaveBeenCalled()
      }
      expect(callbacks.onDeclined).not.toHaveBeenCalled()
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })

    test('after a failed decline, asking and confirming again declines the request', async () => {
      services.declineRequest.mockRejectedValueOnce(new Error('no route'))
      const hook = await mount()
      act(() => hook.result.current.handleToggleDeclineConfirmation())
      await run(hook, press.decline)
      expect(callbacks.onFailed).toHaveBeenCalledTimes(1)

      act(() => hook.result.current.handleToggleDeclineConfirmation())
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
      await run(hook, press.decline)

      expect(services.declineRequest.mock.calls).toEqual([['proof-id'], ['proof-id']])
      expect(services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
      expect(callbacks.onDeclined.mock.calls).toEqual([[result]])
      expect(callbacks.onFailed).toHaveBeenCalledTimes(1)
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
    })
  })

  describe('cancel', () => {
    test('opens the view first, reports the problem even without a connection, then declines', async () => {
      proof = proofRecord(RequestReceived, { connectionId: undefined })
      const held = deferred()
      services.sendProblemReport.mockReturnValue(held.promise)
      const hook = await mount()

      const pending = await start(hook, press.cancel)
      expect(hook.result.current.isCancelledViewVisible).toBe(true)
      expect(services.declineRequest).not.toHaveBeenCalled()

      held.resolve()
      await pending.settled()

      expect(services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
      expect(services.declineRequest.mock.calls).toEqual([['proof-id']])
      expect(services.findConnection).not.toHaveBeenCalled()
      expect(callbacks.onCancelled.mock.calls).toEqual([[{ proofId: 'proof-id' }]])
    })

    test.each(['rejects', 'throws at once'])('declines when the report %s, and logs it by class name', async (how) => {
      goalCode = 'aries.vc.verify.once'
      if (how === 'rejects') {
        services.sendProblemReport.mockRejectedValue(new TypeError(marker))
      } else {
        services.sendProblemReport.mockImplementation(() => {
          throw new TypeError(marker)
        })
      }
      const hook = await mount()

      await run(hook, press.cancel)

      expect(services.declineRequest.mock.calls).toEqual([['proof-id']])
      expect(callbacks.onCancelled.mock.calls).toEqual([[result]])
      expect(callbacks.onFailed).not.toHaveBeenCalled()
      expect(logger.warn.mock.calls).toEqual([[verifierNotTold, { errorName: 'TypeError' }]])
      expect(loggedText()).not.toContain(marker)
      expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
      expect(hook.result.current.isCancelledViewVisible).toBe(true)
    })

    test('a rejected decline closes the view, reports 1028 and removes nothing', async () => {
      goalCode = 'aries.vc.verify.once'
      const decline = deferred()
      services.declineRequest.mockReturnValue(decline.promise)
      const hook = await mount()
      const pending = await start(hook, press.cancel)
      expect(hook.result.current.isCancelledViewVisible).toBe(true)

      decline.reject(new Error('no route'))
      await pending.settled()

      expect(failure()).toMatchObject({ operation: 'cancel', error: { code: 1028, message: 'no route' } })
      expect(hook.result.current.isCancelledViewVisible).toBe(false)
      expect(services.sendProblemReport).toHaveBeenCalledTimes(1)
      expect(services.deleteConnection).not.toHaveBeenCalled()
      expect(callbacks.onCancelled).not.toHaveBeenCalled()
    })

    test('a second cancel after a failed one opens the view again and declines the request', async () => {
      services.declineRequest.mockRejectedValueOnce(new Error('no route'))
      const hook = await mount()
      await run(hook, press.cancel)
      expect(callbacks.onFailed).toHaveBeenCalledTimes(1)

      await run(hook, press.cancel)

      expect(hook.result.current.isCancelledViewVisible).toBe(true)
      expect(services.sendProblemReport.mock.calls).toEqual(Array(2).fill(['proof-id', 'ProofRequest.Declined']))
      expect(services.declineRequest.mock.calls).toEqual([['proof-id'], ['proof-id']])
      expect(services.sendProblemReport.mock.invocationCallOrder[1]).toBeLessThan(
        services.declineRequest.mock.invocationCallOrder[1]
      )
      expect(callbacks.onCancelled.mock.calls).toEqual([[result]])
      expect(callbacks.onFailed).toHaveBeenCalledTimes(1)
    })
  })

  describe.each(['decline', 'cancel'] as const)('%s', (operation) => {
    test('passes a thrown BifoldError on with its own code, and closes what it had open', async () => {
      const thrown = new BifoldError('title', 'description', 'message', 2000)
      services.declineRequest.mockRejectedValue(thrown)
      const hook = await mount()
      if (operation === 'decline') {
        act(() => hook.result.current.handleToggleDeclineConfirmation())
      }

      await run(hook, press[operation])

      expect(failure().operation).toBe(operation)
      // The same object: `toEqual` compares two errors by message alone.
      expect(failure().error).toBe(thrown)
      expect(hook.result.current).toMatchObject({ isDeclineConfirmationVisible: false, isCancelledViewVisible: false })
    })

    test('closes what it had open before it reports the failure, so an onFailed that throws leaves nothing open', async () => {
      services.declineRequest.mockRejectedValue(new Error('no route'))
      callbacks.onFailed.mockImplementationOnce(() => {
        throw new Error('the app threw')
      })
      const hook = await mount()
      if (operation === 'decline') {
        act(() => hook.result.current.handleToggleDeclineConfirmation())
      }

      await act(async () => {
        await press[operation](hook.result.current).catch(() => {})
      })

      expect(callbacks.onFailed).toHaveBeenCalledTimes(1)
      expect(hook.result.current).toMatchObject({ isDeclineConfirmationVisible: false, isCancelledViewVisible: false })
    })
  })

  describe.each(['share', 'decline', 'cancel'] as const)('%s', (operation) => {
    const outcome = () =>
      ({ share: callbacks.onShared, decline: callbacks.onDeclined, cancel: callbacks.onCancelled })[operation]
    const lastCall = () =>
      ({ share: services.acceptRequest, decline: services.declineRequest, cancel: services.declineRequest })[operation]

    test.each(['aries.vc.verify.once', 'library.verify.once'])(
      'deletes a connection with goal code %s, once and by its id, after the exchange has ended',
      async (code) => {
        goalCode = code
        const held = deferred()
        lastCall().mockReturnValue(held.promise)
        const hook = await mount()

        const pending = await start(hook, press[operation])
        expect(services.deleteConnection).not.toHaveBeenCalled()
        held.resolve()
        await pending.settled()
        await settle()

        expect(services.deleteConnection.mock.calls).toEqual([['connection-id']])
      }
    )

    test.each(['aries.vc.verify', undefined])('keeps a connection with goal code %s', async (code) => {
      goalCode = code
      const hook = await mount()

      await run(hook, press[operation])

      expect(outcome()).toHaveBeenCalledTimes(1)
      expect(services.deleteConnection).not.toHaveBeenCalled()
    })

    const calls = callsOf[operation]

    // Holds one call of the press, and puts another request on the screen while it waits.
    const pressAndReplaceDuring = async (call: Call) => {
      const held = deferred<unknown>()
      services[call].mockReturnValue(held.promise)
      const hook = await mount()
      const pending = await start(hook, press[operation])

      return { held, pending, pressedWith: await showAnotherRequest(hook) }
    }

    const expectNothingFromTheNewCallbacks = () => {
      for (const later of [callbacks.onShared, callbacks.onDeclined, callbacks.onCancelled, callbacks.onFailed]) {
        expect(later).not.toHaveBeenCalled()
      }
    }

    test.each(calls)('keeps what it was pressed with when another request takes its place during %s', async (call) => {
      const { held, pending, pressedWith } = await pressAndReplaceDuring(call)

      held.resolve(answers[call])
      await pending.settled()
      await settle()

      expectCallsFor(operation, calls)
      const report = { share: 'onShared', decline: 'onDeclined', cancel: 'onCancelled' } as const
      expect(pressedWith[report[operation]].mock.calls).toEqual([[reportOf[operation]]])
      expect(pressedWith.onFailed).not.toHaveBeenCalled()
      expectNothingFromTheNewCallbacks()
    })

    test.each(endingCallsOf[operation])('reports a rejected %s to the callback it was pressed with', async (call) => {
      const { held, pending, pressedWith } = await pressAndReplaceDuring(call)

      held.reject(new Error('no route'))
      await pending.settled()

      expectCallsFor(operation, calls.slice(0, calls.indexOf(call) + 1))
      expect(pressedWith.onFailed.mock.calls).toEqual([[{ operation, error: expect.any(BifoldError) }]])
      expectNothingFromTheNewCallbacks()
    })

    test('deletes nothing for a request without a connection', async () => {
      goalCode = 'aries.vc.verify.once'
      proof = proofRecord(RequestReceived, { connectionId: undefined })
      const hook = await mount()

      await run(hook, press[operation])

      expect(services.deleteConnection).not.toHaveBeenCalled()
    })

    test('does not wait for the deletion, and logs its failure by class name', async () => {
      goalCode = 'aries.vc.verify.once'
      const held = deferred()
      services.deleteConnection.mockReturnValue(held.promise)
      const hook = await mount()

      await run(hook, press[operation])
      expect(outcome()).toHaveBeenCalledTimes(1)

      held.reject(new TypeError(marker))
      await settle()

      expect(logger.warn.mock.calls).toEqual([
        ['[ProofRequest] Failed to delete the one-time connection', { errorName: 'TypeError' }],
      ])
      expect(callbacks.onFailed).not.toHaveBeenCalled()
    })

    test('reports its outcome when the deletion throws at once', async () => {
      goalCode = 'aries.vc.verify.once'
      services.deleteConnection.mockImplementation(() => {
        throw new TypeError(marker)
      })
      const hook = await mount()

      await run(hook, press[operation])

      expect(outcome()).toHaveBeenCalledTimes(1)
      expect(logger.warn.mock.calls).toEqual([
        ['[ProofRequest] Failed to delete the one-time connection', { errorName: 'TypeError' }],
      ])
    })

    test.each(['success', 'failure'])('its promise settles only after the report of a %s', async (ending) => {
      const held = deferred()
      lastCall().mockReturnValue(held.promise)
      const report = ending === 'success' ? outcome() : callbacks.onFailed
      const hook = await mount()
      let reportsWhenSettled: number | undefined

      const pending = await start(hook, (model) =>
        press[operation](model).then(() => {
          reportsWhenSettled = report.mock.calls.length
        })
      )
      expect(reportsWhenSettled).toBeUndefined()

      if (ending === 'success') {
        held.resolve()
      } else {
        held.reject(new Error('no route'))
      }
      await pending.settled()

      expect(reportsWhenSettled).toBe(1)
    })

    test.each(['success', 'failure'])('reports a %s once after the feature is removed', async (ending) => {
      const held = deferred()
      lastCall().mockReturnValue(held.promise)
      const report = ending === 'success' ? outcome() : callbacks.onFailed
      const hook = await mount()

      const pending = await start(hook, press[operation])
      hook.unmount()
      if (ending === 'success') {
        held.resolve()
      } else {
        held.reject(new Error('no route'))
      }
      await pending.settled()
      await settle()

      expect(report).toHaveBeenCalledTimes(1)
    })

    test('calls and reports nothing without a record', async () => {
      proof = undefined
      const hook = await mount()
      callbacks.onFailed.mockClear()

      await run(hook, press[operation])

      expect(outcome()).not.toHaveBeenCalled()
      expect(callbacks.onFailed).not.toHaveBeenCalled()
      expect(services.findConnection).not.toHaveBeenCalled()
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(lastCall()).not.toHaveBeenCalled()
    })

    test('puts nothing of a thrown error in a log', async () => {
      lastCall().mockRejectedValue(new Error(marker))
      const hook = await mount()

      await run(hook, press[operation])

      expect(callbacks.onFailed).toHaveBeenCalledTimes(1)
      expect(loggedText()).not.toContain(marker)
    })
  })

  describe('Share, Decline and Cancel, one at a time', () => {
    const operations = ['share', 'decline', 'cancel'] as const
    const pairs = operations.flatMap((first) => operations.map((second) => [first, second] as const))
    const endingCall = (operation: Operation) =>
      ({ share: services.acceptRequest, decline: services.declineRequest, cancel: services.declineRequest })[operation]
    const outcome = (operation: Operation) =>
      ({ share: callbacks.onShared, decline: callbacks.onDeclined, cancel: callbacks.onCancelled })[operation]
    const calls: Call[] = [
      'getRequestFormatData',
      'acceptRequest',
      'declineRequest',
      'sendProblemReport',
      'findConnection',
    ]
    const callCounts = () => Object.fromEntries(calls.map((name) => [name, services[name].mock.calls.length]))
    const reported = () =>
      (['onShared', 'onDeclined', 'onCancelled', 'onFailed', 'onEndedElsewhere'] as const)
        .filter((name) => callbacks[name].mock.calls.length > 0)
        .map((name) => `${name} x${callbacks[name].mock.calls.length}`)
    const reportName = { share: 'onShared', decline: 'onDeclined', cancel: 'onCancelled' }

    test.each(pairs)(
      'while a %s runs, and after it has succeeded, a %s press does nothing',
      async (running, pressed) => {
        const held = deferred()
        endingCall(running).mockReturnValue(held.promise)
        const hook = await mount()
        const model = hook.result.current
        let first!: Promise<void>
        let hasSameRenderSettled = false

        // Both from one render: the second press comes before the first has rendered anything.
        await act(async () => {
          first = press[running](model)
          press[pressed](model).then(() => (hasSameRenderSettled = true))
        })
        const later = await start(hook, press[pressed])
        await settle()
        expect({ sameRender: hasSameRenderSettled, later: later.hasSettled() }).toEqual({
          sameRender: true,
          later: true,
        })
        expect(reported()).toEqual([])

        held.resolve()
        await act(async () => first)
        await run(hook, press[pressed])

        expect(callCounts()).toEqual(
          Object.fromEntries(calls.map((name) => [name, callsOf[running].includes(name) ? 1 : 0]))
        )
        expect(callbacks.checkNetwork).toHaveBeenCalledTimes(running === 'share' ? 1 : 0)
        expect(reported()).toEqual([`${reportName[running]} x1`])
        expect(outcome(running).mock.calls).toEqual([[reportOf[running]]])
        expect(hook.result.current).toMatchObject({
          isSendingViewVisible: running === 'share',
          isCancelledViewVisible: running === 'cancel',
          isDeclineConfirmationVisible: false,
        })
      }
    )

    test.each(pairs)('after a %s fails, a %s press works', async (failed, pressed) => {
      endingCall(failed).mockRejectedValueOnce(new Error('no route'))
      const hook = await mount()
      await run(hook, press[failed])
      expect(reported()).toEqual(['onFailed x1'])
      act(() => hook.result.current.handleToggleDeclineConfirmation())
      expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)

      await run(hook, press[pressed])

      expect(reported().sort()).toEqual([`${reportName[pressed]} x1`, 'onFailed x1'].sort())
      expect(outcome(pressed).mock.calls).toEqual([[reportOf[pressed]]])
    })

    test.each(operations)('after a %s whose onFailed threw, it can be pressed again', async (operation) => {
      endingCall(operation).mockRejectedValueOnce(new Error('no route'))
      callbacks.onFailed.mockImplementationOnce(() => {
        throw new Error('the app threw')
      })
      const hook = await mount()
      await act(async () => {
        await press[operation](hook.result.current).catch(() => {})
      })

      await run(hook, press[operation])

      expect(outcome(operation).mock.calls).toEqual([[reportOf[operation]]])
    })

    test('after the network check refuses a share, Share can be pressed again', async () => {
      callbacks.checkNetwork.mockReturnValueOnce(false)
      const hook = await mount()
      await run(hook, press.share)
      expect(services.acceptRequest).not.toHaveBeenCalled()

      await run(hook, press.share)

      expect(callbacks.checkNetwork).toHaveBeenCalledTimes(2)
      expect(callbacks.onShared.mock.calls).toEqual([[reportOf.share]])
    })

    test.each(operations)(
      'a %s pressed without a record holds nothing back once the record is there',
      async (operation) => {
        proof = undefined
        isListLoading = true
        const hook = await mount()
        await run(hook, press[operation])

        proof = proofRecord()
        isListLoading = false
        await rerender(hook)
        await run(hook, press[operation])

        expect(outcome(operation).mock.calls).toEqual([[reportOf[operation]]])
      }
    )

    test.each(operations)(
      'while a %s runs, and after it has succeeded, the Decline button opens nothing, and an open confirmation still closes',
      async (running) => {
        const held = deferred()
        endingCall(running).mockReturnValue(held.promise)
        const reply = deferred<ChooseCredentialReply>()
        callbacks.onChooseCredential?.mockReturnValue(reply.promise)
        const serviceCalls = () => Object.values(services).map((service) => service.mock.calls.length)
        const hook = await mount()
        const pressToggle = () => act(() => hook.result.current.handleToggleDeclineConfirmation())
        pressToggle()
        const pending = await start(hook, press[running])
        expect(hook.result.current.isDeclineConfirmationVisible).toBe(true)
        // Asked only now, as the operation's own press abandons an earlier question.
        await run(hook, ask)
        const callsBefore = serviceCalls()

        pressToggle()
        expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
        pressToggle()
        expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)

        expect(serviceCalls()).toEqual(callsBefore)
        expect(reported()).toEqual([])
        reply.resolve({ status: 'chosen', credentialId: 'paint-old' })
        await settle()
        expect(heldIds(hook)).toEqual(['paint-old', 'library'])

        held.resolve()
        await pending.settled()
        pressToggle()
        expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
      }
    )
  })

  describe('retry after the state error', () => {
    test('after a share that succeeded, it hides the error and starts no cancel', async () => {
      const hook = await mount()
      await run(hook, press.share)
      await moveTo(hook, PresentationReceived)
      expect(hook.result.current.isStateErrorVisible).toBe(true)

      await run(hook, (model) => model.handleRetryAfterStateError())

      expect(hook.result.current).toMatchObject({ isStateErrorVisible: false, isCancelledViewVisible: false })
      expect(services.sendProblemReport).not.toHaveBeenCalled()
      expect(services.declineRequest).not.toHaveBeenCalled()
      expect(callbacks.onCancelled).not.toHaveBeenCalled()
      expect(callbacks.onFailed).not.toHaveBeenCalled()
    })

    test('after a share that failed, it hides the error and cancels', async () => {
      services.acceptRequest.mockRejectedValueOnce(new Error('no route'))
      const hook = await mount()
      await run(hook, press.share)
      await moveTo(hook, PresentationReceived)
      expect(hook.result.current.isStateErrorVisible).toBe(true)

      await run(hook, (model) => model.handleRetryAfterStateError())

      expect(hook.result.current).toMatchObject({ isStateErrorVisible: false, isCancelledViewVisible: true })
      expect(services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
      expect(services.declineRequest.mock.calls).toEqual([['proof-id']])
      expect(callbacks.onCancelled.mock.calls).toEqual([[result]])
    })

    test.each(['success', 'failure'])('settles only after the report of a %s', async (ending) => {
      const held = deferred()
      services.declineRequest.mockReturnValue(held.promise)
      const report = ending === 'success' ? callbacks.onCancelled : callbacks.onFailed
      const hook = await mount()
      await moveTo(hook, PresentationReceived)
      let reportsWhenSettled: number | undefined

      const pending = await start(hook, (model) =>
        model.handleRetryAfterStateError().then(() => {
          reportsWhenSettled = report.mock.calls.length
        })
      )
      expect(reportsWhenSettled).toBeUndefined()

      if (ending === 'success') {
        held.resolve()
      } else {
        held.reject(new Error('no route'))
      }
      await pending.settled()

      expect(reportsWhenSettled).toBe(1)
    })
  })

  describe('choosing a credential', () => {
    let reply: ReturnType<typeof deferred<ChooseCredentialReply>>

    beforeEach(() => {
      reply = deferred<ChooseCredentialReply>()
      callbacks.onChooseCredential?.mockReturnValue(reply.promise)
    })

    const answer = async () => {
      reply.resolve({ status: 'chosen', credentialId: 'paint-old' })
      await settle()
    }

    test('a reply changes the card that was asked about', async () => {
      const data = requestData()
      const library = data.groupedProof[2]
      const ticket = (credId: string, altCredentials: string[]) => ({
        ...library,
        credId,
        credName: credId,
        altCredentials,
        predicates: undefined,
        credExchangeRecord: walletCredential(credId),
      })
      const { attributes, predicates } = data.retrievedCredentials!
      const withTickets = (order: string[]) => ({
        ...data,
        groupedProof: [...data.groupedProof, ticket('ticket-a', order), ticket('ticket-b', order)],
        retrievedCredentials: {
          attributes: {
            ...attributes,
            ticket: order.map((credentialId) => ({ ...attributes.colour[0], credentialId })),
          },
          predicates,
        },
      })
      services.getCredentialsForRequest.mockResolvedValue(withTickets(['ticket-a', 'ticket-b']))
      const hook = await mount()
      act(() => ask(hook.result.current))

      services.getCredentialsForRequest.mockResolvedValue(withTickets(['ticket-b', 'ticket-a']))
      await moveTo(hook, RequestReceived)
      expect(heldIds(hook)).toEqual(['paint-new', 'library', 'ticket-b'])
      await answer()

      expect(heldIds(hook)).toEqual(['paint-old', 'library', 'ticket-b'])
    })

    test('asks during the press', async () => {
      const hook = await mount()

      act(() => ask(hook.result.current))

      expect(callbacks.onChooseCredential?.mock.calls).toEqual([
        [
          {
            proofId: 'proof-id',
            selectedCredentialId: 'paint-new',
            alternativeCredentialIds: ['paint-new', 'paint-old'],
          },
        ],
      ])
      await answer()
      expect(heldIds(hook)).toEqual(['paint-old', 'library'])
    })

    // Each press's first call is left waiting, so the reply arrives while it runs.
    const overtaken: [string, (hook: Hook) => Promise<unknown>][] = [
      [
        'Share has started',
        (hook) => {
          services.getRequestFormatData.mockReturnValue(deferred().promise)
          return start(hook, press.share)
        },
      ],
      [
        'Decline has started',
        (hook) => {
          services.findConnection.mockReturnValue(deferred().promise)
          return start(hook, press.decline)
        },
      ],
      [
        'Cancel has started',
        (hook) => {
          services.sendProblemReport.mockReturnValue(deferred().promise)
          return start(hook, press.cancel)
        },
      ],
      ['the exchange has ended', (hook) => moveTo(hook, Abandoned)],
      ['the request is presentation-sent', (hook) => moveTo(hook, PresentationSent)],
      ['the request is done', (hook) => moveTo(hook, Done)],
    ]

    test.each(overtaken)('ignores a reply once %s', async (_, overtake) => {
      const hook = await mount()
      act(() => ask(hook.result.current))

      await overtake(hook)
      await answer()

      expect(heldIds(hook)).toEqual(['paint-new', 'library'])
      expect(logger.warn).not.toHaveBeenCalled()
    })

    test.each([
      ['paint-old', Done],
      ['library', Done],
      ['paint-old', Declined],
      ['paint-old', Abandoned],
    ])('ignores a reply of %s to a question asked after the request is %s', async (credentialId, state) => {
      const hook = await mount()
      await moveTo(hook, state)
      act(() => ask(hook.result.current))
      expect(callbacks.onChooseCredential).toHaveBeenCalledTimes(1)

      reply.resolve({ status: 'chosen', credentialId })
      await settle()

      expect(heldIds(hook)).toEqual(['paint-new', 'library'])
      expect(logger.warn).not.toHaveBeenCalled()
    })

    test('keeps a reply that comes while the record is missing, and shows it when the record is back', async () => {
      const hook = await mount()
      act(() => ask(hook.result.current))
      proof = undefined
      await rerender(hook)

      await answer()
      proof = proofRecord()
      await rerender(hook)

      expect(heldIds(hook)).toEqual(['paint-old', 'library'])
    })

    test('ignores a reply to a question that the end of the exchange closed', async () => {
      const hook = await mount()
      act(() => ask(hook.result.current))
      await moveTo(hook, Abandoned)
      await moveTo(hook, RequestReceived)

      await answer()

      expect(heldIds(hook)).toEqual(['paint-new', 'library'])
    })

    test('ignores a rejection of a question that the end of the exchange closed', async () => {
      const hook = await mount()
      act(() => ask(hook.result.current))
      await moveTo(hook, Abandoned)

      reply.reject(new Error(marker))
      await settle()

      expect(logger.warn).not.toHaveBeenCalled()
    })

    test('ignores the reply to an older question', async () => {
      const hook = await mount()
      act(() => ask(hook.result.current))
      const newer = deferred<ChooseCredentialReply>()
      callbacks.onChooseCredential?.mockReturnValue(newer.promise)
      act(() => ask(hook.result.current))

      await answer()
      expect(heldIds(hook)).toEqual(['paint-new', 'library'])

      newer.resolve({ status: 'chosen', credentialId: 'paint-old' })
      await settle()
      expect(heldIds(hook)).toEqual(['paint-old', 'library'])
    })

    test('ignores a rejection that comes after the feature is removed', async () => {
      const hook = await mount()
      act(() => ask(hook.result.current))

      hook.unmount()
      reply.reject(new Error(marker))
      await settle()

      expect(logger.warn).not.toHaveBeenCalled()
    })
  })

  // Every render is kept, because a control offered too early is gone once the effects have run.
  describe('what can be pressed, render by render', () => {
    const offered = ({ isLoading, isShareBlocked }: ProofRequestViewModel) => {
      if (isLoading) {
        return 'loading'
      }
      return isShareBlocked ? 'summary Cancel' : 'Share and Decline'
    }

    const mountRecording = async () => {
      const renders: ProofRequestViewModel[] = []
      const hook = renderHook(() => {
        const model = useHook()
        renders.push(model)
        return model
      })
      await settle()

      const since = async (step: () => Promise<void>) => {
        renders.length = 0
        await step()
        return renders.map(offered).filter((now, index, all) => now !== all[index - 1])
      }

      return { hook, renders, since }
    }

    const recordArrivesWithTheList = async () => {
      proof = undefined
      isListLoading = true
      const recording = await mountRecording()

      const seen = await recording.since(async () => {
        proof = proofRecord()
        isListLoading = false
        await rerender(recording.hook)
      })

      return { ...recording, seen }
    }

    test('is loading from the first render that has a record the list brought', async () => {
      const { renders, seen } = await recordArrivesWithTheList()

      expect(renders[0]).toMatchObject({ hasRecord: true, isLoading: true, isLoadingViewVisible: true })
      expect(seen).toEqual(['loading', 'Share and Decline'])
    })

    test('ends loading and reports 1043 once when that first lookup fails', async () => {
      services.getCredentialsForRequest.mockRejectedValue(new Error('no route'))

      const { seen } = await recordArrivesWithTheList()

      expect(seen).toEqual(['loading', 'summary Cancel'])
      expect(failure()).toMatchObject({ operation: 'load', error: { code: 1043 } })
    })

    test('shows another chosen credential without loading again', async () => {
      const { hook, since } = await mountRecording()

      const seen = await since(() => run(hook, ask))

      expect(seen).toEqual(['Share and Decline'])
      expect(heldIds(hook)).toEqual(['paint-old', 'library'])
    })

    test('is loading from the first render after the wallet changes, until the new lookup answers', async () => {
      const { hook, since } = await mountRecording()
      const lookup = deferred<CredentialDataForProof>()
      services.getCredentialsForRequest.mockReturnValue(lookup.promise)

      const whileRunning = await since(async () => {
        wallet = { records: [] }
        await rerender(hook)
      })
      const afterwards = await since(async () => {
        await act(async () => lookup.resolve(requestData()))
        await settle()
      })

      expect(whileRunning).toEqual(['loading'])
      expect(afterwards).toEqual(['Share and Decline'])
    })
  })

  describe('a missing record', () => {
    const codes = () => callbacks.onFailed.mock.calls.map(([{ operation, error }]) => `${operation} ${error.code}`)

    const recordGoes = async (hook: Hook) => {
      proof = undefined
      await rerender(hook)
    }

    const endingCall = (operation: Operation) =>
      ({ share: services.acceptRequest, decline: services.declineRequest, cancel: services.declineRequest })[operation]
    const outcome = (operation: Operation) =>
      ({ share: callbacks.onShared, decline: callbacks.onDeclined, cancel: callbacks.onCancelled })[operation]
    const ownCode = { share: 'share 1027', decline: 'decline 1028', cancel: 'cancel 1028' }

    test('is reported once as a failed load, once the proof list has loaded', async () => {
      proof = undefined
      isListLoading = true
      const hook = await mount()
      await rerender(hook)
      expect(callbacks.onFailed).not.toHaveBeenCalled()
      expect(hook.result.current).toMatchObject({ hasRecord: false, isLoading: true, isLoadingViewVisible: true })

      isListLoading = false
      await rerender(hook)
      await rerender(hook)

      expect(failure()).toMatchObject({
        operation: 'load',
        error: { code: 1034, title: 'Error.Title1034', message: 'ProofRequest.ProofRequestNotFound' },
      })
      expect(services.getCredentialsForRequest).not.toHaveBeenCalled()
      expect(hook.result.current).toMatchObject({ hasRecord: false, isLoading: false, isLoadingViewVisible: false })
    })

    test('is not reported when the record arrives with the list', async () => {
      proof = undefined
      isListLoading = true
      const hook = await mount()

      proof = proofRecord()
      isListLoading = false
      await rerender(hook)

      expect(callbacks.onFailed).not.toHaveBeenCalled()
      expect(hook.result.current).toMatchObject({ hasRecord: true, isLoading: false })
      expect(heldIds(hook)).toEqual(['paint-new', 'library'])
    })

    test('is reported once across a new onFailed on every render', async () => {
      proof = undefined
      const first = callbacks.onFailed
      const hook = await mount()
      callbacks.onFailed = jest.fn()
      await rerender(hook)

      expect(first).toHaveBeenCalledTimes(1)
      expect(callbacks.onFailed).not.toHaveBeenCalled()
    })

    test('is reported once when the record goes with nothing pressed', async () => {
      const hook = await mount()
      expect(callbacks.onFailed).not.toHaveBeenCalled()

      await recordGoes(hook)
      await rerender(hook)

      expect(codes()).toEqual(['load 1034'])
    })

    test('is not reported while the list is loading again, and is once it has loaded without the record', async () => {
      const hook = await mount()

      isListLoading = true
      await recordGoes(hook)
      expect(callbacks.onFailed).not.toHaveBeenCalled()
      expect(hook.result.current.isLoadingViewVisible).toBe(true)

      isListLoading = false
      await rerender(hook)
      expect(codes()).toEqual(['load 1034'])
    })

    describe.each(['share', 'decline', 'cancel'] as const)('during a %s', (operation) => {
      const pressAndRemoveDuring = async (call: Call) => {
        const held = deferred<unknown>()
        services[call].mockReturnValue(held.promise)
        const hook = await mount()
        const pending = await start(hook, press[operation])
        expect(services[call]).toHaveBeenCalledTimes(1)
        await recordGoes(hook)

        return { hook, held, pending }
      }

      test.each(callsOf[operation])('is not reported while %s is pending, or after it succeeds', async (call) => {
        const { hook, held, pending } = await pressAndRemoveDuring(call)
        expect(callbacks.onFailed).not.toHaveBeenCalled()

        held.resolve(answers[call])
        await pending.settled()
        await rerender(hook)

        expectCallsFor(operation, callsOf[operation])
        expect(outcome(operation).mock.calls).toEqual([[reportOf[operation]]])
        expect(callbacks.onFailed).not.toHaveBeenCalled()
      })

      test.each(endingCallsOf[operation])('follows its error when %s fails', async (call) => {
        const { hook, held, pending } = await pressAndRemoveDuring(call)
        expect(callbacks.onFailed).not.toHaveBeenCalled()

        held.reject(new Error('no route'))
        await pending.settled()
        await rerender(hook)

        expect(codes()).toEqual([ownCode[operation], 'load 1034'])
        expect(outcome(operation)).not.toHaveBeenCalled()
      })

      test('is not reported when the record goes after it succeeded', async () => {
        const hook = await mount()
        await run(hook, press[operation])
        expect(outcome(operation)).toHaveBeenCalledTimes(1)

        await recordGoes(hook)
        await rerender(hook)

        expect(callbacks.onFailed).not.toHaveBeenCalled()
      })

      test('is not reported when it fails after the feature is removed', async () => {
        const held = deferred()
        endingCall(operation).mockReturnValue(held.promise)
        const hook = await mount()
        const pending = await start(hook, press[operation])
        await recordGoes(hook)
        hook.unmount()

        held.reject(new Error('no route'))
        await pending.settled()
        await settle()

        expect(codes()).toEqual([ownCode[operation]])
      })

      test('is reported when the record goes after it failed', async () => {
        endingCall(operation).mockRejectedValue(new Error('no route'))
        const hook = await mount()
        await run(hook, press[operation])
        expect(codes()).toEqual([ownCode[operation]])

        await recordGoes(hook)

        expect(codes()).toEqual([ownCode[operation], 'load 1034'])
      })

      test('is reported when the record goes after a failure whose onFailed threw', async () => {
        endingCall(operation).mockRejectedValue(new Error('no route'))
        callbacks.onFailed.mockImplementationOnce(() => {
          throw new Error('the app threw')
        })
        const hook = await mount()
        await act(async () => {
          await press[operation](hook.result.current).catch(() => {})
        })

        await recordGoes(hook)

        expect(codes()).toEqual([ownCode[operation], 'load 1034'])
      })
    })

    describe.each(['decline', 'cancel'] as const)('during a %s', (operation) => {
      test.each(bestEffortCallsOf[operation])('is not reported when %s fails', async (call) => {
        const held = deferred<unknown>()
        services[call].mockReturnValue(held.promise)
        const hook = await mount()
        const pending = await start(hook, press[operation])
        await settle()
        expect(services[call]).toHaveBeenCalledTimes(1)
        await recordGoes(hook)

        held.reject(new Error('no route'))
        await pending.settled()
        await rerender(hook)

        expect(outcome(operation).mock.calls).toEqual([[reportOf[operation]]])
        expect(callbacks.onFailed).not.toHaveBeenCalled()
      })
    })

    test.each(['decline', 'cancel'] as const)(
      'is not reported after the request ended elsewhere and a %s then failed',
      async (operation) => {
        services.declineRequest.mockRejectedValueOnce(new Error('not waiting for an answer'))
        const hook = await mount()
        await moveTo(hook, Abandoned)
        await run(hook, press[operation])
        expect(codes()).toEqual([`${operation} 1028`])

        await recordGoes(hook)
        await rerender(hook)

        expect(codes()).toEqual([`${operation} 1028`])
        expect(ends()).toEqual(ended(Abandoned))
      }
    )

    test('is reported when the record goes after a share the network check refused', async () => {
      callbacks.checkNetwork.mockReturnValue(false)
      const hook = await mount()
      await run(hook, press.share)

      await recordGoes(hook)

      expect(codes()).toEqual(['load 1034'])
    })

    test.each([Declined, Abandoned] as const)('is not reported after the request was %s elsewhere', async (state) => {
      const hook = await mount()
      await moveTo(hook, state)
      expect(callbacks.onEndedElsewhere).toHaveBeenCalledTimes(1)

      await recordGoes(hook)
      await rerender(hook)

      expect(callbacks.onFailed).not.toHaveBeenCalled()
    })

    test('is reported for a record that was sent or done by someone else', async () => {
      const hook = await mount()
      await moveTo(hook, Done)

      await recordGoes(hook)

      expect(codes()).toEqual(['load 1034'])
    })

    test('takes an open state error with it', async () => {
      const hook = await mount()
      await moveTo(hook, PresentationReceived)
      expect(hook.result.current.isStateErrorVisible).toBe(true)

      await recordGoes(hook)

      expect(hook.result.current.isStateErrorVisible).toBe(false)
    })

    test('shows none of the request: no confirmation, no reasons box, and the loading view follows the list', async () => {
      services.getCredentialsForRequest.mockResolvedValue(requestData({ retrievedCredentials: undefined }))
      const hook = await mount()
      act(() => hook.result.current.handleToggleDeclineConfirmation())
      act(() => hook.result.current.handleShowShareBlockedDetails())
      expect(hook.result.current).toMatchObject({
        hasRecord: true,
        isDeclineConfirmationVisible: true,
        isShareBlockedDetailsVisible: true,
      })

      workflowInProgress = true
      await recordGoes(hook)

      expect(hook.result.current).toMatchObject({
        hasRecord: false,
        isLoading: false,
        isLoadingViewVisible: true,
        isDeclineConfirmationVisible: false,
        isShareBlockedDetailsVisible: false,
        isStateErrorVisible: false,
      })
    })

    test('keeps the sending view after a share, and the cancelled view after a cancel', async () => {
      const hook = await mount()
      await run(hook, press.share)
      await recordGoes(hook)
      expect(hook.result.current.isSendingViewVisible).toBe(true)

      const other = await mount()
      proof = proofRecord()
      await rerender(other)
      await run(other, press.cancel)
      await recordGoes(other)
      expect(other.result.current.isCancelledViewVisible).toBe(true)
    })

    test.each(['decline', 'cancel'] as const)(
      'a %s pressed without a record changes nothing, and a record that arrives ended is still reported',
      async (operation) => {
        proof = undefined
        isListLoading = true
        const hook = await mount()

        await run(hook, press[operation])
        expect(hook.result.current).toMatchObject({
          isDeclineConfirmationVisible: false,
          isCancelledViewVisible: false,
        })

        proof = proofRecord(Declined)
        isListLoading = false
        await rerender(hook)

        expect(callbacks.onEndedElsewhere).toHaveBeenCalledTimes(1)
        expect(hook.result.current.isDeclineConfirmationVisible).toBe(false)
        expect(callbacks.onFailed).not.toHaveBeenCalled()
      }
    )

    test.each(['decline', 'cancel'] as const)(
      'is reported once when a %s was pressed while the list was loading and the record never arrives',
      async (operation) => {
        proof = undefined
        isListLoading = true
        const hook = await mount()
        await run(hook, press[operation])

        isListLoading = false
        await rerender(hook)
        await rerender(hook)

        expect(codes()).toEqual(['load 1034'])
      }
    )

    test('leaves an open question open', async () => {
      const reply = deferred<ChooseCredentialReply>()
      callbacks.onChooseCredential?.mockReturnValue(reply.promise)
      const hook = await mount()
      await run(hook, ask)

      await recordGoes(hook)
      expect(codes()).toEqual(['load 1034'])
      proof = proofRecord()
      await rerender(hook)
      reply.resolve({ status: 'chosen', credentialId: 'paint-old' })
      await settle()

      expect(heldIds(hook)).toEqual(['paint-old', 'library'])
    })
  })
})
