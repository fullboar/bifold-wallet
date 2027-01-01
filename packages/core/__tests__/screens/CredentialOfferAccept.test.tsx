import { useCredentialById } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord as CredentialRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
} from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { act, render, RenderAPI } from '@testing-library/react-native'
import fs from 'fs'
import path from 'path'
import React from 'react'
import { AccessibilityInfo } from 'react-native'

import CredentialOfferAccept, { CredentialOfferAcceptProps } from '../../src/screens/CredentialOfferAccept'
import { Screens, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
// import timeTravel from '../helpers/timetravel'
import { BasicAppContext } from '../helpers/app'
import {
  expectAdded,
  expectMessage,
  expectNowAndLater,
  idsAskedFor,
  navigationDoubles,
  settle,
  shown,
} from '../helpers/screen'

const credentialId = '123'
const credentialPath = path.join(__dirname, '../fixtures/degree-credential.json')
const credential = JSON.parse(fs.readFileSync(credentialPath, 'utf8'))
const credentialRecord = new CredentialRecord(credential)
// TODO:(jl) Make a fn to revive JSON dates properly and pass to `parse`
credentialRecord.createdAt = new Date(credentialRecord.createdAt)

beforeEach(() => {
  // @ts-expect-error useCredentialById will be replaced with a mock which does have this method
  useCredentialById.mockReturnValue(credentialRecord)
  credentialRecord.state = DidCommCredentialState.OfferReceived
})

describe('CredentialOfferAccept Screen', () => {
  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  test('renders correctly', () => {
    const tree = render(
      <BasicAppContext>
        <CredentialOfferAccept visible={true} credentialId={credentialId} />
      </BasicAppContext>
    )

    const doneButton = tree.queryByTestId(testIdWithKey('Done'))

    expect(tree).toMatchSnapshot()
    expect(doneButton).toBeNull()
    expect(useCredentialById).toBeCalledWith(credentialId)
  })

  test('transitions to taking too delay message', async () => {
    jest.useFakeTimers()
    const tree = render(
      <BasicAppContext>
        <CredentialOfferAccept visible={true} credentialId={credentialId} />
      </BasicAppContext>
    )

    await act(async () => {
      await jest.advanceTimersByTimeAsync(11000)
    })

    const backToHomeButton = tree.getByTestId(testIdWithKey('BackToHome'))
    const doneButton = tree.queryByTestId(testIdWithKey('Done'))

    expect(backToHomeButton).not.toBeNull()
    expect(doneButton).toBeNull()
  })

  test('transitions to offer accepted', () => {
    credentialRecord.state = DidCommCredentialState.CredentialReceived

    const tree = render(
      <BasicAppContext>
        <CredentialOfferAccept visible={true} credentialId={credentialId} />
      </BasicAppContext>
    )

    const doneButton = tree.getByTestId(testIdWithKey('Done'))
    const backToHomeButton = tree.queryByTestId(testIdWithKey('BackToHome'))

    expect(tree).toMatchSnapshot()
    expect(doneButton).not.toBeNull()
    expect(backToHomeButton).toBeNull()
  })
})

type OfferId = 'offer-being-accepted' | 'another-offer'

const offerRecord = (id: OfferId, state: DidCommCredentialState) =>
  new CredentialRecord({
    id,
    state,
    threadId: `${id}-thread`,
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })

const acceptScreen = (props: CredentialOfferAcceptProps) => (
  <BasicAppContext>
    <CredentialOfferAccept {...props} />
  </BasicAppContext>
)

const expectPending = (tree: RenderAPI) => {
  expectMessage(tree, 'CredentialOnTheWay')
  expect(shown(tree, 'BackToHome')).toBe(true)
  expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
  expect(shown(tree, 'Done')).toBe(false)
}

describe('what callers rely on', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let records: Map<string, CredentialRecord>
  let announce: jest.SpyInstance

  const renderPending = async () => {
    records.set('offer-being-accepted', offerRecord('offer-being-accepted', DidCommCredentialState.RequestSent))
    const tree = render(acceptScreen({ visible: true, credentialId: 'offer-being-accepted' }))
    await settle()
    expectPending(tree)
    return tree
  }

  const deliver = async (tree: RenderAPI, state: DidCommCredentialState) => {
    records.set('offer-being-accepted', offerRecord('offer-being-accepted', state))
    tree.rerender(acceptScreen({ visible: true, credentialId: 'offer-being-accepted' }))
    await settle()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    records = new Map([['another-offer', offerRecord('another-offer', DidCommCredentialState.Done)]])
    jest.mocked(useCredentialById).mockImplementation((id: string) => records.get(id))
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
  })

  afterEach(() => {
    announce.mockRestore()
    doubles.restore()
    jest.useRealTimers()
  })

  test('an offer still on its way shows the pending message, and Back to home goes home', async () => {
    const tree = await renderPending()

    expect(shown(tree, 'TakingTooLong')).toBe(false)
    expect(idsAskedFor(useCredentialById)).toEqual(['offer-being-accepted'])
    doubles.expectWentNowhere()

    await doubles.expectPressGoesTo(tree, 'BackToHome', TabStacks.HomeStack, { screen: Screens.Home })
    expectPending(tree)
  })

  test('with no record and without finished only, it is on the way, and Back to home goes home', async () => {
    const tree = render(acceptScreen({ visible: true, credentialId: 'no-such-offer' }))
    await settle()

    expectPending(tree)
    doubles.expectWentNowhere()
    await doubles.expectPressGoesTo(tree, 'BackToHome', TabStacks.HomeStack, { screen: Screens.Home })
  })

  test.each([DidCommCredentialState.CredentialReceived, DidCommCredentialState.Done])(
    'shows the credential as added once the record is %s, and Done opens the credential list',
    async (state) => {
      const tree = await renderPending()

      await deliver(tree, state)

      await expectNowAndLater(() => expectAdded(tree))
      doubles.expectWentNowhere()

      await doubles.expectPressGoesTo(tree, 'Done', TabStacks.CredentialStack, { screen: Screens.Credentials })
    }
  )

  test('says it is taking too long ten seconds after it is shown, until the credential arrives', async () => {
    records.set('offer-being-accepted', offerRecord('offer-being-accepted', DidCommCredentialState.RequestSent))
    const tree = render(acceptScreen({ visible: false, credentialId: 'offer-being-accepted' }))
    await settle(10_000)
    await deliver(tree, DidCommCredentialState.RequestSent)
    expectPending(tree)

    await settle(9_999)

    expect(shown(tree, 'TakingTooLong')).toBe(false)
    expect(announce).not.toHaveBeenCalled()

    await settle(1)

    expectMessage(tree, 'TakingTooLong')
    expect(announce.mock.calls).toEqual([['Connection.TakingTooLong']])

    await deliver(tree, DidCommCredentialState.CredentialReceived)

    await expectNowAndLater(() => expectAdded(tree))
    expect(announce).toHaveBeenCalledTimes(1)
    doubles.expectWentNowhere()
  })

  test('a credential that arrives first is never called slow', async () => {
    const tree = await renderPending()

    await deliver(tree, DidCommCredentialState.CredentialReceived)

    await expectNowAndLater(() => expectAdded(tree))
    expect(announce).not.toHaveBeenCalled()
    doubles.expectWentNowhere()
  })

  test('finished only: an empty id with no record shows the credential as added', async () => {
    const tree = render(acceptScreen({ visible: false, credentialId: '', confirmationOnly: true }))
    await settle()

    expect(shown(tree, 'CredentialOnTheWay')).toBe(false)
    expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
    expect(shown(tree, 'BackToHome')).toBe(false)
    expect(shown(tree, 'Done')).toBe(false)

    tree.rerender(acceptScreen({ visible: true, credentialId: '', confirmationOnly: true }))
    await settle()

    await expectNowAndLater(() => expectAdded(tree))
    expect(announce).not.toHaveBeenCalled()
    expect(idsAskedFor(useCredentialById)).toEqual([''])
    doubles.expectWentNowhere()

    await doubles.expectPressGoesTo(tree, 'Done', TabStacks.CredentialStack, { screen: Screens.Credentials })
  })
})
