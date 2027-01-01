import AgentProvider from '@bifold/react-hooks'
import { RepositoryEventTypes } from '@credo-ts/core'
import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { act, render, renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'
import { AccessibilityInfo } from 'react-native'
import { filter, Subject } from 'rxjs'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import type { KeyedCredentialData } from '../../proof-request/useProofRequestViewModel'
import { testIdWithKey } from '../../../utils/testable'
import { deferred, proofRecord, requestData, walletCredential } from '../../proof-request/__fixtures__/proofRequest'
import CredentialPickerScreen from '../CredentialPickerScreen'
import { useCredentialPickerViewModel } from '../useCredentialPickerViewModel'

jest.unmock('@bifold/react-hooks')
// The built hooks resolve the repository root's copy of React, and the renderer uses this package's.
jest.mock('../../../../../../node_modules/react', () => jest.requireActual('react'))
jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))
jest.mock('../../../components/misc/CredentialCardGen', () => () => null)

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

// Enough of an agent for the record providers.
const fakeAgent = ({ listProofs }: { listProofs?: () => Promise<unknown[]> } = {}) => {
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
        proofs: { getAll: listProofs ?? none, getFormatData: async () => ({}) },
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
): Promise<KeyedCredentialData | undefined> => {
  if (proof.state !== DidCommProofState.RequestReceived) {
    return
  }
  const data = requestData()
  const held = wallet.map((record) => record.credentials[0].credentialRecordId)

  return { ...data, groupedProof: data.groupedProof.filter((item) => held.includes(item.credId)) }
}

const pickerArgs = (getCredentialsForRequest = answerFrom) => ({
  proofId: 'proof-id',
  selectedCredentialId: 'paint-new',
  alternativeCredentialIds: ['paint-new', 'paint-old'],
  services: { getCredentialsForRequest },
  onChosen: jest.fn(),
  onFailed: jest.fn(),
})

describe('useCredentialPickerViewModel with the record providers', () => {
  const logger = new MockLogger()

  beforeEach(() => {
    jest.mocked(useServices).mockReturnValue([logger] as any)
  })

  test('follows the records that arrive and a request that ends', async () => {
    const { agent, save, update } = fakeAgent()
    const args = pickerArgs()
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
    expect(result.current.isLoading).toBe(false)
    expect(listed()).toEqual([])
    expect(args.onFailed).not.toHaveBeenCalled()
  })

  test('shows and announces no message for a request that arrives with the record list', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
    const list = deferred<unknown[]>()
    const lookup = deferred<KeyedCredentialData>()
    const { agent } = fakeAgent({ listProofs: () => list.promise })
    const args = pickerArgs(() => lookup.promise)
    const tree = render(
      <AgentProvider agent={agent}>
        <CredentialPickerScreen {...args} />
      </AgentProvider>
    )
    const expectLoading = () => {
      expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).not.toBeNull()
      expect(tree.queryByText('ProofRequest.NoCredentialsToChoose')).toBeNull()
    }
    await settle()
    expectLoading()

    await act(async () => list.resolve([proofRecord()]))
    await settle()
    expectLoading()

    await act(async () => lookup.resolve(requestData()))

    expect(tree.queryByText('ProofRequest.MultipleCredentials')).not.toBeNull()
    expect(tree.queryByTestId(testIdWithKey('select:paint-old'))).not.toBeNull()
    expect(announce).not.toHaveBeenCalled()
    announce.mockRestore()
  })

  test('says and announces that there is nothing to choose once the record list lacks the request', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
    const list = deferred<unknown[]>()
    const { agent } = fakeAgent({ listProofs: () => list.promise })
    const tree = render(
      <AgentProvider agent={agent}>
        <CredentialPickerScreen {...pickerArgs()} />
      </AgentProvider>
    )
    await settle()
    expect(tree.queryByText('ProofRequest.NoCredentialsToChoose')).toBeNull()
    expect(announce).not.toHaveBeenCalled()

    await act(async () => list.resolve([]))
    await settle()

    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).toBeNull()
    expect(tree.queryByText('ProofRequest.NoCredentialsToChoose')).not.toBeNull()
    expect(announce.mock.calls).toEqual([['ProofRequest.NoCredentialsToChoose']])
    announce.mockRestore()
  })
})
