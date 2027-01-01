import { useAgent, useProofById } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import { act, cleanup, render } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter, EmitterSubscription } from 'react-native'

import { EventTypes } from '../../src/constants'
import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import { BifoldAgent } from '../../src/utils/agent'
import { findCredentialsForProof, retrieveCredentialsForProof } from '../../src/utils/helpers'
import { BasicAppContext } from '../helpers/app'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)

const t = ((key: string) => key) as any

const proofInState = (state: DidCommProofState) =>
  new DidCommProofExchangeRecord({
    id: 'lookup-proof',
    role: DidCommProofRole.Prover,
    threadId: 'lookup-thread',
    protocolVersion: 'v2',
    state,
  })

const requested = proofInState(DidCommProofState.RequestReceived)
const declined = proofInState(DidCommProofState.Declined)
const walletCredentials: DidCommCredentialExchangeRecord[] = []

const formatData = {
  request: {
    anoncreds: {
      requested_attributes: { colour: { name: 'colour', restrictions: [{ cred_def_id: 'paint-definition' }] } },
      requested_predicates: {},
    },
  },
}

const match = {
  credentialId: 'paint-credential',
  credentialInfo: {
    credentialId: 'paint-credential',
    credentialDefinitionId: 'paint-definition',
    schemaId: 'paint-schema',
    attributes: { colour: 'green' },
  },
}

const credentialsForRequest = () => ({
  proofFormats: { anoncreds: { attributes: { colour: [match] }, predicates: {} } },
})

const fakeAgent = () => {
  const proofs = {
    getFormatData: jest.fn().mockResolvedValue(formatData),
    getCredentialsForRequest: jest.fn(async () => credentialsForRequest()),
  }
  return { agent: { modules: { didcomm: { proofs } } } as unknown as BifoldAgent, proofs }
}

const failedRead = () => {
  const fake = fakeAgent()
  fake.proofs.getFormatData.mockRejectedValue(new Error('the store is closed'))
  return fake
}

describe('the credential lookup for a proof request', () => {
  let errors: unknown[]
  let subscription: EmitterSubscription

  beforeEach(() => {
    jest.clearAllMocks()
    errors = []
    subscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, (error) => errors.push(error))
  })

  afterEach(() => {
    subscription.remove()
    cleanup()
  })

  describe('findCredentialsForProof', () => {
    test('resolves with the credentials for a request that is waiting for an answer', async () => {
      const { agent, proofs } = fakeAgent()

      const found = await findCredentialsForProof(agent, requested, walletCredentials, t)

      expect(proofs.getFormatData).toHaveBeenCalledWith('lookup-proof')
      expect(found?.groupedProof.map((item) => item.credId)).toEqual(['paint-credential'])
      expect(found?.retrievedCredentials).toEqual(credentialsForRequest().proofFormats.anoncreds)
      expect(found?.fullCredentials).toBe(walletCredentials)
    })

    test('resolves with nothing, without asking the agent, for any other state', async () => {
      const { agent, proofs } = fakeAgent()

      await expect(findCredentialsForProof(agent, declined, walletCredentials, t)).resolves.toBeUndefined()

      expect(proofs.getFormatData).not.toHaveBeenCalled()
      expect(proofs.getCredentialsForRequest).not.toHaveBeenCalled()
    })

    test('rejects with a 1043 error and emits nothing when the read fails', async () => {
      const { agent } = failedRead()

      await expect(findCredentialsForProof(agent, requested, walletCredentials, t)).rejects.toMatchObject({
        code: 1043,
        title: 'Error.Title1043',
        description: 'Error.Message1043',
        message: 'the store is closed',
      })

      expect(errors).toEqual([])
    })
  })

  describe('retrieveCredentialsForProof', () => {
    test('resolves with the same value as the lookup that throws, and emits nothing', async () => {
      const { agent } = fakeAgent()
      const found = await findCredentialsForProof(agent, requested, walletCredentials, t)

      await expect(retrieveCredentialsForProof(agent, requested, walletCredentials, t)).resolves.toEqual(found)
      await expect(retrieveCredentialsForProof(agent, declined, walletCredentials, t)).resolves.toBeUndefined()

      expect(errors).toEqual([])
    })

    test('emits one 1043 and resolves with nothing when the read fails', async () => {
      const { agent } = failedRead()

      await expect(retrieveCredentialsForProof(agent, requested, walletCredentials, t)).resolves.toBeUndefined()

      expect(errors).toEqual([expect.objectContaining({ code: 1043, message: 'the store is closed' })])
    })
  })

  test('the picker shows a failed read as one 1043 and no 1026', async () => {
    const { agent } = useAgent()
    jest.mocked(useProofById).mockReturnValue(requested)
    jest.mocked((agent as any).modules.didcomm.proofs.getFormatData).mockRejectedValue(new Error('the store is closed'))

    render(
      <BasicAppContext>
        <ProofChangeCredential
          navigation={useNavigation() as any}
          route={
            {
              params: { proofId: requested.id, selectedCred: 'a', altCredentials: ['a', 'b'], onCredChange: jest.fn() },
            } as any
          }
        />
      </BasicAppContext>
    )
    await act(async () => {})

    // The picker emits 1026 for a lookup that rejects, so its absence shows that nothing reached it.
    expect(errors).toEqual([expect.objectContaining({ code: 1043 })])
  })
})
