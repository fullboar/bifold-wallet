import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { View } from 'react-native'

import { contractorCard, employeeCard } from '../../../../__tests__/screens/fixtures/openid-credentials'
import { pexRequest } from '../../../../__tests__/screens/fixtures/openid-proof-requests'
import { testW3cCredentialRecord } from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import CommonRemoveModal from '../../../components/modals/CommonRemoveModal'
import { formatOpenIdProofRequest } from '../../../modules/openid/displayProof'
import { OpenId4VPRequestRecord } from '../../../modules/openid/types'
import { testIdWithKey } from '../../../utils/testable'
import OpenIDProofRequestView, { OpenIDProofRequestViewProps } from '../OpenIDProofRequestView'
import { OpenIDProofRequestViewModel, useOpenIDProofRequestViewModel } from '../useOpenIDProofRequestViewModel'

jest.mock('../useOpenIDProofRequestViewModel', () => ({ useOpenIDProofRequestViewModel: jest.fn() }))

// The preset's mock drops a hidden modal's children, which iOS keeps until it is dismissed.
jest.unmock('react-native/Libraries/Modal/Modal')

// Both read the container.
jest.mock('../../../components/record/Record', () => ({ __esModule: true, default: () => null }))
jest.mock('../../../components/misc/CredentialCardGen', () => ({ __esModule: true, default: () => null }))

const mockSentView = jest.fn()
jest.mock('../../proof-request-accept/ProofRequestAcceptView', () => ({
  __esModule: true,
  default: (props: unknown) => mockSentView(props),
}))

const request = pexRequest() as unknown as OpenId4VPRequestRecord

const animations = {
  SendingProof: () => <View testID="sending-animation" />,
  SentProof: () => <View testID="sent-animation" />,
}

const onDone = jest.fn()

const view = () => (
  <OpenIDProofRequestView
    request={request}
    services={{} as OpenIDProofRequestViewProps['services']}
    onShared={jest.fn()}
    onDeclined={jest.fn()}
    onCancelled={jest.fn()}
    onRedirect={jest.fn()}
    onFailed={jest.fn()}
    onDone={onDone}
    animations={animations}
  />
)

const handlers = {
  handleShare: jest.fn(),
  handleToggleDeclineConfirmation: jest.fn(),
  handleConfirmDecline: jest.fn(),
  handleDismiss: jest.fn(),
}
const handleChooseCredential = jest.fn()

const press = (tree: RenderAPI, key: string) =>
  act(async () => {
    fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  })

const button = (tree: RenderAPI, key: string) => tree.getByTestId(testIdWithKey(key))

describe('OpenIDProofRequestView', () => {
  const given = (state: Partial<OpenIDProofRequestViewModel> = {}) =>
    jest.mocked(useOpenIDProofRequestViewModel).mockReturnValue({
      submission: formatOpenIdProofRequest(request),
      credentials: [employeeCard, contractorCard, testW3cCredentialRecord],
      selection: {
        employment: { id: employeeCard.id, claimFormat: 'vc+sd-jwt' },
        identity: { id: testW3cCredentialRecord.id, claimFormat: 'ldp_vc' },
      },
      verifierHostName: 'verifier.example',
      areButtonsEnabled: true,
      isSentViewVisible: false,
      isDeclineConfirmationVisible: false,
      handleChooseCredential,
      ...handlers,
      ...state,
    })

  beforeEach(() => {
    jest.clearAllMocks()
    mockSentView.mockImplementation(({ visible, onDone }) =>
      visible ? <View testID="sent-view" onTouchEnd={onDone} /> : null
    )
    given()
  })

  test('the controls call their handlers', async () => {
    const tree = render(view())

    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'DeclineCredentialOffer')
    await act(async () => fireEvent.press(tree.getByText('ProofRequest.UseDifferentCard')))

    expect(handlers.handleShare).toHaveBeenCalledTimes(1)
    expect(handlers.handleToggleDeclineConfirmation).toHaveBeenCalledTimes(1)
    expect(handleChooseCredential.mock.calls).toEqual([['employment', employeeCard.id]])
    expect(handlers.handleDismiss).not.toHaveBeenCalled()
    expect(handlers.handleConfirmDecline).not.toHaveBeenCalled()
  })

  test('offers Dismiss, not Send and Decline, without a selection', async () => {
    given({ selection: undefined })
    const tree = render(view())

    await press(tree, 'DismissCredentialOffer')

    expect(handlers.handleDismiss).toHaveBeenCalledTimes(1)
    expect(tree.queryByTestId(testIdWithKey('AcceptCredentialOffer'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('DeclineCredentialOffer'))).toBeNull()
  })

  test.each([
    { rule: 'Send and Decline', state: {}, keys: ['AcceptCredentialOffer', 'DeclineCredentialOffer'] },
    { rule: 'Dismiss', state: { selection: undefined }, keys: ['DismissCredentialOffer'] },
  ])('disables $rule when told', ({ state, keys }) => {
    given({ ...state, areButtonsEnabled: false })
    const tree = render(view())

    keys.forEach((key) => expect(button(tree, key)).toBeDisabled())
  })

  test('draws no "Use different card" without a handler', () => {
    given({ handleChooseCredential: undefined })
    const tree = render(view())

    expect(tree.queryByText('ProofRequest.UseDifferentCard')).toBeNull()
  })

  test('shows the sent view only when told, and its button calls onDone', async () => {
    const tree = render(view())
    expect(tree.queryByTestId('sent-view')).toBeNull()
    expect(mockSentView).toHaveBeenLastCalledWith(
      expect.objectContaining({ proofId: '', confirmationOnly: true, animations })
    )

    given({ isSentViewVisible: true })
    tree.rerender(view())
    await act(async () => fireEvent(tree.getByTestId('sent-view'), 'touchEnd'))

    expect(onDone).toHaveBeenCalledTimes(1)
  })

  test('gives the confirmation its handlers only while it is visible', async () => {
    const tree = render(view())
    const confirmation = () => tree.UNSAFE_getByType(CommonRemoveModal).props
    expect(confirmation()).toMatchObject({ visible: false, onSubmit: undefined, onCancel: undefined })

    given({ isDeclineConfirmationVisible: true })
    tree.rerender(view())
    await press(tree, 'CancelDeclineButton')
    await press(tree, 'ConfirmDeclineButton')

    expect(handlers.handleToggleDeclineConfirmation).toHaveBeenCalledTimes(1)
    expect(handlers.handleConfirmDecline).toHaveBeenCalledTimes(1)
  })
})
