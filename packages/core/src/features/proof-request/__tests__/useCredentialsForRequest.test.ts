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
  return { ...data, groupedProof: [paintNew, paintOld, coat('coat-new'), coat('coat-old'), library] }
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

  test('reports a revocation offense for a credential requested from before it was revoked', async () => {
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

    // A choice starts another run on the same lookup.
    await choose(hook, 'paint-new', async () => chosen('paint-old'))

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

  test('an older lookup that finishes last is shown, and the choice is kept for the next one', async () => {
    getCredentialsForRequest.mockImplementation(async () => twoGroups())
    const hook = await mount()

    const older = deferred<CredentialDataForProof>()
    getCredentialsForRequest.mockReturnValueOnce(older.promise)
    await newWallet(hook)
    await newWallet(hook)
    await choose(hook, 'paint-new', async () => chosen('paint-old'))
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'coat-new', 'library'])

    // The older run started before the choice, so it brings its own selection with it.
    await act(async () => older.resolve(twoGroups()))
    await settle()
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-new', 'coat-new', 'library'])

    // The next choice starts from what was chosen, not from what is shown.
    await choose(hook, 'coat-new', async () => chosen('coat-old'))
    expect(ids(hook.result.current.heldCards)).toEqual(['paint-old', 'coat-old', 'library'])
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
