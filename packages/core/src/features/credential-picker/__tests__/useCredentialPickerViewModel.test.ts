import { useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { DidCommProofState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import React from 'react'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { CredentialErrors } from '../../../types/credentials'
import { BifoldError } from '../../../types/error'
import { CredentialDataForProof } from '../../../types/proof-items'
import { deferred, proofRecord, requestData, walletCredential } from '../../proof-request/__fixtures__/proofRequest'
import { useCredentialPickerViewModel } from '../useCredentialPickerViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const { RequestReceived, PresentationSent, Declined, Done } = DidCommProofState

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const shelfMatch = (credentialId: string, shelf: string, infoId = credentialId) =>
  ({ credentialId, revealed: true, credentialInfo: { credentialId: infoId, attributes: { shelf } } }) as any

const withShelfMatches = (...shelf: ReturnType<typeof shelfMatch>[]): CredentialDataForProof => {
  const data = requestData()
  return { ...data, retrievedCredentials: { ...data.retrievedCredentials!, predicates: { shelf } } }
}

describe('useCredentialPickerViewModel', () => {
  let proof: ReturnType<typeof proofRecord> | undefined
  let isRecordListLoading: boolean
  let logger: MockLogger
  let wallet: { records: ReturnType<typeof walletCredential>[] }
  let selectedCredentialId: string
  let alternativeCredentialIds: string[]
  let getCredentialsForRequest: jest.Mock
  let onChosen: jest.Mock
  let onFailed: jest.Mock
  let loadingWhenRendered: boolean[]

  beforeEach(() => {
    jest.clearAllMocks()
    proof = proofRecord()
    isRecordListLoading = false
    logger = new MockLogger()
    wallet = { records: [] }
    selectedCredentialId = 'paint-new'
    alternativeCredentialIds = ['paint-new', 'paint-old']
    getCredentialsForRequest = jest.fn(async () => requestData())
    onChosen = jest.fn()
    onFailed = jest.fn()
    loadingWhenRendered = []
    jest.mocked(useServices).mockReturnValue([logger] as any)
    jest.mocked(useProofById).mockImplementation((id) => (id === proof?.id ? proof : undefined))
    jest.mocked(useProofs).mockImplementation(() => ({ records: [], loading: isRecordListLoading }) as any)
    jest.mocked(useCredentials).mockImplementation(() => wallet as any)
  })

  // A new `services` object on every render, as a caller that builds it in place would pass.
  const useHook = () => {
    const model = useCredentialPickerViewModel({
      proofId: 'proof-id',
      selectedCredentialId,
      alternativeCredentialIds,
      services: { getCredentialsForRequest },
      onChosen,
      onFailed,
    })
    loadingWhenRendered.push(model.isLoading)
    return model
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

  const listed = (hook: Hook) => hook.result.current.cards.map((card) => card.item.credId)

  describe('the lookup', () => {
    test('is given the record and the wallet credentials', async () => {
      await mount()

      expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)
      expect(getCredentialsForRequest.mock.calls[0][0]).toBe(proof)
      expect(getCredentialsForRequest.mock.calls[0][1]).toBe(wallet.records)
    })

    test('is not made without a record, and loading lasts as long as the record list is loading', async () => {
      proof = undefined
      isRecordListLoading = true

      const hook = await mount()
      expect(hook.result.current).toEqual({ isLoading: true, cards: [] })

      isRecordListLoading = false
      await rerender(hook)

      expect(hook.result.current).toEqual({ isLoading: false, cards: [] })
      expect(getCredentialsForRequest).not.toHaveBeenCalled()
    })

    test('has loading on from the first render until it brings a value', async () => {
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)

      const hook = await mount()

      expect(loadingWhenRendered).not.toContain(false)
      expect(hook.result.current).toEqual({ isLoading: true, cards: [] })
      await act(async () => lookup.resolve(requestData()))
      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
    })

    test('starts again for a new record, credential list or service function, and not for a new render', async () => {
      const hook = await mount()

      await rerender(hook)
      onChosen = jest.fn()
      onFailed = jest.fn()
      await rerender(hook)
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)

      proof = proofRecord()
      await rerender(hook)
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)

      wallet = { records: [] }
      await rerender(hook)
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(3)

      const next = jest.fn(async () => requestData())
      getCredentialsForRequest = next
      await rerender(hook)
      expect(next).toHaveBeenCalledTimes(1)
    })

    test('that has answered causes no more renders', async () => {
      await mount()
      const renders = loadingWhenRendered.length

      await settle()
      await settle()

      expect(loadingWhenRendered).toHaveLength(renders)
    })

    test('that brings nothing ends loading and reports nothing', async () => {
      const lookup = deferred<undefined>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()
      expect(hook.result.current).toEqual({ isLoading: true, cards: [] })

      await act(async () => lookup.resolve(undefined))

      expect(hook.result.current).toEqual({ isLoading: false, cards: [] })
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('that brings nothing after a good one keeps the cards', async () => {
      const hook = await mount()
      const lookup = deferred<undefined>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      wallet = { records: [] }
      await rerender(hook)
      expect(hook.result.current.isLoading).toBe(true)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])

      await act(async () => lookup.resolve(undefined))

      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('that holds none of the alternatives ends loading with no cards', async () => {
      alternativeCredentialIds = ['elsewhere']
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()
      expect(hook.result.current).toEqual({ isLoading: true, cards: [] })

      await act(async () => lookup.resolve(requestData()))

      expect(hook.result.current).toEqual({ isLoading: false, cards: [] })
    })

    test('that is older and finishes first is ignored', async () => {
      const older = deferred<CredentialDataForProof>()
      const newer = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
      const hook = await mount()
      wallet = { records: [] }
      await rerender(hook)
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)

      await act(async () => older.resolve(requestData()))

      expect(hook.result.current).toEqual({ isLoading: true, cards: [] })

      const data = requestData()
      await act(async () => newer.resolve({ ...data, groupedProof: [data.groupedProof[1]] }))

      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-old'])
    })

    test('that is older and finishes last does not replace the newer one', async () => {
      const older = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValueOnce(older.promise)
      const hook = await mount()
      const data = requestData()
      getCredentialsForRequest.mockResolvedValue({ ...data, groupedProof: [data.groupedProof[1]] })
      wallet = { records: [] }
      await rerender(hook)
      expect(listed(hook)).toEqual(['paint-old'])

      await act(async () => older.resolve(data))

      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-old'])
    })
  })

  describe('a request that cannot be answered', () => {
    test.each([
      ['has been declined', () => proofRecord(Declined)],
      ['has been shared', () => proofRecord(PresentationSent)],
      ['is done', () => proofRecord(Done)],
      ['goes missing from the loaded list', () => undefined],
    ])('ends loading and drops the cards when the record %s, until it is back', async (_, next) => {
      const ended = deferred<undefined>()
      getCredentialsForRequest.mockImplementation((record) =>
        record.state === RequestReceived ? Promise.resolve(requestData()) : ended.promise
      )
      const hook = await mount()
      expect(hook.result.current.isLoading).toBe(false)
      loadingWhenRendered = []

      proof = next()
      await rerender(hook)

      expect(hook.result.current).toEqual({ isLoading: false, cards: [] })
      await act(async () => ended.resolve(undefined))
      expect(hook.result.current).toEqual({ isLoading: false, cards: [] })
      expect(loadingWhenRendered).not.toContain(true)

      const back = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockImplementation(() => back.promise)
      proof = proofRecord()
      await rerender(hook)

      expect(hook.result.current.isLoading).toBe(true)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
      await act(async () => back.resolve(requestData()))
      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('keeps the loading view while the record list loads again, and the cards stay away', async () => {
      const hook = await mount()

      proof = undefined
      isRecordListLoading = true
      await rerender(hook)

      expect(hook.result.current).toEqual({ isLoading: true, cards: [] })
    })

    test('that arrives with the record list has loading on all the way to its cards', async () => {
      proof = undefined
      isRecordListLoading = true
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()

      proof = proofRecord()
      isRecordListLoading = false
      await rerender(hook)

      expect(loadingWhenRendered).not.toContain(false)
      await act(async () => lookup.resolve(requestData()))
      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
    })
  })

  describe('the cards', () => {
    test('are the alternatives, in the order of the lookup', async () => {
      alternativeCredentialIds = ['paint-old', 'paint-new']
      const data = requestData()

      const hook = await mount()

      const [paintNew, paintOld] = data.groupedProof
      expect(hook.result.current.cards).toEqual(
        [paintNew, paintOld].map((item) => ({
          item: expect.objectContaining({ credId: item.credId, credName: item.credName }),
          displayItems: item.attributes,
          errors: [],
          isSelected: item.credId === 'paint-new',
          handleChoose: expect.any(Function),
        }))
      )
    })

    test('show attributes, then evaluated predicates, then each error', async () => {
      const data = withShelfMatches(shelfMatch('paint-new', '2'), shelfMatch('paint-old', '4'))
      const shelf = { name: 'shelf', pType: '>=', pValue: 3 } as any
      const [paintNew, paintOld] = data.groupedProof.map((item) => ({ ...item, predicates: [shelf] }))
      paintNew.credExchangeRecord = walletCredential('paint-new', { revocationDate: '2023-06-01' })
      getCredentialsForRequest.mockResolvedValue({ ...data, groupedProof: [paintNew, paintOld] })

      const hook = await mount()

      expect(hook.result.current.cards.map((card) => card.displayItems)).toEqual([
        [paintNew.attributes![0], { ...shelf, satisfied: false }],
        [paintOld.attributes![0], { ...shelf, satisfied: true }],
      ])
      expect(hook.result.current.cards.map((card) => card.errors)).toEqual([
        [CredentialErrors.Revoked, CredentialErrors.PredicateError],
        [],
      ])
    })

    test('do not use a match for a credential that is not listed, though its info names one', async () => {
      alternativeCredentialIds = ['library', 'elsewhere']
      getCredentialsForRequest.mockResolvedValue(withShelfMatches(shelfMatch('elsewhere', '4', 'library')))

      const hook = await mount()

      expect(listed(hook)).toEqual(['library'])
      expect(hook.result.current.cards[0].displayItems).toEqual([expect.objectContaining({ satisfied: false })])
      expect(hook.result.current.cards[0].errors).toEqual([CredentialErrors.PredicateError])
    })

    test('mark the selected credential, and follow it', async () => {
      const hook = await mount()
      expect(hook.result.current.cards.map((card) => card.isSelected)).toEqual([true, false])

      selectedCredentialId = 'paint-old'
      await rerender(hook)

      expect(hook.result.current.cards.map((card) => card.isSelected)).toEqual([false, true])
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)
    })

    test('report the one chosen, for each call, to the latest callback', async () => {
      const hook = await mount()
      const first = onChosen
      onChosen = jest.fn()
      await rerender(hook)
      expect(onChosen).not.toHaveBeenCalled()

      act(() => {
        hook.result.current.cards[1].handleChoose()
        hook.result.current.cards[1].handleChoose()
        hook.result.current.cards[0].handleChoose()
      })

      expect(onChosen.mock.calls).toEqual([['paint-old'], ['paint-old'], ['paint-new']])
      expect(first).not.toHaveBeenCalled()
    })

    test.each([
      ['failed', () => Promise.reject(new Error('the store is closed'))],
      ['brought nothing', () => Promise.resolve(undefined)],
    ])('follow new alternatives with the last value found, when the latest lookup %s', async (_, latest) => {
      const hook = await mount()
      getCredentialsForRequest.mockImplementation(latest)
      wallet = { records: [] }
      await rerender(hook)

      alternativeCredentialIds = ['library']
      await rerender(hook)

      expect(listed(hook)).toEqual(['library'])
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
    })
  })

  describe('a failed lookup', () => {
    const thrownByLookup = new BifoldError('Title', 'Description', 'the reason', 1234)

    test.each([
      ['a BifoldError', thrownByLookup, thrownByLookup],
      ['an Error', new Error('the store is closed'), { message: 'the store is closed' }],
      ['a string', 'the store is closed', { message: 'the store is closed' }],
    ])('with %s is reported, and nothing is chosen', async (_, thrown, expected) => {
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()
      expect(onFailed).not.toHaveBeenCalled()

      await act(async () => lookup.reject(thrown))
      await settle()

      expect(onFailed.mock.calls).toEqual([[{ operation: 'load', error: expect.any(BifoldError) }]])
      const { error } = onFailed.mock.calls[0][0]
      if (expected instanceof BifoldError) {
        expect(error).toBe(expected)
      } else {
        expect(error).toMatchObject({
          ...expected,
          code: 1043,
          title: 'Error.Title1043',
          description: 'Error.Message1043',
        })
      }
      expect(hook.result.current).toEqual({ isLoading: false, cards: [] })
      expect(onChosen).not.toHaveBeenCalled()
    })

    test('thrown at once is reported', async () => {
      getCredentialsForRequest.mockImplementation(() => {
        throw new Error('the store is closed')
      })

      await mount()

      expect(onFailed.mock.calls).toEqual([
        [{ operation: 'load', error: expect.objectContaining({ code: 1043, message: 'the store is closed' }) }],
      ])
    })

    test('after a good one keeps the cards, which can still be chosen, and so does a second', async () => {
      const hook = await mount()

      for (const times of [1, 2]) {
        const lookup = deferred<CredentialDataForProof>()
        getCredentialsForRequest.mockReturnValue(lookup.promise)
        wallet = { records: [] }
        await rerender(hook)
        expect(hook.result.current.isLoading).toBe(true)
        expect(listed(hook)).toEqual(['paint-new', 'paint-old'])

        await act(async () => lookup.reject(new Error('the store is closed')))
        await settle()

        expect(onFailed).toHaveBeenCalledTimes(times)
        expect(hook.result.current.isLoading).toBe(false)
        expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
      }

      act(() => hook.result.current.cards[1].handleChoose())
      expect(onChosen.mock.calls).toEqual([['paint-old']])
    })

    test('that a newer lookup replaced is logged once and not reported', async () => {
      const older = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(older.promise)
      const hook = renderHook(useHook, { wrapper: React.StrictMode })
      await settle()
      getCredentialsForRequest.mockImplementation(async () => requestData())
      wallet = { records: [] }
      await rerender(hook)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
      expect(logger.warn).not.toHaveBeenCalled()

      await act(async () => older.reject(new TypeError('the store is closed')))
      await settle()

      expect(logger.warn.mock.calls).toEqual([
        ['[CredentialPicker] Ignored a failed credential lookup that a newer one replaced', { errorName: 'TypeError' }],
      ])
      expect(onFailed).not.toHaveBeenCalled()
      expect(hook.result.current.isLoading).toBe(false)
      expect(listed(hook)).toEqual(['paint-new', 'paint-old'])
    })

    test('is reported once to the latest callback, and a new lookup is reported again', async () => {
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = renderHook(useHook, { wrapper: React.StrictMode })
      await settle()
      const first = onFailed
      onFailed = jest.fn()
      await rerender(hook)

      await act(async () => lookup.reject(new Error('the store is closed')))
      await settle()

      expect(onFailed).toHaveBeenCalledTimes(1)
      expect(first).not.toHaveBeenCalled()

      onFailed = jest.fn()
      await rerender(hook)
      expect(onFailed).not.toHaveBeenCalled()

      getCredentialsForRequest.mockRejectedValue(new Error('the store is closed'))
      wallet = { records: [] }
      await rerender(hook)
      expect(onFailed).toHaveBeenCalledTimes(1)
    })

    test('is handled where the lookup is made, for a render that is thrown away too', async () => {
      const lookups: { isHandled: boolean }[] = []
      const handledByEndOfRender: boolean[] = []
      getCredentialsForRequest.mockImplementation(() => {
        const promise = Promise.reject(new Error('the store is closed'))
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
  })

  describe('after removal', () => {
    test('a value reports nothing', async () => {
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)
      expect(hook.result.current.isLoading).toBe(true)

      hook.unmount()
      await act(async () => lookup.resolve(requestData()))
      await settle()

      expect(onChosen).not.toHaveBeenCalled()
      expect(onFailed).not.toHaveBeenCalled()
    })

    test('a failure is reported once', async () => {
      const lookup = deferred<CredentialDataForProof>()
      getCredentialsForRequest.mockReturnValue(lookup.promise)
      const hook = await mount()

      hook.unmount()
      await settle()
      expect(onFailed).not.toHaveBeenCalled()
      await act(async () => lookup.reject(new Error('the store is closed')))
      await settle()

      expect(onFailed.mock.calls).toEqual([[{ operation: 'load', error: expect.objectContaining({ code: 1043 }) }]])
    })
  })
})
