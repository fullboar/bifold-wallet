import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Linking } from 'react-native'
import { inspect } from 'util'

import { TOKENS, useServices } from '../../src/container-api'
import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { MockLogger } from '../../src/testing/MockLogger'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import {
  collectErrors,
  expectNowAndLater,
  expectSent,
  navigationDoubles,
  press,
  settle,
  shown,
} from '../helpers/screen'
import { contractorCard, employeeCard } from './fixtures/openid-credentials'
import { identityMatch, pexRequest } from './fixtures/openid-proof-requests'
import { testW3cCredentialRecord, testW3cCredentialRecord2 } from './fixtures/w3c-proof-request'

const address = 'https://verifier.example/complete'
const marker = 'marker-7f3a'

describe('OpenIDProofPresentation: the verifier’s address and a request that can’t be loaded', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>
  let openURL: jest.SpyInstance
  let logger: MockLogger

  const LoggerProbe = () => {
    const [registered] = useServices([TOKENS.UTIL_LOGGER])
    logger = registered as MockLogger
    return null
  }

  const renderRequest = async (request: object = pexRequest()) => {
    const tree = render(
      <BasicAppContext>
        <LoggerProbe />
        <OpenIDProofPresentation
          navigation={moves.navigation as never}
          route={{ params: { credential: request } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  const answerWithAddress = (status: number) =>
    apis.acceptPresentation.mockResolvedValueOnce({ serverResponse: { status, body: { redirect_uri: address } } })

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    moves = routeNavigation()
    hook = navigationDoubles(useNavigation())
    raised = collectErrors()
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
    apis = addOpenIdApis(useAgent(), [employeeCard, contractorCard, testW3cCredentialRecord])
  })

  afterEach(() => {
    openURL.mockRestore()
    hook.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('opens the address the verifier returned, once, and shows the sent view', async () => {
    answerWithAddress(200)
    const tree = await renderRequest()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(openURL.mock.calls).toEqual([[address]])
      expectSent(tree)
      expect(raised.errors).toEqual([])
      moves.expectNoOtherMoves()
      hook.expectWentNowhere()
    })
  })

  test('with a verifier’s error, opens the address and raises 1027', async () => {
    answerWithAddress(400)
    const tree = await renderRequest()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(openURL.mock.calls).toEqual([[address]])
      expect(raised.errors).toEqual([expect.objectContaining({ code: 1027 })])
      expect(shown(tree, 'SentProofRequest')).toBe(false)
    })
  })

  test.each([
    {
      rule: 'the send rejects',
      given: () => apis.acceptPresentation.mockRejectedValueOnce(new TypeError(marker)),
      message: "The answer couldn't be built or sent: TypeError.",
    },
    {
      rule: 'the verifier answers with an error',
      given: () =>
        apis.acceptPresentation.mockResolvedValueOnce({ serverResponse: { status: 400, body: { error: marker } } }),
      message: 'The verifier answered with an error: status 400.',
    },
  ])('raises 1027 with a fixed message when $rule', async ({ given, message }) => {
    given()
    const tree = await renderRequest()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(raised.errors).toEqual([expect.objectContaining({ code: 1027, message })])
      const logged = [logger.error.mock.calls, logger.warn.mock.calls, logger.info.mock.calls, logger.debug.mock.calls]
      // `inspect`, because JSON leaves out an error's message.
      expect(inspect([raised.errors, logged], { depth: 10 })).not.toContain(marker)
    })
  })

  test.each([
    {
      rule: 'throws',
      fail: () =>
        openURL.mockImplementationOnce(() => {
          throw new TypeError(address)
        }),
    },
    { rule: 'rejects', fail: () => openURL.mockRejectedValueOnce(new TypeError(address)) },
  ])('an address whose opening $rule raises nothing, and is logged without the address', async ({ fail }) => {
    answerWithAddress(200)
    fail()
    const tree = await renderRequest()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectSent(tree)
      expect(raised.errors).toEqual([])
      expect(logger.error.mock.calls).toEqual([
        ['Failed to open the address from a verifier', { errorName: 'TypeError' }],
      ])
    })
  })

  test('opens the picker with the loaded alternatives only', async () => {
    apis.remove()
    apis = addOpenIdApis(useAgent(), [employeeCard, testW3cCredentialRecord, testW3cCredentialRecord2])
    const request = pexRequest()
    const [employment] = request.presentationExchange.credentialsForRequest.requirements
    employment.submissionEntry[0].verifiableCredentials.push({
      ...identityMatch(),
      credentialRecord: testW3cCredentialRecord2,
    })
    const tree = await renderRequest(request)

    fireEvent.press(tree.getByText('ProofRequest.UseDifferentCard'))
    await settle()

    const [[route, { altCredIDs }]] = moves.navigate.mock.calls
    expect(route).toBe(Screens.OpenIDProofCredentialSelect)
    expect(altCredIDs.map(({ id }: { id: string }) => id)).toEqual([employeeCard.id, testW3cCredentialRecord2.id])
  })

  test('a selected credential that can’t be loaded raises 1043 once; Dismiss goes Home', async () => {
    apis.remove()
    apis = addOpenIdApis(useAgent(), [testW3cCredentialRecord])
    const tree = await renderRequest()

    await expectNowAndLater(() => {
      expect(raised.errors).toEqual([expect.objectContaining({ code: 1043, message: 'CredentialNotFoundError' })])
      expect(shown(tree, 'AcceptCredentialOffer')).toBe(false)
      expect(shown(tree, 'DeclineCredentialOffer')).toBe(false)
    })

    await press(tree, 'DismissCredentialOffer')

    await expectNowAndLater(() => {
      expect(moves.parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expect(raised.errors).toHaveLength(1)
      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      moves.expectNoOtherMoves(moves.parentNavigate)
      hook.expectWentNowhere()
    })
  })
})
