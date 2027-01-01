import { useAgent, useConnectionById, useCredentialById, useCredentials } from '@bifold/react-hooks'
import { Attribute } from '@bifold/oca/build/legacy'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialPreviewAttribute,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
} from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React, { useEffect } from 'react'
import { Text, View } from 'react-native'

import { animatedComponents } from '../../src/animated-components'
import { tours } from '../../src/constants'
import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { AnimatedComponentsProvider } from '../../src/contexts/animated-components'
import { StoreProvider } from '../../src/contexts/store'
import { Tour, useTour } from '../../src/contexts/tour/tour-context'
import { TourProvider } from '../../src/contexts/tour/tour-provider'
import CredentialOfferScreen from '../../src/features/credential-offer/CredentialOfferScreen'
import { HistoryCardType } from '../../src/modules/history/types'
import CredentialOffer from '../../src/screens/CredentialOffer'
import { BifoldError } from '../../src/types/error'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BaseTourID } from '../../src/types/tour'
import { ensureCredentialMetadata } from '../../src/utils/credential'
import { testIdWithKey } from '../../src/utils/testable'
import networkContext from '../contexts/network'
import { testDefaultState } from '../contexts/store'
import { CustomBasicAppContext } from '../helpers/app'
import {
  collectErrors,
  expectMessage,
  expectNowAndLater,
  idsAskedFor,
  navigationDoubles,
  press,
  settle,
  shown,
} from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'

jest.mock('../../src/utils/credential', () => ({
  ...jest.requireActual('../../src/utils/credential'),
  ensureCredentialMetadata: jest.fn().mockResolvedValue(false),
}))
// Passes through, so that a test can read the props the wrapper gives the screen.
jest.mock('../../src/features/credential-offer/CredentialOfferScreen', () => {
  const actual = jest.requireActual('../../src/features/credential-offer/CredentialOfferScreen')
  return { __esModule: true, default: jest.fn(actual.default) }
})
let mockIsFocused = true
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../__mocks__/@react-navigation/native'),
  useIsFocused: () => mockIsFocused,
}))
// The card resolves a bundle of its own, which would hide which calls are the offer's.
jest.mock('../../src/components/misc/CredentialCardGen', () => ({ __esModule: true, default: () => null }))

const offerId = 'offer-on-screen'
const offerIds = { schema_id: 'offered-schema', cred_def_id: 'offered-cred-def' }
const offerAttributes = [{ name: 'given_name', value: 'Ada', mimeType: 'text/plain' }]
const identifiers = {
  schemaId: '9SCcN6MXXaMTyDenJXYbTy:2:degree schema:24.27.3',
  credentialDefinitionId: '9SCcN6MXXaMTyDenJXYbTy:3:CL:156201:faber.agent.degree_schema',
}

const offer = (
  id = offerId,
  state = DidCommCredentialState.OfferReceived,
  createdAt = new Date('2022-02-22T19:55:43.975Z')
) => {
  const record = new DidCommCredentialExchangeRecord({
    id,
    state,
    createdAt,
    connectionId: 'the-connection',
    threadId: `${id}-thread`,
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })
  record.metadata.set('_anoncreds/credential', identifiers)
  record.credentials.push({ credentialRecordType: 'anoncreds', credentialRecordId: '' })

  return record
}

const connection = new DidCommConnectionRecord({
  id: 'the-connection',
  theirLabel: 'Faber College',
  outOfBandId: 'the-invitation',
  role: DidCommDidExchangeRole.Requester,
  state: DidCommDidExchangeState.Completed,
})

const stub = (testID: string) => {
  const Stub = () => <View testID={testID} />
  return Stub
}

const animations = {
  ...animatedComponents,
  RecordLoading: stub('record-loading-stub'),
  CredentialPending: stub('pending-stub'),
  CredentialAdded: stub('added-stub'),
}

const ConnectionAlert = ({ connectionLabel }: { connectionLabel?: string }) => (
  <Text testID="alert-stub">{connectionLabel}</Text>
)

const deferred = () => {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })

  return { promise, resolve, reject }
}

const pressByKey = async (tree: RenderAPI, key: string) => {
  fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  await settle()
}

describe('what the credential offer screen is wired to', () => {
  const { agent } = useAgent()
  const { credentials, connections, oob } = agent!.modules.didcomm
  const acceptOffer = jest.mocked(credentials.acceptOffer)
  const declineOffer = jest.mocked(credentials.declineOffer)
  const sendProblemReport = jest.mocked(credentials.sendProblemReport)
  const getFormatData = jest.mocked(credentials.getFormatData)
  const findConnection = jest.mocked(connections.findById)
  const findInvitation = jest.mocked(oob.findById)

  let doubles: ReturnType<typeof navigationDoubles>
  let errors: ReturnType<typeof collectErrors>
  let current: DidCommCredentialExchangeRecord | undefined
  let isListLoading: boolean
  let context: MainContainer
  let saveHistory: jest.Mock

  const setUp = (overrides?: Parameters<typeof wiringContainer>[0]) => {
    const wiring = wiringContainer({ ConnectionAlert, ...overrides })
    context = wiring.context
    saveHistory = wiring.saveHistory
  }

  const element = () => (
    <CustomBasicAppContext container={context}>
      <AnimatedComponentsProvider value={animations}>
        <CredentialOffer credentialId={offerId} navigation={doubles.navigation} />
      </AnimatedComponentsProvider>
    </CustomBasicAppContext>
  )

  const mount = async () => {
    const tree = render(element())
    await settle()
    return tree
  }

  // The helper swaps both while rendering, so they are only the screen's afterwards.
  const logger = () => context.resolve(TOKENS.UTIL_LOGGER)
  const resolver = () => context.resolve(TOKENS.UTIL_OCA_RESOLVER)
  const logged = () =>
    (['test', 'trace', 'debug', 'info', 'warn', 'error', 'fatal', 'report'] as const).flatMap((level) =>
      jest.mocked(logger()[level]).mock.calls.map((call) => [level, ...call])
    )

  const propParent = () => jest.mocked(doubles.navigation.getParent().navigate)
  let hookParentNavigate: jest.Mock
  const home = [TabStacks.HomeStack, { screen: Screens.Home }]

  const deliver = async (tree: RenderAPI) => {
    current = offer(offerId, DidCommCredentialState.CredentialReceived)
    tree.rerender(element())
    await settle()
  }

  const confirmDecline = async (tree: RenderAPI) => {
    await pressByKey(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')
  }

  const historyRecord = (type: HistoryCardType, createdAt = offer().createdAt) => ({
    type,
    message: 'Degree Schema',
    createdAt,
    correspondenceId: offerId,
    correspondenceName: 'Faber College',
  })

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    const hook = useNavigation()
    const { navigate } = hook.getParent()!
    hookParentNavigate = navigate as jest.Mock
    errors = collectErrors()
    current = offer()
    isListLoading = false
    mockIsFocused = true
    jest.mocked(useCredentials).mockImplementation(() => ({ records: [], loading: isListLoading }))
    const another = offer('another-offer', DidCommCredentialState.OfferReceived, new Date(0))
    jest.mocked(useCredentialById).mockImplementation((id) => (id === offerId ? current : another))
    jest.mocked(useConnectionById).mockImplementation((id) => (id === connection.id ? connection : undefined))
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(true)
    getFormatData.mockResolvedValue({ offer: { anoncreds: offerIds }, offerAttributes } as never)
    findInvitation.mockImplementation(
      async (id: string) =>
        (id === 'the-invitation' ? { outOfBandInvitation: { goalCode: 'aries.vc.issue' } } : null) as never
    )
    acceptOffer.mockReset()
    declineOffer.mockReset()
    setUp()
  })

  afterEach(() => {
    errors.stop()
    doubles.restore()
    jest.useRealTimers()
  })

  test('works on the record with the id it was given', async () => {
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')

    expect(idsAskedFor(useCredentialById)).toEqual([offerId])
    expect(getFormatData.mock.calls).toEqual([[offerId]])
    expect(acceptOffer.mock.calls).toEqual([[{ credentialExchangeRecordId: offerId }]])
  })

  test('prepares the offer: its metadata, then its values on the record, then the bundle', async () => {
    const tree = await mount()

    const { agent: screenAgent } = jest.mocked(useAgent).mock.results[0].value
    expect(ensureCredentialMetadata).toHaveBeenCalledTimes(1)
    expect(ensureCredentialMetadata).toHaveBeenCalledWith(current, screenAgent, offerIds, logger())
    expect(current!.credentialAttributes).toStrictEqual([new DidCommCredentialPreviewAttribute(offerAttributes[0])])

    const resolveAllBundles = jest.mocked(resolver().resolveAllBundles)
    expect(resolveAllBundles.mock.calls).toEqual([
      [{ identifiers, attributes: [new Attribute(current!.credentialAttributes![0])], language: 'en' }],
    ])
    expect(resolveAllBundles.mock.contexts[0]).toBe(resolver())
    expect(getFormatData.mock.contexts[0]).toBe(credentials)
    expect(tree.getByText('Ada')).toBeTruthy()
  })

  test('waits for the metadata to be saved before writing the values and resolving the bundle', async () => {
    const save = deferred()
    jest.mocked(ensureCredentialMetadata).mockImplementationOnce(async (record) => {
      await save.promise
      record.metadata.set('_anoncreds/credential', identifiers)
      return true
    })
    current!.metadata.delete('_anoncreds/credential')
    await mount()

    const resolveAllBundles = jest.mocked(resolver().resolveAllBundles)
    expect(ensureCredentialMetadata).toHaveBeenCalledTimes(1)
    expect(current!.credentialAttributes).toBeUndefined()
    expect(resolveAllBundles).not.toHaveBeenCalled()

    save.resolve()
    await settle()

    expect(current!.credentialAttributes).toHaveLength(1)
    expect(resolveAllBundles.mock.calls).toEqual([[expect.objectContaining({ identifiers })]])
  })

  test('shows the registered alert when the invitation behind the connection issues a credential', async () => {
    const tree = await mount()

    expect(findInvitation.mock.calls).toEqual([['the-invitation']])
    expect(findInvitation.mock.contexts[0]).toBe(oob)
    expect(findInvitation.mock.invocationCallOrder[0]).toBeLessThan(getFormatData.mock.invocationCallOrder[0])
    expect(tree.getByTestId('alert-stub')).toHaveTextContent('Faber College')
  })

  test.each([
    ['is for something else', async () => ({ outOfBandInvitation: { goalCode: 'aries.vc.verify' } })],
    ['is not found', async () => null],
  ])('shows no alert, and logs nothing, when the invitation %s', async (_, invitation) => {
    findInvitation.mockImplementation(invitation as never)

    const tree = await mount()

    expect(findInvitation.mock.calls).toEqual([['the-invitation']])
    expect(tree.getByText('Ada')).toBeTruthy()
    expect(tree.queryByTestId('alert-stub')).toBeNull()
    expect(logged()).toEqual([])
    expect(errors.errors).toHaveLength(0)
  })

  test('shows no alert, and logs only the class, when the invitation lookup fails', async () => {
    findInvitation.mockRejectedValue(Object.assign(new TypeError('private detail'), { name: 'PrivateName' }))

    const tree = await mount()

    expect(tree.getByText('Ada')).toBeTruthy()
    expect(tree.queryByTestId('alert-stub')).toBeNull()
    expect(logged()).toEqual([['warn', 'Failed to look up the goal code', { errorName: 'TypeError' }]])
    expect(errors.errors).toHaveLength(0)
  })

  test('draws the registered animations, while loading and through the accept', async () => {
    let prepare!: () => void
    getFormatData.mockReturnValue(
      new Promise((resolve) => (prepare = () => resolve({ offer: { anoncreds: offerIds }, offerAttributes }))) as never
    )
    const tree = await mount()
    expect(tree.getByTestId('record-loading-stub')).toBeTruthy()
    prepare()
    await settle()
    expect(tree.queryByTestId('record-loading-stub')).toBeNull()

    await press(tree, 'AcceptCredentialOffer')
    expect(tree.getByTestId('pending-stub')).toBeTruthy()

    await deliver(tree)
    expect(tree.getByTestId('added-stub')).toBeTruthy()
  })

  test('does nothing when the network check says no', async () => {
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(false)
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')

    expect(networkContext.assertNetworkConnected).toHaveBeenCalledTimes(1)
    expect(acceptOffer).not.toHaveBeenCalled()
    expect(saveHistory).not.toHaveBeenCalled()
    expect(shown(tree, 'CredentialOnTheWay')).toBe(false)
    expect(errors.errors).toHaveLength(0)
    doubles.expectWentNowhere()
  })

  test('says it is taking too long after the configured delay', async () => {
    setUp({ config: { connectionTimerDelay: 3000 } })
    const tree = await mount()
    await press(tree, 'AcceptCredentialOffer')

    await settle(2_999)
    expect(shown(tree, 'TakingTooLong')).toBe(false)

    await settle(1)
    expect(shown(tree, 'TakingTooLong')).toBe(true)
  })

  test('"Back to home" leaves through the parent of the navigation hook', async () => {
    const tree = await mount()
    await press(tree, 'AcceptCredentialOffer')

    await doubles.expectPressGoesTo(tree, 'BackToHome', ...home)
  })

  test('Done restores the metadata and leaves for the credential list through the same parent', async () => {
    const tree = await mount()
    await press(tree, 'AcceptCredentialOffer')
    jest.mocked(ensureCredentialMetadata).mockClear()

    await deliver(tree)

    const { agent: screenAgent } = jest.mocked(useAgent).mock.results[0].value
    expect(ensureCredentialMetadata).toHaveBeenCalledWith(current, screenAgent, undefined, logger())
    await doubles.expectPressGoesTo(tree, 'Done', TabStacks.CredentialStack, { screen: Screens.Credentials })
  })

  test('accepting writes "card accepted" history and navigates nowhere', async () => {
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')

    const { agent: screenAgent } = jest.mocked(useAgent).mock.results[0].value
    expect(context.resolve(TOKENS.FN_LOAD_HISTORY)).toHaveBeenCalledWith(screenAgent)
    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardAccepted)]])
    expect(acceptOffer.mock.contexts[0]).toBe(credentials)
    doubles.expectWentNowhere()
  })

  test.each([
    [HistoryCardType.CardAccepted, acceptOffer, (tree: RenderAPI) => press(tree, 'AcceptCredentialOffer')],
    [HistoryCardType.CardDeclined, declineOffer, confirmDecline],
  ])('%s history has the date of the record the screen held at the press', async (type, operation, act) => {
    const call = deferred()
    operation.mockReturnValue(call.promise as never)
    const tree = await mount()
    await act(tree)

    current = offer(offerId, DidCommCredentialState.OfferReceived, new Date('2023-01-01T00:00:00.000Z'))
    tree.rerender(element())
    await settle()
    call.resolve()
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(type)]])
  })

  // Name metadata that isn't a string makes the name function throw, and the bundle gives no name to use instead.
  const loseTheName = async (tree: RenderAPI) => {
    jest.mocked(resolver().resolveAllBundles).mockResolvedValue({ presentationFields: [], metaOverlay: {} } as never)
    current = offer()
    current.metadata.set('_anoncreds/credential', { ...identifiers, credDefTag: 42 })
    tree.rerender(element())
    await settle()
  }

  test.each([
    [HistoryCardType.CardAccepted, true, (tree: RenderAPI) => press(tree, 'AcceptCredentialOffer')],
    [HistoryCardType.CardDeclined, true, confirmDecline],
    [HistoryCardType.CardAccepted, false, (tree: RenderAPI) => press(tree, 'AcceptCredentialOffer')],
    [HistoryCardType.CardDeclined, false, confirmDecline],
  ])('%s with an unreadable credential name, history on: %s', async (type, historyOn, act) => {
    context.container.registerInstance(TOKENS.HISTORY_ENABLED, historyOn)
    const tree = await mount()
    await loseTheName(tree)

    await act(tree)

    const entry = { ...historyRecord(type), message: 'Credential' }
    expect(saveHistory.mock.calls).toEqual(historyOn ? [[entry]] : [])
    expect(jest.mocked(logger().warn).mock.calls).toEqual([
      ['Failed to read the credential name', { errorName: 'TypeError' }],
    ])
    expect(errors.errors).toHaveLength(0)
  })

  test('writes no "card accepted" history with that event off', async () => {
    setUp({ history: { logAttestationAccepted: false } })
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')

    expect(acceptOffer).toHaveBeenCalledTimes(1)
    expect(saveHistory).not.toHaveBeenCalled()
  })

  test('with history off, writes nothing and says so in the trace log', async () => {
    context.container.registerInstance(TOKENS.HISTORY_ENABLED, false)
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')

    expect(saveHistory).not.toHaveBeenCalled()
    expect(logger().trace).toHaveBeenCalledWith(
      '[CredentialOffer]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!'
    )
  })

  test('declining writes "card declined" history, then goes home through the parent of the navigation prop', async () => {
    findConnection.mockResolvedValueOnce(connection)
    const tree = await mount()

    await confirmDecline(tree)

    expect(findConnection.mock.calls).toEqual([['the-connection']])
    expect(declineOffer.mock.calls).toEqual([[{ credentialExchangeRecordId: offerId }]])
    expect(findConnection.mock.contexts[0]).toBe(connections)
    expect(declineOffer.mock.contexts[0]).toBe(credentials)
    expect(sendProblemReport.mock.contexts[0]).toBe(credentials)
    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardDeclined)]])
    expect(propParent().mock.calls).toEqual([home])
    expect(saveHistory.mock.invocationCallOrder[0]).toBeLessThan(propParent().mock.invocationCallOrder[0])
    expect(hookParentNavigate).not.toHaveBeenCalled()
    expect(doubles.navigation.navigate).not.toHaveBeenCalled()
  })

  test.each([
    [
      'report',
      sendProblemReport,
      [[{ credentialExchangeRecordId: offerId, description: 'CredentialOffer.Declined' }]],
      // The report is only attempted when there is a connection.
      (): void => {
        findConnection.mockResolvedValueOnce(connection)
      },
    ],
    ['lookup', findConnection, [['the-connection']], (): void => undefined],
  ])(
    'when the %s fails, the decline is written once and goes home, with no error',
    async (_, failing, calls, arrange) => {
      setUp({ history: { logAttestationRefused: true } })
      arrange()
      failing.mockRejectedValueOnce(new TypeError('private detail') as never)
      const tree = await mount()

      await confirmDecline(tree)

      expect(failing.mock.calls).toEqual(calls)
      expect(jest.mocked(logger().warn).mock.calls).toEqual([
        ['Failed to tell the issuer the offer was declined', { errorName: 'TypeError' }],
      ])
      await expectNowAndLater(() => {
        expect(errors.errors).toHaveLength(0)
        expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardDeclined)]])
        expect(propParent().mock.calls).toEqual([home])
      })
    }
  )

  test('with the "card declined" event off, writes nothing and still goes home', async () => {
    setUp({ history: { logAttestationRefused: false } })
    const tree = await mount()

    await confirmDecline(tree)

    expect(saveHistory).not.toHaveBeenCalled()
    expect(propParent().mock.calls).toEqual([home])
  })

  test('a history manager that fails is logged, and the decline still goes home', async () => {
    context.container.registerInstance(TOKENS.FN_LOAD_HISTORY, () => {
      throw new Error('no history')
    })
    const tree = await mount()

    await confirmDecline(tree)

    expect(logger().error).toHaveBeenCalledWith(
      '[CredentialOffer]:[logHistoryRecord] Error saving history: Error: no history'
    )
    expect(propParent().mock.calls).toEqual([home])
    expect(errors.errors).toHaveLength(0)
  })

  test('an accept that settles after the user left is still written once', async () => {
    const accept = deferred()
    acceptOffer.mockReturnValue(accept.promise as never)
    setUp({ config: { connectionTimerDelay: 3000 } })
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')
    await settle(3_000)
    await press(tree, 'BackToHome')
    tree.unmount()
    expect(saveHistory).not.toHaveBeenCalled()

    accept.resolve()
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardAccepted)]])
    expect(hookParentNavigate.mock.calls).toEqual([home])
    expect(propParent()).not.toHaveBeenCalled()
  })

  test('a decline that settles after the screen is gone is written, then goes home', async () => {
    const decline = deferred()
    declineOffer.mockReturnValue(decline.promise as never)
    const tree = await mount()

    await confirmDecline(tree)
    tree.unmount()
    expect(saveHistory).not.toHaveBeenCalled()
    expect(propParent()).not.toHaveBeenCalled()

    decline.resolve()
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardDeclined)]])
    expect(propParent().mock.calls).toEqual([home])
    expect(saveHistory.mock.invocationCallOrder[0]).toBeLessThan(propParent().mock.invocationCallOrder[0])
  })

  test('a second press of Accept or Confirm while the first runs does nothing', async () => {
    const accept = deferred()
    acceptOffer.mockReturnValue(accept.promise as never)
    const decline = deferred()
    declineOffer.mockReturnValue(decline.promise as never)
    const tree = await mount()

    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'AcceptCredentialOffer')
    expect(acceptOffer).toHaveBeenCalledTimes(1)

    await confirmDecline(tree)
    await press(tree, 'ConfirmDeclineButton')
    expect(declineOffer).toHaveBeenCalledTimes(1)

    decline.resolve()
    await settle()

    expect(saveHistory).toHaveBeenCalledTimes(1)
    expect(propParent()).toHaveBeenCalledTimes(1)
  })

  test('a re-render with the same record prepares nothing again', async () => {
    const tree = await mount()

    tree.rerender(element())
    await settle()

    expect(getFormatData).toHaveBeenCalledTimes(1)
    expect(findInvitation).toHaveBeenCalledTimes(1)
  })

  // A new service function would prepare the offer again.
  test('gives the screen the same services and onFailed on every render', async () => {
    const tree = await mount()
    tree.rerender(element())
    await settle()

    const given = jest.mocked(CredentialOfferScreen).mock.calls.map(([props]) => props)
    expect(given.length).toBeGreaterThan(1)
    expect(new Set(given.map(({ services }) => services)).size).toBe(1)
    expect(new Set(given.map(({ onFailed }) => onFailed)).size).toBe(1)
  })

  const errorCodes = () => errors.errors.map(({ code }) => code)

  const recordGoes = async (tree: RenderAPI) => {
    current = undefined
    tree.rerender(element())
    await settle()
  }

  const expectReportedAndHomeOnce = () =>
    expectNowAndLater(() => {
      expect(errorCodes()).toEqual([1035])
      expect(propParent().mock.calls).toEqual([home])
      expect(hookParentNavigate).not.toHaveBeenCalled()
      expect(doubles.navigation.navigate).not.toHaveBeenCalled()
    })

  test('a record that was never there is reported as 1035, and goes home', async () => {
    current = undefined

    const tree = await mount()

    expect(shown(tree, 'AcceptCredentialOffer')).toBe(false)
    await expectReportedAndHomeOnce()
  })

  test('waits for the list: no error and no navigation, then shows the offer', async () => {
    current = undefined
    isListLoading = true
    const tree = await mount()

    await expectNowAndLater(() => {
      expect(errors.errors).toHaveLength(0)
      doubles.expectWentNowhere()
    })
    expect(tree.getByTestId('record-loading-stub')).toBeTruthy()
    expect(shown(tree, 'AcceptCredentialOffer')).toBe(false)

    current = offer()
    isListLoading = false
    tree.rerender(element())
    await settle()

    expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
    expect(tree.getByText('Ada')).toBeTruthy()
    expect(errors.errors).toHaveLength(0)
    doubles.expectWentNowhere()
  })

  test('a record that goes with nothing pressed is reported, and goes home once', async () => {
    const tree = await mount()

    await recordGoes(tree)
    tree.rerender(element())
    await settle()

    await expectReportedAndHomeOnce()
  })

  test('goes home on 1035 while another screen is on top', async () => {
    mockIsFocused = false
    const tree = await mount()

    await recordGoes(tree)

    await expectReportedAndHomeOnce()
  })

  test('a record that goes during an accept is not reported, and the history is still written', async () => {
    const accept = deferred()
    acceptOffer.mockReturnValue(accept.promise as never)
    const tree = await mount()
    await press(tree, 'AcceptCredentialOffer')

    await recordGoes(tree)

    const expectStayed = () => {
      expect(errors.errors).toHaveLength(0)
      expectMessage(tree, 'CredentialOnTheWay')
      expect(shown(tree, 'BackToHome')).toBe(true)
      doubles.expectWentNowhere()
    }
    await expectNowAndLater(expectStayed)
    expect(saveHistory).not.toHaveBeenCalled()

    accept.resolve()
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardAccepted)]])
    await expectNowAndLater(expectStayed)
    await doubles.expectPressGoesTo(tree, 'BackToHome', ...home)
  })

  test('a record that goes during a decline is not reported, and the decline goes home once', async () => {
    const decline = deferred()
    declineOffer.mockReturnValue(decline.promise as never)
    const tree = await mount()
    await confirmDecline(tree)

    await recordGoes(tree)

    await expectNowAndLater(() => {
      expect(errors.errors).toHaveLength(0)
      doubles.expectWentNowhere()
    })

    decline.resolve()
    await settle()

    await expectNowAndLater(() => {
      expect(errors.errors).toHaveLength(0)
      expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardDeclined)]])
      expect(propParent().mock.calls).toEqual([home])
    })
  })

  test.each([
    ['an accept', 1024, acceptOffer, (tree: RenderAPI) => press(tree, 'AcceptCredentialOffer')],
    ['a decline', 1025, declineOffer, confirmDecline],
  ])('%s that fails after the record went emits its error, then 1035', async (_, code, operation, act) => {
    const call = deferred()
    operation.mockReturnValue(call.promise as never)
    const tree = await mount()
    await act(tree)

    await recordGoes(tree)
    expect(errors.errors).toHaveLength(0)
    doubles.expectWentNowhere()

    call.reject(new Error('failed'))
    await settle()

    await expectNowAndLater(() => {
      expect(errorCodes()).toEqual([code, 1035])
      expect(propParent().mock.calls).toEqual([home])
      expect(saveHistory).not.toHaveBeenCalled()
    })
  })

  test('stays while a second decline runs after the first failed with the record gone', async () => {
    const first = deferred()
    const second = deferred()
    declineOffer.mockReturnValueOnce(first.promise as never).mockReturnValueOnce(second.promise as never)
    const tree = await mount()
    await confirmDecline(tree)
    await press(tree, 'CancelDeclineButton')
    await confirmDecline(tree)
    expect(declineOffer).toHaveBeenCalledTimes(2)
    await recordGoes(tree)

    first.reject(new Error('failed'))
    await settle()

    await expectNowAndLater(() => {
      expect(errorCodes()).toEqual([1025])
      doubles.expectWentNowhere()
    })

    second.resolve()
    await settle()

    await expectNowAndLater(() => {
      expect(errorCodes()).toEqual([1025])
      expect(saveHistory.mock.calls).toEqual([[historyRecord(HistoryCardType.CardDeclined)]])
      expect(propParent().mock.calls).toEqual([home])
    })
  })

  describe('with the tour provider', () => {
    let tour: Tour

    const TourHandle = () => {
      const current = useTour()
      useEffect(() => {
        tour = current
      })
      return null
    }

    const withTours = (seenCredentialOfferTour: boolean) => (
      <StoreProvider
        initialState={{
          ...testDefaultState,
          tours: { ...testDefaultState.tours, enableTours: true, seenCredentialOfferTour },
        }}
      >
        <TourProvider tours={tours}>
          <TourHandle />
          {element()}
        </TourProvider>
      </StoreProvider>
    )

    const mountWithTours = async (seenCredentialOfferTour: boolean) => {
      setUp({ config: { enableTours: true } })
      const tree = render(withTours(seenCredentialOfferTour))
      await settle()

      const loseTheRecord = async () => {
        current = undefined
        tree.rerender(withTours(seenCredentialOfferTour))
        await settle()
      }

      return { tree, loseTheRecord }
    }

    const overlayShown = (tree: RenderAPI) => tree.queryByTestId(testIdWithKey('SpotlightOverlay')) !== null
    const handlers = () => new Set(jest.mocked(CredentialOfferScreen).mock.calls.map(([{ onFailed }]) => onFailed))

    test('the offer tour is stopped when the record goes, and the app goes home once', async () => {
      const { tree, loseTheRecord } = await mountWithTours(false)
      expect(tour.currentTour).toBe(BaseTourID.CredentialOfferTour)
      expect(overlayShown(tree)).toBe(true)
      // The tour starting gives the screen a new `onFailed`, which must not run anything again.
      expect(handlers().size).toBeGreaterThan(1)
      expect(getFormatData).toHaveBeenCalledTimes(1)
      expect(findInvitation).toHaveBeenCalledTimes(1)

      await loseTheRecord()

      expect(overlayShown(tree)).toBe(false)
      await expectReportedAndHomeOnce()

      await act(async () => tour.start(BaseTourID.HomeTour))

      await expectReportedAndHomeOnce()
      expect(getFormatData).toHaveBeenCalledTimes(1)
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
    ['accept', 1035],
    ['decline', 1035],
  ] as const)('emits a %s failure with code %s, and goes nowhere', async (operation, code) => {
    await mount()
    const [{ onFailed }] = jest.mocked(CredentialOfferScreen).mock.lastCall!
    const error = new BifoldError('title', 'description', 'message', code)

    onFailed({ operation, error })

    expect(errors.errors).toEqual([error])
    doubles.expectWentNowhere()
  })
})
