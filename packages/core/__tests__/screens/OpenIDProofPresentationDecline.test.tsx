import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { Screens, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import {
  collectErrors,
  expectNowAndLater,
  expectSent,
  imageAndResultCommits,
  imageIsOpen,
  navigationDoubles,
  press,
  settle,
  shown,
} from '../helpers/screen'
import { contractorCard, employeeCard, portraitCard } from './fixtures/openid-credentials'
import {
  employeeMatch,
  identityMatch,
  pexPayload,
  pexRequest,
  portraitMatch,
  portraitPexRequest,
  unsatisfiedPexRequest,
} from './fixtures/openid-proof-requests'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

const home = [TabStacks.HomeStack, { screen: Screens.Home }]

describe('OpenIDProofPresentation: declining, dismissing and sending twice', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>

  const renderRequest = async (request: object = pexRequest(), renderScreen: typeof render = render) => {
    const tree = renderScreen(
      <BasicAppContext>
        <OpenIDProofPresentation
          navigation={moves.navigation as never}
          route={{ params: { credential: request } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  const headerText = (tree: RenderAPI) => tree.getByTestId(testIdWithKey('HeaderText'))

  const expectNothingElse = (...except: jest.Mock[]) => {
    moves.expectNoOtherMoves(...except)
    hook.expectWentNowhere()
    expect(raised.errors).toEqual([])
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    moves = routeNavigation()
    hook = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [employeeCard, contractorCard, testW3cCredentialRecord, portraitCard])
    raised = collectErrors()
  })

  afterEach(() => {
    hook.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('Decline asks first; Cancel closes the confirmation, goes nowhere and sends nothing', async () => {
    const tree = await renderRequest()

    await press(tree, 'DeclineCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    expect(tree.getByText('ProofRequest.DeclineTitle')).toBeTruthy()
    expectNothingElse()

    await press(tree, 'CancelDeclineButton')

    await expectNowAndLater(() => {
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      expectNothingElse()
    })
  })

  test('confirming the decline goes Home through the screen’s own parent navigator and sends nothing', async () => {
    const tree = await renderRequest()
    await press(tree, 'DeclineCredentialOffer')

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(moves.parentNavigate.mock.calls).toEqual([home])
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      expectNothingElse(moves.parentNavigate)
    })
  })

  test('#213: Dismiss on a request the wallet can’t answer goes Home and also opens the decline confirmation', async () => {
    const tree = await renderRequest(unsatisfiedPexRequest())
    expect(headerText(tree)).toHaveTextContent('UnsatisfiedProofRequest.InfoBox.Title')
    expect(shown(tree, 'AcceptCredentialOffer')).toBe(false)
    expect(shown(tree, 'DeclineCredentialOffer')).toBe(false)
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)

    await press(tree, 'DismissCredentialOffer')

    await expectNowAndLater(() => {
      expect(moves.parentNavigate.mock.calls).toEqual([home])
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      expectNothingElse(moves.parentNavigate)
    })
  })

  const button = (tree: RenderAPI, key: 'AcceptCredentialOffer' | 'DeclineCredentialOffer') =>
    tree.getByTestId(testIdWithKey(key))

  const payload = () => pexPayload({ employment: employeeMatch(), identity: identityMatch() })

  test('#73: Send shares once, and Send and Decline are off while it does', async () => {
    let finishSharing = () => {}
    apis.acceptPresentation.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSharing = () => resolve({ serverResponse: { status: 200, body: {} } })
      })
    )
    const tree = await renderRequest()

    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'DeclineCredentialOffer')

    await expectNowAndLater(() => {
      expect(button(tree, 'AcceptCredentialOffer')).toBeDisabled()
      expect(button(tree, 'DeclineCredentialOffer')).toBeDisabled()
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()]])
      expectNothingElse()
    })

    finishSharing()
    await settle()

    await expectNowAndLater(() => {
      expectSent(tree)
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()]])
      expectNothingElse()
    })
  })

  test('a failed share turns Send and Decline on again, and each works', async () => {
    apis.acceptPresentation.mockRejectedValueOnce(new Error('stub'))
    const tree = await renderRequest()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(raised.errors).toHaveLength(1)
      expect(button(tree, 'AcceptCredentialOffer')).toBeEnabled()
      expect(button(tree, 'DeclineCredentialOffer')).toBeEnabled()
    })
    expect(raised.errors[0]).toMatchObject({ code: 1027 })

    await press(tree, 'DeclineCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    await press(tree, 'CancelDeclineButton')
    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectSent(tree)
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()], [payload()]])
    })
    expect(raised.errors).toHaveLength(1)
    moves.expectNoOtherMoves()
    hook.expectWentNowhere()
  })

  test('after Cancel, Decline asks again and Send sends once', async () => {
    const tree = await renderRequest()
    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'CancelDeclineButton')

    await press(tree, 'DeclineCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    await press(tree, 'CancelDeclineButton')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectSent(tree)
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([
        [pexPayload({ employment: employeeMatch(), identity: identityMatch() })],
      ])
      expectNothingElse()
    })
  })

  test('an image enlarged while Send is held is removed when the sent view is shown', async () => {
    let finishSharing = () => {}
    apis.acceptPresentation.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSharing = () => resolve({ serverResponse: { status: 200, body: {} } })
      })
    )
    const commits = imageAndResultCommits('SentProofRequest')
    const tree = await renderRequest(portraitPexRequest(), commits.render)
    await press(tree, 'AcceptCredentialOffer')

    fireEvent.press(tree.getByTestId(testIdWithKey('ShowHide')))
    await settle()
    fireEvent.press(tree.getByTestId(testIdWithKey('zoom')))
    await settle()
    expect(imageIsOpen(tree)).toBe(true)
    expect(shown(tree, 'SentProofRequest')).toBe(false)

    finishSharing()
    await settle()

    await expectNowAndLater(() => {
      expect(imageIsOpen(tree)).toBe(false)
      expectSent(tree)
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[pexPayload({ identity: portraitMatch() })]])
      expectNothingElse()
    })
    commits.expectNeverTogether()
  })

  test('Send pressed straight after Decline starts nothing, and works after Cancel', async () => {
    const tree = await renderRequest()
    const send = button(tree, 'AcceptCredentialOffer')
    const decline = button(tree, 'DeclineCredentialOffer')

    // Two presses with nothing awaited between them.
    fireEvent.press(decline)
    fireEvent.press(send)

    await expectNowAndLater(() => {
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      expect(shown(tree, 'SentProofRequest')).toBe(false)
      expectNothingElse()
    })

    await press(tree, 'CancelDeclineButton')
    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectSent(tree)
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()]])
      expectNothingElse()
    })
  })

  test('Decline stays on while its confirmation is open', async () => {
    const tree = await renderRequest()
    await press(tree, 'DeclineCredentialOffer')

    expect(button(tree, 'DeclineCredentialOffer')).toBeEnabled()
    await press(tree, 'DeclineCredentialOffer')

    // Decline toggles, so a press that reaches it closes the confirmation.
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    expectNothingElse()
  })
})
