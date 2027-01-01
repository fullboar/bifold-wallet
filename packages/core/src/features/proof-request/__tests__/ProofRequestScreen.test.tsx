import { act, fireEvent, render, RenderAPI, within } from '@testing-library/react-native'
import React from 'react'
import { FlatList, Pressable, Text, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { InfoBoxType } from '../../../components/misc/InfoBox'
import InfoTextBox from '../../../components/texts/InfoTextBox'
import LoadingPlaceholder, { LoadingPlaceholderWorkflowType } from '../../../components/views/LoadingPlaceholder'
import { CredentialErrors } from '../../../types/credentials'
import { testIdWithKey } from '../../../utils/testable'
import { requestData } from '../__fixtures__/proofRequest'
import ProofRequestScreen, { ProofRequestScreenProps } from '../ProofRequestScreen'
import { ProofRequestCard, ProofRequestViewModel, useProofRequestViewModel } from '../useProofRequestViewModel'

jest.mock('../useProofRequestViewModel', () => ({ useProofRequestViewModel: jest.fn() }))

// The preset's mock drops a hidden modal's children, which iOS keeps until it is dismissed.
jest.unmock('react-native/Libraries/Modal/Modal')
// Loaded now, as `resetAllMocks` empties the mock its host component is made from.
require('react-native/Libraries/Modal/Modal')

const mockCard = jest.fn()
jest.mock('../../../components/misc/CredentialCardGen', () => ({
  __esModule: true,
  default: (props: unknown) => mockCard(props),
}))
const mockConnectionImage = jest.fn()
jest.mock('../../../components/misc/ConnectionImage', () => ({
  __esModule: true,
  default: (props: unknown) => mockConnectionImage(props),
}))
const mockSendingView = jest.fn()
jest.mock('../../proof-request-accept/ProofRequestAcceptView', () => ({
  __esModule: true,
  default: (props: unknown) => mockSendingView(props),
}))
const mockInfoBox = jest.fn()
jest.mock('../../../components/misc/InfoBox', () => ({
  __esModule: true,
  InfoBoxType: { Info: 0, Success: 1, Warn: 2, Error: 3 },
  default: (props: unknown) => mockInfoBox(props),
}))

const [paintNew, paintOld, library] = requestData().groupedProof

const handlers = {
  handleShare: jest.fn(),
  handleConfirmDecline: jest.fn(),
  handleCancel: jest.fn(),
  handleRetryAfterStateError: jest.fn(),
  handleToggleDeclineConfirmation: jest.fn(),
  handleShowShareBlockedDetails: jest.fn(),
  handleHideShareBlockedDetails: jest.fn(),
  handleViewJson: jest.fn(),
}

const animations = {
  SendingProof: () => <View testID="sending-animation" />,
  SentProof: () => <View testID="sent-animation" />,
}

const ConnectionAlert = ({ connectionLabel }: { connectionLabel?: string }) => (
  <Text testID="alert">{connectionLabel}</Text>
)

const viewModelArgs = {
  proofId: 'proof-id',
  services: {} as ProofRequestScreenProps['services'],
  contactNames: {},
  workflowInProgress: false,
  checkNetwork: jest.fn(),
  onShared: jest.fn(),
  onDeclined: jest.fn(),
  onCancelled: jest.fn(),
  onEndedElsewhere: jest.fn(),
  onFailed: jest.fn(),
  onChooseCredential: jest.fn(),
  onViewJson: jest.fn(),
}

const onDone = jest.fn()
const onLeft = jest.fn()

const screen = (overrides: Partial<ProofRequestScreenProps> = {}) => (
  <ProofRequestScreen
    {...viewModelArgs}
    animations={animations}
    ConnectionAlert={ConnectionAlert}
    onDone={onDone}
    onLeft={onLeft}
    {...overrides}
  />
)

const press = (tree: RenderAPI, key: string) =>
  act(async () => {
    fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  })

const has = (tree: RenderAPI, key: string) => tree.queryByTestId(testIdWithKey(key)) !== null

const footerButtons = (tree: RenderAPI) => ['Share', 'Decline', 'Cancel', 'JSONDetails'].filter((key) => has(tree, key))

const card = (item: ProofRequestCard['item'], overrides: Partial<ProofRequestCard> = {}): ProofRequestCard => ({
  item,
  displayItems: [],
  errors: [],
  ...overrides,
})

const calledHandlers = () =>
  Object.entries(handlers)
    .filter(([, handler]) => handler.mock.calls.length > 0)
    .map(([name, handler]) => `${name} x${handler.mock.calls.length}`)

describe('ProofRequestScreen', () => {
  const given = (state: Partial<ProofRequestViewModel> = {}) =>
    jest.mocked(useProofRequestViewModel).mockReturnValue({
      hasRecord: true,
      connectionId: 'the-connection',
      isLoading: false,
      isLoadingViewVisible: false,
      headerContactName: 'Header Name',
      contactName: 'Faber College',
      credentialCount: 2,
      missingCards: [],
      heldCards: [],
      hasMatches: true,
      isShareBlocked: false,
      shareBlockedMessage: 'a claim is missing',
      isShareBlockedDetailsVisible: false,
      hasSensitiveAttributes: false,
      showsConnectionAlert: false,
      isSendingViewVisible: false,
      isDeclineConfirmationVisible: false,
      isCancelledViewVisible: false,
      isStateErrorVisible: false,
      stateErrorMessage: 'the request is done',
      ...handlers,
      ...state,
    })

  beforeEach(() => {
    jest.resetAllMocks()
    mockCard.mockImplementation(({ credName }) => <View testID={`card-${credName}`} />)
    mockConnectionImage.mockReturnValue(null)
    mockSendingView.mockImplementation(({ onDone, onLeft }) => (
      <View>
        <Pressable testID="sending-view-done" onPress={onDone} />
        <Pressable testID="sending-view-left" onPress={onLeft} />
      </View>
    ))
    mockInfoBox.mockImplementation(({ message, onCallToActionLabel, onCallToActionPressed, onClosePressed }) => (
      <View testID="info-box">
        <Text>{message}</Text>
        <Button
          title={onCallToActionLabel}
          accessibilityLabel={onCallToActionLabel}
          testID="info-box-action"
          buttonType={ButtonType.Primary}
          onPress={onCallToActionPressed}
        />
        {onClosePressed && <Pressable testID="info-box-close" onPress={onClosePressed} />}
      </View>
    ))
    given()
  })

  test('gives the ViewModel its arguments and nothing else', () => {
    render(screen())

    expect(jest.mocked(useProofRequestViewModel).mock.lastCall).toStrictEqual([viewModelArgs])
  })

  test.each([
    { credentialCount: 1, noun: 'ProofRequest.Credential' },
    { credentialCount: 2, noun: 'ProofRequest.Credentials' },
  ])('shows who is asking, with their image, and for $credentialCount', ({ credentialCount, noun }) => {
    given({ credentialCount })

    const tree = render(screen())

    expect(tree.getByTestId(testIdWithKey('HeaderText'))).toHaveTextContent(
      `Header Name ProofRequest.IsRequestingYouToShare ${credentialCount} ${noun}`
    )
    expect(mockConnectionImage.mock.lastCall![0]).toEqual({ connectionId: 'the-connection' })
  })

  test('gives each card what the ViewModel says, the missing ones first', () => {
    const handleChooseCredential = jest.fn()
    const displayItems = [{ name: 'colour' }] as unknown as ProofRequestCard['displayItems']
    given({
      missingCards: [card(library, { errors: [CredentialErrors.NotInWallet] })],
      heldCards: [card(paintNew, { displayItems, handleChooseCredential }), card(paintOld)],
    })

    const tree = render(screen())

    const drawn = mockCard.mock.calls.map(([props]) => props)
    expect(drawn.map(({ credName }) => credName)).toEqual(['library', 'paint-new', 'paint-old'])
    expect(drawn[0]).toEqual({
      credential: library.credExchangeRecord,
      credDefId: 'library-definition',
      schemaId: 'library-schema',
      displayItems: [],
      credName: 'library',
      hasAltCredentials: false,
      handleAltCredChange: undefined,
      proof: true,
      credentialErrors: [CredentialErrors.NotInWallet],
    })
    expect(drawn[1]).toMatchObject({ hasAltCredentials: true, handleAltCredChange: handleChooseCredential })
    expect(drawn[1].displayItems).toBe(displayItems)
    const lists = tree.UNSAFE_getAllByType(FlatList).map((list) => list.props.data)
    expect(lists).toEqual([[library], [paintNew, paintOld]])
  })

  test.each([
    { name: 'both lists', missing: [card(library)], held: [card(paintNew)], headings: 2 },
    { name: 'only missing cards', missing: [card(library)], held: [], headings: 0 },
    { name: 'only held cards', missing: [], held: [card(paintNew)], headings: 0 },
  ])(
    'with $name, draws $headings list headings, and a divider only between two lists',
    ({ missing, held, headings }) => {
      given({ missingCards: missing, heldCards: held })

      const tree = render(screen())

      expect(tree.queryAllByTestId(testIdWithKey('ProofRequestHeaderText'))).toHaveLength(headings)
      const dividers = tree.UNSAFE_getAllByType(FlatList).map((list) => list.props.ListFooterComponent !== undefined)
      expect(dividers).toEqual([headings > 0, false])
      if (headings) {
        expect(tree.getByText('ProofRequest.MissingCredentials')).toBeTruthy()
        expect(tree.getByText('ProofRequest.FromYourWallet')).toBeTruthy()
      }
    }
  )

  test('the loading view replaces the header, the cards and their headings', () => {
    given({ isLoadingViewVisible: true, missingCards: [card(library)], heldCards: [card(paintNew)] })

    const tree = render(screen())

    expect(has(tree, 'ProofRequestLoading')).toBe(true)
    expect(has(tree, 'HeaderText')).toBe(false)
    expect(has(tree, 'ProofRequestHeaderText')).toBe(false)
    expect(mockCard).not.toHaveBeenCalled()
  })

  test.each([false, true])('the loading view says a workflow is running: %s', (workflowInProgress) => {
    given({ isLoadingViewVisible: true })

    const tree = render(screen({ workflowInProgress }))

    expect(has(tree, 'JustAMoment')).toBe(workflowInProgress)
    expect(tree.UNSAFE_getByType(LoadingPlaceholder).props).toMatchObject({
      workflowType: LoadingPlaceholderWorkflowType.ProofRequested,
      timeoutDurationInMs: 10000,
      loadingProgressPercent: 30,
    })
  })

  test.each([false, true])('the buttons stay hidden while it is loading, with Share blocked: %s', (isShareBlocked) => {
    const cancel = testIdWithKey('Cancel')

    for (const isLoading of [false, true]) {
      given({ isLoadingViewVisible: true, isLoading, isShareBlocked })
      const tree = render(screen())

      // Both Cancels have this testID, so count them and check which view holds it.
      expect(tree.queryAllByTestId(cancel)).toHaveLength(1)
      expect(within(tree.getByTestId(testIdWithKey('ProofRequestLoading'))).queryAllByTestId(cancel)).toHaveLength(1)
      expect(['Share', 'Decline', 'JSONDetails'].filter((key) => has(tree, key))).toEqual([])

      given({ isShareBlocked })
      tree.rerender(screen())

      expect(has(tree, 'ProofRequestLoading')).toBe(false)
      expect(footerButtons(tree)).toEqual(isShareBlocked ? ['Cancel'] : ['Share', 'Decline', 'JSONDetails'])
    }
  })

  test.each([
    { state: {}, buttons: ['Share', 'Decline', 'JSONDetails'] },
    { state: { handleViewJson: undefined }, buttons: ['Share', 'Decline'] },
    { state: { isShareBlocked: true }, buttons: ['Cancel'] },
    // The loading view has a Cancel of its own.
    { state: { isLoading: true, isLoadingViewVisible: true, isShareBlocked: true }, buttons: ['Cancel'] },
  ])('with $state offers $buttons', ({ state, buttons }) => {
    given(state)

    expect(footerButtons(render(screen()))).toEqual(buttons)
  })

  test.each([
    { hasMatches: true, buttonType: ButtonType.Secondary },
    { hasMatches: false, buttonType: ButtonType.Primary },
  ])('with matches $hasMatches, draws Decline as $buttonType', ({ hasMatches, buttonType }) => {
    given({ hasMatches })

    const tree = render(screen())

    const decline = tree.UNSAFE_getAllByType(Button).find((button) => button.props.testID === testIdWithKey('Decline'))!
    expect(decline.props.buttonType).toBe(buttonType)
  })

  test.each([
    { hasSensitiveAttributes: false, showsConnectionAlert: false },
    { hasSensitiveAttributes: true, showsConnectionAlert: false },
    { hasSensitiveAttributes: false, showsConnectionAlert: true },
    { hasSensitiveAttributes: true, showsConnectionAlert: true },
  ])(
    'warns about sensitive information: $hasSensitiveAttributes, shows the connection alert: $showsConnectionAlert',
    ({ hasSensitiveAttributes, showsConnectionAlert }) => {
      given({ hasSensitiveAttributes, showsConnectionAlert })

      const tree = render(screen())

      expect(tree.queryByText('ProofRequest.SensitiveInformation') !== null).toBe(hasSensitiveAttributes)
      expect(tree.UNSAFE_queryAllByType(InfoTextBox).map((box) => box.props.type)).toEqual(
        hasSensitiveAttributes ? [InfoBoxType.Warn] : []
      )
      expect(tree.queryAllByTestId('alert').map((alert) => alert.props.children)).toEqual(
        showsConnectionAlert ? ['Faber College'] : []
      )
    }
  )

  test.each([
    { key: 'Share', state: {}, handler: 'handleShare' },
    { key: 'Decline', state: {}, handler: 'handleToggleDeclineConfirmation' },
    { key: 'JSONDetails', state: {}, handler: 'handleViewJson' },
    { key: 'Cancel', state: { isShareBlocked: true }, handler: 'handleCancel' },
    { key: 'Cancel', state: { isLoading: true, isLoadingViewVisible: true }, handler: 'handleConfirmDecline' },
    { key: 'ConfirmDeclineButton', state: { isDeclineConfirmationVisible: true }, handler: 'handleConfirmDecline' },
    {
      key: 'CancelDeclineButton',
      state: { isDeclineConfirmationVisible: true },
      handler: 'handleToggleDeclineConfirmation',
    },
  ])('$key calls $handler and nothing else', async ({ key, state, handler }) => {
    given(state)
    const tree = render(screen())

    await press(tree, key)

    expect(calledHandlers()).toEqual([`${handler} x1`])
  })

  test('the confirmation still on screen after it has closed calls nothing', async () => {
    given({ isDeclineConfirmationVisible: true })
    const tree = render(screen())
    given({ isDeclineConfirmationVisible: false })
    tree.rerender(screen())

    await press(tree, 'CancelDeclineButton')
    await press(tree, 'Close')

    expect(calledHandlers()).toEqual([])
  })

  test.each([false, true])('says the user cannot respond only when Share is blocked: %s', (isShareBlocked) => {
    given({ isShareBlocked })

    const tree = render(screen())

    expect(tree.queryByText(/ProofRequest.YouCantRespond/) !== null).toBe(isShareBlocked)
  })

  test.each([
    { state: {}, controls: [] as string[] },
    { state: { isDeclineConfirmationVisible: true }, controls: ['ConfirmDeclineButton'] },
    { state: { isCancelledViewVisible: true }, controls: ['Done'] },
  ])('with $state opens the modal with $controls', ({ state, controls }) => {
    given(state)

    const tree = render(screen())

    expect(['ConfirmDeclineButton', 'Done'].filter((key) => has(tree, key))).toEqual(controls)
    expect(tree.queryByText('ProofRequest.DeclineTitle') !== null).toBe(controls.includes('ConfirmDeclineButton'))
  })

  test('"Show details" opens the reasons, which either control closes', async () => {
    given({ isShareBlocked: true })
    const closed = render(screen())
    expect(closed.queryByTestId('info-box')).toBeNull()
    await act(async () => {
      fireEvent.press(closed.getByText('Global.ShowDetails'))
    })
    expect(calledHandlers()).toEqual(['handleShowShareBlockedDetails x1'])
    handlers.handleShowShareBlockedDetails.mockClear()
    given({ isShareBlocked: true, isShareBlockedDetailsVisible: true })

    const tree = render(screen())

    expect(within(tree.getByTestId('info-box')).getByText('a claim is missing')).toBeTruthy()
    expect(mockInfoBox.mock.lastCall![0]).toEqual({
      title: 'Error.Title1027',
      description: 'ProofRequest.ProofRequestErrorMessage',
      message: 'a claim is missing',
      notificationType: InfoBoxType.Error,
      onCallToActionLabel: 'Global.GotIt',
      onCallToActionPressed: handlers.handleHideShareBlockedDetails,
      onClosePressed: handlers.handleHideShareBlockedDetails,
      showVersionFooter: true,
      renderShowDetails: true,
    })
    await act(async () => {
      fireEvent.press(tree.getByTestId('info-box-action'))
    })
    await act(async () => {
      fireEvent.press(tree.getByTestId('info-box-close'))
    })
    expect(calledHandlers()).toEqual(['handleHideShareBlockedDetails x2'])
  })

  test('the state error says what is wrong, and its button retries', async () => {
    given({ isStateErrorVisible: true })
    const tree = render(screen())
    expect(within(tree.getByTestId('info-box')).getByText('the request is done')).toBeTruthy()
    expect(mockInfoBox.mock.lastCall![0]).toEqual({
      title: 'Error.Title1027',
      description: 'ProofRequest.ProofRequestErrorMessage',
      message: 'the request is done',
      notificationType: InfoBoxType.Error,
      onCallToActionLabel: 'Global.TryAgain',
      onCallToActionPressed: handlers.handleRetryAfterStateError,
      showVersionFooter: true,
    })

    await act(async () => {
      fireEvent.press(tree.getByTestId('info-box-action'))
    })

    expect(calledHandlers()).toEqual(['handleRetryAfterStateError x1'])
  })

  test.each([
    { control: testIdWithKey('Share'), state: {}, handler: 'handleShare' as const },
    {
      control: testIdWithKey('ConfirmDeclineButton'),
      state: { isDeclineConfirmationVisible: true },
      handler: 'handleConfirmDecline' as const,
    },
    { control: testIdWithKey('Cancel'), state: { isShareBlocked: true }, handler: 'handleCancel' as const },
    {
      control: testIdWithKey('Cancel'),
      state: { isLoading: true, isLoadingViewVisible: true },
      handler: 'handleConfirmDecline' as const,
    },
    {
      control: 'info-box-action',
      state: { isStateErrorVisible: true },
      handler: 'handleRetryAfterStateError' as const,
    },
  ])('$control does nothing while $handler is still running', async ({ control, state, handler }) => {
    let finish!: () => void
    handlers[handler].mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    given(state)
    const tree = render(screen())
    const pressControl = () =>
      act(async () => {
        fireEvent.press(tree.getByTestId(control))
      })

    await pressControl()
    await pressControl()
    expect(handlers[handler]).toHaveBeenCalledTimes(1)

    await act(async () => finish())
    await pressControl()
    expect(handlers[handler]).toHaveBeenCalledTimes(2)
  })

  test.each([false, true])('gives the sending view what it needs, visible: %s', (isSendingViewVisible) => {
    given({ isSendingViewVisible })

    render(screen())

    expect(mockSendingView.mock.lastCall![0]).toStrictEqual({
      visible: isSendingViewVisible,
      proofId: 'proof-id',
      animations,
      onDone,
      onLeft,
    })
  })

  test('passes Done from both views and "Back to home" through, each under its own name', async () => {
    given({ isCancelledViewVisible: true })
    const tree = render(screen())
    const calls = () => [onDone.mock.calls.length, onLeft.mock.calls.length]

    fireEvent.press(tree.getByTestId('sending-view-done'))
    expect(calls()).toEqual([1, 0])

    fireEvent.press(tree.getByTestId('sending-view-left'))
    expect(calls()).toEqual([1, 1])

    await press(tree, 'Done')
    expect(calls()).toEqual([2, 1])
  })

  describe('without a record', () => {
    const everything = {
      hasRecord: false,
      missingCards: [card(library)],
      heldCards: [card(paintNew)],
      hasSensitiveAttributes: true,
      showsConnectionAlert: true,
      isShareBlocked: true,
    }

    const expectNoneOfTheRequest = (tree: RenderAPI) => {
      expect(has(tree, 'HeaderText')).toBe(false)
      expect(has(tree, 'ProofRequestHeaderText')).toBe(false)
      expect(mockCard).not.toHaveBeenCalled()
      expect(mockConnectionImage).not.toHaveBeenCalled()
      expect(footerButtons(tree)).toEqual([])
      expect(tree.queryByText('ProofRequest.SensitiveInformation')).toBeNull()
      expect(tree.queryByText(/ProofRequest.YouCantRespond/)).toBeNull()
      expect(tree.queryAllByTestId('alert')).toHaveLength(0)
    }

    test('draws none of the request once the list has loaded', () => {
      given(everything)

      const tree = render(screen())

      expect(has(tree, 'ProofRequestLoading')).toBe(false)
      expectNoneOfTheRequest(tree)
    })

    test('draws the loading view without its Cancel while the list loads', () => {
      given({ ...everything, isLoading: true, isLoadingViewVisible: true })

      const tree = render(screen())

      expect(has(tree, 'ProofRequestLoading')).toBe(true)
      expectNoneOfTheRequest(tree)
    })

    test('still draws the sending view and the cancelled view, and passes their ways out through', async () => {
      given({ ...everything, isSendingViewVisible: true, isCancelledViewVisible: true })
      const tree = render(screen())

      expect(mockSendingView.mock.lastCall![0]).toMatchObject({ visible: true, proofId: 'proof-id' })
      fireEvent.press(tree.getByTestId('sending-view-left'))
      await press(tree, 'Done')

      expect([onDone.mock.calls.length, onLeft.mock.calls.length]).toEqual([1, 1])
      expectNoneOfTheRequest(tree)
    })
  })
})
