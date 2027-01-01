import { useAgent, useConnectionById, useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { getCredentialsForAnonCredsProofRequest } from '@credo-ts/anoncreds'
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
import * as ReactNavigation from '@react-navigation/native'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, RenderAPI, within } from '@testing-library/react-native'
import lodash from 'lodash'
import React, { Profiler, useEffect } from 'react'
import { DeviceEventEmitter, Text, View } from 'react-native'

import { animatedComponents } from '../../src/animated-components'
import { tours } from '../../src/constants'
import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { AnimatedComponentsProvider } from '../../src/contexts/animated-components'
import { StoreContext } from '../../src/contexts/store'
import { Tour, useTour } from '../../src/contexts/tour/tour-context'
import { TourProvider } from '../../src/contexts/tour/tour-provider'
import * as ProofRequestScreenModule from '../../src/features/proof-request/ProofRequestScreen'
import { HistoryCardType } from '../../src/modules/history/types'
import ProofRequest from '../../src/screens/ProofRequest'
import { AttestationEventTypes } from '../../src/types/attestation'
import { CredentialProvisioningEventTypes } from '../../src/types/auto-credential'
import { BifoldError } from '../../src/types/error'
import { Screens, TabStacks } from '../../src/types/navigators'
import { State } from '../../src/types/state'
import { BaseTourID } from '../../src/types/tour'
import { testIdWithKey } from '../../src/utils/testable'
import networkContext from '../contexts/network'
import { testDefaultState } from '../contexts/store'
import { CustomBasicAppContext } from '../helpers/app'
import { collectErrors, expectNowAndLater, idsAskedFor, navigationDoubles, settle } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'
import {
  anonCredsCredentialsForProofRequest,
  difPexCredentialsForRequest,
  testPresentationDefinition1,
} from './fixtures/w3c-proof-request'

// Only a presentation exchange request reaches this.
jest.mock('@credo-ts/anoncreds', () => ({
  ...jest.requireActual('@credo-ts/anoncreds'),
  getCredentialsForAnonCredsProofRequest: jest.fn(),
}))

const proofId = 'proof-on-screen'
const createdAt = new Date('2023-04-05T06:07:08.000Z')
const comment = 'Renew your library card'

const library = {
  credentialId: 'library-credential',
  schemaId: 'MadeUpIssuer111111111:2:library:1.0',
  credentialDefinitionId: 'MadeUpIssuer111111111:3:CL:1:library',
}
const parcelDefinitionId = 'MadeUpIssuer111111111:3:CL:1:parcel'

const levelRequest = { name: 'reading_level', restrictions: [{ cred_def_id: library.credentialDefinitionId }] }
const levelMatch = {
  credentialId: library.credentialId,
  revealed: true,
  credentialInfo: { ...library, attributes: { reading_level: 'shelf-nine' } },
}
const answerable = { attributes: { level: [levelMatch] }, predicates: {} }
const unanswerable = { attributes: { level: [] }, predicates: {} }

const libraryCard = () => {
  const record = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: 'library-thread',
    state: DidCommCredentialState.Done,
    protocolVersion: 'v2',
    credentials: [{ credentialRecordType: 'anoncreds', credentialRecordId: library.credentialId }],
  })
  record.metadata.add('_anoncreds/credential', {
    schemaId: library.schemaId,
    credentialDefinitionId: library.credentialDefinitionId,
  })

  return record
}

const connection = new DidCommConnectionRecord({
  id: 'the-connection',
  theirLabel: 'Corner Library',
  outOfBandId: 'the-invitation',
  role: DidCommDidExchangeRole.Requester,
  state: DidCommDidExchangeState.Completed,
})

const proofRecord = (overrides: Partial<DidCommProofExchangeRecord> = {}) =>
  new DidCommProofExchangeRecord({
    id: proofId,
    createdAt,
    connectionId: connection.id,
    threadId: 'proof-thread',
    role: DidCommProofRole.Prover,
    state: DidCommProofState.RequestReceived,
    protocolVersion: 'v2',
    ...overrides,
  })

const stub = (testID: string) => {
  const Stub = () => <View testID={testID} />
  return Stub
}

const animations = { ...animatedComponents, SendingProof: stub('sending-stub'), SentProof: stub('sent-stub') }

const ConnectionAlert = ({ connectionLabel }: { connectionLabel?: string }) => (
  <Text testID="alert-stub">{connectionLabel}</Text>
)

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })

  return { promise, resolve, reject }
}

const press = async (tree: RenderAPI, key: string) => {
  fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  await settle()
}

const confirmDecline = async (tree: RenderAPI) => {
  await press(tree, 'Decline')
  await press(tree, 'ConfirmDeclineButton')
}

const emit = async (event: string, payload?: unknown) => {
  await act(async () => {
    DeviceEventEmitter.emit(event, payload)
  })
}

const has = (tree: RenderAPI, key: string) => tree.queryByTestId(testIdWithKey(key)) !== null

const inHeader = (tree: RenderAPI) => within(tree.getByTestId(testIdWithKey('HeaderText')))

describe('what the proof request screen is wired to', () => {
  const { agent } = useAgent()
  const { proofs, connections, oob } = agent!.modules.didcomm
  const getFormatData = jest.mocked(proofs.getFormatData)
  const getCredentialsForRequest = jest.mocked(proofs.getCredentialsForRequest)
  const findRequestMessage = jest.mocked(proofs.findRequestMessage)
  const acceptRequest = jest.mocked(proofs.acceptRequest)
  const declineRequest = jest.mocked(proofs.declineRequest)
  const sendProblemReport = jest.mocked(proofs.sendProblemReport)
  const findConnection = jest.mocked(connections.findById)
  const findInvitation = jest.mocked(oob.findById)
  const findReceivedInvitation = jest.mocked(oob.findByReceivedInvitationId)

  let doubles: ReturnType<typeof navigationDoubles>
  let errors: ReturnType<typeof collectErrors>
  let current: DidCommProofExchangeRecord | undefined
  let isListLoading: boolean
  let state: State
  let goalCode: string
  let context: MainContainer
  let saveHistory: jest.Mock
  let hookNavigate: jest.Mock
  let hookParentNavigate: jest.Mock
  const dispatch = jest.fn()

  const propParentNavigate = () => jest.mocked(doubles.navigation.getParent().navigate)
  const home = [TabStacks.HomeStack, { screen: Screens.Home }]

  const setUp = (overrides?: Parameters<typeof wiringContainer>[0]) => {
    const wiring = wiringContainer({ ConnectionAlert, ...overrides })
    context = wiring.context
    saveHistory = wiring.saveHistory
  }

  const holding = (records: DidCommCredentialExchangeRecord[]) =>
    jest.mocked(useCredentials).mockReturnValue({ records } as never)

  const request = (matches: object, format = 'indy', requested: object = { level: levelRequest }) => {
    getFormatData.mockResolvedValue({
      request: { [format]: { requested_attributes: requested, requested_predicates: {} } },
    } as never)
    // A copy for each call, so that a change made in place cannot also change what the tests expect.
    getCredentialsForRequest.mockImplementation(
      async () => ({ proofFormats: { [format]: lodash.cloneDeep(matches) } }) as never
    )
  }

  // One lookup asks twice: first leaving out revoked credentials, then with them.
  const credentialLookups = (format: string) =>
    [true, false].map((filterByNonRevocationRequirements) => [
      { proofExchangeRecordId: proofId, proofFormats: { [format]: { filterByNonRevocationRequirements } } },
    ])

  const element = () => (
    <CustomBasicAppContext container={context}>
      <StoreContext.Provider value={[state, dispatch]}>
        <AnimatedComponentsProvider value={animations}>
          <ProofRequest proofId={proofId} navigation={doubles.navigation} />
        </AnimatedComponentsProvider>
      </StoreContext.Provider>
    </CustomBasicAppContext>
  )

  const mount = async () => {
    const tree = render(element())
    await settle()
    return tree
  }

  const showRecord = async (tree: RenderAPI, record: DidCommProofExchangeRecord) => {
    current = record
    tree.rerender(element())
    await settle()
  }

  // The helper swaps this while rendering, so it is only the screen's afterwards.
  const resolver = () => context.resolve(TOKENS.UTIL_OCA_RESOLVER)
  const logger = () => context.resolve(TOKENS.UTIL_LOGGER)

  // The cards look up bundles too, with more than the identifiers.
  const sensitiveChecks = () =>
    jest
      .mocked(resolver().resolveAllBundles)
      .mock.calls.filter(([params]) => Object.keys(params).join() === 'identifiers')

  const historyRecord = (type: HistoryCardType, correspondenceName = 'Corner Library') => ({
    type,
    message: comment,
    createdAt,
    correspondenceId: proofId,
    correspondenceName,
  })

  const expectWentHome = (through: 'prop' | 'hook') => {
    const [used, unused] =
      through === 'prop' ? [propParentNavigate(), hookParentNavigate] : [hookParentNavigate, propParentNavigate()]

    expect(used.mock.calls).toEqual([home])
    expect(unused).not.toHaveBeenCalled()
    expect(doubles.navigation.navigate).not.toHaveBeenCalled()
    expect(hookNavigate).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    const hook = useNavigation()
    const { navigate } = hook.getParent()!
    hookNavigate = hook.navigate as jest.Mock
    hookParentNavigate = navigate as jest.Mock
    errors = collectErrors()
    current = proofRecord()
    isListLoading = false
    jest.mocked(useProofs).mockImplementation(() => ({ records: [], loading: isListLoading }))
    state = testDefaultState
    goalCode = 'aries.vc.verify'

    jest
      .mocked(useProofById)
      .mockImplementation((id) =>
        id === proofId ? current! : proofRecord({ id: 'another-proof', connectionId: 'another-connection' })
      )
    jest.mocked(useConnectionById).mockImplementation((id) => (id === connection.id ? connection : undefined))
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(true)
    holding([libraryCard()])
    request(answerable)
    findRequestMessage.mockResolvedValue({ comment } as never)
    findConnection.mockImplementation(async (id: string) => (id === connection.id ? connection : null))
    findInvitation.mockImplementation(
      async (id: string) => (id === 'the-invitation' ? { outOfBandInvitation: { goalCode } } : null) as never
    )
    findReceivedInvitation.mockResolvedValue(null as never)
    acceptRequest.mockReset()
    declineRequest.mockReset()
    sendProblemReport.mockReset()
    setUp()
  })

  afterEach(() => {
    errors.stop()
    doubles.restore()
    jest.useRealTimers()
  })

  test('works on the record with the id it was given', async () => {
    const tree = await mount()

    expect(getCredentialsForRequest.mock.calls).toStrictEqual(credentialLookups('indy'))

    await press(tree, 'Share')

    expect(idsAskedFor(useProofById)).toEqual([proofId])
    expect(acceptRequest.mock.calls).toEqual([[expect.objectContaining({ proofExchangeRecordId: proofId })]])
  })

  test.each([
    { groupByReferent: false, count: '1' },
    { groupByReferent: true, count: '2' },
  ])(
    'with group-by-referent $groupByReferent, two missing items count as $count',
    async ({ groupByReferent, count }) => {
      context.container.registerInstance(TOKENS.GROUP_BY_REFERENT, groupByReferent)
      holding([])
      request({ attributes: { level: [], shelf: [] }, predicates: {} }, 'indy', {
        level: levelRequest,
        shelf: { ...levelRequest, name: 'shelf_code' },
      })

      const tree = await mount()

      expect(inHeader(tree).getByText(count)).toBeTruthy()
    }
  )

  test('a failed credential lookup emits one error, writes no history and goes nowhere', async () => {
    getCredentialsForRequest.mockRejectedValue(new Error('lookup failed'))

    await mount()

    expect(errors.errors).toEqual([expect.objectContaining({ code: 1043, message: 'lookup failed' })])
    expect(saveHistory).not.toHaveBeenCalled()
    doubles.expectWentNowhere()
  })

  describe('when a credential arrives while the first lookup is still running', () => {
    const formatData = {
      request: { indy: { requested_attributes: { level: levelRequest }, requested_predicates: {} } },
    }
    const found = (matches: object) => ({ proofFormats: { indy: lodash.cloneDeep(matches) } }) as never

    // Unused queued answers would reach the next test.
    afterEach(() => {
      getFormatData.mockReset()
      getCredentialsForRequest.mockReset()
    })

    // The first lookup waits for its format data, so a newer one that answers gets the first two queued matches.
    const startBoth = async (newer: 'answers' | 'waits') => {
      const first = deferred<object>()
      holding([])
      getFormatData.mockReset()
      getFormatData.mockReturnValueOnce(first.promise as never)
      getCredentialsForRequest.mockReset()
      if (newer === 'answers') {
        getFormatData.mockResolvedValueOnce(formatData as never)
        getCredentialsForRequest.mockResolvedValueOnce(found(answerable)).mockResolvedValueOnce(found(answerable))
      } else {
        getFormatData.mockReturnValueOnce(deferred<never>().promise)
      }
      getCredentialsForRequest.mockResolvedValueOnce(found(unanswerable)).mockResolvedValueOnce(found(unanswerable))
      const tree = await mount()
      holding([libraryCard()])
      tree.rerender(element())
      await settle()
      expect(getFormatData).toHaveBeenCalledTimes(2)

      return { tree, first }
    }

    const finish = async (settleLookup: () => void) => {
      await act(async () => settleLookup())
      await settle()
    }

    test('the slower first lookup does not replace the newer one', async () => {
      const { tree, first } = await startBoth('answers')
      expect(has(tree, 'Share')).toBe(true)

      await finish(() => first.resolve(formatData))

      expect(getCredentialsForRequest).toHaveBeenCalledTimes(4)
      expect(has(tree, 'Share')).toBe(true)
      expect(has(tree, 'Cancel')).toBe(false)
      expect(errors.errors).toHaveLength(0)
    })

    test('the first lookup failing afterwards emits no error and is logged by class', async () => {
      const { tree, first } = await startBoth('answers')

      await finish(() => first.reject(new Error('lookup failed')))

      expect(errors.errors).toHaveLength(0)
      expect(jest.mocked(logger().warn).mock.calls).toEqual([
        ['[ProofRequest] Ignored a failed credential lookup that a newer one replaced', { errorName: 'BifoldError' }],
      ])
      expect(has(tree, 'Share')).toBe(true)
    })

    test('the loading view stays after the first lookup finishes, and its Cancel declines the request', async () => {
      const { tree, first } = await startBoth('waits')

      await finish(() => first.resolve(formatData))

      expect(has(tree, 'ProofRequestLoading')).toBe(true)
      expect(has(tree, 'Share')).toBe(false)

      await press(tree, 'Cancel')

      expect(declineRequest.mock.calls).toEqual([[{ proofExchangeRecordId: proofId }]])
      expectWentHome('prop')
    })
  })

  test('reads the format by the proof id alone, and shares an AnonCreds request as anoncreds', async () => {
    request(answerable, 'anoncreds')
    const tree = await mount()
    expect(getFormatData.mock.calls[0]).toStrictEqual([proofId])
    expect(getCredentialsForRequest.mock.calls).toStrictEqual(credentialLookups('anoncreds'))
    getFormatData.mockClear()

    await press(tree, 'Share')

    expect(getFormatData.mock.calls).toStrictEqual([[proofId]])
    expect(acceptRequest.mock.calls).toEqual([
      [
        {
          proofExchangeRecordId: proofId,
          proofFormats: {
            anoncreds: { attributes: { level: levelMatch }, predicates: {}, selfAttestedAttributes: {} },
          },
        },
      ],
    ])
  })

  test('shows the registered alert with the contact name to a verifier', async () => {
    const tree = await mount()

    expect(tree.getByTestId('alert-stub')).toHaveTextContent('Corner Library')
  })

  test('shows no alert for a one-time verification', async () => {
    goalCode = 'aries.vc.verify.once'

    const tree = await mount()

    expect(findInvitation).toHaveBeenCalledWith('the-invitation')
    expect(has(tree, 'Share')).toBe(true)
    expect(tree.queryByTestId('alert-stub')).toBeNull()
  })

  test('shows the invitation name for a request without a connection, and keeps it out of history', async () => {
    current = proofRecord({ connectionId: undefined, parentThreadId: 'invitation-thread' })
    findReceivedInvitation.mockResolvedValue({ outOfBandInvitation: { label: 'Corner Bakery' } } as never)

    const tree = await mount()

    expect(idsAskedFor(findReceivedInvitation)).toEqual(['invitation-thread'])
    expect(inHeader(tree).getByText('Corner Bakery')).toBeTruthy()

    await press(tree, 'Share')

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationSent, '')]])
  })

  test("the user's own name for a contact is in the header, the alert and history", async () => {
    state = {
      ...testDefaultState,
      preferences: { ...testDefaultState.preferences, alternateContactNames: { [connection.id]: 'My library' } },
    }
    const tree = await mount()

    expect(inHeader(tree).getByText('My library')).toBeTruthy()
    expect(tree.getByTestId('alert-stub')).toHaveTextContent('My library')

    await press(tree, 'Share')

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationSent, 'My library')]])
  })

  test.each([
    {
      workflow: 'attestation',
      started: AttestationEventTypes.Started,
      completed: AttestationEventTypes.Completed,
    },
    {
      workflow: 'credential provisioning',
      started: CredentialProvisioningEventTypes.Started,
      completed: CredentialProvisioningEventTypes.Completed,
    },
  ])('$workflow in progress hides the cards until it completes', async ({ started, completed }) => {
    const tree = await mount()
    expect(tree.getByText('shelf-nine')).toBeTruthy()

    await emit(started)

    expect(has(tree, 'ProofRequestLoading')).toBe(true)
    expect(has(tree, 'HeaderText')).toBe(false)
    expect(tree.queryByText('shelf-nine')).toBeNull()

    await emit(completed)

    expect(has(tree, 'ProofRequestLoading')).toBe(false)
    expect(has(tree, 'HeaderText')).toBe(true)
    expect(tree.getByText('shelf-nine')).toBeTruthy()
  })

  test.each([
    {
      workflow: 'attestation',
      started: AttestationEventTypes.Started,
      completed: AttestationEventTypes.Completed,
    },
    {
      workflow: 'credential provisioning',
      started: CredentialProvisioningEventTypes.Started,
      completed: CredentialProvisioningEventTypes.Completed,
    },
  ])('$workflow in progress hides the buttons until it completes', async ({ started, completed }) => {
    state = { ...testDefaultState, preferences: { ...testDefaultState.preferences, developerModeEnabled: true } }
    const buttons = ['Share', 'Decline', 'JSONDetails']
    const tree = await mount()
    const drawn = () => buttons.filter((key) => has(tree, key))
    expect(drawn()).toEqual(buttons)

    await emit(started)

    expect(has(tree, 'ProofRequestLoading')).toBe(true)
    expect(drawn()).toEqual([])

    await emit(completed)

    expect(drawn()).toEqual(buttons)

    await press(tree, 'Share')

    expect(acceptRequest.mock.calls).toEqual([
      [
        {
          proofExchangeRecordId: proofId,
          proofFormats: { indy: { attributes: { level: levelMatch }, predicates: {}, selfAttestedAttributes: {} } },
        },
      ],
    ])
  })

  test('the cards stay hidden until both workflows have completed', async () => {
    const tree = await mount()
    await emit(AttestationEventTypes.Started)
    await emit(CredentialProvisioningEventTypes.Started)

    await emit(AttestationEventTypes.Completed)

    expect(has(tree, 'ProofRequestLoading')).toBe(true)
    expect(tree.queryByText('shelf-nine')).toBeNull()

    await emit(CredentialProvisioningEventTypes.Completed)

    expect(has(tree, 'ProofRequestLoading')).toBe(false)
    expect(tree.getByText('shelf-nine')).toBeTruthy()
  })

  const attestationFailures = [
    AttestationEventTypes.FailedHandleOffer,
    AttestationEventTypes.FailedHandleProof,
    AttestationEventTypes.FailedRequestCredential,
  ]
  const attestationFailure = new BifoldError('title', 'description', 'attestation failed', 2000)

  test.each(attestationFailures)('%s emits its error once and brings the request back to share', async (failed) => {
    const tree = await mount()
    await emit(AttestationEventTypes.Started)

    expect(has(tree, 'ProofRequestLoading')).toBe(true)

    await emit(failed, attestationFailure)

    expect(errors.errors).toHaveLength(1)
    expect(errors.errors[0]).toBe(attestationFailure)
    expect(has(tree, 'ProofRequestLoading')).toBe(false)
    expect(tree.getByText('shelf-nine')).toBeTruthy()

    await press(tree, 'Share')

    expect(acceptRequest.mock.calls).toEqual([[expect.objectContaining({ proofExchangeRecordId: proofId })]])

    await emit(failed, attestationFailure)

    expect(errors.errors).toEqual([attestationFailure, attestationFailure])

    tree.unmount()
    await emit(failed, attestationFailure)

    expect(errors.errors).toHaveLength(2)
  })

  test.each([
    ['no payload', undefined],
    ['a plain Error', new Error('made-up detail')],
    ['a title and no message', { title: 'made-up detail' }],
  ])('an attestation failure with %s raises error 1052 once, with none of its text', async (_, payload) => {
    await mount()

    await emit(AttestationEventTypes.FailedHandleProof, payload)

    expect(errors.errors).toHaveLength(1)
    expect(errors.errors[0]).toBeInstanceOf(BifoldError)
    const { code, title, description, message } = errors.errors[0]
    expect([code, title, description, message]).toEqual([1052, 'Error.Unknown', 'Error.Problem', 'Error.Problem'])
  })

  test.each([
    ['a failure with a title and a message', { title: 'title', message: 'message' }],
    ['a BifoldError with an empty message', new BifoldError('title', 'description', '', 2000)],
  ])('%s is raised as the same object', async (_, payload) => {
    await mount()

    await emit(AttestationEventTypes.FailedHandleProof, payload)

    expect(errors.errors).toHaveLength(1)
    expect(errors.errors[0]).toBe(payload)
  })

  test('after an attestation failure a missing credential still blocks Share', async () => {
    holding([])
    request(unanswerable)
    const tree = await mount()
    await emit(AttestationEventTypes.Started)

    expect(has(tree, 'ProofRequestLoading')).toBe(true)

    await emit(AttestationEventTypes.FailedHandleProof, attestationFailure)

    expect(errors.errors).toEqual([attestationFailure])
    expect(has(tree, 'ProofRequestLoading')).toBe(false)
    expect(tree.getByText('Not available in your wallet')).toBeTruthy()
    expect(has(tree, 'Cancel')).toBe(true)
    expect(has(tree, 'Share')).toBe(false)
  })

  test('after an attestation failure the request can be declined, and a new start hides it again', async () => {
    const tree = await mount()
    await emit(AttestationEventTypes.Started)
    await emit(AttestationEventTypes.FailedHandleProof, attestationFailure)

    expect(has(tree, 'ProofRequestLoading')).toBe(false)

    await confirmDecline(tree)

    expect(declineRequest.mock.calls).toEqual([[{ proofExchangeRecordId: proofId }]])

    await emit(AttestationEventTypes.Completed)

    expect(errors.errors).toEqual([attestationFailure])

    await emit(AttestationEventTypes.Started)

    expect(has(tree, 'ProofRequestLoading')).toBe(true)
  })

  test.each(attestationFailures)(
    '%s leaves the cards hidden while credential provisioning is still running',
    async (failed) => {
      const tree = await mount()
      await emit(AttestationEventTypes.Started)
      await emit(CredentialProvisioningEventTypes.Started)

      await emit(failed, attestationFailure)

      expect(errors.errors).toHaveLength(1)
      expect(errors.errors[0]).toBe(attestationFailure)
      expect(has(tree, 'ProofRequestLoading')).toBe(true)
      expect(tree.queryByText('shelf-nine')).toBeNull()

      await emit(CredentialProvisioningEventTypes.Completed)

      expect(has(tree, 'ProofRequestLoading')).toBe(false)
      expect(tree.getByText('shelf-nine')).toBeTruthy()
    }
  )

  test.each([
    CredentialProvisioningEventTypes.FailedHandleOffer,
    CredentialProvisioningEventTypes.FailedHandleProof,
    CredentialProvisioningEventTypes.FailedRequestCredential,
  ])('%s emits its error once and brings the cards back', async (failed) => {
    const failure = new BifoldError('title', 'description', 'provisioning failed', 2000)
    const tree = await mount()
    await emit(CredentialProvisioningEventTypes.Started)

    await emit(failed, failure)

    expect(errors.errors).toHaveLength(1)
    expect(errors.errors[0]).toBe(failure)
    expect(has(tree, 'ProofRequestLoading')).toBe(false)
    expect(tree.getByText('shelf-nine')).toBeTruthy()
  })

  test('Share does nothing when the network check says no', async () => {
    const tree = await mount()
    expect(networkContext.assertNetworkConnected).not.toHaveBeenCalled()
    getFormatData.mockClear()
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(false)

    await press(tree, 'Share')

    expect(networkContext.assertNetworkConnected).toHaveBeenCalledTimes(1)
    expect(getFormatData).not.toHaveBeenCalled()
    expect(acceptRequest).not.toHaveBeenCalled()
    expect(saveHistory).not.toHaveBeenCalled()
    expect(has(tree, 'SendingProofRequest')).toBe(false)
    expect(errors.errors).toHaveLength(0)
    doubles.expectWentNowhere()
  })

  test('offers no View JSON button without developer mode', async () => {
    const tree = await mount()

    expect(has(tree, 'Share')).toBe(true)
    expect(has(tree, 'JSONDetails')).toBe(false)
  })

  test('draws the registered animations, while sending and once sent', async () => {
    const tree = await mount()

    await press(tree, 'Share')
    expect(tree.getByTestId('sending-stub')).toBeTruthy()

    await showRecord(tree, proofRecord({ state: DidCommProofState.PresentationSent }))
    expect(tree.getByTestId('sent-stub')).toBeTruthy()
    expect(tree.queryByTestId('sending-stub')).toBeNull()
  })

  test.each(['indy', 'anoncreds'])(
    'sharing as %s writes "information sent" history and navigates nowhere',
    async (format) => {
      request(answerable, format)
      const tree = await mount()

      await press(tree, 'Share')

      const { agent: screenAgent } = jest.mocked(useAgent).mock.results[0].value
      expect(context.resolve(TOKENS.FN_LOAD_HISTORY)).toHaveBeenCalledWith(screenAgent)
      expect(findRequestMessage.mock.calls).toEqual([[proofId]])
      expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationSent)]])
      expect(errors.errors).toHaveLength(0)
      doubles.expectWentNowhere()
    }
  )

  test('a share whose request message cannot be read is written to history without a comment', async () => {
    findRequestMessage.mockRejectedValue(new Error('message not found'))
    const tree = await mount()

    await press(tree, 'Share')

    expect(saveHistory.mock.calls).toEqual([[{ ...historyRecord(HistoryCardType.InformationSent), message: '' }]])
    expect(errors.errors).toHaveLength(0)
  })

  test('a share that fails emits one error, writes no history and goes nowhere', async () => {
    acceptRequest.mockRejectedValue(new Error('share failed'))
    const tree = await mount()

    await press(tree, 'Share')

    expect(acceptRequest).toHaveBeenCalledTimes(1)
    expect(errors.errors).toEqual([expect.objectContaining({ code: 1027, message: 'share failed' })])
    expect(saveHistory).not.toHaveBeenCalled()
    doubles.expectWentNowhere()
  })

  test.each([
    { name: 'that event off', turnOff: () => setUp({ history: { logInformationSent: false } }) },
    { name: 'history off', turnOff: () => context.container.registerInstance(TOKENS.HISTORY_ENABLED, false) },
  ])('sharing with $name writes no history', async ({ turnOff }) => {
    turnOff()
    const tree = await mount()

    await press(tree, 'Share')

    expect(acceptRequest).toHaveBeenCalledTimes(1)
    expect(saveHistory).not.toHaveBeenCalled()
    expect(errors.errors).toHaveLength(0)
  })

  // Pins #44.
  test('a presentation exchange share writes no history', async () => {
    getFormatData.mockResolvedValue({
      request: { presentationExchange: { presentation_definition: testPresentationDefinition1 } },
    } as never)
    getCredentialsForRequest.mockResolvedValue({
      proofFormats: { presentationExchange: difPexCredentialsForRequest },
    } as never)
    jest
      .mocked(getCredentialsForAnonCredsProofRequest)
      .mockImplementation(async () => lodash.cloneDeep(anonCredsCredentialsForProofRequest))
    const tree = await mount()

    await press(tree, 'Share')

    expect(acceptRequest.mock.calls).toEqual([
      [{ proofExchangeRecordId: proofId, proofFormats: { presentationExchange: expect.anything() } }],
    ])
    expect(saveHistory).not.toHaveBeenCalled()
    expect(errors.errors).toHaveLength(0)
  })

  test('a decline goes home, then writes "information not sent" history', async () => {
    const message = deferred<never>()
    findRequestMessage.mockReturnValue(message.promise)
    const tree = await mount()

    await confirmDecline(tree)

    expect(findRequestMessage.mock.calls).toEqual([[proofId]])
    expectWentHome('prop')
    expect(saveHistory).not.toHaveBeenCalled()

    message.resolve({ comment } as never)
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationNotSent)]])
    expectWentHome('prop')
    expect(errors.errors).toHaveLength(0)
  })

  test('a decline that fails emits 1028 and stays on the request: no history, no navigation, and it can be declined again', async () => {
    declineRequest.mockRejectedValueOnce(new Error('decline failed'))
    const tree = await mount()

    await confirmDecline(tree)

    await expectNowAndLater(() => {
      expect(errors.errors.map(({ code }) => code)).toEqual([1028])
      doubles.expectWentNowhere()
      expect(saveHistory).not.toHaveBeenCalled()
      expect(findRequestMessage).not.toHaveBeenCalled()
      expect(sendProblemReport).not.toHaveBeenCalled()
      expect(['ConfirmDeclineButton', 'Share', 'Decline'].filter((key) => has(tree, key))).toEqual(['Share', 'Decline'])
    })

    await confirmDecline(tree)

    await expectNowAndLater(() => {
      expect(declineRequest.mock.calls).toEqual(Array(2).fill([{ proofExchangeRecordId: proofId }]))
      expect(errors.errors.map(({ code }) => code)).toEqual([1028])
      expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationNotSent)]])
      expectWentHome('prop')
    })
  })

  test('declining with that event off goes home and writes nothing', async () => {
    setUp({ history: { logInformationNotSent: false } })
    const tree = await mount()

    await confirmDecline(tree)

    expectWentHome('prop')
    expect(saveHistory).not.toHaveBeenCalled()
  })

  test('a cancel that fails emits 1028 and stays: its view closes, and a second Cancel declines', async () => {
    declineRequest.mockRejectedValueOnce(new Error('cancel failed'))
    request(unanswerable)
    const tree = await mount()

    await press(tree, 'Cancel')

    await expectNowAndLater(() => {
      expect(errors.errors.map(({ code }) => code)).toEqual([1028])
      doubles.expectWentNowhere()
      expect(saveHistory).not.toHaveBeenCalled()
      expect(has(tree, 'Done')).toBe(false)
      expect(has(tree, 'Cancel')).toBe(true)
    })

    await press(tree, 'Cancel')

    expect(declineRequest.mock.calls).toEqual(Array(2).fill([{ proofExchangeRecordId: proofId }]))
    expect(errors.errors.map(({ code }) => code)).toEqual([1028])
    doubles.expectWentNowhere()
    await press(tree, 'Done')
    expectWentHome('prop')
  })

  test('a decline that fails from the loading view stays there without the confirmation, and its Cancel declines again', async () => {
    getCredentialsForRequest.mockReturnValue(deferred<never>().promise)
    declineRequest.mockRejectedValueOnce(new Error('decline failed'))
    const tree = await mount()
    expect(has(tree, 'ProofRequestLoading')).toBe(true)

    await press(tree, 'Cancel')

    await expectNowAndLater(() => {
      expect(errors.errors.map(({ code }) => code)).toEqual([1028])
      doubles.expectWentNowhere()
      expect(saveHistory).not.toHaveBeenCalled()
      expect(['ProofRequestLoading', 'Cancel', 'ConfirmDeclineButton'].filter((key) => has(tree, key))).toEqual([
        'ProofRequestLoading',
        'Cancel',
      ])
    })

    await press(tree, 'Cancel')

    expect(declineRequest.mock.calls).toEqual(Array(2).fill([{ proofExchangeRecordId: proofId }]))
    expect(errors.errors.map(({ code }) => code)).toEqual([1028])
    expectWentHome('prop')
  })

  test('Cancel on the loading view declines and goes home with the confirmation still closed', async () => {
    getCredentialsForRequest.mockReturnValue(deferred<never>().promise)
    const tree = await mount()
    expect(has(tree, 'ProofRequestLoading')).toBe(true)

    await press(tree, 'Cancel')

    await expectNowAndLater(() => {
      expect(declineRequest.mock.calls).toEqual([[{ proofExchangeRecordId: proofId }]])
      expectWentHome('prop')
      expect(has(tree, 'ConfirmDeclineButton')).toBe(false)
    })
  })

  test('a confirmation cancelled while its decline runs stays closed when the decline finishes', async () => {
    const decline = deferred<never>()
    declineRequest.mockReturnValue(decline.promise)
    const tree = await mount()
    await confirmDecline(tree)
    await press(tree, 'CancelDeclineButton')
    expect(has(tree, 'ConfirmDeclineButton')).toBe(false)

    decline.resolve(undefined as never)
    await settle()

    await expectNowAndLater(() => {
      expectWentHome('prop')
      expect(has(tree, 'ConfirmDeclineButton')).toBe(false)
    })
  })

  test('a Cancel press on the confirmation, handled before the screen has drawn a failed decline, leaves it closed', async () => {
    const decline = deferred<never>()
    declineRequest.mockReturnValue(decline.promise)
    const tree = await mount()
    await confirmDecline(tree)
    const cancel = tree.getByTestId(testIdWithKey('CancelDeclineButton'))

    await act(async () => {
      decline.reject(new Error('decline failed'))
      await jest.advanceTimersByTimeAsync(0)
      fireEvent.press(cancel)
    })
    await settle()

    expect(errors.errors.map(({ code }) => code)).toEqual([1028])
    expect(has(tree, 'ConfirmDeclineButton')).toBe(false)
  })

  test('Cancel on the loading view, then Share once the workflow has ended, declines once and shares nothing', async () => {
    const decline = deferred<never>()
    declineRequest.mockReturnValue(decline.promise)
    const tree = await mount()
    await emit(AttestationEventTypes.Started)
    await press(tree, 'Cancel')
    await emit(AttestationEventTypes.Completed)
    expect(has(tree, 'ProofRequestLoading')).toBe(false)

    await press(tree, 'Share')
    expect(tree.queryByTestId('sending-stub')).toBeNull()
    decline.resolve(undefined as never)
    await settle()
    await press(tree, 'Share')

    await expectNowAndLater(() => {
      expect(declineRequest.mock.calls).toEqual([[{ proofExchangeRecordId: proofId }]])
      expect(acceptRequest).not.toHaveBeenCalled()
      expect(tree.queryByTestId('sending-stub')).toBeNull()
      expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationNotSent)]])
      expectWentHome('prop')
      expect(errors.errors).toHaveLength(0)
    })
  })

  // Pins #44.
  test('a cancel writes no history, and only Done goes home', async () => {
    request(unanswerable)
    const tree = await mount()

    await press(tree, 'Cancel')

    expect(declineRequest.mock.calls).toEqual([[{ proofExchangeRecordId: proofId }]])
    expect(errors.errors).toHaveLength(0)
    await expectNowAndLater(() => {
      doubles.expectWentNowhere()
      expect(saveHistory).not.toHaveBeenCalled()
    })

    await press(tree, 'Done')

    await expectNowAndLater(() => {
      expectWentHome('prop')
      expect(saveHistory).not.toHaveBeenCalled()
    })
  })

  test.each([
    { change: 'declined', ended: DidCommProofState.Declined },
    { change: 'abandoned', ended: DidCommProofState.Abandoned },
  ])('a request $change elsewhere while open goes home', async ({ ended }) => {
    const tree = await mount()
    doubles.expectWentNowhere()

    await showRecord(tree, proofRecord({ state: ended }))

    expectWentHome('prop')
    expect(declineRequest).not.toHaveBeenCalled()
    expect(saveHistory).not.toHaveBeenCalled()
    expect(errors.errors).toHaveLength(0)
  })

  test.each([
    { change: 'declined', ended: DidCommProofState.Declined },
    { change: 'abandoned', ended: DidCommProofState.Abandoned },
  ])('opening a request already $change goes home', async ({ ended }) => {
    current = proofRecord({ state: ended })

    await mount()

    expectWentHome('prop')
    expect(saveHistory).not.toHaveBeenCalled()
    expect(errors.errors).toHaveLength(0)
  })

  test('"Back to home" before the share is sent leaves through the parent of the navigation hook', async () => {
    const tree = await mount()
    await press(tree, 'Share')

    await doubles.expectPressGoesTo(tree, 'BackToHome', ...home)
  })

  test('"Back to home" after the share is sent leaves through the parent of the navigation hook', async () => {
    const tree = await mount()
    await press(tree, 'Share')
    await showRecord(tree, proofRecord({ state: DidCommProofState.PresentationSent }))

    await doubles.expectPressGoesTo(tree, 'BackToHome', ...home)
  })

  test('a share that settles after the screen is gone is still written to history', async () => {
    const accept = deferred<never>()
    acceptRequest.mockReturnValue(accept.promise)
    const tree = await mount()
    await press(tree, 'Share')
    tree.unmount()
    expect(saveHistory).not.toHaveBeenCalled()

    accept.resolve(undefined as never)
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationSent)]])
    doubles.expectWentNowhere()
  })

  test('a decline that settles after the screen is gone is still written to history', async () => {
    const decline = deferred<never>()
    declineRequest.mockReturnValue(decline.promise)
    const tree = await mount()
    await confirmDecline(tree)
    tree.unmount()
    expect(saveHistory).not.toHaveBeenCalled()
    doubles.expectWentNowhere()

    decline.resolve(undefined as never)
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationNotSent)]])
    expectWentHome('prop')
  })

  test('a store change with the same record starts no new credential lookup or check', async () => {
    const tree = await mount()
    const check = [
      {
        identifiers: { credentialDefinitionId: library.credentialDefinitionId, schemaId: library.schemaId },
      },
    ]
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
    expect(sensitiveChecks()).toEqual([check])

    state = { ...state }
    tree.rerender(element())
    await settle()

    expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)
    expect(sensitiveChecks()).toEqual([check])
  })

  test('warns about a sensitive attribute on a shown credential the wallet does not hold', async () => {
    // The shared test resolver flags `email`.
    request({ attributes: { level: [levelMatch], mail: [] }, predicates: {} }, 'indy', {
      level: levelRequest,
      mail: { name: 'email', restrictions: [{ cred_def_id: parcelDefinitionId }] },
    })

    const tree = await mount()

    expect(tree.getByText('ProofRequest.MissingCredentials')).toBeTruthy()
    expect(tree.getByText('ProofRequest.FromYourWallet')).toBeTruthy()
    expect(tree.getByText('ProofRequest.SensitiveInformation')).toBeTruthy()
  })

  describe('a missing record', () => {
    const errorCodes = () => errors.errors.map(({ code }) => code)
    const requestControls = ['HeaderText', 'Share', 'Decline', 'Cancel', 'ConfirmDeclineButton']
    const drawn = (tree: RenderAPI) => requestControls.filter((key) => has(tree, key))

    const recordGoes = async (tree: RenderAPI) => {
      current = undefined
      tree.rerender(element())
      await settle()
    }

    const expectReportedAndHomeOnce = () =>
      expectNowAndLater(() => {
        expect(errorCodes()).toEqual([1034])
        expectWentHome('prop')
        expect(saveHistory).not.toHaveBeenCalled()
      })

    test('a record that was never there is reported as 1034, and goes home', async () => {
      current = undefined

      const tree = await mount()

      expect(drawn(tree)).toEqual([])
      expect(has(tree, 'ProofRequestLoading')).toBe(false)
      expect(getCredentialsForRequest).not.toHaveBeenCalled()
      await expectReportedAndHomeOnce()
    })

    test('waits for the list: no error and no navigation, then shows the request', async () => {
      current = undefined
      isListLoading = true
      const tree = await mount()

      await expectNowAndLater(() => {
        expect(errors.errors).toHaveLength(0)
        doubles.expectWentNowhere()
      })
      expect(has(tree, 'ProofRequestLoading')).toBe(true)
      expect(drawn(tree)).toEqual([])

      isListLoading = false
      await showRecord(tree, proofRecord())

      expect(drawn(tree)).toEqual(['HeaderText', 'Share', 'Decline'])
      expect(errors.errors).toHaveLength(0)
      doubles.expectWentNowhere()
    })

    test('the first commit with a record the list brought has no Share, Decline or summary Cancel', async () => {
      current = undefined
      isListLoading = true
      const commits: string[][] = []
      // Not there yet during the first commit, which `render` has not returned from.
      const screen: { tree?: RenderAPI } = {}
      const record = () => {
        const { tree } = screen
        if (tree) {
          commits.push(['ProofRequestLoading', ...requestControls].filter((key) => has(tree, key)))
        }
      }
      // Every commit, because a control offered too early is gone once the effects have run.
      const watched = () => (
        <Profiler id="screen" onRender={record}>
          {element()}
        </Profiler>
      )
      screen.tree = render(watched())
      await settle()
      commits.length = 0

      isListLoading = false
      current = proofRecord()
      screen.tree.rerender(watched())
      await settle()

      // This Cancel is the loading view's.
      expect(commits[0]).toEqual(['ProofRequestLoading', 'Cancel'])
      expect(commits.filter((keys) => keys.includes('Cancel') && !keys.includes('ProofRequestLoading'))).toEqual([])
      expect(commits[commits.length - 1]).toEqual(['HeaderText', 'Share', 'Decline'])
    })

    test('a record that goes with nothing pressed is reported, and goes home once', async () => {
      const tree = await mount()

      await recordGoes(tree)
      tree.rerender(element())
      await settle()

      expect(drawn(tree)).toEqual([])
      await expectReportedAndHomeOnce()
    })

    test('a record that goes with the decline confirmation open closes it', async () => {
      const tree = await mount()
      await press(tree, 'Decline')
      expect(has(tree, 'ConfirmDeclineButton')).toBe(true)

      await recordGoes(tree)

      expect(drawn(tree)).toEqual([])
      await expectReportedAndHomeOnce()
    })

    test('goes home on 1034 while another screen is on top', async () => {
      const focus = jest.spyOn(ReactNavigation, 'useIsFocused').mockReturnValue(false)

      try {
        const tree = await mount()
        await recordGoes(tree)
        await expectReportedAndHomeOnce()
      } finally {
        focus.mockRestore()
      }
    })

    test('a record that goes during a share is not reported, and the history is still written', async () => {
      const accept = deferred<never>()
      acceptRequest.mockReturnValue(accept.promise)
      const tree = await mount()
      await press(tree, 'Share')

      await recordGoes(tree)

      const expectStayed = () => {
        expect(errors.errors).toHaveLength(0)
        expect(has(tree, 'SendingProofRequest')).toBe(true)
        expect(has(tree, 'BackToHome')).toBe(true)
        doubles.expectWentNowhere()
      }
      await expectNowAndLater(expectStayed)
      expect(saveHistory).not.toHaveBeenCalled()

      accept.resolve(undefined as never)
      await settle()

      expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationSent)]])
      await expectNowAndLater(expectStayed)
      await doubles.expectPressGoesTo(tree, 'BackToHome' as never, ...home)
    })

    test('a record that goes during a decline is not reported, and the decline goes home once', async () => {
      const decline = deferred<never>()
      declineRequest.mockReturnValue(decline.promise)
      const tree = await mount()
      await confirmDecline(tree)

      await recordGoes(tree)

      await expectNowAndLater(() => {
        expect(errors.errors).toHaveLength(0)
        doubles.expectWentNowhere()
      })

      decline.resolve(undefined as never)
      await settle()

      await expectNowAndLater(() => {
        expect(errors.errors).toHaveLength(0)
        expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.InformationNotSent)]])
        expectWentHome('prop')
      })
    })

    test('a record that goes during a cancel is not reported, and Done goes home', async () => {
      const decline = deferred<never>()
      declineRequest.mockReturnValue(decline.promise)
      request(unanswerable)
      const tree = await mount()
      await press(tree, 'Cancel')

      await recordGoes(tree)
      decline.resolve(undefined as never)
      await settle()

      await expectNowAndLater(() => {
        expect(errors.errors).toHaveLength(0)
        doubles.expectWentNowhere()
        expect(has(tree, 'Done')).toBe(true)
      })

      await press(tree, 'Done')
      expectWentHome('prop')
    })

    test.each([
      { name: 'a share', code: 1027, call: acceptRequest, start: (tree: RenderAPI) => press(tree, 'Share') },
      { name: 'a decline', code: 1028, call: declineRequest, start: confirmDecline },
      {
        name: 'a cancel',
        code: 1028,
        call: declineRequest,
        start: (tree: RenderAPI) => press(tree, 'Cancel'),
      },
      {
        name: 'a share that throws a BifoldError',
        code: 2000,
        thrown: new BifoldError('title', 'description', 'message', 2000),
        call: acceptRequest,
        start: (tree: RenderAPI) => press(tree, 'Share'),
      },
    ])('$name after the record went emits its error, then 1034', async ({ name, code, thrown, call, start }) => {
      const held = deferred<never>()
      call.mockReturnValue(held.promise)
      if (name === 'a cancel') {
        request(unanswerable)
      }
      const tree = await mount()
      await start(tree)

      await recordGoes(tree)
      expect(errors.errors).toHaveLength(0)
      doubles.expectWentNowhere()

      held.reject(thrown ?? new Error('failed'))
      await settle()

      await expectNowAndLater(() => {
        expect(errorCodes()).toEqual([code, 1034])
        expect(propParentNavigate().mock.calls).toEqual([home])
        expect(hookParentNavigate).not.toHaveBeenCalled()
      })
    })

    test.each([DidCommProofState.Declined, DidCommProofState.Abandoned])(
      'a record that goes after the request was %s elsewhere is not reported',
      async (ended) => {
        const tree = await mount()
        await showRecord(tree, proofRecord({ state: ended }))

        await recordGoes(tree)

        await expectNowAndLater(() => {
          expect(errors.errors).toHaveLength(0)
          expectWentHome('prop')
        })
      }
    )

    describe('with the tour provider', () => {
      let tour: Tour

      const TourHandle = () => {
        const current = useTour()
        useEffect(() => {
          tour = current
        })
        return null
      }

      const withTours = () => (
        <TourProvider tours={tours}>
          <TourHandle />
          {element()}
        </TourProvider>
      )

      const mountWithTours = async (seenProofRequestTour: boolean) => {
        setUp({ config: { enableTours: true } })
        state = {
          ...testDefaultState,
          tours: { ...testDefaultState.tours, enableTours: true, seenProofRequestTour },
        }
        const tree = render(withTours())
        await settle()

        const loseTheRecord = async () => {
          current = undefined
          tree.rerender(withTours())
          await settle()
        }

        return { tree, loseTheRecord }
      }

      const overlayShown = (tree: RenderAPI) => tree.queryByTestId(testIdWithKey('SpotlightOverlay')) !== null

      test('the proof request tour is stopped when the record goes, and the app goes home once', async () => {
        const drawnScreen = jest.spyOn(ProofRequestScreenModule, 'default')
        const { tree, loseTheRecord } = await mountWithTours(false)
        expect(tour.currentTour).toBe(BaseTourID.ProofRequestTour)
        expect(overlayShown(tree)).toBe(true)
        // The tour starting gives the screen a new `onFailed`, which must not run anything again.
        const handlers = new Set(drawnScreen.mock.calls.map(([{ onFailed }]) => onFailed))
        expect(handlers.size).toBeGreaterThan(1)
        expect(getCredentialsForRequest).toHaveBeenCalledTimes(2)

        await loseTheRecord()

        expect(overlayShown(tree)).toBe(false)
        await expectReportedAndHomeOnce()

        await act(async () => tour.start(BaseTourID.HomeTour))

        await expectReportedAndHomeOnce()
        drawnScreen.mockRestore()
      })

      test('another tour is left running when the record goes', async () => {
        const { tree, loseTheRecord } = await mountWithTours(true)
        await act(async () => tour.start(BaseTourID.HomeTour))
        expect(overlayShown(tree)).toBe(true)

        await loseTheRecord()

        expect(overlayShown(tree)).toBe(true)
        await expectReportedAndHomeOnce()
      })
    })

    test.each([
      ['load', 1043],
      ['share', 1034],
      ['decline', 1034],
      ['cancel', 1034],
    ] as const)('emits a %s failure with code %s, and goes nowhere', async (operation, code) => {
      const drawnScreen = jest.spyOn(ProofRequestScreenModule, 'default')
      await mount()
      const { onFailed } = drawnScreen.mock.lastCall![0]
      const error = new BifoldError('title', 'description', 'message', code)

      await act(async () => onFailed({ operation, error }))

      expect(errors.errors).toEqual([error])
      doubles.expectWentNowhere()
      drawnScreen.mockRestore()
    })
  })

  describe.each([
    { name: 'decline', start: confirmDecline, matches: answerable },
    { name: 'cancel', start: (tree: RenderAPI) => press(tree, 'Cancel'), matches: unanswerable },
  ])('a request the verifier ends around a failed $name', ({ start, matches }) => {
    const abandoned = () => proofRecord({ state: DidCommProofState.Abandoned })

    const expectOneErrorAndHomeOnce = () =>
      expectNowAndLater(() => {
        expect(errors.errors.map(({ code }) => code)).toEqual([1028])
        expectWentHome('prop')
        expect(saveHistory).not.toHaveBeenCalled()
      })

    beforeEach(() => request(matches))

    test('after the failure, goes home once, however the record changes afterwards', async () => {
      declineRequest.mockRejectedValueOnce(new Error('failed'))
      const tree = await mount()
      await start(tree)
      doubles.expectWentNowhere()

      await showRecord(tree, abandoned())
      await showRecord(tree, abandoned())
      await showRecord(tree, proofRecord({ state: DidCommProofState.Declined }))

      await expectOneErrorAndHomeOnce()
      expect(declineRequest.mock.calls).toEqual([[{ proofExchangeRecordId: proofId }]])
    })

    test('while the call runs, emits 1028 when the call fails and only then goes home, once', async () => {
      const decline = deferred<never>()
      declineRequest.mockReturnValue(decline.promise)
      const tree = await mount()
      await start(tree)

      await showRecord(tree, abandoned())
      await expectNowAndLater(() => {
        expect(errors.errors).toHaveLength(0)
        doubles.expectWentNowhere()
      })

      let errorsWhenLeaving: number | undefined
      propParentNavigate().mockImplementationOnce(() => {
        errorsWhenLeaving = errors.errors.length
      })
      decline.reject(new Error('failed'))
      await settle()

      await expectOneErrorAndHomeOnce()
      expect(errorsWhenLeaving).toBe(1)
    })

    test('after the failure, and whose record then goes, goes home once and emits no 1034', async () => {
      declineRequest.mockRejectedValueOnce(new Error('failed'))
      const tree = await mount()
      await start(tree)
      await showRecord(tree, abandoned())

      current = undefined
      tree.rerender(element())
      await settle()

      await expectOneErrorAndHomeOnce()
    })
  })

  test('a request ended elsewhere goes home only once, however the record changes afterwards', async () => {
    const tree = await mount()

    await showRecord(tree, proofRecord({ state: DidCommProofState.Declined }))
    await showRecord(tree, proofRecord({ state: DidCommProofState.Declined }))
    await showRecord(tree, proofRecord({ state: DidCommProofState.Abandoned }))

    expectWentHome('prop')
  })

  test('Done while the cancel is still running goes home through the parent of the navigation hook', async () => {
    const decline = deferred<never>()
    declineRequest.mockReturnValue(decline.promise)
    request(unanswerable)
    const tree = await mount()
    await press(tree, 'Cancel')

    await press(tree, 'Done')

    expectWentHome('hook')
    decline.resolve(undefined as never)
    await settle()
    expectWentHome('hook')
  })

  test.each([
    {
      outcome: 'a share',
      call: acceptRequest,
      start: (tree: RenderAPI) => press(tree, 'Share'),
      later: DidCommProofState.PresentationSent,
      type: HistoryCardType.InformationSent,
    },
    {
      outcome: 'a decline',
      call: declineRequest,
      start: confirmDecline,
      later: DidCommProofState.Declined,
      type: HistoryCardType.InformationNotSent,
    },
  ])(
    '$outcome is written to history with the record and name held at the press',
    async ({ call, start, later, type }) => {
      let finish!: () => void
      call.mockReturnValue(
        new Promise<never>((resolve) => {
          finish = () => resolve(undefined as never)
        })
      )
      const tree = await mount()
      await start(tree)

      state = {
        ...testDefaultState,
        preferences: { ...testDefaultState.preferences, alternateContactNames: { [connection.id]: 'Renamed since' } },
      }
      await showRecord(tree, proofRecord({ state: later, createdAt: new Date('2024-01-02T03:04:05.000Z') }))
      expect(saveHistory).not.toHaveBeenCalled()
      finish()
      await settle()

      expect(saveHistory.mock.calls).toStrictEqual([[historyRecord(type)]])
    }
  )

  test('with history off, says so in the trace log', async () => {
    context.container.registerInstance(TOKENS.HISTORY_ENABLED, false)
    const tree = await mount()

    await press(tree, 'Share')

    expect(jest.mocked(logger().trace).mock.calls).toEqual([
      ['[ProofRequest]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!'],
    ])
  })

  test('a request message that cannot be read for history is logged', async () => {
    const failure = new Error('message not found')
    findRequestMessage.mockRejectedValue(failure)
    const tree = await mount()

    await press(tree, 'Share')

    expect(jest.mocked(logger().error).mock.calls).toEqual([['Error finding request message:', failure]])
  })

  test('a history manager that fails is logged, and the decline still goes home', async () => {
    context.container.registerInstance(TOKENS.FN_LOAD_HISTORY, () => {
      throw new Error('no history')
    })
    const tree = await mount()

    await confirmDecline(tree)

    expect(jest.mocked(logger().error).mock.calls).toEqual([
      ['[ProofRequest]:[logHistoryRecord] Error saving history: Error: no history'],
    ])
    expectWentHome('prop')
    expect(errors.errors).toHaveLength(0)
  })

  test.each([
    {
      operation: 'share',
      fail: async (tree: RenderAPI) => {
        acceptRequest.mockRejectedValueOnce(new Error('share failed'))
        await press(tree, 'Share')
      },
      code: 1027,
    },
    {
      operation: 'credential lookup',
      fail: async (tree: RenderAPI) => {
        getCredentialsForRequest.mockRejectedValue(new Error('lookup failed'))
        await showRecord(tree, proofRecord())
      },
      code: 1043,
    },
    {
      operation: 'cancel',
      fail: async (tree: RenderAPI) => {
        request(unanswerable)
        await showRecord(tree, proofRecord())
        declineRequest.mockRejectedValueOnce(new Error('cancel failed'))
        await press(tree, 'Cancel')
        request(answerable)
        await showRecord(tree, proofRecord())
      },
      code: 1028,
    },
  ])('after a failed $operation, "Back to home" on a new share still uses the hook', async ({ fail, code }) => {
    const tree = await mount()
    await fail(tree)
    expect(errors.errors.map((error) => error.code)).toEqual([code])
    await press(tree, 'Share')
    await showRecord(tree, proofRecord({ state: DidCommProofState.PresentationSent }))

    await doubles.expectPressGoesTo(tree, 'BackToHome', ...home)
  })

  test('an invitation that is not found is not logged as a failure', async () => {
    findInvitation.mockResolvedValue(null as never)
    current = proofRecord({ parentThreadId: 'invitation-thread' })

    await mount()

    expect(findInvitation).toHaveBeenCalledWith('the-invitation')
    expect(findReceivedInvitation).toHaveBeenCalledWith('invitation-thread')
    expect(logger().warn).not.toHaveBeenCalled()
  })

  describe('the question it asks the credential picker', () => {
    const second = { ...library, credentialId: 'second-library-credential' }
    const secondMatch = {
      credentialId: second.credentialId,
      revealed: true,
      credentialInfo: { ...second, attributes: { reading_level: 'shelf-two' } },
    }

    let isFocused: boolean
    let focus: jest.SpyInstance

    const secondCard = () => {
      const record = libraryCard()
      record.credentials = [{ credentialRecordType: 'anoncreds', credentialRecordId: second.credentialId }]
      return record
    }

    const setFocus = async (tree: RenderAPI, value: boolean) => {
      isFocused = value
      tree.rerender(element())
      await settle()
    }

    const askPicker = async (tree: RenderAPI): Promise<(credentialId: string) => void> => {
      await press(tree, 'ChangeCredential')
      return lodash.last(jest.mocked(propParentNavigate()).mock.calls as any[])[1].params.onCredChange
    }

    const answer = async (onCredChange: (credentialId: string) => void, credentialId: string) => {
      await act(async () => onCredChange(credentialId))
      await settle()
    }

    const expectShown = (tree: RenderAPI, value: 'shelf-nine' | 'shelf-two') => {
      expect(tree.getByText(value)).toBeTruthy()
      expect(tree.queryByText(value === 'shelf-nine' ? 'shelf-two' : 'shelf-nine')).toBeNull()
    }

    beforeEach(() => {
      isFocused = true
      focus = jest.spyOn(ReactNavigation, 'useIsFocused').mockImplementation(() => isFocused)
      holding([libraryCard(), secondCard()])
      request({ attributes: { level: [levelMatch, secondMatch] }, predicates: {} })
    })

    afterEach(() => {
      focus.mockRestore()
    })

    test('a choice made while the screen is away swaps the credential', async () => {
      const tree = await mount()
      expectShown(tree, 'shelf-nine')
      const onCredChange = await askPicker(tree)
      await setFocus(tree, false)

      await answer(onCredChange, second.credentialId)
      await setFocus(tree, true)

      expectShown(tree, 'shelf-two')
    })

    test('coming back without a choice closes it, and a later reply from that picker changes nothing', async () => {
      const tree = await mount()
      const onCredChange = await askPicker(tree)
      await setFocus(tree, false)
      await setFocus(tree, true)

      await answer(onCredChange, second.credentialId)

      expectShown(tree, 'shelf-nine')
    })

    test('stays open through renders while the screen never loses focus', async () => {
      const tree = await mount()
      const onCredChange = await askPicker(tree)
      await setFocus(tree, true)
      state = { ...state }
      await setFocus(tree, true)

      await answer(onCredChange, second.credentialId)

      expectShown(tree, 'shelf-two')
    })

    test("a second press closes the first question, and only the second picker's choice applies", async () => {
      const tree = await mount()
      const first = await askPicker(tree)
      const next = await askPicker(tree)

      await answer(first, second.credentialId)
      expectShown(tree, 'shelf-nine')

      await answer(next, second.credentialId)
      expectShown(tree, 'shelf-two')
    })

    test.each([
      { closedBy: 'a newer question', isAskedAway: false, close: (_: RenderAPI, askAgain: () => void) => askAgain() },
      { closedBy: 'the screen being removed', isAskedAway: false, close: (tree: RenderAPI) => tree.unmount() },
      {
        closedBy: 'the screen losing and regaining focus',
        isAskedAway: false,
        close: async (tree: RenderAPI) => {
          await setFocus(tree, false)
          await setFocus(tree, true)
        },
      },
      {
        closedBy: 'focus returning to a screen that had already lost it',
        isAskedAway: true,
        close: (tree: RenderAPI) => setFocus(tree, true),
      },
    ])('an open question is answered "cancelled" by $closedBy', async ({ isAskedAway, close }) => {
      const drawn = jest.spyOn(ProofRequestScreenModule, 'default')
      const tree = await mount()
      const ask = drawn.mock.lastCall![0].onChooseCredential!
      const question = {
        proofId,
        selectedCredentialId: library.credentialId,
        alternativeCredentialIds: [library.credentialId, second.credentialId],
      }
      if (isAskedAway) {
        await setFocus(tree, false)
      }
      const replies: unknown[] = []
      ask(question).then((reply) => replies.push(reply))
      await settle()
      expect(replies).toEqual([])

      // Returns nothing: the newer question stays open, so awaiting it would hang.
      await close(tree, () => void ask(question))
      await settle()

      expect(replies).toStrictEqual([{ status: 'cancelled' }])
      drawn.mockRestore()
    })

    test('a question opened between the return of focus and the passive effects keeps its choice', async () => {
      const drawn = jest.spyOn(ProofRequestScreenModule, 'default')
      const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
      let redraw!: () => void
      let onCommit = () => {}
      const Host = () => {
        const [, setDrawn] = React.useState(0)
        redraw = () => setDrawn((count) => count + 1)
        React.useLayoutEffect(() => onCommit())
        return element()
      }
      const tree = render(<Host />)
      await settle()
      const ask = drawn.mock.lastCall![0].onChooseCredential!
      isFocused = false
      tree.rerender(<Host />)
      await settle()
      const replies: unknown[] = []

      // Outside act, React leaves passive effects for a later task, so a microtask from the commit runs first.
      const wasActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT
      environment.IS_REACT_ACT_ENVIRONMENT = false
      await new Promise<void>((asked) => {
        onCommit = () => {
          onCommit = () => {}
          Promise.resolve().then(() => {
            ask({
              proofId,
              selectedCredentialId: library.credentialId,
              alternativeCredentialIds: [library.credentialId, second.credentialId],
            }).then((reply) => replies.push(reply))
            asked()
          })
        }
        isFocused = true
        redraw()
      })
      environment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment
      // React runs any pending passive effects before it renders again.
      tree.rerender(<Host />)
      await settle()
      await answer(
        lodash.last(jest.mocked(propParentNavigate()).mock.calls as any[])[1].params.onCredChange,
        second.credentialId
      )

      expect(replies).toStrictEqual([{ status: 'chosen', credentialId: second.credentialId }])
      drawn.mockRestore()
    })
  })
})
