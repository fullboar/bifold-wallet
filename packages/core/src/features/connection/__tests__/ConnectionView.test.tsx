import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { BackHandler, Text } from 'react-native'

import { testIdWithKey } from '../../../utils/testable'
import ConnectionView, { ConnectionViewProps } from '../ConnectionView'
import { ConnectionViewModel, useConnectionViewModel } from '../useConnectionViewModel'

jest.mock('../useConnectionViewModel', () => ({ useConnectionViewModel: jest.fn() }))

jest.useFakeTimers({ legacyFakeTimers: true })

const viewModelArgs = {
  oobRecordId: 'the-invitation',
  notifications: [],
  workflowInProgress: false,
  services: { findOutOfBandRecord: jest.fn(), listConnections: jest.fn() },
  onConnected: jest.fn(),
  onOfferReady: jest.fn(),
  onProofRequestReady: jest.fn(),
  onCancelled: jest.fn(),
}

const view = (props: Partial<ConnectionViewProps> = {}) => (
  <ConnectionView {...viewModelArgs} {...props}>
    <Text testID="child">the record</Text>
  </ConnectionView>
)

const wait = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms)
  })

describe('ConnectionView', () => {
  const handleCancel = jest.fn()
  const handleTimedOut = jest.fn()

  const given = (state: Partial<ConnectionViewModel> = {}) =>
    jest.mocked(useConnectionViewModel).mockReturnValue({
      isLoading: true,
      isBlank: false,
      isOfferReady: false,
      isProofRequestReady: false,
      handleCancel,
      handleTimedOut,
      ...state,
    })

  beforeEach(() => {
    jest.clearAllTimers()
    jest.clearAllMocks()
    given()
  })

  test.each([
    { isOfferReady: false, isProofRequestReady: false, label: 'Connecting' },
    { isOfferReady: true, isProofRequestReady: false, label: 'CredentialOffer' },
    { isOfferReady: false, isProofRequestReady: true, label: 'ProofRequest' },
    { isOfferReady: true, isProofRequestReady: true, label: 'ProofRequest' },
  ])('with offer $isOfferReady and proof $isProofRequestReady, says $label', ({ label, ...flags }) => {
    given(flags)
    const tree = render(view())

    expect(tree.queryAllByText(`LoadingPlaceholder.${label}`).length).toBeGreaterThan(0)
    ;['Connecting', 'CredentialOffer', 'ProofRequest']
      .filter((other) => other !== label)
      .forEach((other) => expect(tree.queryByText(`LoadingPlaceholder.${other}`)).toBeNull())
  })

  test('passes the arguments to the logic', () => {
    render(view({ timeoutMs: 3000 }))

    expect(useConnectionViewModel).toHaveBeenLastCalledWith(viewModelArgs)
  })

  test.each([
    { name: 'the default of 10 s', timeoutMs: undefined, deadline: 10_000 },
    { name: 'the delay given', timeoutMs: 3000, deadline: 3000 },
  ])('times out after $name', async ({ timeoutMs, deadline }) => {
    const tree = render(view({ timeoutMs }))

    await wait(deadline - 1)

    expect(handleTimedOut).not.toHaveBeenCalled()
    expect(tree.queryByTestId(testIdWithKey('SlowLoadTitle'))).toBeNull()

    await wait(1)

    expect(handleTimedOut).toHaveBeenCalledTimes(1)
    expect(tree.getByTestId(testIdWithKey('SlowLoadTitle'))).toBeTruthy()
  })

  test('a delay of 0 turns the timer off', async () => {
    const tree = render(view({ timeoutMs: 0 }))

    await wait(60_000)

    expect(handleTimedOut).not.toHaveBeenCalled()
    expect(tree.queryByTestId(testIdWithKey('SlowLoadTitle'))).toBeNull()
  })

  test('while loading, draws the loading view alone and passes Cancel on', () => {
    const tree = render(view())

    expect(tree.getByTestId(testIdWithKey('ConnectionLoading'))).toBeTruthy()
    expect(tree.queryByTestId('child')).toBeNull()

    fireEvent.press(tree.getByTestId(testIdWithKey('Cancel')))

    expect(handleCancel).toHaveBeenCalledTimes(1)
  })

  test('once loaded, draws its children alone', () => {
    given({ isLoading: false })
    const tree = render(view())

    expect(tree.getByTestId('child')).toBeTruthy()
    expect(tree.queryByTestId(testIdWithKey('ConnectionLoading'))).toBeNull()
  })

  test('while blank, draws neither the loading view nor its children', () => {
    given({ isLoading: false, isBlank: true })
    const tree = render(view())

    expect(tree.queryByTestId('child')).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('ConnectionLoading'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('Cancel'))).toBeNull()
  })

  test('once loading ends, its timer does not time out', async () => {
    const tree = render(view())
    await wait(9999)

    given({ isLoading: false })
    tree.rerender(view())
    await wait(60_000)

    expect(handleTimedOut).not.toHaveBeenCalled()
  })

  test('leaves the Android back button to the app', () => {
    const addListener = jest.spyOn(BackHandler, 'addEventListener')
    const tree = render(view())

    given({ isLoading: false })
    tree.rerender(view())

    expect(addListener).not.toHaveBeenCalled()
    addListener.mockRestore()
  })
})
