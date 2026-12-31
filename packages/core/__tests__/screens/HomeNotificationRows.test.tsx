import { AnonCredsCredentialMetadataKey } from '@credo-ts/anoncreds'
import { useAgent, useBasicMessages, useCredentialByState, useProofByState } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord as CredentialRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { container } from 'tsyringe'

import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
// eslint-disable-next-line import/no-named-as-default
import Home from '../../src/screens/Home'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext, CustomBasicAppContext } from '../helpers/app'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle } from '../helpers/screen'

const credentialOffer = (id: string, day: number) => {
  const record = new CredentialRecord({
    id,
    threadId: `${id}-thread`,
    createdAt: new Date(2026, 0, day),
    state: DidCommCredentialState.OfferReceived,
    role: DidCommCredentialRole.Holder,
    protocolVersion: 'v2',
  })
  // The schema name is the row's body text, which is how a test reads the order of the rows.
  record.metadata.set(AnonCredsCredentialMetadataKey, { schemaId: `Ui6HA36FvN83cEtmYYHxrn:2:${id}:1.0` })
  return record
}

const proofRequest = (id: string, day: number) =>
  new DidCommProofExchangeRecord({
    id,
    threadId: `${id}-thread`,
    createdAt: new Date(2026, 0, day),
    state: DidCommProofState.RequestReceived,
    role: DidCommProofRole.Prover,
    protocolVersion: 'v2',
  })

describe('a notification row stays with its own record', () => {
  let offers: CredentialRecord[]
  let proofs: DidCommProofExchangeRecord[]
  let raised: ReturnType<typeof collectErrors>
  let consoleError: jest.SpyInstance
  let doubles: ReturnType<typeof navigationDoubles>
  let restores: Array<() => void>
  const none: never[] = []
  const noMessages = { records: none }
  const { agent } = jest.mocked(useAgent)()

  const override = (double: unknown, implementation: (...args: any[]) => unknown) => {
    const mock = double as jest.Mock
    const original = mock.getMockImplementation()
    mock.mockImplementation(implementation)
    restores.push(() => (original ? mock.mockImplementation(original) : mock.mockReset()))
  }

  const home = () => (
    <BasicAppContext>
      <Home route={{} as any} navigation={{} as any} />
    </BasicAppContext>
  )

  const renderHome = async () => {
    const tree = render(home())
    await settle()
    return tree
  }

  const rowTexts = (tree: RenderAPI) => tree.getAllByTestId(testIdWithKey('BodyText')).map((row) => row.props.children)

  const expectNoDuplicateKeys = () => {
    expect(consoleError.mock.calls.filter(([message]) => String(message).includes('same key'))).toEqual([])
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    offers = []
    proofs = []
    restores = []
    raised = collectErrors()
    doubles = navigationDoubles(useNavigation() as any)
    consoleError = jest.spyOn(console, 'error')
    override(useBasicMessages, () => noMessages)
    override(useCredentialByState, (state) => (state === DidCommCredentialState.OfferReceived ? offers : none))
    override(useProofByState, (state) => (state === DidCommProofState.RequestReceived ? proofs : none))
    override(agent?.modules.didcomm.proofs.findRequestMessage, async (id: string) => ({ comment: id }))
  })

  afterEach(() => {
    restores.forEach((restore) => restore())
    consoleError.mockRestore()
    doubles.restore()
    raised.stop()
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  test('declining an offer declines that offer after a newer one arrives', async () => {
    override(agent?.modules.didcomm.credentials.declineOffer, async ({ credentialExchangeRecordId }) => {
      if (!offers.some(({ id }) => id === credentialExchangeRecordId)) throw new Error('unknown offer')
    })
    offers = [credentialOffer('offer-a', 1)]
    const tree = await renderHome()
    await press(tree, 'DismissOffer')

    offers = [credentialOffer('offer-b', 2), ...offers]
    tree.rerender(home())
    await settle()
    expect(rowTexts(tree)).toEqual(['Offer B v1.0', 'Offer A v1.0'])

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(jest.mocked(agent!.modules.didcomm.credentials.declineOffer).mock.calls).toStrictEqual([
        [{ credentialExchangeRecordId: 'offer-a' }],
      ])
      expect(agent!.modules.didcomm.proofs.declineRequest).not.toHaveBeenCalled()
      expect(raised.errors).toEqual([])
      doubles.expectWentNowhere()
    })
  })

  test('declining a proof request declines that request after a newer one arrives', async () => {
    proofs = [proofRequest('proof-a', 1)]
    const tree = await renderHome()
    await press(tree, 'DismissProofRecord')

    proofs = [proofRequest('proof-b', 2), ...proofs]
    tree.rerender(home())
    await settle()
    expect(rowTexts(tree)).toEqual(['proof-b', 'proof-a'])

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      const calls: object[][] = jest.mocked(agent!.modules.didcomm.proofs.declineRequest).mock.calls
      expect(calls.map(([options]) => Object.values(options))).toEqual([expect.arrayContaining(['proof-a'])])
      expect(agent!.modules.didcomm.credentials.declineOffer).not.toHaveBeenCalled()
      expect(raised.errors).toEqual([])
      doubles.expectWentNowhere()
    })
  })

  test('two items that share an id both render', async () => {
    offers = [credentialOffer('shared-id', 2)]
    proofs = [proofRequest('shared-id', 1)]

    const tree = await renderHome()

    expect(rowTexts(tree)).toEqual(['Shared Id v1.0', 'shared-id'])
    expectNoDuplicateKeys()
  })

  test('items without an id render, beside one whose id looks like a position', async () => {
    const custom = { type: 'CustomNotification', createdAt: new Date(2026, 0, 1) }
    const items = [custom, { ...custom, id: '0' }, { ...custom }]
    const context = new MainContainer(container.createChildContainer()).init()
    context.container.registerInstance(TOKENS.NOTIFICATIONS, {
      useNotifications: () => items,
      customNotificationConfig: { title: 'custom title', description: 'custom body', buttonTitle: 'custom button' },
    })

    const tree = render(
      <CustomBasicAppContext container={context}>
        <Home route={{} as any} navigation={{} as any} />
      </CustomBasicAppContext>
    )
    await settle()

    expect(rowTexts(tree)).toEqual(['custom body', 'custom body', 'custom body'])
    expectNoDuplicateKeys()
  })
})
