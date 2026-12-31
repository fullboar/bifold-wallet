import { AnonCredsCredentialsForProofRequest, getCredentialsForAnonCredsProofRequest } from '@credo-ts/anoncreds'
import { useAgent, useConnectionById, useProofById } from '@bifold/react-hooks'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import '@testing-library/jest-native'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native'
import lodash from 'lodash'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../src/constants'
import { NetworkProvider } from '../../src/contexts/network'
import ProofRequest from '../../src/screens/ProofRequest'
import { testIdWithKey } from '../../src/utils/testable'
import timeTravel from '../helpers/timetravel'

import {
  anonCredsCredentialsForProofRequest,
  difPexCredentialsForRequest,
  difPexCredentialsForRequest2,
  testPresentationDefinition1,
  testW3cCredentialRecord,
  testW3cCredentialRecord2,
} from './fixtures/w3c-proof-request'
import { useCredentials } from '../../__mocks__/@bifold/react-hooks'
import { BasicAppContext } from '../helpers/app'
import * as Helpers from '../../src/utils/helpers'
import { ClaimFormat } from '@credo-ts/core'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.mock('@credo-ts/anoncreds', () => {
  return {
    ...jest.requireActual('@credo-ts/anoncreds'),
    getCredentialsForAnonCredsProofRequest: jest.fn(),
  }
})
jest.useFakeTimers({ legacyFakeTimers: true })
jest.spyOn(global, 'setTimeout')

describe('displays a proof request screen', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  /**
   * Scenario: View Presentation Request
   * Given the holder has received a presentation request notification
   * AND the holder selects a "presentation request notification" from the home screen
   * AND they are brought to the presentation request screen
   * THEN they see a presentation request
   * AND they can see the verifier's name
   * AND a list of claims being requested with their respectively matched VC claim value
   * AND the most recent credential is initially suggested for each attribute
   * AND there is a "Decline" Button
   * AND there is a "Share" Button
   */
  describe('ProofRequest Screen, W3C', () => {
    const testEmail = 'test@email.com'
    const testTime = '2022-02-11 20:00:18.180718'
    const testAge = '16'

    const credExRecord = new DidCommCredentialExchangeRecord({
      createdAt: new Date('2024-02-11 20:00:18.180718'),
      id: '8eba4449-8a85-4954-b11c-e0590f39cbdb',
      role: DidCommCredentialRole.Holder,
      threadId: '1',
      state: DidCommCredentialState.Done,
      credentialAttributes: [
        {
          name: 'email',
          value: testEmail,
          toJSON: jest.fn(),
        },
        {
          name: 'time',
          value: testTime,
          toJSON: jest.fn(),
        },
        {
          name: 'age',
          value: testAge,
          toJSON: jest.fn(),
        },
      ],
      protocolVersion: 'v1',
    })

    const { id: credentialId } = credExRecord

    const testProofRequest = new DidCommProofExchangeRecord({
      connectionId: '',
      state: DidCommProofState.RequestReceived,
      role: DidCommProofRole.Prover,
      threadId: '4f5659a4-1aea-4f42-8c22-9a9985b35e38',
      protocolVersion: 'v1',
    })

    const oneTimeConnection = new DidCommConnectionRecord({
      id: 'one-time-connection',
      outOfBandId: '27cfe0f6-253d-4105-a87e-2d8b1b0234c3', // aries.vc.verify.once in the shared react-hooks mock
      role: DidCommDidExchangeRole.Requester,
      state: DidCommDidExchangeState.Completed,
    })

    const oneTimeProofRequest = new DidCommProofExchangeRecord({
      connectionId: oneTimeConnection.id,
      state: DidCommProofState.RequestReceived,
      role: DidCommProofRole.Prover,
      threadId: 'one-time-thread',
      protocolVersion: 'v1',
    })

    const lastingConnection = new DidCommConnectionRecord({
      id: 'lasting-connection',
      outOfBandId: 'bc37583b-cee1-43aa-96f4-b7087b71fbc5', // aries.vc.verify in the shared react-hooks mock
      role: DidCommDidExchangeRole.Requester,
      state: DidCommDidExchangeState.Completed,
    })

    const lastingProofRequest = new DidCommProofExchangeRecord({
      connectionId: lastingConnection.id,
      state: DidCommProofState.RequestReceived,
      role: DidCommProofRole.Prover,
      threadId: 'lasting-thread',
      protocolVersion: 'v1',
    })

    // The email descriptor matches a different record, so each descriptor has to submit its own.
    const recordFor: Record<string, typeof testW3cCredentialRecord> = {
      age: testW3cCredentialRecord,
      email: testW3cCredentialRecord2,
      time: testW3cCredentialRecord,
    }

    const [emailMatch] = anonCredsCredentialsForProofRequest.attributes.email
    const distinctMatches: AnonCredsCredentialsForProofRequest = {
      ...anonCredsCredentialsForProofRequest,
      attributes: {
        ...anonCredsCredentialsForProofRequest.attributes,
        email: [
          {
            ...emailMatch,
            credentialId: testW3cCredentialRecord2.id,
            credentialInfo: {
              ...emailMatch.credentialInfo,
              credentialId: testW3cCredentialRecord2.id,
              attributes: { email: 'test2@email.com' },
            },
          },
        ],
      },
    }

    // Copies, so that a change made in place cannot also change what the tests expect.
    const copyOfCredentialsForRequest = () => ({
      ...difPexCredentialsForRequest,
      requirements: difPexCredentialsForRequest.requirements.map((requirement) => ({
        ...requirement,
        submissionEntry: requirement.submissionEntry.map((entry) => ({
          ...entry,
          verifiableCredentials: [
            { claimFormat: ClaimFormat.LdpVc, credentialRecord: recordFor[entry.inputDescriptorId].clone() },
          ],
        })),
      })),
    })

    const attributeBase = {
      referent: '',
      schemaId: '',
      credentialDefinitionId: 'did:indy:bcovrin:test:TfuPA6whW681GfU6fj1e3k/anoncreds/v0/CLAIM_DEF/462230/latest',
      toJSON: jest.fn(),
    }

    beforeEach(() => {
      jest.clearAllMocks()
      useCredentials.mockReturnValue({ records: [credExRecord] })
      // @ts-expect-error useProofById will be replaced with a mock which does have this method
      useProofById.mockReturnValue(testProofRequest)

      jest.spyOn(Helpers, 'getCredentialDefinitionIdForRecord').mockReturnValue(attributeBase.credentialDefinitionId)
      jest.spyOn(Helpers, 'getCredentialSchemaIdForRecord').mockReturnValue(null)
    })

    test('loading screen displays', async () => {
      const tree = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      const cancelButton = await tree.findByTestId(testIdWithKey('Cancel'))
      const recordLoading = tree.queryByTestId(testIdWithKey('ProofRequestLoading'))
      const cantRespond = tree.queryByText('ProofRequest.YouCantRespond', { exact: false })

      expect(recordLoading || cantRespond).toBeTruthy()
      expect(cancelButton).not.toBeNull()
    })

    test('displays a proof request with all claims available', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue({
        request: { presentationExchange: { presentation_definition: testPresentationDefinition1 } },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue({
        proofFormats: { presentationExchange: difPexCredentialsForRequest },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      getCredentialsForAnonCredsProofRequest.mockResolvedValue(anonCredsCredentialsForProofRequest)

      const { getByText, getByTestId, queryByText, findByText, getAllByText } = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      // Wait for the email value to appear, indicating data has loaded
      await findByText(testEmail)

      const contact = getByText('ContactDetails.AContact', { exact: false })
      const missingInfo = queryByText('ProofRequest.IsRequestingSomethingYouDontHaveAvailable', { exact: false })
      const missingClaim = queryByText('ProofRequest.NotAvailableInYourWallet', { exact: false })
      const emailLabels = getAllByText(/email/i)
      const emailValue = getByText(testEmail)
      const timeValue = getByText(testTime)
      const shareButton = getByTestId(testIdWithKey('Share'))
      const declineButton = getByTestId(testIdWithKey('Decline'))

      expect(contact).not.toBeNull()
      expect(contact).toBeTruthy()
      expect(missingInfo).toBeNull()
      expect(emailLabels.length).toBeGreaterThan(0)
      expect(emailValue).not.toBeNull()
      expect(emailValue).toBeTruthy()
      expect(timeValue).not.toBeNull()
      expect(timeValue).toBeTruthy()
      expect(missingClaim).toBeNull()
      expect(shareButton).not.toBeNull()
      expect(shareButton).toBeEnabled()
      expect(declineButton).not.toBeNull()
    })

    test.each([
      { over: 'no connection', proof: testProofRequest, deleted: [] },
      { over: 'a one-time connection', proof: oneTimeProofRequest, deleted: [[oneTimeConnection.id]] },
      { over: 'a lasting connection', proof: lastingProofRequest, deleted: [] },
    ])('sharing over $over sends the record listed for each descriptor', async ({ proof, deleted }) => {
      const { agent } = useAgent()
      jest.mocked(useProofById).mockReturnValue(proof)
      jest
        .mocked(useConnectionById)
        .mockImplementation((id: string) => [oneTimeConnection, lastingConnection].find((record) => record.id === id))
      const acceptRequest = jest.mocked(agent!.modules.didcomm.proofs.acceptRequest)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue({
        request: { presentationExchange: { presentation_definition: testPresentationDefinition1 } },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockImplementation(async () => ({
        proofFormats: { presentationExchange: copyOfCredentialsForRequest() },
      }))

      jest
        .mocked(getCredentialsForAnonCredsProofRequest)
        .mockImplementation(async () => lodash.cloneDeep(distinctMatches))

      const parentNavigate = jest.fn()
      const ownNavigate = jest.fn()
      const sharedNavigate = jest.mocked(useNavigation().navigate)
      const navigation = { navigate: ownNavigate, getParent: () => ({ navigate: parentNavigate }) } as any
      const errors: unknown[] = []
      const errorSubscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, (error) => errors.push(error))

      const tree = render(
        <BasicAppContext>
          <NetworkProvider>
            <ProofRequest navigation={navigation} proofId={proof.id} />
          </NetworkProvider>
        </BasicAppContext>
      )
      await act(async () => {})

      const expectNoOtherEffect = () => {
        expect(agent!.modules.didcomm.proofs.declineRequest).not.toHaveBeenCalled()
        expect(agent!.modules.didcomm.proofs.sendProblemReport).not.toHaveBeenCalled()
        expect(parentNavigate).not.toHaveBeenCalled()
        expect(ownNavigate).not.toHaveBeenCalled()
        expect(sharedNavigate).not.toHaveBeenCalled()
        expect(errors).toHaveLength(0)
      }

      const deleteById = jest.mocked(agent!.modules.didcomm.connections.deleteById)
      expect(acceptRequest).not.toHaveBeenCalled()
      expect(deleteById).not.toHaveBeenCalled()
      expect(tree.queryByTestId(testIdWithKey('SendingProofRequest'))).toBeNull()
      expectNoOtherEffect()

      await act(async () => {
        fireEvent.press(tree.getByTestId(testIdWithKey('Share')))
      })

      const entryFor = (descriptorId: string) => [
        { claimFormat: ClaimFormat.JwtVc, credentialRecord: recordFor[descriptorId] },
      ]
      expect(acceptRequest).toHaveBeenCalledTimes(1)
      expect(acceptRequest).toHaveBeenCalledWith({
        proofExchangeRecordId: proof.id,
        proofFormats: {
          presentationExchange: {
            credentials: { age: entryFor('age'), email: entryFor('email'), time: entryFor('time') },
          },
        },
      })
      expect(deleteById.mock.calls).toEqual(deleted)
      expect(tree.getByTestId(testIdWithKey('SendingProofRequest'))).toBeTruthy()
      expectNoOtherEffect()
      errorSubscription.remove()
    })

    test('displays a proof request with multiple satisfying credentials', async () => {
      const { agent } = useAgent()
      const testEmail2 = 'test2@email.com'
      const testTime2 = '2023-02-11 20:00:18.180718'
      const testAge2 = '17'

      const { id: credentialId2 } = new DidCommCredentialExchangeRecord({
        createdAt: new Date('2024-02-11 20:00:18.180718'),
        id: '8eba4449-8a85-4954-b11c-e0590f39cbdc',
        role: DidCommCredentialRole.Holder,
        threadId: '1',
        state: DidCommCredentialState.Done,
        credentialAttributes: [
          {
            name: 'email',
            value: testEmail2,
            toJSON: jest.fn(),
          },
          {
            name: 'time',
            value: testTime2,
            toJSON: jest.fn(),
          },
          {
            name: 'age',
            value: testAge2,
            toJSON: jest.fn(),
          },
        ],
        protocolVersion: 'v1',
      })

      const testRetrievedCredentials2 = {
        proofFormats: {
          indy: {
            predicates: {
              age_0: [
                {
                  credentialId: credentialId,
                  revealed: true,
                  credentialInfo: {
                    ...attributeBase,
                    credentialId: credentialId,
                    attributes: { age: testAge },
                  },
                },
                {
                  credentialId: credentialId2,
                  revealed: true,
                  credentialInfo: {
                    ...attributeBase,
                    credentialId: credentialId2,
                    attributes: { age: testAge2 },
                  },
                },
              ],
            },
            attributes: {
              email: [
                {
                  credentialId: credentialId,
                  revealed: true,
                  credentialInfo: {
                    ...attributeBase,
                    credentialId: credentialId,
                    attributes: { email: testEmail },
                  },
                },
                {
                  credentialId: credentialId2,
                  revealed: true,
                  credentialInfo: {
                    ...attributeBase,
                    credentialId: credentialId2,
                    attributes: { email: testEmail2 },
                  },
                },
              ],
              time: [
                {
                  credentialId: credentialId,
                  revealed: true,
                  credentialInfo: {
                    ...attributeBase,
                    attributes: { time: testTime },
                    credentialId: credentialId,
                  },
                },
                {
                  credentialId: credentialId2,
                  revealed: true,
                  credentialInfo: {
                    ...attributeBase,
                    attributes: { time: testTime2 },
                    credentialId: credentialId2,
                  },
                },
              ],
            },
          },
        },
      }

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue({
        request: { presentationExchange: { presentation_definition: testPresentationDefinition1 } },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue({
        proofFormats: { presentationExchange: difPexCredentialsForRequest2 },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      getCredentialsForAnonCredsProofRequest.mockResolvedValue(testRetrievedCredentials2.proofFormats.indy)

      const navigation = useNavigation()

      const { getByText, getByTestId, queryByText, findByTestId, getAllByText } = render(
        <BasicAppContext>
          <ProofRequest navigation={navigation as any} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      // Wait for the change credential option to appear, indicating data has loaded
      await findByTestId(testIdWithKey('ShowCredentialDetails'))

      const changeCredButton = getByText('ProofRequest.ChangeCredential')
      const contact = getByText('ContactDetails.AContact', { exact: false })
      const missingInfo = queryByText('ProofRequest.IsRequestingSomethingYouDontHaveAvailable', { exact: false })
      const missingClaim = queryByText('ProofRequest.NotAvailableInYourWallet', { exact: false })
      const emailLabels = getAllByText(/email/i)
      const emailValue = getByText(testEmail)
      const timeValue = getByText(testTime)
      const shareButton = getByTestId(testIdWithKey('Share'))
      const declineButton = getByTestId(testIdWithKey('Decline'))

      expect(changeCredButton).toBeTruthy()
      expect(contact).not.toBeNull()
      expect(contact).toBeTruthy()
      expect(missingInfo).toBeNull()
      expect(emailLabels.length).toBeGreaterThan(0)
      expect(emailValue).not.toBeNull()
      expect(emailValue).toBeTruthy()
      expect(timeValue).not.toBeNull()
      expect(timeValue).toBeTruthy()
      expect(missingClaim).toBeNull()
      expect(shareButton).not.toBeNull()
      expect(shareButton).toBeEnabled()
      expect(declineButton).not.toBeNull()

      fireEvent.press(changeCredButton)
      expect(navigation.navigate).toBeCalledTimes(1)
    })

    test('displays a proof request with one or more claims not available', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue({
        request: { presentationExchange: { presentation_definition: testPresentationDefinition1 } },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue({
        proofFormats: { presentationExchange: difPexCredentialsForRequest },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      getCredentialsForAnonCredsProofRequest.mockResolvedValue(anonCredsCredentialsForProofRequest)

      const credentialsForRequest: AnonCredsCredentialsForProofRequest = {
        ...anonCredsCredentialsForProofRequest,
        attributes: {
          ...anonCredsCredentialsForProofRequest.attributes,
          time: [],
        },
        predicates: {},
      }

      // @ts-expect-error this method will be replaced with a mock which does have this method
      getCredentialsForAnonCredsProofRequest.mockResolvedValue(credentialsForRequest)

      const tree = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      await waitFor(() => {
        timeTravel(1000)
      })

      const cancelButton = tree.getByTestId(testIdWithKey('Cancel'))

      expect(cancelButton).not.toBeNull()
      expect(cancelButton).not.toBeDisabled()
    })

    test('displays a proof request with one or more predicates not satisfied', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue({
        request: { presentationExchange: { presentation_definition: testPresentationDefinition1 } },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue({
        proofFormats: {
          presentationExchange: {
            requirements: [
              {
                rule: 'pick',
                needsCount: 1,
                submissionEntry: [
                  {
                    inputDescriptorId: 'age',
                    name: undefined,
                    purpose: undefined,
                    verifiableCredentials: [],
                  },
                ],
                isRequirementSatisfied: false,
              },
              {
                rule: 'pick',
                needsCount: 1,
                submissionEntry: [
                  {
                    inputDescriptorId: 'email',
                    name: undefined,
                    purpose: undefined,
                    verifiableCredentials: [{ type: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord }],
                  },
                ],
                isRequirementSatisfied: true,
              },
              {
                rule: 'pick',
                needsCount: 1,
                submissionEntry: [
                  {
                    inputDescriptorId: 'time',
                    name: undefined,
                    purpose: undefined,
                    verifiableCredentials: [{ type: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord }],
                  },
                ],
                isRequirementSatisfied: true,
              },
            ],
          },
        },
      })

      // @ts-expect-error this method will be replaced with a mock which does have this method
      getCredentialsForAnonCredsProofRequest.mockResolvedValue({
        attributes: anonCredsCredentialsForProofRequest.attributes,
        predicates: {
          age_0: [
            {
              credentialId: credentialId,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                credentialId: credentialId,
                attributes: { age: 20 },
              },
            },
          ],
        },
      })

      const tree = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      // Wait for the error message to appear, indicating the component has loaded
      const errorMessage = await tree.findByText('ProofRequest.YouCantRespond', { exact: false })

      const cancelButton = tree.getByTestId(testIdWithKey('Cancel'))

      expect(errorMessage).not.toBeNull()
      expect(errorMessage).toBeTruthy()
      expect(cancelButton).not.toBeNull()
      expect(cancelButton).not.toBeDisabled()
    })
  })
})
