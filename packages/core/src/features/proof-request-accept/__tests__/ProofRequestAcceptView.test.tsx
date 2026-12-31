import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { View } from 'react-native'

import { testIdWithKey } from '../../../utils/testable'
import ProofRequestAcceptView, { ProofRequestAcceptViewProps } from '../ProofRequestAcceptView'
import { useProofRequestAcceptViewModel } from '../useProofRequestAcceptViewModel'

jest.mock('../useProofRequestAcceptViewModel', () => ({ useProofRequestAcceptViewModel: jest.fn() }))

const animations = {
  SendingProof: () => <View testID="sending-animation" />,
  SentProof: () => <View testID="sent-animation" />,
}

const viewModelArgs = {
  proofId: 'proof-being-sent',
  confirmationOnly: false,
  onDone: jest.fn(),
  onLeft: jest.fn(),
}

const view = (props: Partial<ProofRequestAcceptViewProps> = {}) => (
  <ProofRequestAcceptView visible={true} {...viewModelArgs} animations={animations} {...props} />
)

describe('ProofRequestAcceptView', () => {
  const handleClose = jest.fn()

  const given = (isSent: boolean) =>
    jest.mocked(useProofRequestAcceptViewModel).mockReturnValue({ isSent, handleClose })

  beforeEach(() => {
    jest.clearAllMocks()
    given(false)
  })

  test.each([
    {
      isSent: false,
      key: 'SendingProofRequest',
      message: 'ProofRequest.SendingTheInformationSecurely',
      animation: 'sending-animation',
      hidden: 'sent-animation',
    },
    {
      isSent: true,
      key: 'SentProofRequest',
      message: 'ProofRequest.InformationSentSuccessfully',
      animation: 'sent-animation',
      hidden: 'sending-animation',
    },
  ])('shows $key with its animation, and Back to home closes', ({ isSent, key, message, animation, hidden }) => {
    given(isSent)
    const tree = render(view())

    expect(tree.getByTestId(testIdWithKey(key))).toHaveTextContent(message)
    expect(tree.getByTestId(animation)).toBeTruthy()
    expect(tree.queryByTestId(hidden)).toBeNull()

    fireEvent.press(tree.getByTestId(testIdWithKey('BackToHome')))

    expect(handleClose).toHaveBeenCalledTimes(1)
  })

  test('draws nothing while hidden', () => {
    const tree = render(view({ visible: false }))

    expect(tree.queryByTestId(testIdWithKey('SendingProofRequest'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('BackToHome'))).toBeNull()
    expect(tree.queryByTestId('sending-animation')).toBeNull()
  })

  test('gives the ViewModel every prop but visible and the animations', () => {
    render(view())

    expect(useProofRequestAcceptViewModel).toHaveBeenLastCalledWith(viewModelArgs)
  })
})
