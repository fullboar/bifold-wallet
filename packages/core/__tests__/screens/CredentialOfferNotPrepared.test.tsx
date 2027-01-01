import { useAgent, useConnectionById, useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { View } from 'react-native'

import ErrorModal from '../../src/components/modals/ErrorModal'
import { NetworkProvider } from '../../src/contexts/network'
import CredentialOffer from '../../src/screens/CredentialOffer'
import { Screens, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { collectErrors } from '../helpers/screen'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.mock('@hyperledger/anoncreds-react-native', () => ({}))
jest.mock('@openwallet-foundation/askar-react-native', () => ({}))
jest.mock('@hyperledger/indy-vdr-react-native', () => ({}))
// eslint-disable-next-line @typescript-eslint/no-empty-function
jest.mock('react-native-localize', () => {})
jest.mock('../../src/components/misc/CredentialCardGen', () => {
  const { View } = jest.requireActual('react-native')
  return { __esModule: true, default: () => <View testID="offer-card" /> }
})
jest.useFakeTimers({ legacyFakeTimers: true })

const record = new DidCommCredentialExchangeRecord({
  id: 'offer',
  state: DidCommCredentialState.OfferReceived,
  threadId: 'offer-thread',
  protocolVersion: 'v2',
  role: DidCommCredentialRole.Holder,
})

const parentNavigate = jest.fn()
const navigation = { navigate: jest.fn(), getParent: () => ({ navigate: parentNavigate }) }

describe('the credential offer screen with an offer that cannot be prepared', () => {
  const { agent } = useAgent()
  const { credentials } = agent!.modules.didcomm
  const acceptOffer = jest.mocked(credentials.acceptOffer)
  const declineOffer = jest.mocked(credentials.declineOffer)
  const getFormatData = jest.mocked(credentials.getFormatData)

  let errors: ReturnType<typeof collectErrors>

  const mount = async () => {
    const tree = render(
      <BasicAppContext>
        <NetworkProvider>
          <View>
            <CredentialOffer credentialId="offer" navigation={navigation} />
            <ErrorModal />
          </View>
        </NetworkProvider>
      </BasicAppContext>
    )
    await act(async () => {})
    return tree
  }

  type Tree = Awaited<ReturnType<typeof mount>>

  const button = (tree: Tree, key: string) => tree.getByTestId(testIdWithKey(key))
  const press = (tree: Tree, key: string) =>
    act(async () => {
      fireEvent.press(button(tree, key))
    })

  beforeEach(() => {
    jest.clearAllMocks()
    errors = collectErrors()
    jest.mocked(useCredentialById).mockReturnValue(record)
    jest.mocked(useConnectionById).mockReturnValue(undefined)
    getFormatData.mockRejectedValue(new Error('no format data'))
  })

  afterEach(() => {
    errors.stop()
  })

  test('shows the error once, with no card and no loading, and only Decline enabled', async () => {
    const tree = await mount()

    expect(errors.errors.map((error) => error.code)).toEqual([1051])
    expect(tree.getByText('Error.Title1051')).toBeTruthy()

    await press(tree, 'Okay')

    expect(tree.queryByText('Error.Title1051')).toBeNull()
    expect(tree.queryByTestId('offer-card')).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('HeaderText'))).toBeTruthy()
    expect(button(tree, 'AcceptCredentialOffer').props.accessibilityState.disabled).toBe(true)
    expect(button(tree, 'DeclineCredentialOffer').props.accessibilityState?.disabled).toBeFalsy()
    await press(tree, 'AcceptCredentialOffer')
    expect(acceptOffer).not.toHaveBeenCalled()
    expect(errors.errors).toHaveLength(1)
    expect(parentNavigate).not.toHaveBeenCalled()
  })

  test('declines the offer and leaves', async () => {
    const tree = await mount()
    await press(tree, 'Okay')

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')

    expect(declineOffer.mock.calls).toEqual([[{ credentialExchangeRecordId: 'offer' }]])
    expect(parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
    expect(errors.errors).toHaveLength(1)
  })

  test('can be left without declining', async () => {
    const tree = await mount()
    await press(tree, 'Okay')

    tree.unmount()
    await act(async () => {})

    expect(declineOffer).not.toHaveBeenCalled()
    expect(acceptOffer).not.toHaveBeenCalled()
    expect(errors.errors).toHaveLength(1)
  })

  test('draws no card and keeps Accept disabled while preparing never answers', async () => {
    getFormatData.mockReturnValue(new Promise(() => {}) as never)

    const tree = await mount()

    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).not.toBeNull()
    expect(tree.queryByTestId('offer-card')).toBeNull()
    expect(button(tree, 'AcceptCredentialOffer').props.accessibilityState.disabled).toBe(true)
    expect(errors.errors).toEqual([])
  })

  test('draws the card and enables Accept once preparing works', async () => {
    getFormatData.mockResolvedValue({} as never)

    const tree = await mount()

    expect(tree.getByTestId('offer-card')).toBeTruthy()
    expect(button(tree, 'AcceptCredentialOffer').props.accessibilityState?.disabled).toBeFalsy()
  })
})
