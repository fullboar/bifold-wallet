import { useProofById } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofRole, DidCommProofState } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import ProofRequestAccept, { ProofRequestAcceptProps } from '../../src/screens/ProofRequestAccept'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'
import {
  expectMessage,
  expectNowAndLater,
  expectSent,
  idsAskedFor,
  navigationDoubles,
  settle,
  shown,
  waitForLateCalls,
} from '../helpers/screen'

type ProofId = 'proof-being-sent' | 'another-proof'

const proofRecord = (id: ProofId, state: DidCommProofState) =>
  new DidCommProofExchangeRecord({
    id,
    state,
    threadId: `${id}-thread`,
    protocolVersion: 'v2',
    role: DidCommProofRole.Prover,
  })

const acceptScreen = (props: ProofRequestAcceptProps) => (
  <BasicAppContext>
    <ProofRequestAccept {...props} />
  </BasicAppContext>
)

const expectSending = (tree: RenderAPI) => {
  expectMessage(tree, 'SendingProofRequest')
  expect(shown(tree, 'BackToHome')).toBe(true)
  expect(shown(tree, 'SentProofRequest')).toBe(false)
  expect(shown(tree, 'Done')).toBe(false)
}

const expectNothingShown = (tree: RenderAPI) => {
  expect(shown(tree, 'SendingProofRequest')).toBe(false)
  expect(shown(tree, 'SentProofRequest')).toBe(false)
  expect(shown(tree, 'BackToHome')).toBe(false)
}

describe('ProofRequestAccept Screen', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let records: Map<string, DidCommProofExchangeRecord>

  const renderSending = async () => {
    records.set('proof-being-sent', proofRecord('proof-being-sent', DidCommProofState.RequestReceived))
    const tree = render(acceptScreen({ visible: true, proofId: 'proof-being-sent' }))
    await settle()
    expectSending(tree)
    return tree
  }

  const deliver = async (tree: RenderAPI, state: DidCommProofState) => {
    records.set('proof-being-sent', proofRecord('proof-being-sent', state))
    tree.rerender(acceptScreen({ visible: true, proofId: 'proof-being-sent' }))
    await settle()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    records = new Map([['another-proof', proofRecord('another-proof', DidCommProofState.Done)]])
    jest.mocked(useProofById).mockImplementation((id: string) => records.get(id))
  })

  afterEach(() => {
    doubles.restore()
    jest.useRealTimers()
  })

  test('shows the sending message while the request is unanswered', async () => {
    const tree = await renderSending()
    await waitForLateCalls()

    expectSending(tree)
    expect(idsAskedFor(useProofById)).toEqual(['proof-being-sent'])
    doubles.expectWentNowhere()
  })

  test.each([DidCommProofState.PresentationSent, DidCommProofState.Done])(
    'shows the sent message once the record is %s',
    async (state) => {
      const tree = await renderSending()

      await deliver(tree, state)

      await expectNowAndLater(() => expectSent(tree))
      doubles.expectWentNowhere()
    }
  )

  test.each(['while sending', 'once sent'])('Back to home %s goes to the home tab through the parent', async (when) => {
    const tree = await renderSending()
    if (when === 'once sent') {
      await deliver(tree, DidCommProofState.PresentationSent)
      expectSent(tree)
    }
    doubles.expectWentNowhere()

    await doubles.expectPressGoesTo(tree, 'BackToHome', TabStacks.HomeStack, { screen: Screens.Home })
  })

  test('with no record and without finished only, it is sending, and Back to home goes home', async () => {
    const tree = render(acceptScreen({ visible: true, proofId: 'no-such-proof' }))
    await settle()

    expectSending(tree)
    doubles.expectWentNowhere()
    await doubles.expectPressGoesTo(tree, 'BackToHome', TabStacks.HomeStack, { screen: Screens.Home })
  })

  test('shows nothing while hidden, even for a sent record', async () => {
    records.set('proof-being-sent', proofRecord('proof-being-sent', DidCommProofState.Done))

    const tree = render(acceptScreen({ visible: false, proofId: 'proof-being-sent' }))
    await waitForLateCalls()

    expectNothingShown(tree)
    doubles.expectWentNowhere()
  })

  test('finished only: an empty id with no record shows the sent message', async () => {
    const tree = render(acceptScreen({ visible: false, proofId: '', confirmationOnly: true }))
    await settle()
    expectNothingShown(tree)

    tree.rerender(acceptScreen({ visible: true, proofId: '', confirmationOnly: true }))
    await settle()

    await expectNowAndLater(() => expectSent(tree))
    expect(idsAskedFor(useProofById)).toEqual([''])
    doubles.expectWentNowhere()

    await doubles.expectPressGoesTo(tree, 'BackToHome', TabStacks.HomeStack, { screen: Screens.Home })
  })
})
