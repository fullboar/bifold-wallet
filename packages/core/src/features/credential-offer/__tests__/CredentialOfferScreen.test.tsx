import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { Pressable, View } from 'react-native'

import { testIdWithKey } from '../../../utils/testable'
import CredentialOfferScreen, { CredentialOfferScreenProps } from '../CredentialOfferScreen'
import { CredentialOfferViewModel, useCredentialOfferViewModel } from '../useCredentialOfferViewModel'

jest.mock('../useCredentialOfferViewModel', () => ({ useCredentialOfferViewModel: jest.fn() }))

// The preset's mock drops a hidden modal's children, which iOS keeps until it is dismissed.
jest.unmock('react-native/Libraries/Modal/Modal')

const mockRecord = jest.fn()
jest.mock('../../../components/record/Record', () => ({
  __esModule: true,
  default: (props: unknown) => mockRecord(props),
}))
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
const mockAcceptView = jest.fn()
jest.mock('../../credential-offer-accept/CredentialOfferAcceptView', () => ({
  __esModule: true,
  default: (props: unknown) => mockAcceptView(props),
}))

const credential = new DidCommCredentialExchangeRecord({
  id: 'offer',
  state: DidCommCredentialState.OfferReceived,
  connectionId: 'the-connection',
  threadId: 'offer-thread',
  protocolVersion: 'v2',
  role: DidCommCredentialRole.Holder,
})

const animations = {
  RecordLoading: () => <View testID="loading-animation" />,
  CredentialPending: () => <View testID="pending-animation" />,
  CredentialAdded: () => <View testID="added-animation" />,
}

const ConnectionAlert = jest.fn(() => <View testID="alert" />)

const viewModelArgs = {
  credentialId: 'offer',
  services: { fillCredentialMetadata: jest.fn() } as unknown as CredentialOfferScreenProps['services'],
  checkNetwork: jest.fn(),
  onAccepted: jest.fn(),
  onDeclined: jest.fn(),
  onFailed: jest.fn(),
}

const onDone = jest.fn()
const onLeft = jest.fn()

const view = (
  <CredentialOfferScreen
    {...viewModelArgs}
    timeoutMs={3_000}
    animations={animations}
    ConnectionAlert={ConnectionAlert}
    onDone={onDone}
    onLeft={onLeft}
  />
)

const handlers = {
  handleAccept: jest.fn(),
  handleToggleDeclineConfirmation: jest.fn(),
  handleConfirmDecline: jest.fn(),
}

const press = (tree: RenderAPI, key: string) =>
  act(async () => {
    fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  })

describe('CredentialOfferScreen', () => {
  const given = (state: Partial<CredentialOfferViewModel> = {}) =>
    jest.mocked(useCredentialOfferViewModel).mockReturnValue({
      credential,
      isLoading: false,
      isPrepared: true,
      fields: [],
      contactName: 'Faber College',
      headerContactName: 'Header Name',
      showsConnectionAlert: false,
      isAcceptViewVisible: false,
      isDeclineConfirmationVisible: false,
      ...handlers,
      ...state,
    })

  beforeEach(() => {
    jest.clearAllMocks()
    mockRecord.mockImplementation(({ header, footer }) => (
      <View>
        {header()}
        {footer()}
      </View>
    ))
    mockCard.mockReturnValue(<View testID="card" />)
    mockConnectionImage.mockReturnValue(null)
    mockAcceptView.mockImplementation(({ onDone, onLeft }) => (
      <View>
        <Pressable testID="accept-view-done" onPress={onDone} />
        <Pressable testID="accept-view-left" onPress={onLeft} />
      </View>
    ))
    handlers.handleAccept.mockResolvedValue(undefined)
    handlers.handleConfirmDecline.mockResolvedValue(undefined)
    given()
  })

  test('gives the ViewModel its six arguments and nothing else', () => {
    render(view)

    expect(jest.mocked(useCredentialOfferViewModel).mock.lastCall).toStrictEqual([viewModelArgs])
  })

  test('shows who is offering, with their image, and the fields', () => {
    const fields = [{ name: 'given_name' }] as unknown as CredentialOfferViewModel['fields']
    given({ fields })

    const tree = render(view)

    expect(tree.getByTestId(testIdWithKey('HeaderText'))).toHaveTextContent(
      'Header Name CredentialOffer.IsOfferingYouACredential'
    )
    expect(mockConnectionImage.mock.lastCall![0]).toEqual({ connectionId: 'the-connection' })
    expect(mockRecord.mock.lastCall![0].fields).toBe(fields)
  })

  test.each([
    ['while loading', { isLoading: true, isPrepared: false }, false, true],
    ['without a record while loading', { credential: undefined, isLoading: true, isPrepared: false }, false, true],
    ['without a record once loaded', { credential: undefined }, false, false],
    ['once loaded with a record', {}, true, false],
  ])('%s, draws the card: %s', (_, state, card, loading) => {
    given(state)

    const tree = render(view)

    expect(tree.queryByTestId('card') !== null).toBe(card)
    expect(tree.queryByTestId('loading-animation') !== null).toBe(loading)
    if (card) {
      expect(mockCard.mock.lastCall![0].credential).toBe(credential)
    }
  })

  test.each([
    [true, false],
    [false, false],
    [false, true],
  ])(
    'without a record, loading: %s, draws none of the offer’s controls, and the accept view, visible: %s',
    (isLoading, isAcceptViewVisible) => {
      given({ credential: undefined, isLoading, isAcceptViewVisible, showsConnectionAlert: true })

      const tree = render(view)

      expect(mockRecord).not.toHaveBeenCalled()
      expect(mockConnectionImage).not.toHaveBeenCalled()
      const controls = ['HeaderText', 'AcceptCredentialOffer', 'DeclineCredentialOffer']
      controls.forEach((key) => expect(tree.queryByTestId(testIdWithKey(key))).toBeNull())
      expect(tree.queryByTestId('alert')).toBeNull()
      expect(mockAcceptView.mock.lastCall![0]).toMatchObject({ visible: isAcceptViewVisible, credentialId: 'offer' })
    }
  )

  test('shows the connection alert, with the contact name, only when asked', () => {
    expect(render(view).queryByTestId('alert')).toBeNull()
    given({ showsConnectionAlert: true })

    const tree = render(view)

    expect(tree.getByTestId('alert')).toBeTruthy()
    expect((ConnectionAlert.mock.lastCall as unknown[])[0]).toEqual({ connectionLabel: 'Faber College' })
  })

  test('labels the Accept and Decline buttons', () => {
    const tree = render(view)

    const labels = [
      ['AcceptCredentialOffer', 'Global.Accept'],
      ['DeclineCredentialOffer', 'Global.Decline'],
    ]
    labels.forEach(([key, label]) => {
      const button = tree.getByTestId(testIdWithKey(key))
      expect(button).toHaveTextContent(label)
      expect(button.props.accessibilityLabel).toBe(label)
    })
  })

  test('each button calls its own handler once', async () => {
    given({ isDeclineConfirmationVisible: true })
    const tree = render(view)
    const calls = () => Object.values(handlers).map((handler) => handler.mock.calls.length)

    await press(tree, 'AcceptCredentialOffer')
    expect(calls()).toEqual([1, 0, 0])

    await press(tree, 'DeclineCredentialOffer')
    expect(calls()).toEqual([1, 1, 0])

    await press(tree, 'ConfirmDeclineButton')
    expect(calls()).toEqual([1, 1, 1])

    await press(tree, 'CancelDeclineButton')
    expect(calls()).toEqual([1, 2, 1])
  })

  test.each([
    ['AcceptCredentialOffer', 'handleAccept'],
    ['ConfirmDeclineButton', 'handleConfirmDecline'],
  ] as const)('%s does nothing while %s is still running', async (key, handler) => {
    let finish!: () => void
    handlers[handler].mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    given({ isDeclineConfirmationVisible: true })
    const tree = render(view)

    await press(tree, key)
    await press(tree, key)
    expect(handlers[handler]).toHaveBeenCalledTimes(1)

    await act(async () => finish())
    await press(tree, key)
    expect(handlers[handler]).toHaveBeenCalledTimes(2)
  })

  test('shows the decline confirmation only while it is open', () => {
    expect(render(view).queryByTestId(testIdWithKey('ConfirmDeclineButton'))).toBeNull()
    given({ isDeclineConfirmationVisible: true })

    const tree = render(view)
    expect(tree.getByTestId(testIdWithKey('ConfirmDeclineButton'))).toBeTruthy()
    expect(tree.getByText('CredentialOffer.DeclineTitle')).toBeTruthy()
  })

  test('the confirmation still on screen after it has closed calls nothing', async () => {
    given({ isDeclineConfirmationVisible: true })
    const tree = render(view)
    given({ isDeclineConfirmationVisible: false })
    tree.rerender(React.cloneElement(view))

    await press(tree, 'CancelDeclineButton')
    await press(tree, 'Close')

    Object.values(handlers).forEach((handler) => expect(handler).not.toHaveBeenCalled())
  })

  test.each([false, true])('gives the accept view what it needs, visible: %s', (isAcceptViewVisible) => {
    given({ isAcceptViewVisible })

    render(view)

    expect(mockAcceptView.mock.lastCall![0]).toEqual({
      visible: isAcceptViewVisible,
      credentialId: 'offer',
      services: viewModelArgs.services,
      timeoutMs: 3_000,
      animations,
      onDone,
      onLeft,
    })
  })

  test('passes Done and "Back to home" through, each under its own name', () => {
    const tree = render(view)

    fireEvent.press(tree.getByTestId('accept-view-done'))
    expect([onDone.mock.calls.length, onLeft.mock.calls.length]).toEqual([1, 0])

    fireEvent.press(tree.getByTestId('accept-view-left'))
    expect([onDone.mock.calls.length, onLeft.mock.calls.length]).toEqual([1, 1])
  })
})
