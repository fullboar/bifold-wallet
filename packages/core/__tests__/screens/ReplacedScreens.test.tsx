// A wallet that keeps Bifold's connection view and draws its own offer and proof request, from the package root alone.
import {
  useAgent,
  useConnectionById,
  useConnections,
  useCredentialById,
  useCredentials,
  useProofById,
} from '@bifold/react-hooks'
import { Attribute } from '@bifold/oca/build/legacy'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
  DidCommOutOfBandRecord,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native'
import { createStackNavigator, StackScreenProps } from '@react-navigation/stack'
import { act, fireEvent, render, RenderAPI, within } from '@testing-library/react-native'
import React, { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Text, View } from 'react-native'
import { container } from 'tsyringe'

import {
  ConnectionView,
  ContainerProvider,
  createConnectionServices,
  createCredentialOfferServices,
  createProofCredentialLookup,
  createProofRequestServices,
  CredentialCardGen,
  CredentialOfferServices,
  MainContainer,
  NotificationReturnType,
  ProofRequestServices,
  StoreProvider,
  TOKENS,
  useCredentialOfferAcceptViewModel,
  useCredentialOfferViewModel,
  useProofRequestAcceptViewModel,
  useProofRequestViewModel,
  useServices,
} from '../../src'

import { credentialsAnswer, match, paintFormatData, paintMatches, paintWallet } from './fixtures/paint-request'

// The shared mocks have no navigators.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

type Navigation = StackScreenProps<ParamListBase>['navigation']

// The wallet's own services, each in place of one of Bifold's.
const appAcceptOffer = jest.fn<Promise<void>, [string]>()
const appAcceptRequest = jest.fn<Promise<void>, Parameters<ProofRequestServices['acceptRequest']>>()
const appReportsFailure = jest.fn()
const appProofOutcomes = { shared: jest.fn(), declined: jest.fn(), cancelled: jest.fn(), endedElsewhere: jest.fn() }

// Labels and values unlike the raw offer's, so that a test can tell which was drawn.
const appResolvesOffer: CredentialOfferServices['resolveOcaBundle'] = async ({ attributes }) => ({
  presentationFields: (attributes as Attribute[]).map(
    ({ name, value }) => new Attribute({ name: name!, label: `Paint ${name}`, value: `Leaf ${value}` })
  ),
})

const online = () => true
const noContactNames = {}

const AppOfferAccepted: React.FC<{
  credentialId: string
  services: CredentialOfferServices
  navigation: Navigation
}> = ({ credentialId, services, navigation }) => {
  const { isDelivered, isTakingTooLong, handleClose } = useCredentialOfferAcceptViewModel({
    visible: true,
    credentialId,
    services,
    onDone: () => navigation.navigate('Wallet'),
    onLeft: () => navigation.navigate('Home'),
  })

  return (
    <View>
      {isTakingTooLong && <View testID="offer-slow" />}
      <Button testID={isDelivered ? 'offer-delivered' : 'offer-pending'} title="close" onPress={handleClose} />
    </View>
  )
}

const AppCredentialOffer: React.FC<{ credentialId: string; navigation: Navigation }> = ({
  credentialId,
  navigation,
}) => {
  const { agent } = useAgent()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const agentServices = useMemo(() => createCredentialOfferServices(agent!, logger), [agent, logger])
  const services = useMemo(
    () => ({ ...agentServices, resolveOcaBundle: appResolvesOffer, acceptOffer: appAcceptOffer }),
    [agentServices]
  )
  const offer = useCredentialOfferViewModel({
    credentialId,
    services,
    checkNetwork: online,
    onAccepted: () => undefined,
    onDeclined: () => navigation.navigate('Home'),
    onFailed: appReportsFailure,
  })

  return (
    <View testID={`app-offer ${credentialId}`}>
      {offer.isPrepared && offer.credential && <CredentialCardGen credential={offer.credential} />}
      {(offer.fields as Attribute[]).map(({ name, label, value }) => (
        <Text key={name} testID="field">{`${name}, ${label}: ${value}`}</Text>
      ))}
      <Button testID="accept" title="accept" onPress={offer.handleAccept} disabled={!offer.isPrepared} />
      <Button testID="decline" title="decline" onPress={offer.handleToggleDeclineConfirmation} />
      {offer.isDeclineConfirmationVisible && (
        <Button testID="confirm-decline" title="confirm" onPress={offer.handleConfirmDecline} />
      )}
      {offer.isAcceptViewVisible && (
        <AppOfferAccepted credentialId={credentialId} services={services} navigation={navigation} />
      )}
    </View>
  )
}

const AppProofSent: React.FC<{ proofId: string; navigation: Navigation }> = ({ proofId, navigation }) => {
  const { isSent, handleClose } = useProofRequestAcceptViewModel({
    proofId,
    onDone: () => navigation.navigate('Wallet'),
    onLeft: () => navigation.navigate('Home'),
  })

  return <Button testID={isSent ? 'proof-sent' : 'proof-sending'} title="close" onPress={handleClose} />
}

const AppProofRequest: React.FC<{ proofId: string; navigation: Navigation }> = ({ proofId, navigation }) => {
  const { agent } = useAgent()
  const { t } = useTranslation()
  const [bundleResolver] = useServices([TOKENS.UTIL_OCA_RESOLVER])
  const agentServices = useMemo(() => createProofRequestServices(agent!), [agent])
  const getCredentialsForRequest = useMemo(
    () => createProofCredentialLookup({ agent, t, groupByReferent: false }),
    [agent, t]
  )
  const resolveOcaBundle = useCallback<ProofRequestServices['resolveOcaBundle']>(
    (params) => bundleResolver.resolveAllBundles(params),
    [bundleResolver]
  )
  const services = useMemo(
    () => ({ ...agentServices, resolveOcaBundle, getCredentialsForRequest, acceptRequest: appAcceptRequest }),
    [agentServices, resolveOcaBundle, getCredentialsForRequest]
  )
  const request = useProofRequestViewModel({
    proofId,
    services,
    contactNames: noContactNames,
    workflowInProgress: false,
    checkNetwork: online,
    onShared: appProofOutcomes.shared,
    onDeclined: (result) => {
      appProofOutcomes.declined(result)
      navigation.navigate('Home')
    },
    onCancelled: (result) => {
      appProofOutcomes.cancelled(result)
      navigation.navigate('Home')
    },
    onEndedElsewhere: (result) => {
      appProofOutcomes.endedElsewhere(result)
      navigation.navigate('Home')
    },
    onFailed: appReportsFailure,
  })
  const showsButtons = request.hasRecord && !request.isLoadingViewVisible

  return (
    <View testID={`app-proof ${proofId}`}>
      {request.hasSensitiveAttributes && <View testID="sensitive" />}
      {showsButtons &&
        [...request.missingCards, ...request.heldCards].map(({ item, displayItems, errors }) => (
          <CredentialCardGen
            key={item.credId}
            credential={item.credExchangeRecord}
            credDefId={item.credDefId}
            schemaId={item.schemaId}
            credName={item.credName}
            displayItems={displayItems}
            credentialErrors={errors}
            proof
          />
        ))}
      {showsButtons && !request.isShareBlocked && <Button testID="share" title="share" onPress={request.handleShare} />}
      {showsButtons && request.isShareBlocked && (
        <Button testID="cancel" title="cancel" onPress={request.handleCancel} />
      )}
      {showsButtons && <Button testID="decline" title="decline" onPress={request.handleToggleDeclineConfirmation} />}
      {request.isDeclineConfirmationVisible && (
        <Button testID="confirm-decline" title="confirm" onPress={request.handleConfirmDecline} />
      )}
      {request.isSendingViewVisible && <AppProofSent proofId={proofId} navigation={navigation} />}
    </View>
  )
}

type Invitation = { oobRecordId?: string; credentialId?: string; proofId?: string }

// The wallet's own list of what has arrived.
let notifications: NotificationReturnType = []

const InvitationRoute = ({ navigation, route }: StackScreenProps<ParamListBase>) => {
  const { oobRecordId, credentialId, proofId } = route.params as Invitation
  const { agent } = useAgent()
  const services = useMemo(() => createConnectionServices(agent!), [agent])
  const [ready, setReady] = useState<Invitation>()
  // A ready id belongs to the invitation it came with, so a new invitation starts without one.
  const shown = ready && ready.oobRecordId === oobRecordId ? ready : undefined

  const onOfferReady = useCallback(
    (result: { credentialId: string }) => setReady({ oobRecordId, credentialId: result.credentialId }),
    [oobRecordId]
  )
  const onProofRequestReady = useCallback(
    (result: { proofId: string }) => setReady({ oobRecordId, proofId: result.proofId }),
    [oobRecordId]
  )
  const onConnected = useCallback(() => navigation.navigate('Chat'), [navigation])
  const onCancelled = useCallback(() => navigation.navigate('Home'), [navigation])

  const readyScreen = () => {
    if (shown?.proofId) {
      return <AppProofRequest key={shown.proofId} proofId={shown.proofId} navigation={navigation} />
    }

    if (shown?.credentialId) {
      return <AppCredentialOffer key={shown.credentialId} credentialId={shown.credentialId} navigation={navigation} />
    }
  }

  return (
    <ConnectionView
      oobRecordId={oobRecordId}
      credentialId={credentialId}
      proofId={proofId}
      notifications={notifications}
      workflowInProgress={false}
      services={services}
      timeoutMs={0}
      onConnected={onConnected}
      onOfferReady={onOfferReady}
      onProofRequestReady={onProofRequestReady}
      onCancelled={onCancelled}
    >
      {readyScreen()}
    </ConnectionView>
  )
}

const Stack = createStackNavigator()
const StandIn = () => <View />

const Wallet = ({ context }: { context: MainContainer }) => (
  <ContainerProvider value={context}>
    <StoreProvider>
      <NavigationContainer ref={navigation}>
        <Stack.Navigator>
          <Stack.Screen name="Home" component={StandIn} />
          <Stack.Screen name="Invitation" component={InvitationRoute} />
          <Stack.Screen name="Wallet" component={StandIn} />
          <Stack.Screen name="Chat" component={StandIn} />
        </Stack.Navigator>
      </NavigationContainer>
    </StoreProvider>
  </ContainerProvider>
)

let navigation: ReturnType<typeof createNavigationContainerRef<ParamListBase>>

// Records as the real providers hold them: a change draws every screen that reads it again.
const liveRecords = <T extends { id: string }>() => {
  let records = new Map<string, T>()
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return {
    set: (...next: T[]) => {
      records = new Map([...records, ...next.map((record): [string, T] => [record.id, record])])
      listeners.forEach((listener) => listener())
    },
    useRecord: (id: string) => useSyncExternalStore(subscribe, () => records.get(id)),
  }
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

const createdAt = new Date('2024-01-01T00:00:00.000Z')

const connectionFor = (oobRecordId: string) =>
  new DidCommConnectionRecord({
    id: `${oobRecordId}-connection`,
    theirLabel: 'Library Desk',
    outOfBandId: oobRecordId,
    role: DidCommDidExchangeRole.Requester,
    state: DidCommDidExchangeState.Completed,
  })

const goalCodes: Record<string, string | undefined> = {
  'offer-invitation': 'aries.vc.issue',
  'proof-invitation': 'aries.vc.verify',
  'chat-invitation': undefined,
  // Nothing ever arrives for this one.
  'quiet-invitation': 'aries.vc.issue',
}

const offerRecord = (id: string, state = DidCommCredentialState.OfferReceived) => {
  const record = new DidCommCredentialExchangeRecord({
    id,
    state,
    createdAt,
    connectionId: 'offer-invitation-connection',
    threadId: `${id}-thread`,
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })
  record.metadata.set('_anoncreds/credential', {
    schemaId: 'MadeUpIssuer111111111:2:library:1.0',
    credentialDefinitionId: 'MadeUpIssuer111111111:3:CL:1:library',
  })

  return record
}

const proofRecord = (id: string, state = DidCommProofState.RequestReceived) =>
  new DidCommProofExchangeRecord({
    id,
    state,
    createdAt,
    connectionId: 'proof-invitation-connection',
    threadId: `${id}-thread`,
    protocolVersion: 'v2',
    role: DidCommProofRole.Prover,
  })

describe('a wallet with its own offer and proof request screens', () => {
  const { agent } = useAgent()
  const { connections, credentials, oob, proofs } = agent!.modules.didcomm
  const connectionList = { records: Object.keys(goalCodes).map(connectionFor) }
  const wallet = { records: paintWallet() }

  let context: MainContainer
  let offers: ReturnType<typeof liveRecords<DidCommCredentialExchangeRecord>>
  let requests: ReturnType<typeof liveRecords<DidCommProofExchangeRecord>>

  const settle = (ms = 0) =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(ms)
    })
  // Long enough for a screen to finish moving, and for the lookups behind it.
  const moved = () => settle(1_000)

  const open = async (invitation: Invitation) => {
    await act(async () => navigation.navigate('Invitation', invitation))
    await moved()
  }

  const mount = async (invitation: Invitation) => {
    const tree = render(<Wallet context={context} />)
    await open(invitation)
    return tree
  }

  const press = async (tree: RenderAPI, testID: string) => {
    fireEvent.press(tree.getByTestId(testID))
    await moved()
  }

  const has = (tree: RenderAPI, testID: string) => tree.queryByTestId(testID, { includeHiddenElements: true }) !== null
  const cards = (tree: RenderAPI) => tree.UNSAFE_queryAllByType(CredentialCardGen)
  const route = () => navigation.getCurrentRoute()?.name
  const drawnCards = (tree: RenderAPI) =>
    Object.fromEntries(
      cards(tree).map((card) => [
        (card.props.credential as DidCommCredentialExchangeRecord).credentials[0].credentialRecordId,
        within(card)
          .getAllByText(/./)
          .map((text) => text.props.children),
      ])
    )
  const reportedOutcomes = () =>
    Object.entries(appProofOutcomes).flatMap(([outcome, spy]) => spy.mock.calls.map((args) => [outcome, ...args]))
  const proofResult = { proofId: 'proof-one', connectionId: 'proof-invitation-connection', contactName: 'Library Desk' }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    navigation = createNavigationContainerRef<ParamListBase>()
    context = new MainContainer(container.createChildContainer()).init() as MainContainer
    offers = liveRecords<DidCommCredentialExchangeRecord>()
    requests = liveRecords<DidCommProofExchangeRecord>()
    offers.set(offerRecord('offer-one'), offerRecord('offer-two'))
    requests.set(proofRecord('proof-one'))
    notifications = [offerRecord('offer-one'), proofRecord('proof-one')]

    jest.mocked(useCredentialById).mockImplementation((id) => offers.useRecord(id))
    jest.mocked(useProofById).mockImplementation((id) => requests.useRecord(id))
    jest.mocked(useConnections).mockReturnValue(connectionList as never)
    jest.mocked(useConnectionById).mockImplementation((id) => connectionList.records.find((record) => record.id === id))
    jest.mocked(useCredentials).mockReturnValue(wallet as never)
    jest.mocked(connections.getAll).mockResolvedValue(connectionList.records)
    jest
      .mocked(connections.findById)
      .mockImplementation(async (id: string) => connectionFor(id.replace('-connection', '')))
    jest.mocked(oob.findById).mockImplementation(
      async (id: string) =>
        ({
          id,
          createdAt,
          getTags: () => ({}),
          outOfBandInvitation: { goalCode: goalCodes[id] },
        }) as unknown as DidCommOutOfBandRecord
    )
    jest.mocked(credentials.getFormatData).mockResolvedValue({ offerAttributes: [] } as never)
    jest.mocked(proofs.getFormatData).mockResolvedValue(paintFormatData() as never)
    jest.mocked(proofs.getCredentialsForRequest).mockImplementation(async () => credentialsAnswer() as never)
    appAcceptOffer.mockResolvedValue(undefined)
    appAcceptRequest.mockResolvedValue(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('the connection view’s Cancel goes where the wallet says', async () => {
    const tree = await mount({ oobRecordId: 'quiet-invitation' })
    expect(route()).toBe('Invitation')

    await press(tree, 'com.ariesbifold:id/Cancel')

    expect(route()).toBe('Home')
  })

  test('the wallet’s offer screen shows no card until it is prepared, then accepts with the wallet’s service', async () => {
    const formatData = deferred<object>()
    jest.mocked(credentials.getFormatData).mockReturnValue(formatData.promise as never)
    const tree = await mount({ oobRecordId: 'offer-invitation' })
    expect(route()).toBe('Invitation')
    expect(has(tree, 'app-offer offer-one')).toBe(true)
    expect(jest.mocked(credentials.getFormatData).mock.calls).toEqual([['offer-one']])
    expect(cards(tree)).toHaveLength(0)
    expect(tree.getByTestId('accept')).toBeDisabled()

    await act(async () => formatData.resolve({ offerAttributes: [] }))
    await moved()
    expect(cards(tree)).toHaveLength(1)
    expect(tree.getByTestId('accept')).toBeEnabled()
    await press(tree, 'accept')

    expect(appAcceptOffer.mock.calls).toEqual([['offer-one']])
    expect(credentials.acceptOffer).not.toHaveBeenCalled()
    expect(has(tree, 'offer-pending')).toBe(true)

    await act(async () => offers.set(offerRecord('offer-one', DidCommCredentialState.CredentialReceived)))
    await moved()
    await press(tree, 'offer-delivered')

    expect(route()).toBe('Wallet')
    expect(appReportsFailure).not.toHaveBeenCalled()
  })

  test('the wallet’s offer screen shows the attributes its own bundle lookup resolves', async () => {
    jest
      .mocked(credentials.getFormatData)
      .mockResolvedValue({ offerAttributes: [{ name: 'colour', value: 'green' }] } as never)

    const tree = await mount({ oobRecordId: 'offer-invitation' })

    const drawn = tree.getAllByTestId('field', { includeHiddenElements: true }).map((field) => field.props.children)
    expect(drawn).toEqual(['colour, Paint colour: Leaf green'])
  })

  test('the wallet’s accepted offer screen says when delivery is taking too long', async () => {
    const tree = await mount({ oobRecordId: 'offer-invitation' })
    await press(tree, 'accept')
    expect(has(tree, 'offer-slow')).toBe(false)

    await settle(10_000)

    expect(has(tree, 'offer-slow')).toBe(true)
  })

  test('the wallet’s offer screen declines the offer it was opened for', async () => {
    const tree = await mount({ oobRecordId: 'offer-invitation' })
    await press(tree, 'decline')

    await press(tree, 'confirm-decline')

    expect(jest.mocked(credentials.declineOffer).mock.calls).toEqual([[{ credentialExchangeRecordId: 'offer-one' }]])
    expect(jest.mocked(credentials.sendProblemReport).mock.calls).toEqual([
      [{ credentialExchangeRecordId: 'offer-one', description: 'CredentialOffer.Declined' }],
    ])
    expect(route()).toBe('Home')
  })

  test('another offer id starts a fresh offer screen', async () => {
    const tree = await mount({ credentialId: 'offer-one' })
    await press(tree, 'decline')
    expect(has(tree, 'confirm-decline')).toBe(true)

    await open({ credentialId: 'offer-two' })

    expect(has(tree, 'app-offer offer-two')).toBe(true)
    expect(has(tree, 'confirm-decline')).toBe(false)
    await press(tree, 'decline')
    await press(tree, 'confirm-decline')
    expect(jest.mocked(credentials.declineOffer).mock.calls).toEqual([[{ credentialExchangeRecordId: 'offer-two' }]])
  })

  test('a new invitation does not draw the offer of the one before', async () => {
    const tree = await mount({ oobRecordId: 'offer-invitation' })
    expect(has(tree, 'app-offer offer-one')).toBe(true)

    await open({ oobRecordId: 'chat-invitation' })
    expect(route()).toBe('Chat')
    await act(async () => navigation.goBack())
    await moved()

    expect(route()).toBe('Invitation')
    expect(has(tree, 'app-offer offer-one')).toBe(false)
  })

  test('the wallet’s proof request screen shares what the lookup found, with the wallet’s service', async () => {
    const tree = await mount({ oobRecordId: 'proof-invitation' })
    expect(route()).toBe('Invitation')
    expect(has(tree, 'app-proof proof-one')).toBe(true)
    const drawn = drawnCards(tree)

    await press(tree, 'share')

    const { attributes, predicates } = paintMatches()
    expect(appAcceptRequest.mock.calls).toEqual([
      [
        'proof-one',
        {
          indy: {
            attributes: { colour: attributes.colour[0] },
            predicates: { shelf: predicates.shelf[0] },
            selfAttestedAttributes: {},
          },
        },
      ],
    ])
    type Sent = Record<'attributes' | 'predicates', Record<string, ReturnType<typeof match>>>
    const sent = appAcceptRequest.mock.calls[0][1].indy as Sent
    const { colour } = sent.attributes
    const { shelf } = sent.predicates
    expect(Object.keys(drawn).sort()).toEqual([colour.credentialId, shelf.credentialId].sort())
    expect(drawn[colour.credentialId]).toEqual(
      expect.arrayContaining(['New Paint Card', 'colour', colour.credentialInfo!.attributes.colour])
    )
    // A predicate is drawn as its condition, never as the credential's value.
    expect(drawn[shelf.credentialId]).toEqual(expect.arrayContaining(['Library Card', 'shelf', '>= 3']))
    expect(proofs.acceptRequest).not.toHaveBeenCalled()
    expect(has(tree, 'proof-sending')).toBe(true)
    expect(reportedOutcomes()).toEqual([['shared', { ...proofResult, format: 'indy' }]])

    await act(async () => requests.set(proofRecord('proof-one', DidCommProofState.PresentationSent)))
    await moved()
    await press(tree, 'proof-sent')

    expect(route()).toBe('Wallet')
    expect(appReportsFailure).not.toHaveBeenCalled()
  })

  test('the wallet’s proof request screen warns of an attribute the wallet’s bundles flag', async () => {
    jest
      .spyOn(context.resolve(TOKENS.UTIL_OCA_RESOLVER), 'resolveAllBundles')
      .mockResolvedValue({ bundle: { flaggedAttributes: ['colour'] } } as never)

    const tree = await mount({ oobRecordId: 'proof-invitation' })

    expect(has(tree, 'sensitive')).toBe(true)
  })

  test('the wallet’s proof request screen declines the request it was opened for', async () => {
    const tree = await mount({ oobRecordId: 'proof-invitation' })
    await press(tree, 'decline')

    await press(tree, 'confirm-decline')

    expect(jest.mocked(proofs.declineRequest).mock.calls).toEqual([[{ proofExchangeRecordId: 'proof-one' }]])
    expect(jest.mocked(proofs.sendProblemReport).mock.calls).toEqual([
      [{ proofExchangeRecordId: 'proof-one', description: 'ProofRequest.Declined' }],
    ])
    expect(reportedOutcomes()).toEqual([['declined', proofResult]])
    expect(route()).toBe('Home')
  })

  test('the wallet’s proof request screen has no buttons and no cards while it loads', async () => {
    const matches = deferred<object>()
    jest.mocked(proofs.getCredentialsForRequest).mockReturnValue(matches.promise as never)
    const tree = await mount({ oobRecordId: 'proof-invitation' })
    expect(has(tree, 'app-proof proof-one')).toBe(true)
    expect(['share', 'decline', 'cancel'].filter((testID) => has(tree, testID))).toEqual([])
    expect(cards(tree)).toHaveLength(0)

    await act(async () => matches.resolve(credentialsAnswer()))
    await moved()

    expect(has(tree, 'share')).toBe(true)
    expect(has(tree, 'decline')).toBe(true)
  })

  test('the wallet’s proof request screen draws no controls without a record', async () => {
    const tree = await mount({ proofId: 'no-such-proof' })

    expect(has(tree, 'app-proof no-such-proof')).toBe(true)
    expect(['share', 'decline', 'cancel'].filter((testID) => has(tree, testID))).toEqual([])
    expect(appReportsFailure.mock.calls.map(([{ operation, error }]) => [operation, error.code])).toEqual([
      ['load', 1034],
    ])
  })

  test.each([
    ['offer', 'offer-invitation', 'accept', 'offer-pending'],
    ['proof request', 'proof-invitation', 'share', 'proof-sending'],
  ])('leaving the wallet’s %s screen before it has finished goes where the wallet says', async (_, id, send, leave) => {
    const tree = await mount({ oobRecordId: id })
    await press(tree, send)

    await press(tree, leave)

    expect(route()).toBe('Home')
  })

  test.each([
    ['offer', 'offer-invitation', 'accept', appAcceptOffer, ['accept', 1024]],
    ['proof request', 'proof-invitation', 'share', appAcceptRequest, ['share', 1027]],
  ])('a failure of the wallet’s own %s service is reported to the wallet', async (_, id, send, service, failure) => {
    service.mockRejectedValue(new Error('not sent'))
    const tree = await mount({ oobRecordId: id })

    await press(tree, send)

    expect(appReportsFailure.mock.calls.map(([{ operation, error }]) => [operation, error.code])).toEqual([failure])
    expect(route()).toBe('Invitation')
  })

  test('the wallet’s proof request screen cancels a request it cannot answer', async () => {
    const { predicates } = paintMatches()
    jest
      .mocked(proofs.getCredentialsForRequest)
      .mockImplementation(async () => credentialsAnswer({ attributes: { colour: [] }, predicates }) as never)
    const tree = await mount({ oobRecordId: 'proof-invitation' })
    expect(has(tree, 'share')).toBe(false)

    await press(tree, 'cancel')

    expect(jest.mocked(proofs.declineRequest).mock.calls).toEqual([[{ proofExchangeRecordId: 'proof-one' }]])
    expect(reportedOutcomes()).toEqual([['cancelled', proofResult]])
    expect(route()).toBe('Home')
  })

  test('the wallet’s proof request screen is left when the request ends elsewhere', async () => {
    const tree = await mount({ oobRecordId: 'proof-invitation' })
    expect(has(tree, 'app-proof proof-one')).toBe(true)

    await act(async () => requests.set(proofRecord('proof-one', DidCommProofState.Abandoned)))
    await moved()

    expect(reportedOutcomes()).toEqual([['endedElsewhere', { ...proofResult, state: 'abandoned' }]])
    expect(route()).toBe('Home')
  })
})
