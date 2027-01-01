/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useAgent,
  useConnections,
  useCredentialById,
  useCredentialByState,
  useProofById,
  useProofByState,
} from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommOutOfBandInvitation,
  DidCommOutOfBandRecord,
  DidCommOutOfBandRole,
  DidCommOutOfBandState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { CommonActions, useNavigation } from '@react-navigation/native'
import { fireEvent, render, waitFor, act } from '@testing-library/react-native'
import React, { useMemo, useSyncExternalStore } from 'react'
import { DeviceEventEmitter, EmitterSubscription } from 'react-native'
import Toast from 'react-native-toast-message'
import { ReactTestInstance } from 'react-test-renderer'
import { container } from 'tsyringe'

import { ToastType } from '../../src/components/toast/BaseToast'
import { HistoryCardType } from '../../src/modules/history/types'
import { AttestationEventTypes } from '../../src/types/attestation'
import { BifoldError } from '../../src/types/error'
import { EventTypes } from '../../src/constants'
import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import ConnectionModal from '../../src/screens/Connection'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import networkContext from '../contexts/network'
import timeTravel from '../helpers/timetravel'
import { BasicAppContext, CustomBasicAppContext } from '../helpers/app'
import { collectErrors } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'

jest.useFakeTimers({ legacyFakeTimers: true })

describe('Connection Screen', () => {
  beforeEach(() => {
    jest.clearAllTimers()
    jest.clearAllMocks()
  })

  test('Renders and updates after delay', async () => {
    const oobRecordId = '979c6c76-2885-4315-842b-2080a76bad13'

    const element = (
      <BasicAppContext>
        <ConnectionModal navigation={useNavigation()} route={{ params: { oobRecordId } } as any} />
      </BasicAppContext>
    )
    const { getByTestId } = render(element)

    expect(() => {
      getByTestId(testIdWithKey('SlowLoadTitle'))
    }).toThrow('Unable to find an element with testID: com.ariesbifold:id/SlowLoadTitle')

    await waitFor(() => {
      timeTravel(10000)
    })

    const label = getByTestId(testIdWithKey('SlowLoadTitle'))
    expect(label).not.toBeNull()
  })

  test('Cancel navigates Home', async () => {
    const oobRecordId = '65baae8b-2284-4e62-8d14-aa273cda78ca'

    const navigation = useNavigation()
    const element = (
      <BasicAppContext>
        <ConnectionModal navigation={useNavigation()} route={{ params: { oobRecordId } } as any} />
      </BasicAppContext>
    )

    const { getByTestId } = render(element)
    const dismissButton = getByTestId(testIdWithKey('Cancel'))
    fireEvent(dismissButton, 'press')

    expect(navigation.navigate).toBeCalledTimes(1)
    expect(navigation.navigate).toBeCalledWith('Tab Home Stack', { screen: 'Home' })
    // @ts-expect-error This is a mock object and the fn exists
    expect(navigation.replace).toBeCalledTimes(0)
    expect(navigation.getParent()?.dispatch).toBeCalledTimes(0)
  })

  describe('where the user goes after connecting', () => {
    // The shared mock gives the screen and its parent the same functions, so the block brings its own.
    const own = {
      navigate: jest.fn(),
      dispatch: jest.fn(),
      replace: jest.fn(),
      reset: jest.fn(),
      setOptions: jest.fn(),
    }
    const parent = { navigate: jest.fn(), dispatch: jest.fn(), replace: jest.fn(), reset: jest.fn() }
    const navigation = { ...own, getParent: () => parent } as any
    const shared = useNavigation() as any
    const resetAction = jest.mocked(CommonActions.reset)
    const showToast = jest.spyOn(Toast, 'show')
    const { agent } = useAgent()
    const findOob = jest.mocked(agent!.modules.didcomm.oob.findById)
    const getAllConnections = jest.mocked(agent!.modules.didcomm.connections.getAll)
    const listedConnections = useConnections()
    const getFormatData = agent!.modules.didcomm.proofs.getFormatData as jest.Mock
    const getCredentials = agent!.modules.didcomm.proofs.getCredentialsForRequest as jest.Mock
    const { credentials } = agent!.modules.didcomm.credentials as unknown as {
      credentials: DidCommCredentialExchangeRecord[]
    }
    const sharedCredentials = [...credentials]

    beforeEach(() => {
      // The shared mock's reset returns undefined, which leaves no destination to check.
      resetAction.mockImplementation((state) => ({ type: 'RESET', payload: state }) as any)
      showToast.mockImplementation(jest.fn())
    })

    afterEach(() => {
      resetAction.mockReset()
      jest.mocked(useConnections).mockReturnValue(listedConnections)
      getFormatData.mockReset()
      getCredentials.mockReset()
      credentials.splice(0, credentials.length, ...sharedCredentials)
    })

    afterAll(() => {
      showToast.mockRestore()
    })

    const chatOff = () => {
      const context = new MainContainer(container.createChildContainer()).init()
      const config = context.resolve(TOKENS.CONFIG)
      context.container.registerInstance(TOKENS.CONFIG, { ...config, enableChat: false })
      return context
    }

    const chat = (connectionId: string) => ({
      type: 'RESET',
      payload: { index: 1, routes: [{ name: Stacks.TabStack }, { name: Screens.Chat, params: { connectionId } }] },
    })

    const expectNoNavigation = (...except: unknown[]) => {
      const actions = [own, parent, shared].flatMap(({ navigate, dispatch, replace, reset }) => [
        navigate,
        dispatch,
        replace,
        reset,
      ])
      actions.filter((action) => !except.includes(action)).forEach((action) => expect(action).not.toHaveBeenCalled())
    }

    const expectOnlyAskedFor = (lookup: unknown, id: string) => {
      const { calls } = (lookup as jest.Mock).mock
      expect(calls.length).toBeGreaterThan(0)
      calls.forEach((call: unknown[]) => expect(call[0]).toBe(id))
    }

    // Without these answers the proof screen still renders, saying the user cannot respond.
    const answerProofLookups = (proofId: string) => {
      const answer = async (id: string, value: object) => {
        if (id !== proofId) {
          throw new Error('unexpected proof id')
        }
        return value
      }
      const match = { credentialId: 'matching-credential', credentialInfo: { attributes: { email: 'a@b.ca' } } }

      getFormatData.mockImplementation((id: string) =>
        answer(id, { request: { indy: { requested_attributes: { email: { name: 'email' } } } } })
      )
      getCredentials.mockImplementation(({ proofExchangeRecordId }) =>
        answer(proofExchangeRecordId, { proofFormats: { indy: { attributes: { email: [match] }, predicates: {} } } })
      )
    }

    // Added for one test at a time, as every offer in the shared list shows on the home screen too.
    const receiveOffer = (props: { id: string; threadId: string; connectionId?: string }) => {
      const offer = new DidCommCredentialExchangeRecord({
        ...props,
        state: DidCommCredentialState.OfferReceived,
        role: DidCommCredentialRole.Holder,
        protocolVersion: 'v1',
      })
      credentials.push(offer)
      return offer
    }

    const connect = async (oobRecordId: string, context?: ReturnType<typeof chatOff>) => {
      const screen = <ConnectionModal navigation={navigation} route={{ params: { oobRecordId } } as any} />
      const tree = render(
        context ? (
          <CustomBasicAppContext container={context}>{screen}</CustomBasicAppContext>
        ) : (
          <BasicAppContext>{screen}</BasicAppContext>
        )
      )

      expectNoNavigation()
      expect(showToast).not.toHaveBeenCalled()
      expect(tree.getByTestId(testIdWithKey('ConnectionLoading'))).toBeTruthy()

      await act(async () => {})

      expectOnlyAskedFor(findOob, oobRecordId)
      return tree
    }

    const later = async () => {
      await act(async () => {
        jest.advanceTimersByTime(1000)
      })
    }

    const expectLoadingGone = (tree: ReturnType<typeof render>) => {
      expect(tree.queryByTestId(testIdWithKey('ConnectionLoading'))).toBeNull()
    }

    const expectChatOnce = (connectionId: string) => {
      expect(resetAction).toHaveBeenCalledTimes(1)
      expect(parent.dispatch).toHaveBeenCalledTimes(1)
      expect(parent.dispatch).toHaveBeenCalledWith(chat(connectionId))
      expectNoNavigation(parent.dispatch)
      expect(own.setOptions).not.toHaveBeenCalled()
      expect(showToast).not.toHaveBeenCalled()
    }

    const expectHomeOnce = () => {
      expect(parent.navigate).toHaveBeenCalledTimes(1)
      expect(parent.navigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
      expectNoNavigation(parent.navigate)
      expect(resetAction).not.toHaveBeenCalled()
      expect(showToast).toHaveBeenCalledTimes(1)
      expect(showToast).toHaveBeenCalledWith({ type: ToastType.Success, text1: 'Connection.ConnectionCompleted' })
    }

    const expectShownInPlace = (
      tree: ReturnType<typeof render>,
      title: 'Screens.CredentialOffer' | 'Screens.ProofRequest'
    ) => {
      expectNoNavigation()
      expect(resetAction).not.toHaveBeenCalled()
      expect(showToast).not.toHaveBeenCalled()
      expect(own.setOptions).toHaveBeenCalledTimes(1)
      expect(own.setOptions).toHaveBeenCalledWith({ title })
      expectLoadingGone(tree)
    }

    const expectOffer = (tree: ReturnType<typeof render>, credentialId: string) => {
      expect(tree.getByTestId(testIdWithKey('AcceptCredentialOffer'))).toBeTruthy()
      expect(tree.getByTestId(testIdWithKey('HeaderText'))).toBeTruthy()
      expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).toBeNull()
      expectOnlyAskedFor(useCredentialById, credentialId)
      expect(useProofById).not.toHaveBeenCalled()
      expectShownInPlace(tree, 'Screens.CredentialOffer')
    }

    const expectProofRequest = (tree: ReturnType<typeof render>, proofId: string) => {
      expect(tree.getByTestId(testIdWithKey('HeaderText'))).toBeTruthy()
      expect(tree.queryByTestId(testIdWithKey('ProofRequestLoading'))).toBeNull()
      expect(tree.queryByText('ProofRequest.YouCantRespond', { exact: false })).toBeNull()
      expectOnlyAskedFor(useProofById, proofId)
      expect(useCredentialById).not.toHaveBeenCalled()
      expectShownInPlace(tree, 'Screens.ProofRequest')
    }

    describe.each([
      ['no goal code', 'd1036d48-4b88-4f63-9d7e-b4b0476f8108', '3712d956-7731-428b-bcbb-127c0f6d615d'],
      [
        'a goal code the wallet does not handle',
        '6e739679-db69-4228-9fdf-d1b8cc2431aa',
        'c426f2dc-0ffc-4252-b7d6-2304755f84d9',
      ],
    ])('%s', (_, oobRecordId, connectionId) => {
      test('with chat on, opens the chat with the new contact', async () => {
        const tree = await connect(oobRecordId)

        expectChatOnce(connectionId)
        expect(getAllConnections).not.toHaveBeenCalled()
        expectLoadingGone(tree)
        await later()
        expectChatOnce(connectionId)
      })

      test('with chat off, goes home and says the connection is complete', async () => {
        const tree = await connect(oobRecordId, chatOff())

        expectHomeOnce()
        expectLoadingGone(tree)
        await later()
        expectHomeOnce()
      })
    })

    test('with chat on, a connection the hook has not listed yet is found through the agent', async () => {
      const noneListed = { records: [] } as any
      jest.mocked(useConnections).mockReturnValue(noneListed)

      const tree = await connect('d1036d48-4b88-4f63-9d7e-b4b0476f8108')

      expect(getAllConnections).toHaveBeenCalled()
      expectChatOnce('3712d956-7731-428b-bcbb-127c0f6d615d')
      expectLoadingGone(tree)
      await later()
      expectChatOnce('3712d956-7731-428b-bcbb-127c0f6d615d')
    })

    test('an offer goal code shows the offer from the new contact and goes nowhere', async () => {
      const tree = await connect('b8aaa6fe-47c9-4ed8-8cb9-96299e4e0109')

      expectOffer(tree, '99bbf805-fc82-44dc-82eb-e3eb1e7f8ab7')
      await later()
      expectOffer(tree, '99bbf805-fc82-44dc-82eb-e3eb1e7f8ab7')
    })

    test.each([
      ['aries.vc.verify', 'bc37583b-cee1-43aa-96f4-b7087b71fbc5', 'c54dfe4e-925d-4b9a-9f2c-2adeb308c5de'],
      ['aries.vc.verify.once', '27cfe0f6-253d-4105-a87e-2d8b1b0234c3', 'bbbf9c83-7930-4c97-944f-9b6adbbc8f49'],
    ])('%s shows the proof request from the new contact and goes nowhere', async (_, oobRecordId, proofId) => {
      answerProofLookups(proofId)
      const tree = await connect(oobRecordId)

      expectProofRequest(tree, proofId)
      await later()
      expectProofRequest(tree, proofId)
    })

    test('the proof request with no connection is tied to its proof by thread id', async () => {
      const oob = await agent!.modules.didcomm.oob.findById('548ee21c-5b98-4eeb-8fe0-5a5019a5f4a5')
      const proof = useProofById('5658ee3f-04dc-487a-8524-3e070c820b8e')

      expect(oob!.getTags().invitationRequestsThreadIds).toEqual([proof!.threadId])
    })

    test('a proof request with no connection is shown and goes nowhere', async () => {
      answerProofLookups('5658ee3f-04dc-487a-8524-3e070c820b8e')
      const tree = await connect('548ee21c-5b98-4eeb-8fe0-5a5019a5f4a5')

      expectProofRequest(tree, '5658ee3f-04dc-487a-8524-3e070c820b8e')
      await later()
      expectProofRequest(tree, '5658ee3f-04dc-487a-8524-3e070c820b8e')
    })

    test('an offer on a reused connection is shown and goes nowhere', async () => {
      const oobRecordId = '0f4f0b52-7c1a-4a6e-9a55-3a8f0d2c6b14'
      const offerId = '8a2e5c17-f3b4-49d0-9e76-1c0b84d3a25f'
      // On the connection of the invitation with no goal code.
      const offer = receiveOffer({
        id: offerId,
        threadId: 'e7b2a9d4-6c10-4d83-b5f7-91a0c3e84d25',
        connectionId: '3712d956-7731-428b-bcbb-127c0f6d615d',
      })
      const oob = await agent!.modules.didcomm.oob.findById(oobRecordId)
      const invitations = (records: { outOfBandId?: string }[]) => records.map((record) => record.outOfBandId)
      const earlier = listedConnections.records.find((record) => record.id === offer.connectionId)

      expect(oob!.reuseConnectionId).toBeUndefined()
      expect(earlier?.invitationDid).toBeDefined()
      expect(oob!.outOfBandInvitation.invitationDids[0]).toBe(earlier?.invitationDid)
      expect(oob!.getTags().invitationRequestsThreadIds).toEqual([offer.threadId])
      expect(earlier?.outOfBandId).toBe('d1036d48-4b88-4f63-9d7e-b4b0476f8108')
      expect(invitations(useConnections().records)).not.toContain(oobRecordId)
      expect(invitations(await agent!.modules.didcomm.connections.getAll())).not.toContain(oobRecordId)

      const tree = await connect(oobRecordId)

      expectOffer(tree, offerId)
      await later()
      expectOffer(tree, offerId)
    })

    describe('a cancel while a workflow covers the proof request', () => {
      const { declineRequest, sendProblemReport, acceptRequest } = agent!.modules.didcomm.proofs
      const findConnection = jest.mocked(agent!.modules.didcomm.connections.findById)
      const { deleteById: deleteConnection } = agent!.modules.didcomm.connections
      const home = [TabStacks.HomeStack, { screen: Screens.Home }]

      const emit = (event: string, payload?: object) =>
        act(async () => {
          DeviceEventEmitter.emit(event, payload)
        })

      const withMonitor = () => {
        const wiring = wiringContainer({ config: { autoRedirectConnectionToHome: true } })
        wiring.context.container.registerInstance(TOKENS.UTIL_ATTESTATION_MONITOR, {})
        return wiring
      }

      const pressCancel = (tree: ReturnType<typeof render>) =>
        act(async () => {
          fireEvent.press(tree.getByTestId(testIdWithKey('Cancel')))
        })

      const expectBlank = (tree: ReturnType<typeof render>) => {
        const drawn = ['ConnectionLoading', 'ProofRequestLoading', 'Cancel', 'HeaderText', 'Share']
        drawn.forEach((key) => expect(tree.queryByTestId(testIdWithKey(key))).toBeNull())
      }

      const expectNothingSent = () => {
        const calls = [declineRequest, sendProblemReport, acceptRequest, deleteConnection]
        calls.forEach((call) => expect(call).not.toHaveBeenCalled())
      }

      beforeEach(() => {
        // The shared mock finds nothing, which would skip both the history entry and a problem report.
        findConnection.mockImplementation(
          (async (id: string) => listedConnections.records.find((record) => record.id === id) ?? null) as any
        )
      })

      afterEach(() => {
        findConnection.mockReset()
        findConnection.mockResolvedValue(undefined as any)
      })

      test('two fast Cancels go home once and decline nothing', async () => {
        // Never answered, so the proof request would draw its own loading view, whose Cancel declines.
        getFormatData.mockReturnValue(new Promise(() => {}))
        getCredentials.mockReturnValue(new Promise(() => {}))
        const tree = await connect('27cfe0f6-253d-4105-a87e-2d8b1b0234c3', withMonitor().context)

        expect(tree.getByTestId(testIdWithKey('ProofRequestLoading'))).toBeTruthy()

        await emit(AttestationEventTypes.Started)

        expect(tree.getByTestId(testIdWithKey('ConnectionLoading'))).toBeTruthy()

        await pressCancel(tree)
        const second = tree.queryByTestId(testIdWithKey('Cancel'))
        await act(async () => {
          if (second) {
            fireEvent.press(second)
          }
        })
        await later()

        expectNothingSent()
        expect(parent.navigate.mock.calls).toEqual([home])
        expect(second).toBeNull()
        expectBlank(tree)

        await emit(AttestationEventTypes.Completed)
        await emit(AttestationEventTypes.Started)
        await act(async () => {
          jest.advanceTimersByTime(30_000)
        })

        expect(parent.navigate.mock.calls).toEqual([home])
        expectNothingSent()
        expectBlank(tree)
      })

      const failure = new BifoldError('title', 'description', 'message', 1)

      test.each([
        AttestationEventTypes.FailedHandleProof,
        AttestationEventTypes.FailedHandleOffer,
        AttestationEventTypes.FailedRequestCredential,
      ])('%s raises its error once and brings the proof request back to share', async (event) => {
        const { errors, stop } = collectErrors()
        const proofId = 'c54dfe4e-925d-4b9a-9f2c-2adeb308c5de'
        answerProofLookups(proofId)
        const tree = await connect('bc37583b-cee1-43aa-96f4-b7087b71fbc5', withMonitor().context)
        await emit(AttestationEventTypes.Started)

        expect(tree.getByTestId(testIdWithKey('ConnectionLoading'))).toBeTruthy()

        await emit(event, failure)
        await later()
        stop()

        expect(errors).toHaveLength(1)
        expect(errors[0]).toBe(failure)
        expect(tree.queryByTestId(testIdWithKey('ConnectionLoading'))).toBeNull()
        expect(tree.queryByTestId(testIdWithKey('ProofRequestLoading'))).toBeNull()

        jest.mocked(networkContext.assertNetworkConnected).mockReturnValueOnce(true)
        await act(async () => {
          fireEvent.press(tree.getByTestId(testIdWithKey('Share')))
        })
        await later()

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(expect.objectContaining({ proofExchangeRecordId: proofId }))
        expect(parent.navigate).not.toHaveBeenCalled()
      })

      test.each([
        AttestationEventTypes.FailedHandleProof,
        AttestationEventTypes.FailedHandleOffer,
        AttestationEventTypes.FailedRequestCredential,
      ])('%s with no start raises its error once while the proof request is drawn', async (event) => {
        const { errors, stop } = collectErrors()
        const proofId = 'c54dfe4e-925d-4b9a-9f2c-2adeb308c5de'
        answerProofLookups(proofId)
        const tree = await connect('bc37583b-cee1-43aa-96f4-b7087b71fbc5', withMonitor().context)
        expectProofRequest(tree, proofId)

        await emit(event, failure)
        await later()
        stop()

        expect(errors).toHaveLength(1)
        expect(errors[0]).toBe(failure)
      })

      test.each([
        ['a start', [], AttestationEventTypes.Started],
        ['a completion', [AttestationEventTypes.Started], AttestationEventTypes.Completed],
      ])('%s and a failure in one act raise one error, and the request shares', async (_, before, event) => {
        const { errors, stop } = collectErrors()
        const proofId = 'c54dfe4e-925d-4b9a-9f2c-2adeb308c5de'
        answerProofLookups(proofId)
        const tree = await connect('bc37583b-cee1-43aa-96f4-b7087b71fbc5', withMonitor().context)
        for (const earlier of before) {
          await emit(earlier)
        }

        await act(async () => {
          DeviceEventEmitter.emit(event)
          DeviceEventEmitter.emit(AttestationEventTypes.FailedHandleProof, failure)
        })
        await later()
        stop()

        expect(errors).toHaveLength(1)
        expect(errors[0]).toBe(failure)

        jest.mocked(networkContext.assertNetworkConnected).mockReturnValueOnce(true)
        await act(async () => {
          fireEvent.press(tree.getByTestId(testIdWithKey('Share')))
        })
        await later()

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(expect.objectContaining({ proofExchangeRecordId: proofId }))
      })

      test.each([
        ['completes', AttestationEventTypes.Completed, []],
        ['fails', AttestationEventTypes.FailedHandleProof, [failure]],
      ])(
        'when the workflow %s after the cancel, the proof request is drawn and nothing more happens',
        async (_, event, raised) => {
          const { errors, stop } = collectErrors()
          const oobRecordId = 'bc37583b-cee1-43aa-96f4-b7087b71fbc5'
          const proofId = 'c54dfe4e-925d-4b9a-9f2c-2adeb308c5de'
          const contact = listedConnections.records.find((record) => record.outOfBandId === oobRecordId)!
          const entry = {
            type: HistoryCardType.Connection,
            message: HistoryCardType.Connection,
            createdAt: contact.createdAt,
            correspondenceId: contact.id,
            correspondenceName: contact.theirLabel,
          }
          answerProofLookups(proofId)
          const { context, saveHistory } = withMonitor()
          const tree = await connect(oobRecordId, context)

          expectProofRequest(tree, proofId)

          await emit(AttestationEventTypes.Started)
          await pressCancel(tree)
          await later()

          expect(parent.navigate.mock.calls).toEqual([home])
          expectBlank(tree)

          await emit(event, failure)
          await later()
          await act(async () => {
            jest.advanceTimersByTime(30_000)
          })
          stop()

          expect(errors).toEqual(raised)
          expect(errors[0]).toBe(raised[0])
          expect(tree.getByTestId(testIdWithKey('HeaderText'))).toBeTruthy()
          expect(tree.getByTestId(testIdWithKey('Share'))).toBeTruthy()
          expect(tree.queryByTestId(testIdWithKey('ProofRequestLoading'))).toBeNull()
          expect(tree.queryByTestId(testIdWithKey('ConnectionLoading'))).toBeNull()
          expect(parent.navigate.mock.calls).toEqual([home])
          expectNoNavigation(parent.navigate)
          expect(own.setOptions.mock.calls).toEqual([[{ title: 'Screens.ProofRequest' }]])
          expect(saveHistory.mock.calls).toEqual([[entry]])
          expect(showToast).not.toHaveBeenCalled()
          expectNothingSent()
        }
      )
    })

    describe('the record that was scanned', () => {
      // The connection of the invitation with no goal code.
      const contactId = '3712d956-7731-428b-bcbb-127c0f6d615d'
      const oobRecordId = '7e1c9a40-3b6d-4f2a-9c85-d04a6b1e2f37'
      const olderId = 'b5d0f6a2-8e41-4c97-a3f8-2c7e9d105b64'
      const scannedId = 'f2a87c13-5d90-4b6e-8a24-91c3e7d4a058'
      const { acceptOffer } = agent!.modules.didcomm.credentials
      const { acceptRequest } = agent!.modules.didcomm.proofs

      // The shared mock's record hooks never change. These read a store, so that a record can arrive later.
      type Exchange = DidCommCredentialExchangeRecord | DidCommProofExchangeRecord
      let records: Exchange[] = []
      const listeners = new Set<() => void>()
      const subscribe = (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
      const useRecords = () => useSyncExternalStore(subscribe, () => records)
      const byState = (type: string) => (state: string | string[]) => {
        const all = useRecords()
        return useMemo(
          () => all.filter((record) => record.type === type && [state].flat().includes(record.state)),
          [all, state]
        )
      }
      const byId = (type: string) => (id: string) =>
        useRecords().find((record) => record.type === type && record.id === id)

      const hooks = [useCredentialByState, useProofByState, useCredentialById, useProofById] as unknown as jest.Mock[]
      const originals = hooks.map((hook) => hook.getMockImplementation()!)
      const findOriginal = findOob.getMockImplementation()!

      // What the notifications hook last returned, without the basic messages.
      let listed: string[] = []

      beforeEach(() => {
        records = []
        listed = []
        const { type: offers } = DidCommCredentialExchangeRecord
        const { type: proofs } = DidCommProofExchangeRecord
        const doubles = [byState(offers), byState(proofs), byId(offers), byId(proofs)]
        hooks.forEach((hook, index) => hook.mockImplementation(doubles[index]))
      })

      afterEach(() => {
        hooks.forEach((hook, index) => hook.mockImplementation(originals[index]))
        findOob.mockImplementation(findOriginal)
      })

      const recordingNotifications = () => {
        const context = new MainContainer(container.createChildContainer()).init()
        const { useNotifications } = context.resolve(TOKENS.NOTIFICATIONS)
        context.container.registerInstance(TOKENS.NOTIFICATIONS, {
          useNotifications: (props: Parameters<typeof useNotifications>[0]) => {
            const items = useNotifications(props)
            listed = items.filter((item) => item.type !== 'BasicMessageRecord').map((item) => (item as Exchange).id)
            return items
          },
        })
        return context
      }

      const offer = (id: string, createdAt: string, over: object = {}) =>
        new DidCommCredentialExchangeRecord({
          id,
          threadId: `thread-${id}`,
          connectionId: contactId,
          state: DidCommCredentialState.OfferReceived,
          role: DidCommCredentialRole.Holder,
          protocolVersion: 'v2',
          createdAt: new Date(createdAt),
          ...over,
        })

      const proof = (id: string, createdAt: string) =>
        new DidCommProofExchangeRecord({
          id,
          threadId: `thread-${id}`,
          connectionId: contactId,
          state: DidCommProofState.RequestReceived,
          role: DidCommProofRole.Prover,
          protocolVersion: 'v2',
          createdAt: new Date(createdAt),
        })

      const revoked = (id: string, createdAt: string) => {
        const record = offer(id, createdAt, { state: DidCommCredentialState.Done })
        record.revocationNotification = { revocationDate: new Date(createdAt) }
        return record
      }

      const EARLIER = '2024-09-09T00:00:00.000Z'
      const LATER = '2024-09-10T00:00:05.000Z'

      // A new invitation with nothing attached, from a contact already connected, so the connection is reused.
      const scan = async (goalCode: string, ...pending: Exchange[]) => {
        records = pending
        const invitation = new DidCommOutOfBandRecord({
          id: oobRecordId,
          createdAt: new Date('2024-09-10T00:00:00.000Z'),
          reuseConnectionId: contactId,
          role: DidCommOutOfBandRole.Receiver,
          state: DidCommOutOfBandState.PrepareResponse,
          outOfBandInvitation: new DidCommOutOfBandInvitation({
            goalCode,
            label: 'BestBC College',
            handshakeProtocols: ['https://didcomm.org/didexchange/1.x'],
            services: ['did:example:bestbc-college'],
          }),
        })
        findOob.mockImplementation((id: string) =>
          id === oobRecordId ? Promise.resolve(invitation) : findOriginal(id)
        )

        const older = pending[pending.length - 1]
        const found = await agent!.modules.didcomm.oob.findById(oobRecordId)
        expect(older.connectionId).toBe(contactId)
        expect(found!.reuseConnectionId).toBe(contactId)
        expect(older.createdAt.getTime()).toBeLessThan(found!.createdAt.getTime())

        return connect(oobRecordId, recordingNotifications())
      }

      const arrive = async (record: Exchange) => {
        await act(async () => {
          records = [record, ...records]
          listeners.forEach((listener) => listener())
        })
        await later()
      }

      // Every record id a screen asked for.
      const drawnIds = () => [useCredentialById, useProofById].flatMap((hook) => jest.mocked(hook).mock.calls.flat())

      const expectStillLoading = async (tree: ReturnType<typeof render>) => {
        await later()
        expect(drawnIds()).toEqual([])
        expect(tree.getByTestId(testIdWithKey('ConnectionLoading'))).toBeTruthy()
        expect(own.setOptions).not.toHaveBeenCalled()
        expectNoNavigation()
      }

      const press = async (button: ReactTestInstance) => {
        jest.mocked(networkContext.assertNetworkConnected).mockReturnValueOnce(true)
        await act(async () => {
          fireEvent.press(button)
        })
        await later()
      }

      test('a new proof request is shown and shared, and the older one is never asked for', async () => {
        answerProofLookups(scannedId)
        const older = proof(olderId, EARLIER)
        expect(older.state).toBe(DidCommProofState.RequestReceived)
        const tree = await scan('aries.vc.verify', older)

        await expectStillLoading(tree)
        expect(listed).toEqual([olderId])

        await arrive(proof(scannedId, LATER))

        expect(listed).toEqual([scannedId, olderId])
        expectProofRequest(tree, scannedId)

        await press(tree.getByTestId(testIdWithKey('Share')))

        expect(acceptRequest).toHaveBeenCalledTimes(1)
        expect(acceptRequest).toHaveBeenCalledWith(expect.objectContaining({ proofExchangeRecordId: scannedId }))
        expectOnlyAskedFor(getFormatData, scannedId)
      })

      test('a new offer is shown and accepted, and the older one is never asked for', async () => {
        const older = offer(olderId, EARLIER)
        expect(older.state).toBe(DidCommCredentialState.OfferReceived)
        const tree = await scan('aries.vc.issue', older)

        await expectStillLoading(tree)
        expect(listed).toEqual([olderId])

        await arrive(offer(scannedId, LATER))

        expect(listed).toEqual([scannedId, olderId])
        expectOffer(tree, scannedId)

        await press(tree.getByTestId(testIdWithKey('AcceptCredentialOffer')))

        expect(acceptOffer).toHaveBeenCalledTimes(1)
        expect(acceptOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: scannedId })
      })

      const { RequestReceived } = DidCommProofState
      const { OfferReceived, Done } = DidCommCredentialState

      test.each([
        ['an offer invitation, an older proof request', 'aries.vc.issue', proof(olderId, EARLIER), RequestReceived],
        ['a proof invitation, an older offer', 'aries.vc.verify', offer(olderId, EARLIER), OfferReceived],
        ['a proof invitation, a revoked credential', 'aries.vc.verify', revoked(olderId, EARLIER), Done],
        ['an offer invitation, a revoked credential', 'aries.vc.issue', revoked(olderId, EARLIER), Done],
      ])('%s keeps loading', async (_, goalCode, older, state) => {
        expect(older.state).toBe(state)
        const tree = await scan(goalCode, older)

        await expectStillLoading(tree)
        expect(listed).toEqual([olderId])
      })

      test('the new one opens when it is already listed beside the older one', async () => {
        const tree = await scan('aries.vc.issue', offer(scannedId, LATER), offer(olderId, EARLIER))

        await later()

        expect(listed).toEqual([scannedId, olderId])
        expectOffer(tree, scannedId)
      })
    })

    describe('an offer with no connection', () => {
      const oobRecordId = '5c8d2e91-4a37-4b0c-9f62-d13e7a58c0b9'
      const offerId = '2d7f9b43-a068-4c5e-b31d-f4e9027a8c56'
      const { acceptOffer, declineOffer, sendProblemReport } = agent!.modules.didcomm.credentials
      const findContact = jest.mocked(agent!.modules.didcomm.connections.findById)
      const errors = jest.fn()
      let errorSubscription: EmitterSubscription

      beforeEach(() => {
        receiveOffer({ id: offerId, threadId: 'c4a61f08-d952-4e3b-87f0-2b5d9c41a6e8' })
        errorSubscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, errors)
      })

      afterEach(() => {
        errorSubscription.remove()
      })

      const press = async (button: ReactTestInstance) => {
        await act(async () => {
          fireEvent.press(button)
        })
      }

      test('is shown, and accepting it works', async () => {
        jest.mocked(networkContext.assertNetworkConnected).mockReturnValueOnce(true)
        const tree = await connect(oobRecordId)
        expectOffer(tree, offerId)

        await press(tree.getByTestId(testIdWithKey('AcceptCredentialOffer')))
        await later()

        expect(acceptOffer).toHaveBeenCalledTimes(1)
        expect(acceptOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: offerId })
        expect(tree.getByTestId(testIdWithKey('CredentialOnTheWay'))).toBeTruthy()
        expect(declineOffer).not.toHaveBeenCalled()
        expect(sendProblemReport).not.toHaveBeenCalled()
        expect(errors).not.toHaveBeenCalled()
        expectNoNavigation()
      })

      test('can be declined, without telling an issuer', async () => {
        const tree = await connect(oobRecordId)

        await press(tree.getByTestId(testIdWithKey('DeclineCredentialOffer')))
        await press(tree.getByTestId(testIdWithKey('ConfirmDeclineButton')))
        await later()

        expect(declineOffer).toHaveBeenCalledTimes(1)
        expect(declineOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: offerId })
        // The offer screen asks once with an empty id, which names no contact.
        expect(findContact.mock.calls).toEqual([['']])
        expect(sendProblemReport).not.toHaveBeenCalled()
        expect(acceptOffer).not.toHaveBeenCalled()
        expect(errors).not.toHaveBeenCalled()
        expect(parent.navigate).toHaveBeenCalledTimes(1)
        expect(parent.navigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
        expectNoNavigation(parent.navigate)
      })
    })
  })
})
