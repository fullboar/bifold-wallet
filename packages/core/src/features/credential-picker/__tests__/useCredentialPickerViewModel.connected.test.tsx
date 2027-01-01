import AgentProvider from '@bifold/react-hooks'
import { RepositoryEventTypes } from '@credo-ts/core'
import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'
import { filter, Subject } from 'rxjs'

import { MockLogger } from '../../../testing/MockLogger'
import { CredentialDataForProof } from '../../../types/proof-items'
import { proofRecord, requestData, walletCredential } from '../../proof-request/__fixtures__/proofRequest'
import { useCredentialPickerViewModel } from '../useCredentialPickerViewModel'

jest.unmock('@bifold/react-hooks')
// The built hooks resolve the repository root's copy of React, and the renderer uses this package's.
jest.mock('../../../../../../node_modules/react', () => jest.requireActual('react'))

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

// Enough of an agent for the record providers.
const fakeAgent = () => {
  const events = new Subject<{ type: string; payload: { record: unknown } }>()
  const none = async () => []
  const agent = {
    events: {
      observable: (type: string) => events.pipe(filter((event) => event.type === type)),
      on: jest.fn(),
      off: jest.fn(),
    },
    modules: {
      didcomm: {
        connections: { getAll: none },
        credentials: { getAll: none, getFormatData: async () => ({}) },
        proofs: { getAll: none, getFormatData: async () => ({}) },
        basicMessages: { findAllByQuery: none },
      },
    },
    dependencyManager: { resolve: () => ({ getAll: none }), registeredModules: {} },
    config: { logger: new MockLogger() },
  }
  const emit = async (type: RepositoryEventTypes, record: unknown) => {
    await act(async () => events.next({ type, payload: { record } }))
    await settle()
  }
  const save = (record: unknown) => emit(RepositoryEventTypes.RecordSaved, record)
  const update = (record: unknown) => emit(RepositoryEventTypes.RecordUpdated, record)

  return { agent: agent as any, save, update }
}

const answerFrom = async (
  proof: DidCommProofExchangeRecord,
  wallet: DidCommCredentialExchangeRecord[]
): Promise<CredentialDataForProof | undefined> => {
  if (proof.state !== DidCommProofState.RequestReceived) {
    return
  }
  const data = requestData()
  const held = wallet.map((record) => record.credentials[0].credentialRecordId)

  return { ...data, groupedProof: data.groupedProof.filter((item) => held.includes(item.credId)) }
}

describe('useCredentialPickerViewModel with the record providers', () => {
  test('follows the records that arrive and a request that ends', async () => {
    const { agent, save, update } = fakeAgent()
    const args = {
      proofId: 'proof-id',
      selectedCredentialId: 'paint-new',
      alternativeCredentialIds: ['paint-new', 'paint-old'],
      services: { getCredentialsForRequest: answerFrom },
      onChosen: jest.fn(),
      onFailed: jest.fn(),
    }
    const wrapper = ({ children }: PropsWithChildren) => <AgentProvider agent={agent}>{children}</AgentProvider>
    const { result } = renderHook(() => useCredentialPickerViewModel(args), { wrapper })
    await settle()
    const listed = () => result.current.cards.map((card) => card.item.credId)

    await save(walletCredential('paint-new'))
    await save(proofRecord())
    expect(result.current.isLoading).toBe(false)
    expect(listed()).toEqual(['paint-new'])

    await save(walletCredential('paint-old'))
    expect(listed()).toEqual(['paint-new', 'paint-old'])

    await update(proofRecord(DidCommProofState.Declined))
    expect(result.current.isLoading).toBe(true)
    expect(listed()).toEqual(['paint-new', 'paint-old'])
    expect(args.onFailed).not.toHaveBeenCalled()
  })
})
