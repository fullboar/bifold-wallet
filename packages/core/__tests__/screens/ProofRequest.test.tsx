import { INDY_PROOF_REQUEST_ATTACHMENT_ID, DidCommRequestPresentationV1Message } from '@credo-ts/anoncreds'
import { useAgent, useConnectionById, useProofById } from '@bifold/react-hooks'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
  DidCommAttachment,
  DidCommAttachmentData,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import '@testing-library/jest-native'
import { cleanup, fireEvent, render, waitFor, act } from '@testing-library/react-native'
import lodash from 'lodash'
import React from 'react'
import { DeviceEventEmitter, EmitterSubscription } from 'react-native'
import { ProofRequestsStackParams, Screens, Stacks, TabStacks } from '../../src/types/navigators'

import { EventTypes } from '../../src/constants'
import { NetworkProvider } from '../../src/contexts/network'
import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import ProofRequest from '../../src/screens/ProofRequest'
import { BifoldError } from '../../src/types/error'
import { testIdWithKey } from '../../src/utils/testable'
// import timeTravel from '../helpers/timetravel'
import { useCredentials } from '../../__mocks__/@bifold/react-hooks'
import { BasicAppContext } from '../helpers/app'
import * as Helpers from '../../src/utils/helpers'
import { StoreContext } from '../../src'
import { testDefaultState } from '../contexts/store'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.useFakeTimers({ legacyFakeTimers: true })
jest.spyOn(global, 'setTimeout')

describe('displays a proof request screen', () => {
  beforeEach(() => {
    jest.clearAllTimers()
    jest.clearAllMocks()
    // jest.resetAllMocks()
  })

  afterEach(() => {
    cleanup()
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
  describe('with a proof request', () => {
    const testEmail = 'test@email.com'
    const testTime = '2022-02-11 20:00:18.180718'
    const testAge = '16'

    const credExRecord = new DidCommCredentialExchangeRecord({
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

    const { id: presentationMessageId } = new DidCommRequestPresentationV1Message({
      comment: 'some comment',
      requestAttachments: [
        new DidCommAttachment({
          id: INDY_PROOF_REQUEST_ATTACHMENT_ID,
          mimeType: 'application/json',
          data: new DidCommAttachmentData({
            json: {
              name: 'test proof request',
              version: '1.0.0',
              nonce: '1',
              requestedAttributes: {
                email: {
                  name: 'email',
                },
                time: {
                  name: 'time',
                },
              },
              requestedPredicates: {
                age: {
                  name: 'age',
                  pType: '<=',
                  pValue: 18,
                },
              },
            },
          }),
        }),
      ],
    })

    const testProofRequest = new DidCommProofExchangeRecord({
      role: DidCommProofRole.Prover,
      connectionId: '',
      threadId: presentationMessageId,
      state: DidCommProofState.RequestReceived,
      protocolVersion: 'V1',
    })

    const attributeBase = {
      referent: '',
      schemaId: '',
      credentialDefinitionId: 'AAAAAAAAAAAAAAAAAAAAAA:3:CL:1234:test',
      toJSON: jest.fn(),
    }

    const testProofFormatData = {
      request: {
        indy: {
          requested_attributes: {
            email: {
              name: 'email',
              restrictions: [
                {
                  cred_def_id: attributeBase.credentialDefinitionId,
                },
              ],
            },
            time: {
              name: 'time',
              restrictions: [
                {
                  cred_def_id: attributeBase.credentialDefinitionId,
                },
              ],
            },
          },
          requested_predicates: {
            age: {
              name: 'age',
              p_type: '<=',
              p_value: 18,
              restrictions: [{ cred_def_id: attributeBase.credentialDefinitionId }],
            },
          },
        },
      },
    }

    const testRetrievedCredentials = {
      proofFormats: {
        indy: {
          predicates: {
            age: [
              {
                credentialId: credentialId,
                revealed: true,
                credentialInfo: {
                  ...attributeBase,
                  credentialId: credentialId,
                  attributes: { age: testAge },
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
            ],
          },
        },
      },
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

      // await waitFor(() => {
      //   timeTravel(1000)
      // })

      const cancelButton = await tree.findByTestId(testIdWithKey('Cancel'))
      const recordLoading = tree.queryByTestId(testIdWithKey('ProofRequestLoading'))
      const cantRespond = tree.queryByText('ProofRequest.YouCantRespond', { exact: false })

      expect(recordLoading || cantRespond).toBeTruthy()
      expect(cancelButton).not.toBeNull()
    })

    test('displays a proof request with all claims available', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue(testRetrievedCredentials)

      const { getByText, getByTestId, queryByText } = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      await waitFor(() => {
        expect(getByText(testEmail)).toBeTruthy()
      })

      const contact = getByText('ContactDetails.AContact', { exact: false })
      const missingInfo = queryByText('ProofRequest.IsRequestingSomethingYouDontHaveAvailable', { exact: false })
      const missingClaim = queryByText('ProofRequest.NotAvailableInYourWallet', { exact: false })
      const emailValue = getByText(testEmail)
      const timeValue = getByText(testTime)
      const shareButton = getByTestId(testIdWithKey('Share'))
      const declineButton = getByTestId(testIdWithKey('Decline'))

      expect(contact).not.toBeNull()
      expect(contact).toBeTruthy()
      expect(missingInfo).toBeNull()
      expect(emailValue).not.toBeNull()
      expect(emailValue).toBeTruthy()
      expect(timeValue).not.toBeNull()
      expect(timeValue).toBeTruthy()
      expect(missingClaim).toBeNull()
      expect(shareButton).not.toBeNull()
      expect(shareButton).toBeEnabled()
      expect(declineButton).not.toBeNull()
    })

    test('displays a proof request with multiple satisfying credentials', async () => {
      const { agent } = useAgent()
      const testEmail2 = 'test2@email.com'
      const testTime2 = '2023-02-11 20:00:18.180718'
      const testAge2 = '17'

      const { id: credentialId2 } = new DidCommCredentialExchangeRecord({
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
              age: [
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
      agent?.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue(testRetrievedCredentials2)

      const navigation = useNavigation()

      const { getByText, getByTestId, queryByText } = render(
        <BasicAppContext>
          <ProofRequest navigation={navigation as any} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      await waitFor(() => {
        expect(getByText(testEmail)).toBeTruthy()
      })

      const changeCredButton = getByText('ProofRequest.ChangeCredential')
      const contact = getByText('ContactDetails.AContact', { exact: false })
      const missingInfo = queryByText('ProofRequest.IsRequestingSomethingYouDontHaveAvailable', { exact: false })
      const missingClaim = queryByText('ProofRequest.NotAvailableInYourWallet', { exact: false })
      const emailValue = getByText(testEmail)
      const timeValue = getByText(testTime)
      const shareButton = getByTestId(testIdWithKey('Share'))
      const declineButton = getByTestId(testIdWithKey('Decline'))

      expect(changeCredButton).not.toBeNull()
      expect(contact).not.toBeNull()
      expect(contact).toBeTruthy()
      expect(missingInfo).toBeNull()
      expect(emailValue).not.toBeNull()
      expect(emailValue).toBeTruthy()
      expect(timeValue).not.toBeNull()
      expect(timeValue).toBeTruthy()
      expect(missingClaim).toBeNull()
      expect(shareButton).not.toBeNull()
      expect(shareButton).toBeEnabled()
      expect(declineButton).not.toBeNull()

      fireEvent(changeCredButton, 'press')
      expect(navigation.navigate).toBeCalledTimes(1)
    })

    test('displays a proof request with one or more claims not available', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue({
        proofFormats: {
          indy: {
            attributes: {
              ...testRetrievedCredentials.proofFormats.indy.attributes,
              time: [],
            },
            predicates: {},
          },
        },
      })
      const tree = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      await waitFor(() => {
        expect(tree.getByText(testEmail)).toBeTruthy()
      })

      const cancelButton = tree.getByTestId(testIdWithKey('Cancel'))

      expect(cancelButton).not.toBeNull()
      expect(cancelButton).not.toBeDisabled()
    })

    test('displays a proof request with one or more predicates not satisfied', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue({
        proofFormats: {
          indy: {
            attributes: testRetrievedCredentials.proofFormats.indy.attributes,
            predicates: {
              age: [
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
          },
        },
      })

      const { getByTestId, findByText } = render(
        <BasicAppContext>
          <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id} />
        </BasicAppContext>
      )

      // Wait for the error message to appear, indicating the component has loaded
      const errorMessage = await findByText('ProofRequest.YouCantRespond', { exact: false })

      const cancelButton = getByTestId(testIdWithKey('Cancel'))

      expect(errorMessage).not.toBeNull()
      expect(errorMessage).toBeTruthy()
      expect(cancelButton).not.toBeNull()
      expect(cancelButton).not.toBeDisabled()
    })

    test('JSON Detail button exists when dev mode is enabled', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue(testRetrievedCredentials)

      const customState = {
        ...testDefaultState,
        preferences: {
          ...testDefaultState.preferences,
          developerModeEnabled: true,
        },
      }
      const tree = render(
        <BasicAppContext>
          <StoreContext.Provider
            value={[
              customState,
              () => {
                return
              },
            ]}
          >
            <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id}></ProofRequest>
          </StoreContext.Provider>
        </BasicAppContext>
      )

      const jsonDetailsButton = await tree.findByTestId(testIdWithKey('JSONDetails'))
      expect(jsonDetailsButton).not.toBeNull()
    })

    test('JSON Details button does not exist when dev mode is disabled', async () => {
      const customState = {
        ...testDefaultState,
        preferences: {
          ...testDefaultState.preferences,
          developerModeEnabled: false,
        },
      }
      const tree = render(
        <BasicAppContext>
          <StoreContext.Provider
            value={[
              customState,
              () => {
                return
              },
            ]}
          >
            <ProofRequest navigation={useNavigation()} proofId={testProofRequest.id}></ProofRequest>
          </StoreContext.Provider>
        </BasicAppContext>
      )
      expect(() => tree.getByTestId(testIdWithKey('JSONDetails'))).toThrow()
    })

    test('JSON Details button navigates', async () => {
      const navigate = jest.fn()
      const navigation = { navigate } as any
      const proof = testProofRequest
      const retrievedCredentials = testRetrievedCredentials.proofFormats.indy

      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.proofs.getCredentialsForRequest.mockResolvedValue(testRetrievedCredentials)

      const customState = {
        ...testDefaultState,
        preferences: {
          ...testDefaultState.preferences,
          developerModeEnabled: true,
        },
      }
      const tree = render(
        <BasicAppContext>
          <StoreContext.Provider
            value={[
              customState,
              () => {
                return
              },
            ]}
          >
            <ProofRequest navigation={navigation} proofId={testProofRequest.id} />
          </StoreContext.Provider>
        </BasicAppContext>
      )
      const jsonDetailsButton = await tree.findByTestId(testIdWithKey('JSONDetails'))

      await act(async () => {
        fireEvent.press(jsonDetailsButton)
        expect(navigation.navigate).toHaveBeenCalledWith(Stacks.ContactStack, {
          screen: Screens.JSONDetails,
          params: {
            jsonBlob:
              '"proof":' +
              JSON.stringify(proof, null, 2) +
              '\n"retrievedCredentials":' +
              JSON.stringify(retrievedCredentials, null, 2),
          },
        })
      })
    })

    describe('sharing, declining and choosing a credential', () => {
      // Out-of-band records in the shared react-hooks mock, picked for their goal codes.
      const verifyOobId = 'bc37583b-cee1-43aa-96f4-b7087b71fbc5' // aries.vc.verify
      const verifyOnceOobId = '27cfe0f6-253d-4105-a87e-2d8b1b0234c3' // aries.vc.verify.once

      const newConnection = (id: string, outOfBandId: string) =>
        new DidCommConnectionRecord({
          id,
          outOfBandId,
          role: DidCommDidExchangeRole.Requester,
          state: DidCommDidExchangeState.Completed,
        })

      const newProofRequest = (connectionId: string, threadId: string) =>
        new DidCommProofExchangeRecord({
          role: DidCommProofRole.Prover,
          connectionId,
          threadId,
          state: DidCommProofState.RequestReceived,
          protocolVersion: 'V1',
        })

      const inState = (proof: DidCommProofExchangeRecord, state: DidCommProofState) =>
        new DidCommProofExchangeRecord({
          id: proof.id,
          role: proof.role,
          connectionId: proof.connectionId,
          threadId: proof.threadId,
          state,
          protocolVersion: proof.protocolVersion,
        })

      const connection = newConnection('lasting-connection', verifyOobId)
      const oneTimeConnection = newConnection('one-time-connection', verifyOnceOobId)
      const connectedProofRequest = newProofRequest(connection.id, 'lasting-thread')
      const oneTimeProofRequest = newProofRequest(oneTimeConnection.id, 'one-time-thread')
      const proofs = [testProofRequest, connectedProofRequest, oneTimeProofRequest]
      const connections = [connection, oneTimeConnection]

      const secondCredentialId = 'second-credential'
      const secondEmail = 'test2@email.com'
      const { attributes, predicates } = testRetrievedCredentials.proofFormats.indy
      const second = <T extends { credentialInfo: object }>(match: T, claims: object) => ({
        ...match,
        credentialId: secondCredentialId,
        credentialInfo: { ...match.credentialInfo, credentialId: secondCredentialId, attributes: claims },
      })
      const two = {
        attributes: {
          email: [attributes.email[0], second(attributes.email[0], { email: secondEmail })],
          time: [attributes.time[0], second(attributes.time[0], { time: '2023-02-11 20:00:18.180718' })],
        },
        predicates: { age: [predicates.age[0], second(predicates.age[0], { age: '17' })] },
      }

      const unanswerable = { attributes: { ...attributes, time: [] }, predicates }

      const shareOf = (proof: DidCommProofExchangeRecord, pick: 0 | 1 = 0) => ({
        proofExchangeRecordId: proof.id,
        proofFormats: {
          indy: {
            attributes: { email: two.attributes.email[pick], time: two.attributes.time[pick] },
            predicates: { age: two.predicates.age[pick] },
            selfAttestedAttributes: {},
          },
        },
      })

      const problemReportOf = (proof: DidCommProofExchangeRecord) => ({
        proofExchangeRecordId: proof.id,
        description: 'ProofRequest.Declined',
      })

      const home = [TabStacks.HomeStack, { screen: Screens.Home }] as const

      const { agent } = useAgent()
      const getFormatData = jest.mocked(agent!.modules.didcomm.proofs.getFormatData)
      const getCredentialsForRequest = jest.mocked(agent!.modules.didcomm.proofs.getCredentialsForRequest)
      const acceptRequest = jest.mocked(agent!.modules.didcomm.proofs.acceptRequest)
      const declineRequest = jest.mocked(agent!.modules.didcomm.proofs.declineRequest)
      const sendProblemReport = jest.mocked(agent!.modules.didcomm.proofs.sendProblemReport)
      const findById = jest.mocked(agent!.modules.didcomm.connections.findById)
      const deleteById = jest.mocked(agent!.modules.didcomm.connections.deleteById)

      // The shared useNavigation() mock has one navigate for the screen and its parent, so these keep them apart.
      const parentNavigate = jest.fn()
      const ownNavigate = jest.fn()
      const pickerGoBack = jest.fn()
      const navigation = { navigate: ownNavigate, getParent: () => ({ navigate: parentNavigate }) } as any
      const sharedNavigate = jest.mocked(useNavigation().navigate)

      type PickerParams = ProofRequestsStackParams[Screens.ProofChangeCredential]

      const screens = (proof: DidCommProofExchangeRecord, picker?: PickerParams) => (
        <BasicAppContext>
          <NetworkProvider>
            <ProofRequest navigation={navigation} proofId={proof.id} />
            {picker && (
              <ProofChangeCredential navigation={{ goBack: pickerGoBack } as any} route={{ params: picker } as any} />
            )}
          </NetworkProvider>
        </BasicAppContext>
      )

      const expectKnownProof = (id: string) => expect(proofs.map((proof) => proof.id)).toContain(id)

      const retrieveCredentials = (indy: object) =>
        getCredentialsForRequest.mockImplementation(
          async ({ proofExchangeRecordId }: { proofExchangeRecordId: string }) => {
            expectKnownProof(proofExchangeRecordId)
            // A copy, so that a change made in place cannot also change what the tests expect.
            return { proofFormats: { indy: lodash.cloneDeep(indy) } } as any
          }
        )

      let errors: BifoldError[]
      let errorSubscription: EmitterSubscription

      const expectNoOperation = (...except: unknown[]) => {
        const operations = [acceptRequest, declineRequest, sendProblemReport, deleteById]
        operations
          .filter((operation) => !except.includes(operation))
          .forEach((operation) => expect(operation).not.toHaveBeenCalled())
      }

      const expectNoNavigation = () => {
        expect(parentNavigate).not.toHaveBeenCalled()
        expect(ownNavigate).not.toHaveBeenCalled()
        expect(sharedNavigate).not.toHaveBeenCalled()
      }

      const expectHomeOnce = () => {
        expect(parentNavigate).toHaveBeenCalledTimes(1)
        expect(parentNavigate).toHaveBeenCalledWith(...home)
        expect(ownNavigate).not.toHaveBeenCalled()
        expect(sharedNavigate).not.toHaveBeenCalled()
      }

      const renderRequest = async (proof = testProofRequest) => {
        const tree = render(screens(proof))
        await act(async () => {})

        expectNoOperation()
        expectNoNavigation()
        expect(errors).toHaveLength(0)

        return tree
      }

      type Tree = Awaited<ReturnType<typeof renderRequest>>

      const press = async (tree: Tree, key: string) => {
        await act(async () => {
          fireEvent.press(tree.getByTestId(testIdWithKey(key)))
        })
      }

      const shown = (tree: Tree, key: string) => tree.queryByTestId(testIdWithKey(key)) !== null

      // The hook mock cannot re-render the screen as the real hook does, so this does it.
      const showRecord = async (tree: Tree, proof: DidCommProofExchangeRecord) => {
        jest.mocked(useProofById).mockReturnValue(proof)
        tree.rerender(screens(proof))
        await act(async () => {})
      }

      beforeEach(() => {
        jest.mocked(useProofById).mockImplementation((id) => proofs.find((proof) => proof.id === id))
        jest
          .mocked(useConnectionById)
          .mockImplementation((id: string) => connections.find((record) => record.id === id))
        findById.mockImplementation(async (id: string) => connections.find((record) => record.id === id) ?? null)
        getFormatData.mockImplementation(async (id: string) => {
          expectKnownProof(id)
          return testProofFormatData as any
        })
        retrieveCredentials(testRetrievedCredentials.proofFormats.indy)
        errors = []
        errorSubscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, (error: BifoldError) =>
          errors.push(error)
        )
      })

      afterEach(() => {
        errorSubscription.remove()
        // clearAllMocks keeps unused "once" values, which would leak into the next test.
        jest.mocked(useConnectionById).mockReset()
        findById.mockReset().mockResolvedValue(null)
        acceptRequest.mockReset()
        declineRequest.mockReset()
        sendProblemReport.mockReset()
      })

      test('sharing sends the listed credential for this exchange', async () => {
        const tree = await renderRequest()
        expect(shown(tree, 'SendingProofRequest')).toBe(false)

        await press(tree, 'Share')

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(testProofRequest))
        expectNoOperation(acceptRequest)
        expect(shown(tree, 'SendingProofRequest')).toBe(true)
        expect(errors).toHaveLength(0)
        expectNoNavigation()

        await press(tree, 'BackToHome')

        expect(sharedNavigate).toHaveBeenCalledTimes(1)
        expect(sharedNavigate).toHaveBeenCalledWith(...home)
        expect(parentNavigate).not.toHaveBeenCalled()
        expect(ownNavigate).not.toHaveBeenCalled()
        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expectNoOperation(acceptRequest)
      })

      test('sharing over a lasting connection keeps the connection', async () => {
        const tree = await renderRequest(connectedProofRequest)

        await press(tree, 'Share')

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(connectedProofRequest))
        expectNoOperation(acceptRequest)
        expect(errors).toHaveLength(0)
        expectNoNavigation()
      })

      test('sharing over a one-time connection then deletes that connection', async () => {
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Share')

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(oneTimeProofRequest))
        expect(deleteById).toHaveBeenCalledTimes(1)
        expect(deleteById).toHaveBeenCalledWith(oneTimeConnection.id)
        expect(acceptRequest.mock.invocationCallOrder[0]).toBeLessThan(deleteById.mock.invocationCallOrder[0])
        expectNoOperation(acceptRequest, deleteById)
        expect(errors).toHaveLength(0)
        expectNoNavigation()
      })

      test('a failed share reports error 1027, closes the pending modal and can be retried', async () => {
        let rejectShare: (reason: Error) => void = () => {}
        acceptRequest.mockImplementationOnce(
          () =>
            new Promise<never>((_resolve, reject) => {
              rejectShare = reject
            })
        )
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Share')

        expect(shown(tree, 'SendingProofRequest')).toBe(true)
        expect(errors).toHaveLength(0)

        await act(async () => rejectShare(new Error('share failed')))

        expect(errors).toHaveLength(1)
        expect(errors[0]).toMatchObject({
          code: 1027,
          title: 'Error.Title1027',
          description: 'Error.Message1027',
          message: 'share failed',
        })
        expect(shown(tree, 'SendingProofRequest')).toBe(false)
        expectNoOperation(acceptRequest)
        expectNoNavigation()

        await press(tree, 'Share')

        expect(acceptRequest).toHaveBeenCalledTimes(2)
        expect(acceptRequest).toHaveBeenNthCalledWith(1, shareOf(oneTimeProofRequest))
        expect(acceptRequest).toHaveBeenNthCalledWith(2, shareOf(oneTimeProofRequest))
        expect(deleteById).toHaveBeenCalledTimes(1)
        expect(deleteById).toHaveBeenCalledWith(oneTimeConnection.id)
        expectNoOperation(acceptRequest, deleteById)
        expect(shown(tree, 'SendingProofRequest')).toBe(true)
        expect(errors).toHaveLength(1)
        expectNoNavigation()
      })

      // Pins #41: one failed share should not show a second error.
      test('a failed share whose record has moved on shows two errors', async () => {
        acceptRequest.mockRejectedValueOnce(new Error('share failed'))
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Share')

        expect(errors).toHaveLength(1)
        expect(errors[0]).toMatchObject({ code: 1027, message: 'share failed' })
        expect(shown(tree, 'SendingProofRequest')).toBe(false)
        expect(shown(tree, 'Global.TryAgain')).toBe(false)

        await showRecord(tree, inState(oneTimeProofRequest, DidCommProofState.PresentationSent))

        expect(errors).toHaveLength(1)
        expect(shown(tree, 'Global.TryAgain')).toBe(true)
        expect(tree.getByText('Error.Title1027')).toBeTruthy()
        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(oneTimeProofRequest))
        expectNoOperation(acceptRequest)
        expectNoNavigation()
      })

      // Pins #41: a successful share should not draw an error box.
      test('after a share, the sent record shows the sent message over an error box', async () => {
        const tree = await renderRequest()

        await press(tree, 'Share')
        expect(shown(tree, 'Global.TryAgain')).toBe(false)
        await showRecord(tree, inState(testProofRequest, DidCommProofState.PresentationSent))

        expect(shown(tree, 'SentProofRequest')).toBe(true)
        expect(shown(tree, 'SendingProofRequest')).toBe(false)
        expect(shown(tree, 'Global.TryAgain')).toBe(true)
        expect(errors).toHaveLength(0)
        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(testProofRequest))
        expectNoOperation(acceptRequest)
        expectNoNavigation()
      })

      test('pressing decline asks first, and cancelling declines nothing', async () => {
        const tree = await renderRequest()

        await press(tree, 'Decline')

        expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
        expectNoOperation()
        expectNoNavigation()

        await press(tree, 'CancelDeclineButton')

        expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
        expectNoOperation()
        expect(findById).not.toHaveBeenCalled()
        expect(errors).toHaveLength(0)
        expectNoNavigation()
      })

      test('confirming without a connection declines this exchange, then goes home', async () => {
        const tree = await renderRequest()

        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')

        expect(findById).toHaveBeenCalledTimes(1)
        expect(findById).toHaveBeenCalledWith('')
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: testProofRequest.id })
        expectNoOperation(declineRequest)
        expectHomeOnce()
        expect(declineRequest.mock.invocationCallOrder[0]).toBeLessThan(parentNavigate.mock.invocationCallOrder[0])
        expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
        expect(errors).toHaveLength(0)
      })

      test('with a connection, a problem report goes out before the decline', async () => {
        const tree = await renderRequest(connectedProofRequest)

        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')

        expect(findById).toHaveBeenCalledTimes(1)
        expect(findById).toHaveBeenCalledWith(connection.id)
        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(connectedProofRequest))
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: connectedProofRequest.id })
        expect(sendProblemReport.mock.invocationCallOrder[0]).toBeLessThan(declineRequest.mock.invocationCallOrder[0])
        expectNoOperation(sendProblemReport, declineRequest)
        expectHomeOnce()
        expect(errors).toHaveLength(0)
      })

      test('declining over a one-time connection then deletes that connection', async () => {
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')

        expect(findById).toHaveBeenCalledTimes(1)
        expect(findById).toHaveBeenCalledWith(oneTimeConnection.id)
        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(oneTimeProofRequest))
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: oneTimeProofRequest.id })
        expect(deleteById).toHaveBeenCalledTimes(1)
        expect(deleteById).toHaveBeenCalledWith(oneTimeConnection.id)
        expect(sendProblemReport.mock.invocationCallOrder[0]).toBeLessThan(declineRequest.mock.invocationCallOrder[0])
        expect(declineRequest.mock.invocationCallOrder[0]).toBeLessThan(deleteById.mock.invocationCallOrder[0])
        expectNoOperation(sendProblemReport, declineRequest, deleteById)
        expectHomeOnce()
        expect(errors).toHaveLength(0)
      })

      test('the declined record arriving after a decline does not go home a second time', async () => {
        const tree = await renderRequest()

        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')
        expectHomeOnce()

        await showRecord(tree, inState(testProofRequest, DidCommProofState.Declined))

        expectHomeOnce()
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: testProofRequest.id })
        expectNoOperation(declineRequest)
        expect(shown(tree, 'Global.TryAgain')).toBe(false)
        expect(errors).toHaveLength(0)
      })

      // Pins #40: a failed decline should not go home.
      test('a failed decline reports error 1028 and still goes home', async () => {
        declineRequest.mockRejectedValueOnce(new Error('decline failed'))
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')

        expect(errors).toHaveLength(1)
        expect(errors[0]).toMatchObject({
          code: 1028,
          title: 'Error.Title1028',
          description: 'Error.Message1028',
          message: 'decline failed',
        })
        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(oneTimeProofRequest))
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: oneTimeProofRequest.id })
        expectNoOperation(sendProblemReport, declineRequest)
        expectHomeOnce()
        expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      })

      // Pins #40: a failed problem report should not skip the decline and go home.
      test('a failed problem report skips the decline, reports error 1028 and still goes home', async () => {
        sendProblemReport.mockRejectedValueOnce(new Error('report failed'))
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')

        expect(errors).toHaveLength(1)
        expect(errors[0]).toMatchObject({
          code: 1028,
          title: 'Error.Title1028',
          description: 'Error.Message1028',
          message: 'report failed',
        })
        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(oneTimeProofRequest))
        expectNoOperation(sendProblemReport)
        expectHomeOnce()
        expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      })

      test('cancelling a request that cannot be answered declines it, then goes home on done', async () => {
        retrieveCredentials(unanswerable)
        const tree = await renderRequest()
        expect(shown(tree, 'Share')).toBe(false)

        await press(tree, 'Cancel')

        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(testProofRequest))
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: testProofRequest.id })
        expect(sendProblemReport.mock.invocationCallOrder[0]).toBeLessThan(declineRequest.mock.invocationCallOrder[0])
        expectNoOperation(sendProblemReport, declineRequest)
        expect(errors).toHaveLength(0)
        expectNoNavigation()

        await showRecord(tree, inState(testProofRequest, DidCommProofState.Declined))
        expectNoNavigation()

        await press(tree, 'Done')

        expectHomeOnce()
        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expectNoOperation(sendProblemReport, declineRequest)
      })

      test('cancelling over a lasting connection keeps the connection', async () => {
        retrieveCredentials(unanswerable)
        const tree = await renderRequest(connectedProofRequest)

        await press(tree, 'Cancel')

        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(connectedProofRequest))
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: connectedProofRequest.id })
        expect(sendProblemReport.mock.invocationCallOrder[0]).toBeLessThan(declineRequest.mock.invocationCallOrder[0])
        expectNoOperation(sendProblemReport, declineRequest)
        expect(errors).toHaveLength(0)
        expectNoNavigation()
      })

      test('cancelling over a one-time connection then deletes that connection', async () => {
        retrieveCredentials(unanswerable)
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Cancel')

        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(sendProblemReport).toHaveBeenCalledWith(problemReportOf(oneTimeProofRequest))
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: oneTimeProofRequest.id })
        expect(deleteById).toHaveBeenCalledTimes(1)
        expect(deleteById).toHaveBeenCalledWith(oneTimeConnection.id)
        expect(declineRequest.mock.invocationCallOrder[0]).toBeLessThan(deleteById.mock.invocationCallOrder[0])
        expectNoOperation(sendProblemReport, declineRequest, deleteById)
        expect(errors).toHaveLength(0)
        expectNoNavigation()
      })

      test('a failed cancel reports error 1028 and keeps the connection', async () => {
        declineRequest.mockRejectedValueOnce(new Error('cancel failed'))
        retrieveCredentials(unanswerable)
        const tree = await renderRequest(oneTimeProofRequest)

        await press(tree, 'Cancel')

        expect(errors).toHaveLength(1)
        expect(errors[0]).toMatchObject({
          code: 1028,
          title: 'Error.Title1028',
          description: 'Error.Message1028',
          message: 'cancel failed',
        })
        expect(sendProblemReport).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledTimes(1)
        expect(declineRequest).toHaveBeenCalledWith({ proofExchangeRecordId: oneTimeProofRequest.id })
        expectNoOperation(sendProblemReport, declineRequest)
        expectNoNavigation()
      })

      test('sharing without choosing sends the first of two credentials', async () => {
        retrieveCredentials(two)
        const tree = await renderRequest()

        await press(tree, 'Share')

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(testProofRequest, 0))
        expectNoOperation(acceptRequest)
        expect(errors).toHaveLength(0)
        expectNoNavigation()
      })

      test('choosing the other credential in the picker changes what is shared', async () => {
        retrieveCredentials(two)
        const tree = await renderRequest()
        expect(tree.getByText(testEmail)).toBeTruthy()
        expect(tree.queryByText(secondEmail)).toBeNull()

        await press(tree, 'ChangeCredential')

        expect(parentNavigate).toHaveBeenCalledTimes(1)
        expect(parentNavigate).toHaveBeenCalledWith(Stacks.ProofRequestsStack, {
          screen: Screens.ProofChangeCredential,
          params: {
            selectedCred: credentialId,
            altCredentials: [credentialId, secondCredentialId],
            proofId: testProofRequest.id,
            onCredChange: expect.any(Function),
          },
        })
        expect(ownNavigate).not.toHaveBeenCalled()
        expect(sharedNavigate).not.toHaveBeenCalled()
        expectNoOperation()

        tree.rerender(screens(testProofRequest, parentNavigate.mock.calls[0][1].params))
        await act(async () => {})
        expect(pickerGoBack).not.toHaveBeenCalled()
        await press(tree, `select:${secondCredentialId}`)

        expect(pickerGoBack).toHaveBeenCalledTimes(1)
        expectNoOperation()

        tree.rerender(screens(testProofRequest))
        await act(async () => {})
        expect(tree.getByText(secondEmail)).toBeTruthy()
        expect(tree.queryByText(testEmail)).toBeNull()

        await press(tree, 'Share')

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(shareOf(testProofRequest, 1))
        expectNoOperation(acceptRequest)
        expect(errors).toHaveLength(0)
        expect(parentNavigate).toHaveBeenCalledTimes(1)
        expect(ownNavigate).not.toHaveBeenCalled()
        expect(sharedNavigate).not.toHaveBeenCalled()
      })
    })
  })
})
