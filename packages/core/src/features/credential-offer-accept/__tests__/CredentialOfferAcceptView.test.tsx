import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { AccessibilityInfo, View } from 'react-native'

import { testIdWithKey } from '../../../utils/testable'
import CredentialOfferAcceptView, { CredentialOfferAcceptViewProps } from '../CredentialOfferAcceptView'
import { CredentialOfferAcceptViewModel, useCredentialOfferAcceptViewModel } from '../useCredentialOfferAcceptViewModel'

jest.mock('../useCredentialOfferAcceptViewModel', () => ({ useCredentialOfferAcceptViewModel: jest.fn() }))

const animations = {
  CredentialPending: () => <View testID="pending-animation" />,
  CredentialAdded: () => <View testID="added-animation" />,
}

const viewModelArgs = {
  visible: true,
  credentialId: 'offer-being-accepted',
  confirmationOnly: false,
  services: { fillCredentialMetadata: jest.fn() },
  timeoutMs: 3_000,
  onDone: jest.fn(),
  onLeft: jest.fn(),
}

const view = (props: Partial<CredentialOfferAcceptViewProps> = {}) => (
  <CredentialOfferAcceptView {...viewModelArgs} animations={animations} {...props} />
)

describe('CredentialOfferAcceptView', () => {
  const handleClose = jest.fn()
  let announce: jest.SpyInstance

  const given = (state: Partial<CredentialOfferAcceptViewModel> = {}) =>
    jest
      .mocked(useCredentialOfferAcceptViewModel)
      .mockReturnValue({ isDelivered: false, isTakingTooLong: false, handleClose, ...state })

  beforeEach(() => {
    jest.clearAllMocks()
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
    given()
  })

  afterEach(() => {
    announce.mockRestore()
  })

  test('shows the pending message and animation, and Back to home closes', () => {
    const tree = render(view())

    expect(tree.getByTestId(testIdWithKey('CredentialOnTheWay'))).toHaveTextContent(
      'CredentialOffer.CredentialOnTheWay'
    )
    expect(tree.getByTestId('pending-animation')).toBeTruthy()
    expect(tree.queryByTestId('added-animation')).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('Done'))).toBeNull()

    fireEvent.press(tree.getByTestId(testIdWithKey('BackToHome')))

    expect(handleClose).toHaveBeenCalledTimes(1)
  })

  test('shows the added message and animation, and Done closes', () => {
    given({ isDelivered: true })
    const tree = render(view())

    expect(tree.getByTestId(testIdWithKey('CredentialAddedToYourWallet'))).toHaveTextContent(
      'CredentialOffer.CredentialAddedToYourWallet'
    )
    expect(tree.getByTestId('added-animation')).toBeTruthy()
    expect(tree.queryByTestId('pending-animation')).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('BackToHome'))).toBeNull()

    fireEvent.press(tree.getByTestId(testIdWithKey('Done')))

    expect(handleClose).toHaveBeenCalledTimes(1)
  })

  test('says and announces once that it is taking too long', () => {
    given({ isTakingTooLong: true })
    const tree = render(view())

    expect(tree.getByTestId(testIdWithKey('TakingTooLong'))).toHaveTextContent('Connection.TakingTooLong')
    expect(announce.mock.calls).toEqual([['Connection.TakingTooLong']])

    tree.rerender(view())
    tree.rerender(view({ visible: false }))
    tree.rerender(view())

    expect(announce).toHaveBeenCalledTimes(1)
  })

  test('announces nothing while it is not taking too long', () => {
    const tree = render(view())
    tree.rerender(view())

    expect(tree.queryByTestId(testIdWithKey('TakingTooLong'))).toBeNull()
    expect(announce).not.toHaveBeenCalled()
  })

  test('draws nothing while hidden', () => {
    const tree = render(view({ visible: false }))

    expect(tree.queryByTestId(testIdWithKey('CredentialOnTheWay'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('BackToHome'))).toBeNull()
    expect(tree.queryByTestId('pending-animation')).toBeNull()
  })

  test('gives the ViewModel every prop but the animations', () => {
    render(view())

    expect(useCredentialOfferAcceptViewModel).toHaveBeenLastCalledWith(viewModelArgs)
  })
})
