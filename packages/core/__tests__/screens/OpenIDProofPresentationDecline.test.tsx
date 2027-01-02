import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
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
  navigationDoubles,
  press,
  settle,
  shown,
  waitForLateCalls,
} from '../helpers/screen'
import { contractorCard, employeeCard } from './fixtures/openid-credentials'
import {
  employeeMatch,
  identityMatch,
  pexPayload,
  pexRequest,
  unsatisfiedPexRequest,
} from './fixtures/openid-proof-requests'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

const home = [TabStacks.HomeStack, { screen: Screens.Home }]

describe('OpenIDProofPresentation: declining, dismissing and sending twice', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>

  const renderRequest = async (request: object = pexRequest()) => {
    const tree = render(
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
    apis = addOpenIdApis(useAgent(), [employeeCard, contractorCard, testW3cCredentialRecord])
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

  test('#73: Send runs a second time after the decline confirmation is opened and cancelled while the first is in progress', async () => {
    const payload = () => pexPayload({ employment: employeeMatch(), identity: identityMatch() })
    apis.acceptPresentation.mockReturnValueOnce(new Promise(() => {}))
    const tree = await renderRequest()

    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'AcceptCredentialOffer')
    await waitForLateCalls()
    expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()]])

    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'CancelDeclineButton')
    await expectNowAndLater(() => expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()]]))
    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload()], [payload()]])
    })
    expectNothingElse()
  })
})
