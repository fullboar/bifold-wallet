import { useAgent, useConnectionById, useCredentialById } from '@bifold/react-hooks'
import { DidCommConnectionRecord, DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render } from '@testing-library/react-native'
import fs from 'fs'
import path from 'path'
import React from 'react'
import { DeviceEventEmitter, EmitterSubscription } from 'react-native'

import ErrorModal from '../../src/components/modals/ErrorModal'
import { EventTypes } from '../../src/constants'
import { NetworkProvider } from '../../src/contexts/network'
import CredentialOffer from '../../src/screens/CredentialOffer'
import { BifoldError } from '../../src/types/error'
import { Screens, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.mock('@hyperledger/anoncreds-react-native', () => ({}))
jest.mock('@openwallet-foundation/askar-react-native', () => ({}))
jest.mock('@hyperledger/indy-vdr-react-native', () => ({}))
// eslint-disable-next-line @typescript-eslint/no-empty-function
jest.mock('react-native-localize', () => {})
jest.useFakeTimers({ legacyFakeTimers: true })
jest.spyOn(global, 'setTimeout')

const connectionPath = path.join(__dirname, '../fixtures/faber-connection.json')
const connection = JSON.parse(fs.readFileSync(connectionPath, 'utf8'))
const credentialPath = path.join(__dirname, '../fixtures/degree-credential.json')
const credential = JSON.parse(fs.readFileSync(credentialPath, 'utf8'))
const connectionRecord = new DidCommConnectionRecord(connection)
const credentialRecord = new DidCommCredentialExchangeRecord(credential)
credentialRecord.credentials.push({
  credentialRecordType: 'anoncreds',
  credentialRecordId: '',
})
// TODO:(jl) Make a fn to revive JSON dates properly and pass to `parse`
credentialRecord.createdAt = new Date(credentialRecord.createdAt)

// @ts-expect-error useConnectionById will be replaced with a mock which does have this method
useConnectionById.mockReturnValue(connectionRecord)
// @ts-expect-error useCredentialById will be replaced with a mock which does have this method
useCredentialById.mockReturnValue(credentialRecord)

// The shared useNavigation() mock has one navigate for the screen and its parent, so these keep them apart.
const parentNavigate = jest.fn()
const ownNavigate = jest.fn()
const navigation = { navigate: ownNavigate, getParent: () => ({ navigate: parentNavigate }) }

const renderOffer = async () => {
  const tree = render(
    <BasicAppContext>
      <NetworkProvider>
        <CredentialOffer credentialId="123" navigation={navigation} />
      </NetworkProvider>
    </BasicAppContext>
  )

  await act(async () => {})

  return tree
}

const press = async (tree: Awaited<ReturnType<typeof renderOffer>>, key: string) => {
  await act(async () => {
    fireEvent(tree.getByTestId(testIdWithKey(key)), 'press')
  })
}

const shown = (tree: Awaited<ReturnType<typeof renderOffer>>, key: string) =>
  tree.queryByTestId(testIdWithKey(key)) !== null

let errors: BifoldError[]
let errorSubscription: EmitterSubscription

beforeEach(() => {
  jest.clearAllMocks()
  errors = []
  errorSubscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, (error: BifoldError) => errors.push(error))
})

afterEach(() => {
  errorSubscription.remove()
})

describe('CredentialOffer Screen', () => {
  const { agent } = useAgent()
  const acceptOffer = jest.mocked(agent!.modules.didcomm.credentials.acceptOffer)
  const declineOffer = jest.mocked(agent!.modules.didcomm.credentials.declineOffer)
  const sendProblemReport = jest.mocked(agent!.modules.didcomm.credentials.sendProblemReport)
  const findById = jest.mocked(agent!.modules.didcomm.connections.findById)

  test('renders correctly', async () => {
    const credentialId = '123'
    const tree = render(
      <BasicAppContext>
        <NetworkProvider>
          <CredentialOffer credentialId={credentialId} navigation={useNavigation()} />
        </NetworkProvider>
      </BasicAppContext>
    )

    await act(async () => {})

    // Verify the component renders the essential UI elements
    const acceptButton = tree.getByTestId(testIdWithKey('AcceptCredentialOffer'))
    const declineButton = tree.getByTestId(testIdWithKey('DeclineCredentialOffer'))
    expect(acceptButton).toBeTruthy()
    expect(declineButton).toBeTruthy()
  })

  test('shows offer controls', async () => {
    const credentialId = '123'
    const { getByTestId } = render(
      <BasicAppContext>
        <NetworkProvider>
          <CredentialOffer credentialId={credentialId} navigation={useNavigation()} />
        </NetworkProvider>
      </BasicAppContext>
    )

    await act(async () => {})

    const acceptButton = getByTestId(testIdWithKey('AcceptCredentialOffer'))
    const declineButton = getByTestId(testIdWithKey('DeclineCredentialOffer'))

    expect(acceptButton).not.toBeNull()
    expect(declineButton).not.toBeNull()
  })

  test('accepting calls the accept operation with the exchange id of the offer', async () => {
    const tree = await renderOffer()
    expect(tree.queryByTestId(testIdWithKey('CredentialOnTheWay'))).toBeNull()

    await press(tree, 'AcceptCredentialOffer')

    expect(acceptOffer).toHaveBeenCalledTimes(1)
    expect(acceptOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: credentialRecord.id })
    expect(declineOffer).not.toHaveBeenCalled()
    expect(tree.getByTestId(testIdWithKey('CredentialOnTheWay'))).toBeTruthy()
    expect(errors).toHaveLength(0)
    expect(parentNavigate).not.toHaveBeenCalled()
    expect(ownNavigate).not.toHaveBeenCalled()
    expect(useNavigation().navigate).not.toHaveBeenCalled()
  })

  // Holds the next accept call open, so a test can see the accept view before the call fails.
  const holdNextAccept = () => {
    let reject: (reason: Error) => void = () => {}
    acceptOffer.mockImplementationOnce(
      () =>
        new Promise<never>((_resolve, fail) => {
          reject = fail
        })
    )
    return () => act(async () => reject(new Error('accept failed')))
  }

  test('a failed accept reports error 1024, returns to the offer, and Accept then works', async () => {
    const failAccept = holdNextAccept()
    const tree = await renderOffer()

    await press(tree, 'AcceptCredentialOffer')
    expect(shown(tree, 'CredentialOnTheWay')).toBe(true)
    await failAccept()

    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      code: 1024,
      title: 'Error.Title1024',
      description: 'Error.Message1024',
      message: 'accept failed',
    })
    expect(shown(tree, 'CredentialOnTheWay')).toBe(false)
    expect(shown(tree, 'BackToHome')).toBe(false)
    expect(parentNavigate).not.toHaveBeenCalled()
    expect(ownNavigate).not.toHaveBeenCalled()
    expect(useNavigation().navigate).not.toHaveBeenCalled()

    await press(tree, 'AcceptCredentialOffer')

    expect(acceptOffer).toHaveBeenCalledTimes(2)
    expect(acceptOffer).toHaveBeenNthCalledWith(1, { credentialExchangeRecordId: credentialRecord.id })
    expect(acceptOffer).toHaveBeenNthCalledWith(2, { credentialExchangeRecordId: credentialRecord.id })
    expect(shown(tree, 'CredentialOnTheWay')).toBe(true)
    expect(errors).toHaveLength(1)
  })

  test('after a failed accept the offer can be declined', async () => {
    acceptOffer.mockRejectedValueOnce(new Error('accept failed'))
    const tree = await renderOffer()
    await press(tree, 'AcceptCredentialOffer')
    expect(shown(tree, 'CredentialOnTheWay')).toBe(false)

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')

    expect(declineOffer).toHaveBeenCalledTimes(1)
    expect(declineOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: credentialRecord.id })
    expect(parentNavigate).toHaveBeenCalledTimes(1)
    expect(parentNavigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
    expect(errors).toHaveLength(1)
  })

  test('after a failed accept the error box shows by itself and can be dismissed', async () => {
    const failAccept = holdNextAccept()
    const tree = render(
      <BasicAppContext>
        <NetworkProvider>
          <CredentialOffer credentialId="123" navigation={navigation} />
          <ErrorModal />
        </NetworkProvider>
      </BasicAppContext>
    )
    await act(async () => {})

    await press(tree, 'AcceptCredentialOffer')
    expect(shown(tree, 'CredentialOnTheWay')).toBe(true)
    expect(tree.queryByText('Error.Title1024')).toBeNull()
    await failAccept()

    expect(tree.getByText('Error.Title1024')).toBeTruthy()
    expect(shown(tree, 'CredentialOnTheWay')).toBe(false)

    await press(tree, 'Okay')

    expect(tree.queryByText('Error.Title1024')).toBeNull()
    expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
    expect(shown(tree, 'DeclineCredentialOffer')).toBe(true)
    expect(parentNavigate).not.toHaveBeenCalled()
    expect(ownNavigate).not.toHaveBeenCalled()
    expect(useNavigation().navigate).not.toHaveBeenCalled()

    await press(tree, 'AcceptCredentialOffer')

    expect(acceptOffer).toHaveBeenCalledTimes(2)
    expect(acceptOffer).toHaveBeenNthCalledWith(2, { credentialExchangeRecordId: credentialRecord.id })
  })

  test('pressing decline asks first, and cancelling declines nothing', async () => {
    const tree = await renderOffer()

    await press(tree, 'DeclineCredentialOffer')

    expect(tree.getByTestId(testIdWithKey('ConfirmDeclineButton'))).toBeTruthy()
    expect(declineOffer).not.toHaveBeenCalled()

    await press(tree, 'CancelDeclineButton')

    expect(tree.queryByTestId(testIdWithKey('ConfirmDeclineButton'))).toBeNull()
    expect(declineOffer).not.toHaveBeenCalled()
    expect(acceptOffer).not.toHaveBeenCalled()
    expect(sendProblemReport).not.toHaveBeenCalled()
    expect(parentNavigate).not.toHaveBeenCalled()
  })

  test('confirming declines with the exchange id of the offer, then goes home', async () => {
    const tree = await renderOffer()

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')
    await act(async () => {})

    expect(findById).toHaveBeenCalledWith(credentialRecord.connectionId)
    expect(declineOffer).toHaveBeenCalledTimes(1)
    expect(declineOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: credentialRecord.id })
    expect(sendProblemReport).not.toHaveBeenCalled()
    expect(acceptOffer).not.toHaveBeenCalled()
    expect(parentNavigate).toHaveBeenCalledTimes(1)
    expect(parentNavigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
    expect(declineOffer.mock.invocationCallOrder[0]).toBeLessThan(parentNavigate.mock.invocationCallOrder[0])
    expect(ownNavigate).not.toHaveBeenCalled()
    expect(tree.queryByTestId(testIdWithKey('ConfirmDeclineButton'))).toBeNull()
    expect(errors).toHaveLength(0)
  })

  test('with a connection, a problem report follows the decline', async () => {
    findById.mockResolvedValueOnce(connectionRecord)
    const tree = await renderOffer()

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')
    await act(async () => {})

    expect(declineOffer).toHaveBeenCalledTimes(1)
    expect(declineOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: credentialRecord.id })
    expect(sendProblemReport).toHaveBeenCalledTimes(1)
    expect(sendProblemReport).toHaveBeenCalledWith({
      credentialExchangeRecordId: credentialRecord.id,
      description: 'CredentialOffer.Declined',
    })
    expect(declineOffer.mock.invocationCallOrder[0]).toBeLessThan(sendProblemReport.mock.invocationCallOrder[0])
    expect(parentNavigate).toHaveBeenCalledTimes(1)
    expect(parentNavigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
    expect(declineOffer.mock.invocationCallOrder[0]).toBeLessThan(parentNavigate.mock.invocationCallOrder[0])
    expect(ownNavigate).not.toHaveBeenCalled()
  })

  test('a failed decline reports error 1025, closes the confirmation and can be retried', async () => {
    findById.mockResolvedValueOnce(connectionRecord)
    declineOffer.mockRejectedValueOnce(new Error('decline failed'))
    const tree = await renderOffer()

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')

    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      code: 1025,
      title: 'Error.Title1025',
      description: 'Error.Message1025',
      message: 'decline failed',
    })
    expect(sendProblemReport).not.toHaveBeenCalled()
    expect(parentNavigate).not.toHaveBeenCalled()
    expect(ownNavigate).not.toHaveBeenCalled()
    expect(useNavigation().navigate).not.toHaveBeenCalled()
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
    expect(shown(tree, 'CancelDeclineButton')).toBe(false)
    expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
    expect(shown(tree, 'DeclineCredentialOffer')).toBe(true)

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')

    expect(declineOffer).toHaveBeenCalledTimes(2)
    expect(declineOffer).toHaveBeenNthCalledWith(1, { credentialExchangeRecordId: credentialRecord.id })
    expect(declineOffer).toHaveBeenNthCalledWith(2, { credentialExchangeRecordId: credentialRecord.id })
    expect(sendProblemReport).toHaveBeenCalledTimes(1)
    expect(sendProblemReport).toHaveBeenCalledWith({
      credentialExchangeRecordId: credentialRecord.id,
      description: 'CredentialOffer.Declined',
    })
    expect(parentNavigate).toHaveBeenCalledTimes(1)
    expect(parentNavigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
    expect(errors).toHaveLength(1)
  })

  test('after a failed decline the error box shows by itself and can be dismissed', async () => {
    declineOffer.mockRejectedValueOnce(new Error('decline failed'))
    const tree = render(
      <BasicAppContext>
        <NetworkProvider>
          <CredentialOffer credentialId="123" navigation={navigation} />
          <ErrorModal />
        </NetworkProvider>
      </BasicAppContext>
    )
    await act(async () => {})

    await press(tree, 'DeclineCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    expect(tree.queryByText('Error.Title1025')).toBeNull()
    await press(tree, 'ConfirmDeclineButton')

    expect(tree.getByText('Error.Title1025')).toBeTruthy()
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)

    await press(tree, 'Okay')

    expect(tree.queryByText('Error.Title1025')).toBeNull()
    expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
    expect(shown(tree, 'DeclineCredentialOffer')).toBe(true)
    expect(parentNavigate).not.toHaveBeenCalled()
    expect(ownNavigate).not.toHaveBeenCalled()
    expect(useNavigation().navigate).not.toHaveBeenCalled()

    await press(tree, 'AcceptCredentialOffer')

    expect(acceptOffer).toHaveBeenCalledTimes(1)
    expect(acceptOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: credentialRecord.id })
  })

  test('a failed problem report is not a failed decline', async () => {
    findById.mockResolvedValueOnce(connectionRecord)
    sendProblemReport.mockRejectedValueOnce(new Error('report failed'))
    const tree = await renderOffer()

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')
    await act(async () => {})

    expect(declineOffer).toHaveBeenCalledTimes(1)
    expect(declineOffer).toHaveBeenCalledWith({ credentialExchangeRecordId: credentialRecord.id })
    expect(sendProblemReport).toHaveBeenCalledTimes(1)
    expect(sendProblemReport).toHaveBeenCalledWith({
      credentialExchangeRecordId: credentialRecord.id,
      description: 'CredentialOffer.Declined',
    })
    expect(errors).toHaveLength(0)
    expect(parentNavigate).toHaveBeenCalledTimes(1)
    expect(parentNavigate).toHaveBeenCalledWith(TabStacks.HomeStack, { screen: Screens.Home })
    expect(tree.queryByTestId(testIdWithKey('ConfirmDeclineButton'))).toBeNull()
  })
})
