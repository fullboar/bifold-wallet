import { useCredentials } from '@bifold/react-hooks'
import { DidCommProofState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import React from 'react'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { CredentialErrors } from '../../../types/credentials'
import { BifoldError } from '../../../types/error'
import { CredentialDataForProof } from '../../../types/proof-items'
import { deferred, proofRecord, requestData, walletCredential } from '../__fixtures__/proofRequest'
import { useCredentialsForRequest } from '../useCredentialsForRequest'
import { useOpenQuestion } from '../useOpenQuestion'
import { ChooseCredentialReply, ProofRequestCard } from '../useProofRequestViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const ids = (cards: ProofRequestCard[]) => cards.map((card) => card.item.credId)

const chosen = (credentialId: string): ChooseCredentialReply => ({ status: 'chosen', credentialId })

// The paint group and a second group with alternatives, so that two choices can be told apart.
const twoGroups = (): CredentialDataForProof => {
  const data = requestData()
  const [paintNew, paintOld, library] = data.groupedProof
  const coat = (credId: string) => ({
    ...paintNew,
    credId,
    credName: credId,
    altCredentials: ['coat-new', 'coat-old'],
    credExchangeRecord: walletCredential(credId),
  })
  const { attributes, predicates } = data.retrievedCredentials!
  const coatMatches = ['coat-new', 'coat-old'].map((credentialId) => ({ ...attributes.colour[0], credentialId }))
  return {
    ...data,
    groupedProof: [paintNew, paintOld, coat('coat-new'), coat('coat-old'), library],
    retrievedCredentials: { attributes: { ...attributes, coat: coatMatches }, predicates },
  }
}

describe('useCredentialsForRequest', () => {
  let logger: MockLogger
  let wallet: { records: ReturnType<typeof walletCredential>[] }
  let getCredentialsForRequest: jest.Mock
  let onFailed: jest.Mock
  let onChooseCredential: jest.Mock
  let proof: ReturnType<typeof proofRecord>

  beforeEach(() => {
    jest.clearAllMocks()
    logger = new MockLogger()
    wallet = { records: [] }
    getCredentialsForRequest = jest.fn(async () => requestData())
    onFailed = jest.fn()
    onChooseCredential = jest.fn(async () => chosen('paint-old'))
    proof = proofRecord()
    jest.mocked(useServices).mockReturnValue([logger] as any)
    jest.mocked(useCredentials).mockImplementation(() => wallet as any)
  })

  const useHook = () => {
    const { askQuestion } = useOpenQuestion()
    return useCredentialsForRequest({
      proofId: 'proof-id',
      proof,
      getCredentialsForRequest,
      onFailed,
      onChooseCredential,
      askQuestion,
    })
  }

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

  // A new `t` starts another run on the same lookup.
  const newTranslation = async (hook: Hook) => {
    const translations = jest.requireActual('react-i18next')
    jest.spyOn(translations, 'useTranslation').mockReturnValue({ t: (key: string) => key })
    await rerender(hook)
  }

  afterEach(() => jest.restoreAllMocks())

  const newWallet = async (hook: Hook) => {
    wallet = { records: [...wallet.records] }
    await rerender(hook)
  }

  const choose = async (hook: Hook, cardId: string, reply: () => Promise<ChooseCredentialReply>) => {
    onChooseCredential.mockImplementationOnce(reply)
    const card = hook.result.current.heldCards.find(({ item }) => item.credId === cardId)
    act(() => card?.handleChooseCredential?.())
    await settle()
  }

  test('shows loading until the lookup answers, then the first credential of each group', async () => {
    const lookup = deferred<CredentialDataForProof>()
    getCredentialsForRequest.mockReturnValue(lookup.promise)
    const hook = await mount()

    expect(hook.result.current.isLoading).toBe(true)
    expect(hook.result.current.heldCards).toEqual([])
    expect(hook.result.current.retrievedCredentials).toBeUndefined()

    await act(async () => lookup.resolve(requestData()))
    await settle()

    expect(getCredentialsForRequest).toHaveBeenCalledWith(proof, wallet.records)
    expect(hook.result.current.isLoading).toBe(false)
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-new', 'library'])
    expect(ids(hook.result.current.missingCards)).toEqual([])
    expect(hook.result.current.activeCredentials.map((item) => item.credId)).toEqual(['paint-new', 'library'])
    expect(hook.result.current.retrievedCredentials?.attributes.colour.map((m) => m.credentialId)).toEqual([
      'paint-new',
    ])
    expect(hook.result.current.hasRevocationOffense).toBe(false)
  })

  test('only a credential with alternatives offers a change, and none does without the action', async () => {
    const hook = await mount()

    expect(hook.result.current.heldCards.map((card) => typeof card.handleChooseCredential)).toEqual([
      'function',
      'undefined',
    ])

    onChooseCredential = undefined as any
    await rerender(hook)

    expect(hook.result.current.heldCards.map((card) => card.handleChooseCredential)).toEqual([undefined, undefined])
  })

  test('splits the held and missing credentials and lists each card its errors in order', async () => {
    const data = requestData()
    const [paintNew, , library] = data.groupedProof
    const revoked = {
      ...paintNew,
      credExchangeRecord: walletCredential('paint-new', { revocationDate: '2025-03-01T00:00:00Z' }),
    }
    const missing = {
      credId: 'Garden pass',
      credName: 'Garden pass',
      altCredentials: ['Garden pass'],
      schemaId: 'garden-schema',
      credDefId: 'garden-definition',
      predicates: [{ name: 'plot', pType: '>=', pValue: 1, credentialId: 'Garden pass' } as any],
    }
    const unmet = { ...library, predicates: [{ ...library.predicates![0], pValue: 9 } as any] }
    getCredentialsForRequest.mockResolvedValue({ ...data, groupedProof: [revoked, unmet, missing] })

    const { result } = await mount()

    expect(result.current.missingCards.map((card) => [card.item.credId, card.errors])).toEqual([
      ['Garden pass', [CredentialErrors.NotInWallet, CredentialErrors.PredicateError]],
    ])
    expect(result.current.heldCards.map((card) => [card.item.credId, card.errors])).toEqual([
      ['paint-new', [CredentialErrors.Revoked]],
      ['library', [CredentialErrors.PredicateError]],
    ])
  })

  test('a card shows the attributes and then the evaluated predicates', async () => {
    const data = requestData()
    const library = { ...data.groupedProof[2], attributes: [{ name: 'branch', value: 'north' } as any] }
    getCredentialsForRequest.mockResolvedValue({ ...data, groupedProof: [library] })

    const { result } = await mount()

    expect(result.current.heldCards[0].displayItems).toEqual([
      { name: 'branch', value: 'north' },
      expect.objectContaining({ name: 'shelf', satisfied: true }),
    ])
  })

  test('reports a revocation offense for a credential revoked before the time asked about', async () => {
    const data = requestData()
    const [paintNew] = data.groupedProof
    const requestedPast = { ...paintNew.attributes![0], nonRevoked: { to: 4102444800 } } as any
    wallet = { records: [walletCredential('paint-new', { revocationDate: '2025-03-01T00:00:00Z' })] }
    getCredentialsForRequest.mockImplementation(async (_, fullCredentials) => ({
      ...data,
      groupedProof: [{ ...paintNew, attributes: [requestedPast] }],
      fullCredentials,
    }))

    const { result } = await mount()

    expect(result.current.hasRevocationOffense).toBe(true)
  })

  test('looks up again for a new record, credential list or service, and not otherwise', async () => {
    const hook = await mount()
    await rerender(hook)
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)

    proof = proofRecord()
    await rerender(hook)
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)

    await newWallet(hook)
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(3)

    const replacement = jest.fn(async () => requestData())
    getCredentialsForRequest = replacement
    await rerender(hook)
    expect(replacement).toHaveBeenCalledTimes(1)
  })

  test('a new onFailed does not start another run, and gets the next failure', async () => {
    const hook = await mount()
    const held = hook.result.current.activeCredentials

    onFailed = jest.fn()
    await rerender(hook)

    expect(hook.result.current.activeCredentials).toBe(held)
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)

    getCredentialsForRequest.mockRejectedValue(new Error('private-marker'))
    proof = proofRecord()
    await rerender(hook)
    expect(onFailed).toHaveBeenCalledTimes(1)
  })

  test('has nothing to look up without a record', async () => {
    proof = undefined as any

    const { result } = await mount()

    expect(getCredentialsForRequest).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
  })

  test.each([
    ['resolves with nothing', async () => undefined, 0],
    ['rejects', async () => Promise.reject(new Error('private-marker')), 1],
    [
      'throws',
      () => {
        throw new Error('private-marker')
      },
      1,
    ],
  ])('a refresh that %s ends loading and keeps the last result', async (_, refresh, reports) => {
    const hook = await mount()
    const held = hook.result.current.activeCredentials

    getCredentialsForRequest.mockImplementation(refresh)
    proof = proofRecord()
    await rerender(hook)

    expect(hook.result.current.isLoading).toBe(false)
    expect(hook.result.current.activeCredentials).toBe(held)
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-new', 'library'])
    expect(onFailed).toHaveBeenCalledTimes(reports)
  })

  test('passes a thrown BifoldError on as it is', async () => {
    const error = new BifoldError('title', 'description', 'message', 1043)
    getCredentialsForRequest.mockRejectedValue(error)

    const { result } = await mount()

    expect(onFailed.mock.calls).toEqual([[{ operation: 'load', error }]])
    expect(onFailed.mock.calls[0][0].error).toBe(error)
    expect(result.current.isLoading).toBe(false)
  })

  test.each([
    ['an Error', new Error('the store is closed')],
    ['a string', 'the store is closed'],
  ])('reports %s as a 1043 error with its text', async (_, thrown) => {
    getCredentialsForRequest.mockRejectedValue(thrown)

    await mount()

    expect(onFailed).toHaveBeenCalledTimes(1)
    const [{ operation, error }] = onFailed.mock.calls[0]
    expect(operation).toBe('load')
    expect(error).toBeInstanceOf(BifoldError)
    expect(error).toMatchObject({
      code: 1043,
      title: 'Error.Title1043',
      description: 'Error.Message1043',
      message: 'the store is closed',
    })
  })

  test('reports one failed lookup once, however many runs wait on it', async () => {
    const hook = await mount()
    getCredentialsForRequest.mockRejectedValue(new Error('private-marker'))
    proof = proofRecord()
    await rerender(hook)

    await newTranslation(hook)

    expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
    expect(hook.result.current.isLoading).toBe(false)
    expect(onFailed).toHaveBeenCalledTimes(1)
  })

  test('handles a rejection where the lookup is made, for a render that is thrown away too', async () => {
    const lookups: { isHandled: boolean }[] = []
    const handledByEndOfRender: boolean[] = []
    getCredentialsForRequest.mockImplementation(() => {
      const promise = Promise.reject(new Error('private-marker'))
      const lookup = { isHandled: false }
      lookups.push(lookup)
      const then = promise.then.bind(promise)
      promise.then = ((onValue: any, onError: any) => {
        lookup.isHandled ||= !!onError
        return then(onValue, onError)
      }) as typeof promise.then
      return promise
    })

    renderHook(
      () => {
        useHook()
        handledByEndOfRender.push(lookups.every((lookup) => lookup.isHandled))
      },
      { wrapper: React.StrictMode }
    )
    await settle()

    expect(lookups.length).toBeGreaterThan(1)
    expect(handledByEndOfRender).not.toContain(false)
    expect(onFailed).toHaveBeenCalledTimes(1)
  })

  test('swaps in a chosen credential and looks at the same lookup again', async () => {
    const hook = await mount()

    await choose(hook, 'paint-new', async () => chosen('paint-old'))

    expect(onChooseCredential).toHaveBeenCalledWith({
      proofId: 'proof-id',
      selectedCredentialId: 'paint-new',
      alternativeCredentialIds: ['paint-new', 'paint-old'],
    })
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'library'])
    expect(hook.result.current.retrievedCredentials?.attributes.colour.map((m) => m.credentialId)).toEqual([
      'paint-old',
    ])
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test.each([
    ['cancelled', async (): Promise<ChooseCredentialReply> => ({ status: 'cancelled' }), []],
    [
      'an id that is not an alternative',
      async () => chosen('library'),
      [['[ProofRequest] Ignored a credential choice that is not one of the alternatives']],
    ],
    [
      'a rejection',
      async () => Promise.reject(new TypeError('private-marker')),
      [['[ProofRequest] Ignored a failed credential choice', { errorName: 'TypeError' }]],
    ],
    [
      'a synchronous throw',
      (): Promise<ChooseCredentialReply> => {
        throw new TypeError('private-marker')
      },
      [['[ProofRequest] Ignored a failed credential choice', { errorName: 'TypeError' }]],
    ],
  ])('changes nothing for %s', async (_, reply, logged) => {
    const hook = await mount()
    const held = hook.result.current.activeCredentials

    await choose(hook, 'paint-new', reply)

    expect(onChooseCredential).toHaveBeenCalledTimes(1)
    expect(hook.result.current.activeCredentials).toBe(held)
    expect(logger.warn.mock.calls).toEqual(logged)
    expect(onFailed).not.toHaveBeenCalled()
  })

  test('the next choice starts from the shown credentials before anything was chosen', async () => {
    getCredentialsForRequest.mockImplementation(async () => twoGroups())
    const hook = await mount()

    await choose(hook, 'coat-new', async () => chosen('coat-old'))

    expect(ids(hook.result.current.heldCards)).toEqual(['paint-new', 'coat-old', 'library'])
  })

  const finish = async (settleLookup: () => void) => {
    await act(async () => settleLookup())
    await settle()
  }

  describe('a load that a newer one replaced', () => {
    const newestIds = ['paint-new', 'coat-new', 'library']
    const ignoredFailure = [
      '[ProofRequest] Ignored a failed credential lookup that a newer one replaced',
      { errorName: 'Error' },
    ]

    const startTwoLoads = async () => {
      const older = deferred<CredentialDataForProof | undefined>()
      const newest = deferred<CredentialDataForProof | undefined>()
      getCredentialsForRequest.mockReturnValueOnce(older.promise).mockReturnValueOnce(newest.promise)
      const hook = await mount()
      await newWallet(hook)
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
      expect(hook.result.current.isLoading).toBe(true)

      return { hook, older, newest }
    }

    test('is ignored when it finishes after the newest one', async () => {
      const { hook, older, newest } = await startTwoLoads()
      await finish(() => newest.resolve(twoGroups()))
      expect(ids(hook.result.current.heldCards)).toEqual(newestIds)
      expect(hook.result.current.isLoading).toBe(false)

      await finish(() => older.resolve(requestData()))

      expect(ids(hook.result.current.heldCards)).toEqual(newestIds)
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('does not end loading or show its result when it finishes first', async () => {
      const { hook, older, newest } = await startTwoLoads()

      await finish(() => older.resolve(requestData()))

      expect(hook.result.current.isLoading).toBe(true)
      expect(hook.result.current.heldCards).toEqual([])

      await finish(() => newest.resolve(twoGroups()))

      expect(ids(hook.result.current.heldCards)).toEqual(newestIds)
      expect(hook.result.current.isLoading).toBe(false)
    })

    test.each([
      ['failed', (newest: { reject: (thrown: unknown) => void }) => newest.reject(new Error('private-marker')), 1],
      ['found nothing', (newest: { resolve: (value: undefined) => void }) => newest.resolve(undefined), 0],
    ])('shows nothing when it succeeds after the newest one %s', async (_, finishNewest, reports) => {
      const { hook, older, newest } = await startTwoLoads()
      await finish(() => finishNewest(newest))
      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).toHaveBeenCalledTimes(reports)

      await finish(() => older.resolve(requestData()))

      expect(hook.result.current.heldCards).toEqual([])
      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).toHaveBeenCalledTimes(reports)
      expect(logger.warn).not.toHaveBeenCalled()
    })

    const recordAfter: Record<string, () => typeof proof | undefined> = {
      'left request-received': () => proofRecord(DidCommProofState.Declined),
      'went missing': () => undefined,
    }

    test.each([
      { ending: 'succeeds', change: 'left request-received', logged: [] },
      { ending: 'succeeds', change: 'went missing', logged: [] },
      { ending: 'fails', change: 'left request-received', logged: [ignoredFailure] },
      { ending: 'fails', change: 'went missing', logged: [ignoredFailure] },
    ])('changes nothing when it $ending after the record $change', async ({ ending, change, logged }) => {
      const older = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValueOnce(older.promise).mockResolvedValue(undefined)
      const hook = await mount()
      expect(hook.result.current.isLoading).toBe(true)

      proof = recordAfter[change]() as typeof proof
      await rerender(hook)
      expect(hook.result.current.isLoading).toBe(false)

      await finish(() =>
        ending === 'fails' ? older.reject(new Error('private-marker')) : older.resolve(requestData())
      )

      expect(hook.result.current.heldCards).toEqual([])
      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
      expect(logger.warn.mock.calls).toEqual(logged)
    })

    test('is logged by class and not reported when it fails after the newest one finished', async () => {
      const { hook, older, newest } = await startTwoLoads()
      await finish(() => newest.resolve(twoGroups()))

      await finish(() => older.reject(new Error('private-marker')))

      expect(onFailed).not.toHaveBeenCalled()
      expect(logger.warn.mock.calls).toEqual([ignoredFailure])
      expect(ids(hook.result.current.heldCards)).toEqual(newestIds)
      expect(hook.result.current.isLoading).toBe(false)
    })

    test('is logged and not reported when it fails first, and the newest one still finishes', async () => {
      const { hook, older, newest } = await startTwoLoads()

      await finish(() => older.reject(new Error('private-marker')))

      expect(onFailed).not.toHaveBeenCalled()
      expect(logger.warn.mock.calls).toEqual([ignoredFailure])
      expect(hook.result.current.isLoading).toBe(true)

      await finish(() => newest.resolve(twoGroups()))

      expect(ids(hook.result.current.heldCards)).toEqual(newestIds)
      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('is logged once when two replaced runs wait on its lookup', async () => {
      const hook = await mount()
      const older = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValueOnce(older.promise)
      await newWallet(hook)
      await newTranslation(hook)
      await newWallet(hook)
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(3)

      await finish(() => older.reject(new Error('private-marker')))

      expect(logger.warn.mock.calls).toEqual([ignoredFailure])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('does not undo a choice when it finishes last, and the next choice builds on that one', async () => {
      getCredentialsForRequest.mockImplementation(async () => twoGroups())
      const hook = await mount()

      const older = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValueOnce(older.promise)
      await newWallet(hook)
      await newWallet(hook)
      await choose(hook, 'paint-new', async () => chosen('paint-old'))
      expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'coat-new', 'library'])

      await finish(() => older.resolve(twoGroups()))
      expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'coat-new', 'library'])
      expect(hook.result.current.isLoading).toBe(false)

      await choose(hook, 'coat-new', async () => chosen('coat-old'))
      expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'coat-old', 'library'])
    })

    test('the newest one still reports its failure after an older one succeeded first', async () => {
      const { hook, older, newest } = await startTwoLoads()
      await finish(() => older.resolve(requestData()))

      await finish(() => newest.reject(new Error('the store is closed')))

      expect(onFailed.mock.calls).toEqual([
        [{ operation: 'load', error: expect.objectContaining({ code: 1043, message: 'the store is closed' }) }],
      ])
      expect(logger.warn).not.toHaveBeenCalled()
      expect(hook.result.current.heldCards).toEqual([])
      expect(hook.result.current.isLoading).toBe(false)
    })
  })

  // With a service that stays the same. The wrapper's service changes with `t`, so there a new `t` is a new lookup.
  describe('several loads on the newest lookup', () => {
    const whileItRuns: Record<string, (hook: Hook) => Promise<void>> = {
      'a choice': (hook) => choose(hook, 'paint-new', async () => chosen('paint-old')),
      'a new t': newTranslation,
    }

    test('a choice that arrives while a load is running is kept when the lookup answers', async () => {
      const hook = await mount()
      const reply = deferred<ChooseCredentialReply>()
      await choose(hook, 'paint-new', () => reply.promise)
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValueOnce(lookup.promise)
      await newWallet(hook)
      expect(hook.result.current.isLoading).toBe(true)

      await finish(() => reply.resolve(chosen('paint-old')))
      await finish(() => lookup.resolve(requestData()))

      expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
      expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'library'])
      expect(hook.result.current.isLoading).toBe(false)
    })

    test.each(['a choice', 'a new t'])(
      'a lookup that fails after %s is reported once and not logged',
      async (change) => {
        const hook = await mount()
        const lookup = deferred<CredentialDataForProof>()
        getCredentialsForRequest.mockReturnValueOnce(lookup.promise)
        await newWallet(hook)

        await whileItRuns[change](hook)
        await finish(() => lookup.reject(new Error('private-marker')))

        expect(onFailed).toHaveBeenCalledTimes(1)
        expect(logger.warn).not.toHaveBeenCalled()
        expect(hook.result.current.isLoading).toBe(false)
      }
    )
  })

  test('a new onFailed while a load is running gets its failure, and starts no other load', async () => {
    const lookup = deferred<CredentialDataForProof>()
    getCredentialsForRequest.mockReturnValue(lookup.promise)
    const hook = await mount()
    const first = onFailed

    onFailed = jest.fn()
    await rerender(hook)
    await act(async () => lookup.reject(new Error('private-marker')))
    await settle()

    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)
    expect(hook.result.current.isLoading).toBe(false)
  })

  test('a load that fails after the hook is removed is still reported', async () => {
    const lookup = deferred<CredentialDataForProof>()
    getCredentialsForRequest.mockReturnValue(lookup.promise)
    const hook = await mount()

    hook.unmount()
    await act(async () => lookup.reject(new Error('the store is closed')))
    await settle()

    expect(onFailed.mock.calls).toEqual([
      [{ operation: 'load', error: expect.objectContaining({ code: 1043, message: 'the store is closed' }) }],
    ])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('shows the result and ends loading when the effects run twice on mount', async () => {
    const lookup = deferred<CredentialDataForProof>()
    getCredentialsForRequest.mockReturnValue(lookup.promise)
    const hook = renderHook(useHook, { wrapper: React.StrictMode })
    await settle()
    expect(hook.result.current.isLoading).toBe(true)

    await act(async () => lookup.resolve(requestData()))
    await settle()

    expect(ids(hook.result.current.heldCards)).toEqual(['paint-new', 'library'])
    expect(hook.result.current.isLoading).toBe(false)
  })

  test('shows loading again while a later run waits', async () => {
    const hook = await mount()
    getCredentialsForRequest.mockReturnValue(deferred().promise)

    proof = proofRecord(DidCommProofState.RequestReceived)
    await rerender(hook)

    expect(hook.result.current.isLoading).toBe(true)
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-new', 'library'])
  })
})
