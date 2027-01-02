import { useCredentialById } from '@bifold/react-hooks'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { View } from 'react-native'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { testIdWithKey } from '../../../utils/testable'
import CredentialAddedView from '../CredentialAddedView'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const animations = {
  CredentialPending: () => <View testID="pending-animation" />,
  CredentialAdded: () => <View testID="added-animation" />,
}

describe('CredentialAddedView', () => {
  const onDone = jest.fn()
  const view = (visible: boolean) => <CredentialAddedView visible={visible} onDone={onDone} animations={animations} />

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    jest.mocked(useServices).mockReturnValue([new MockLogger()])
    jest.mocked(useCredentialById).mockReturnValue(undefined as never)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('shows the credential as added and Done as soon as it is visible', async () => {
    const tree = render(view(false))
    expect(tree.queryByTestId(testIdWithKey('CredentialAddedToYourWallet'))).toBeNull()

    tree.rerender(view(true))

    const expectAdded = () => {
      expect(tree.getByTestId(testIdWithKey('CredentialAddedToYourWallet'))).toBeTruthy()
      expect(tree.getByTestId('added-animation')).toBeTruthy()
      expect(tree.getByTestId(testIdWithKey('Done'))).toBeTruthy()
      expect(tree.queryByTestId(testIdWithKey('CredentialOnTheWay'))).toBeNull()
      expect(tree.queryByTestId('pending-animation')).toBeNull()
      expect(tree.queryByTestId(testIdWithKey('BackToHome'))).toBeNull()
    }
    expectAdded()

    await act(() => jest.advanceTimersByTimeAsync(30_000))

    expectAdded()
    expect(tree.queryByTestId(testIdWithKey('TakingTooLong'))).toBeNull()
  })

  test('Done calls onDone', () => {
    const tree = render(view(true))

    fireEvent.press(tree.getByTestId(testIdWithKey('Done')))

    expect(onDone).toHaveBeenCalledTimes(1)
  })
})
