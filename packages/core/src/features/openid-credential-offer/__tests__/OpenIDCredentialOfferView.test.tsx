import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { View } from 'react-native'

import {
  testW3cCredentialRecord,
  testW3cCredentialRecord2,
} from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import CommonRemoveModal from '../../../components/modals/CommonRemoveModal'
import { TOKENS, useServices } from '../../../container-api'
import { getCredentialForDisplay } from '../../../modules/openid/display'
import { MockLogger } from '../../../testing/MockLogger'
import { testIdWithKey } from '../../../utils/testable'
import OpenIDCredentialOfferView, { OpenIDCredentialOfferViewProps } from '../OpenIDCredentialOfferView'
import { OpenIDCredentialOfferViewModel, useOpenIDCredentialOfferViewModel } from '../useOpenIDCredentialOfferViewModel'

jest.mock('../useOpenIDCredentialOfferViewModel', () => ({ useOpenIDCredentialOfferViewModel: jest.fn() }))

// The preset's mock drops a hidden modal's children, which iOS keeps until it is dismissed.
jest.unmock('react-native/Libraries/Modal/Modal')

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const mockRecord = jest.fn()
jest.mock('../../../components/record/Record', () => ({
  __esModule: true,
  default: (props: unknown) => mockRecord(props),
}))
const mockCard = jest.fn()
jest.mock('../../../modules/openid/components/OpenIDCredentialCard', () => ({
  __esModule: true,
  default: (props: unknown) => mockCard(props),
}))
const mockAddedView = jest.fn()
jest.mock('../../credential-offer-accept/CredentialAddedView', () => ({
  __esModule: true,
  default: (props: unknown) => mockAddedView(props),
}))

const credential = testW3cCredentialRecord
const credentialDisplay = getCredentialForDisplay(credential)
const fields = [{ name: 'email', value: 'test@email.com' }]

const animations = {
  CredentialPending: () => <View testID="pending-animation" />,
  CredentialAdded: () => <View testID="added-animation" />,
}

const viewModelArgs = {
  credential,
  services: {} as OpenIDCredentialOfferViewProps['services'],
  onAccepted: jest.fn(),
  onDeclined: jest.fn(),
  onFailed: jest.fn(),
}

const onDone = jest.fn()

const view = (props: Partial<OpenIDCredentialOfferViewProps> = {}) => (
  <OpenIDCredentialOfferView {...viewModelArgs} animations={animations} onDone={onDone} {...props} />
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

const button = (tree: RenderAPI, key: string) => tree.getByTestId(testIdWithKey(key))

describe('OpenIDCredentialOfferView', () => {
  const given = (state: Partial<OpenIDCredentialOfferViewModel> = {}) =>
    jest.mocked(useOpenIDCredentialOfferViewModel).mockReturnValue({
      credentialDisplay,
      fields,
      issuerName: 'The Issuer',
      headerIssuerName: 'The Issuer',
      isAcceptEnabled: true,
      isDeclineEnabled: true,
      isAcceptViewVisible: false,
      isDeclineConfirmationVisible: false,
      ...handlers,
      ...state,
    })

  beforeEach(() => {
    jest.clearAllMocks()
    mockRecord.mockImplementation(({ header, footer }) => (
      <>
        {header()}
        {footer()}
      </>
    ))
    mockCard.mockReturnValue(<View testID="card" />)
    mockAddedView.mockImplementation(({ visible, onDone }) =>
      visible ? <View testID="added-view" onTouchEnd={onDone} /> : null
    )
    given()
  })

  test('draws the offer with hidden values and the card', () => {
    const tree = render(view())

    expect(tree.getByTestId(testIdWithKey('HeaderText'))).toHaveTextContent(
      'The Issuer CredentialOffer.IsOfferingYouACredential'
    )
    expect(mockRecord.mock.calls[0][0]).toMatchObject({ fields, hideFieldValues: true })
    expect(mockCard).toHaveBeenCalledWith({ credentialDisplay, credentialRecord: credential })
    expect(useOpenIDCredentialOfferViewModel).toHaveBeenLastCalledWith(viewModelArgs)
  })

  test('draws no card without a display', () => {
    given({ credentialDisplay: undefined })
    const tree = render(view())

    expect(tree.queryByTestId('card')).toBeNull()
    expect(mockCard).not.toHaveBeenCalled()
  })

  test('Accept and Decline call their handlers', async () => {
    const tree = render(view())

    await press(tree, 'AcceptCredentialOffer')
    expect(handlers.handleAccept).toHaveBeenCalledTimes(1)
    expect(handlers.handleToggleDeclineConfirmation).not.toHaveBeenCalled()

    await press(tree, 'DeclineCredentialOffer')
    expect(handlers.handleToggleDeclineConfirmation).toHaveBeenCalledTimes(1)
    expect(handlers.handleAccept).toHaveBeenCalledTimes(1)
  })

  test.each([
    { isAcceptEnabled: false, isDeclineEnabled: true },
    { isAcceptEnabled: true, isDeclineEnabled: false },
  ])('turns the buttons on and off: %o', async ({ isAcceptEnabled, isDeclineEnabled }) => {
    given({ isAcceptEnabled, isDeclineEnabled })
    const tree = render(view())

    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'DeclineCredentialOffer')

    expect(button(tree, 'AcceptCredentialOffer')).toHaveProp('accessibilityState', { disabled: !isAcceptEnabled })
    expect(button(tree, 'DeclineCredentialOffer')).toHaveProp('accessibilityState', { disabled: !isDeclineEnabled })
    expect(handlers.handleAccept).toHaveBeenCalledTimes(isAcceptEnabled ? 1 : 0)
    expect(handlers.handleToggleDeclineConfirmation).toHaveBeenCalledTimes(isDeclineEnabled ? 1 : 0)
  })

  test('shows the accept view only when told to, and its Done calls onDone', () => {
    const tree = render(view())
    expect(tree.queryByTestId('added-view')).toBeNull()

    given({ isAcceptViewVisible: true })
    tree.rerender(view())

    expect(mockAddedView).toHaveBeenLastCalledWith({ visible: true, animations, onDone })
    fireEvent(tree.getByTestId('added-view'), 'touchEnd')
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  test('gives the confirmation its handlers only while it is visible', async () => {
    given({ isDeclineConfirmationVisible: true })
    const tree = render(view())

    await press(tree, 'ConfirmDeclineButton')
    expect(handlers.handleConfirmDecline).toHaveBeenCalledTimes(1)
    await press(tree, 'CancelDeclineButton')
    expect(handlers.handleToggleDeclineConfirmation).toHaveBeenCalledTimes(1)

    given({ isDeclineConfirmationVisible: false })
    tree.rerender(view())
    await press(tree, 'ConfirmDeclineButton')
    await press(tree, 'CancelDeclineButton')

    expect(handlers.handleConfirmDecline).toHaveBeenCalledTimes(1)
    expect(handlers.handleToggleDeclineConfirmation).toHaveBeenCalledTimes(1)
  })

  test('another credential starts with its values hidden', async () => {
    const ActualRecord = jest.requireActual('../../../components/record/Record').default
    mockRecord.mockImplementation((props) => <ActualRecord {...props} />)
    jest.mocked(useServices).mockReturnValue([{ getBrandingOverlayType: () => 'aries/overlays/branding/1.0' }] as never)
    const tree = render(view())

    await press(tree, 'ShowHide')
    expect(tree.getByText('test@email.com')).toBeTruthy()

    tree.rerender(view({ credential: testW3cCredentialRecord2 }))

    expect(tree.queryByText('test@email.com')).toBeNull()
  })
})

// With the real ViewModel and `Record`, as what these rules protect crosses all three.
describe('OpenIDCredentialOfferView with another dialog open', () => {
  const ActualRecord = jest.requireActual('../../../components/record/Record').default
  const actual = jest.requireActual('../useOpenIDCredentialOfferViewModel')
  const logger = new MockLogger()
  const resolver = { getBrandingOverlayType: () => 'aries/overlays/branding/1.0' }
  const portrait = { name: 'portrait', value: 'data:image/png;base64,iVBORw0KGgo=' }

  let finishSaving = () => {}
  const services = {
    saveCredential: jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSaving = resolve
        })
    ),
    declineCredential: jest.fn(async () => undefined),
    resolveBundle: jest.fn(async () => ({ presentationFields: [portrait] })),
  } as unknown as OpenIDCredentialOfferViewProps['services']

  const openOffer = async () => {
    const tree = render(view({ services }))
    await act(async () => {})
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useOpenIDCredentialOfferViewModel).mockImplementation(actual.useOpenIDCredentialOfferViewModel)
    jest
      .mocked(useServices)
      .mockImplementation(([token]) => (token === TOKENS.UTIL_LOGGER ? [logger] : [resolver]) as never)
    mockRecord.mockImplementation((props) => <ActualRecord {...props} />)
    mockCard.mockReturnValue(null)
    mockAddedView.mockImplementation(({ visible }) => (visible ? <View testID="added-view" /> : null))
  })

  test('an image enlarged while the save runs is gone when the result shows', async () => {
    const tree = await openOffer()
    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'ShowHide')
    await press(tree, 'zoom')
    expect(tree.queryByTestId(testIdWithKey('Dismiss'))).not.toBeNull()
    expect(tree.queryByTestId('added-view')).toBeNull()

    await act(async () => finishSaving())

    expect(tree.getByTestId('added-view')).toBeTruthy()
    expect(tree.queryByTestId(testIdWithKey('Dismiss'))).toBeNull()
  })

  test('Accept does nothing while the decline confirmation is open, until Decline is pressed again', async () => {
    const tree = await openOffer()
    const isConfirmationOpen = () => tree.UNSAFE_getByType(CommonRemoveModal).props.visible

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'AcceptCredentialOffer')

    expect(services.saveCredential).not.toHaveBeenCalled()
    expect(isConfirmationOpen()).toBe(true)
    expect(button(tree, 'AcceptCredentialOffer')).toBeEnabled()
    expect(button(tree, 'DeclineCredentialOffer')).toBeEnabled()

    await press(tree, 'DeclineCredentialOffer')
    expect(isConfirmationOpen()).toBe(false)
    await press(tree, 'AcceptCredentialOffer')

    expect(services.saveCredential).toHaveBeenCalledTimes(1)
    expect(services.saveCredential).toHaveBeenCalledWith(credential)
  })
})
