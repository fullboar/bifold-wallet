import { useAgent } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { AnonCredsCredentialMetadataKey } from '@credo-ts/anoncreds'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import NotificationListItem, { NotificationType } from '../../src/components/listItems/NotificationListItem'
import { testIdWithKey } from '../../src/utils/testable'
import { AgentShape, agentShapes, agentWithCredentials, expectNeverCalled } from '../helpers/agent'
import { BasicAppContext } from '../helpers/app'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle, shown } from '../helpers/screen'

const sharedAgent = jest.mocked(useAgent)()

const credentialOffer = () => {
  const record = new DidCommCredentialExchangeRecord({
    id: 'offer-being-declined',
    threadId: 'offer-being-declined-thread',
    connectionId: 'issuer-connection',
    state: DidCommCredentialState.OfferReceived,
    role: DidCommCredentialRole.Holder,
    protocolVersion: 'v2',
  })
  record.metadata.set(AnonCredsCredentialMetadataKey, {
    schemaId: 'Ui6HA36FvN83cEtmYYHxrn:2:member_card:0.1.0',
  })
  return record
}

const expectKnownOffer = (id: string | undefined) => {
  if (id !== 'offer-being-declined') throw new Error(`no record ${id}`)
}

describe('declining a credential offer from its notification', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let raised: ReturnType<typeof collectErrors>

  const setUpAgent = (shape: AgentShape) => {
    const built = agentWithCredentials(shape)
    built.didcomm.declineOffer.mockImplementation(async (options: { credentialExchangeRecordId: string }) => {
      expectKnownOffer(options.credentialExchangeRecordId)
    })
    jest.mocked(useAgent).mockReturnValue({ agent: built.agent } as never)
    return built
  }

  const askToDecline = async () => {
    const tree = render(
      <BasicAppContext>
        <NotificationListItem notificationType={NotificationType.CredentialOffer} notification={credentialOffer()} />
      </BasicAppContext>
    )
    await settle()
    expect(tree.getByTestId(testIdWithKey('HeaderText'))).toHaveTextContent('CredentialOffer.NewCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)

    await press(tree, 'DismissOffer')

    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    return tree
  }

  const expectDialogClosed = (tree: RenderAPI) => {
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
    doubles.expectWentNowhere()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    raised = collectErrors()
  })

  afterEach(() => {
    doubles.restore()
    raised.stop()
    jest.useRealTimers()
    jest.mocked(useAgent).mockReturnValue(sharedAgent)
  })

  test.each(agentShapes)('%s: confirming declines the offer by its exchange id', async (shape) => {
    const { didcomm, topLevel } = setUpAgent(shape)
    const tree = await askToDecline()
    expect(didcomm.declineOffer).not.toHaveBeenCalled()

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(didcomm.declineOffer.mock.calls).toStrictEqual([[{ credentialExchangeRecordId: 'offer-being-declined' }]])
      expect(raised.errors).toEqual([])
      expect(didcomm.sendProblemReport).not.toHaveBeenCalled()
      expect(didcomm.deleteById).not.toHaveBeenCalled()
      expect(didcomm.acceptOffer).not.toHaveBeenCalled()
      expectNeverCalled(topLevel)
      expectDialogClosed(tree)
    })
  })

  test('asks first, and cancelling declines nothing', async () => {
    const { didcomm } = setUpAgent('didcomm only')
    const tree = await askToDecline()

    await press(tree, 'CancelDeclineButton')

    await expectNowAndLater(() => {
      expect(didcomm.declineOffer).not.toHaveBeenCalled()
      expect(raised.errors).toEqual([])
      expectDialogClosed(tree)
    })
  })

  test.each(agentShapes)('%s: a failed decline reports error 1025 once', async (shape) => {
    const { didcomm, topLevel } = setUpAgent(shape)
    didcomm.declineOffer.mockImplementation(async (options: { credentialExchangeRecordId: string }) => {
      expectKnownOffer(options.credentialExchangeRecordId)
      throw new Error('decline failed')
    })
    const tree = await askToDecline()

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(raised.errors).toHaveLength(1)
      expect(raised.errors[0]).toMatchObject({
        code: 1025,
        title: 'Error.Title1025',
        description: 'Error.Message1025',
        message: 'decline failed',
      })
      expect(didcomm.declineOffer.mock.calls).toStrictEqual([[{ credentialExchangeRecordId: 'offer-being-declined' }]])
      expectNeverCalled(topLevel)
      expectDialogClosed(tree)
    })
  })
})

describe('declining a proof request from its notification', () => {
  let raised: ReturnType<typeof collectErrors>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    raised = collectErrors()
  })

  afterEach(() => {
    raised.stop()
    jest.useRealTimers()
  })

  test('a failed decline reports error 1028 once', async () => {
    const declineRequest = jest.mocked(sharedAgent.agent!.modules.didcomm.proofs.declineRequest)
    declineRequest.mockRejectedValueOnce(new Error('decline failed'))
    const proofRequest = new DidCommProofExchangeRecord({
      id: 'proof-being-declined',
      threadId: 'proof-being-declined-thread',
      state: DidCommProofState.RequestReceived,
      role: DidCommProofRole.Prover,
      protocolVersion: 'v2',
    })
    const tree = render(
      <BasicAppContext>
        <NotificationListItem notificationType={NotificationType.ProofRequest} notification={proofRequest} />
      </BasicAppContext>
    )
    await settle()
    await press(tree, 'DismissProofRecord')

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(raised.errors).toHaveLength(1)
      expect(raised.errors[0]).toMatchObject({
        code: 1028,
        title: 'Error.Title1028',
        description: 'Error.Message1028',
        message: 'decline failed',
      })
      expect(declineRequest.mock.calls).toStrictEqual([[{ proofRecordId: 'proof-being-declined' }]])
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
    })
  })
})
