import AgentProvider from '@bifold/react-hooks'
import { act, renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { CredentialDataForProof } from '../../../types/proof-items'
import { commitGap, fakeAgent, recordEvents, settle } from '../../proof-request/__fixtures__/commitGap'
import { deferred, proofRecord, requestData, walletCredential } from '../../proof-request/__fixtures__/proofRequest'
import { useCredentialPickerViewModel } from '../useCredentialPickerViewModel'

jest.unmock('@bifold/react-hooks')
// The built hooks resolve the repository root's copy of React, and the renderer uses this package's.
jest.mock('../../../../../../node_modules/react', () => jest.requireActual('react'))
jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

describe.each(recordEvents)('useCredentialPickerViewModel, when %s while a lookup runs', (_, change) => {
  let logger: MockLogger

  beforeEach(() => {
    logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger] as any)
  })

  const mountWithTwoLookups = async () => {
    const older = deferred<CredentialDataForProof | undefined>()
    const newer = deferred<CredentialDataForProof | undefined>()
    const getCredentialsForRequest = jest.fn()
    getCredentialsForRequest.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const onFailed = jest.fn()
    const gap = commitGap(() => getCredentialsForRequest.mock.calls.length)
    const args = {
      proofId: 'proof-id',
      selectedCredentialId: 'paint-new',
      alternativeCredentialIds: ['paint-new', 'paint-old'],
      services: { getCredentialsForRequest },
      onChosen: jest.fn(),
      onFailed,
    }
    const { agent, emit, save } = fakeAgent()
    const wrapper = ({ children }: PropsWithChildren) => <AgentProvider agent={agent}>{children}</AgentProvider>
    const hook = renderHook(
      () => {
        const model = useCredentialPickerViewModel(args)
        gap.useGap()
        return model
      },
      { wrapper }
    )
    await settle()
    await save(walletCredential('paint-new'))
    await save(proofRecord())
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(1)
    const shownIds = () => hook.result.current.cards.map((card) => card.item.credId)
    const changeThenSettle = (settleOlder: () => void) =>
      gap.changeThenSettle(
        () => change(emit),
        () => settleOlder()
      )

    return { hook, shownIds, older, newer, onFailed, order: gap.order, changeThenSettle, getCredentialsForRequest }
  }

  test.each([
    ['fails', (newer: ReturnType<typeof deferred<any>>) => newer.reject(new Error('the store is closed')), 1],
    ['brings nothing', (newer: ReturnType<typeof deferred<any>>) => newer.resolve(undefined), 0],
  ])(
    'does not show the older results, which land before the passive effects, when the newer lookup %s',
    async (__, settleNewer, failures) => {
      const { hook, shownIds, older, newer, onFailed, order, changeThenSettle, getCredentialsForRequest } =
        await mountWithTwoLookups()

      await changeThenSettle(() => older.resolve(requestData()))

      expect(order).toEqual(['microtasks', 'passive effects'])
      expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
      expect(shownIds()).toEqual([])
      expect(hook.result.current.isLoading).toBe(true)
      await act(async () => settleNewer(newer))
      await settle()

      expect(shownIds()).toEqual([])
      expect(hook.result.current.isLoading).toBe(false)
      expect(onFailed).toHaveBeenCalledTimes(failures)
    }
  )

  test('only logs the older failure, which lands before the passive effects', async () => {
    const { hook, shownIds, older, newer, onFailed, order, changeThenSettle } = await mountWithTwoLookups()
    onFailed.mockImplementation(() => order.push('older failure handled'))
    logger.warn.mockImplementation(() => order.push('older failure handled'))

    await changeThenSettle(() => older.reject(new TypeError('the store is closed')))

    expect(order).toEqual(['microtasks', 'older failure handled', 'passive effects'])
    expect(onFailed).not.toHaveBeenCalled()
    expect(logger.warn.mock.calls).toEqual([
      ['[CredentialPicker] Ignored a failed credential lookup that a newer one replaced', { errorName: 'TypeError' }],
    ])
    expect(hook.result.current.isLoading).toBe(true)

    await act(async () => newer.resolve(requestData()))

    expect(shownIds()).toEqual(['paint-new', 'paint-old'])
    expect(onFailed).not.toHaveBeenCalled()
  })
})
