import AgentProvider from '@bifold/react-hooks'
import { RepositoryEventTypes } from '@credo-ts/core'
import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'
import { filter, Subject } from 'rxjs'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { CredentialDataForProof } from '../../../types/proof-items'
import { connectionRecord, proofRecord, requestData, walletCredential } from '../__fixtures__/proofRequest'
import { ProofRequestViewModelArgs, useProofRequestViewModel } from '../useProofRequestViewModel'

jest.unmock('@bifold/react-hooks')
// The built hooks resolve the repository root's copy of React, and the renderer uses this package's.
jest.mock('../../../../../../node_modules/react', () => jest.requireActual('react'))

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

// Enough of an agent for the record providers: nothing stored yet, and a stream of record events.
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
  const save = async (record: unknown) => {
    await act(async () => events.next({ type: RepositoryEventTypes.RecordSaved, payload: { record } }))
    await settle()
  }

  return { agent: agent as any, save }
}

// What the lookup would find with this wallet: one missing card until a credential answers the request.
const answerFrom = async (
  _: DidCommProofExchangeRecord,
  wallet: DidCommCredentialExchangeRecord[]
): Promise<CredentialDataForProof> => {
  const data = requestData()
  const held = wallet.map((record) => record.credentials[0].credentialRecordId)
  const missing = { credId: 'Paint', credName: 'Paint', altCredentials: ['Paint'], schemaId: 'paint-schema' }

  return {
    ...data,
    groupedProof: held.length ? data.groupedProof.filter((item) => held.includes(item.credId)) : [missing],
    fullCredentials: wallet,
  }
}

describe('useProofRequestViewModel with the record providers', () => {
  test('follows the records that arrive, the choice made and the credentials shown', async () => {
    const logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger] as any)
    const { agent, save } = fakeAgent()
    const services = {
      getCredentialsForRequest: answerFrom,
      findConnection: async () => undefined,
      findGoalCode: async () => undefined,
      findInvitation: async () => undefined,
      // Only the older paint holds a sensitive attribute.
      resolveOcaBundle: async ({ identifiers }: any) => ({
        bundle: { flaggedAttributes: identifiers.schemaId === 'paint-old-schema' ? ['colour'] : [] },
      }),
    } as unknown as ProofRequestViewModelArgs['services']
    const args = {
      proofId: 'proof-id',
      services,
      contactNames: {},
      workflowInProgress: false,
      checkNetwork: () => true,
      onShared: jest.fn(),
      onDeclined: jest.fn(),
      onCancelled: jest.fn(),
      onEndedElsewhere: jest.fn(),
      onFailed: jest.fn(),
      onChooseCredential: jest.fn(),
    }
    const wrapper = ({ children }: PropsWithChildren) => <AgentProvider agent={agent}>{children}</AgentProvider>
    const { result } = renderHook(() => useProofRequestViewModel(args), { wrapper })
    await settle()

    const held = () => result.current.heldCards.map((card) => card.item.credId)
    const choose = async (credentialId: string) => {
      args.onChooseCredential.mockResolvedValueOnce({ status: 'chosen', credentialId })
      await act(async () => result.current.heldCards[0].handleChooseCredential?.())
      await settle()
    }

    await save(connectionRecord())
    await save(proofRecord())
    expect(result.current.headerContactName).toBe('Library Desk')
    expect(result.current.missingCards.map((card) => card.item.credId)).toEqual(['Paint'])

    await save(walletCredential('paint-new'))
    await save(walletCredential('paint-old'))
    await save(walletCredential('library'))
    expect(result.current.missingCards).toEqual([])
    expect(held()).toEqual(['paint-new', 'library'])
    expect(result.current.hasSensitiveAttributes).toBe(false)

    await choose('paint-old')
    expect(held()).toEqual(['paint-old', 'library'])
    expect(result.current.hasSensitiveAttributes).toBe(true)

    await choose('paint-new')
    expect(held()).toEqual(['paint-new', 'library'])
    expect(result.current.hasSensitiveAttributes).toBe(false)
    expect(logger.warn).not.toHaveBeenCalled()
  })
})
