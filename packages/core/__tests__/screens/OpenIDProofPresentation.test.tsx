import { useAgent, useCredentialById, useProofById } from '@bifold/react-hooks'
import { ClaimFormat } from '@credo-ts/core'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import {
  collectErrors,
  idsAskedFor,
  navigationDoubles,
  press,
  settle,
  shown,
  waitForLateCalls,
} from '../helpers/screen'
import {
  difPexCredentialsForRequest,
  testPresentationDefinition1,
  testW3cCredentialRecord,
} from './fixtures/w3c-proof-request'

const request = () => ({
  type: 'OpenId4VPRequestRecord',
  verifierHostName: 'verifier.example',
  authorizationRequestPayload: { response_uri: 'https://verifier.example/response', nonce: 'request-nonce' },
  presentationExchange: {
    definition: testPresentationDefinition1,
    credentialsForRequest: {
      ...difPexCredentialsForRequest,
      requirements: [difPexCredentialsForRequest.requirements[0]],
    },
  },
})

const expectNoAcceptScreen = (tree: RenderAPI) => {
  expect(shown(tree, 'SendingProofRequest')).toBe(false)
  expect(shown(tree, 'SentProofRequest')).toBe(false)
}

const expectSent = (tree: RenderAPI) => {
  expect(shown(tree, 'SentProofRequest')).toBe(true)
  expect(shown(tree, 'BackToHome')).toBe(true)
  expect(shown(tree, 'SendingProofRequest')).toBe(false)
  expect(shown(tree, 'Done')).toBe(false)
}

// The Send button without Dismiss: the credential loaded and is selected.
const expectReadyToSend = (tree: RenderAPI) => {
  expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
  expect(shown(tree, 'DismissCredentialOffer')).toBe(false)
}

describe('OpenIDProofPresentation Screen', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>

  const renderRequest = async () => {
    const tree = render(
      <BasicAppContext>
        <OpenIDProofPresentation
          navigation={doubles.navigation as never}
          route={{ params: { credential: request() } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    expectReadyToSend(tree)
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [testW3cCredentialRecord])
    raised = collectErrors()
  })

  afterEach(() => {
    doubles.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('sharing sends the selected credential for this request, then shows it as sent', async () => {
    let finishSharing = () => {}
    apis.acceptPresentation.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSharing = () => resolve({ serverResponse: { status: 200, body: {} } })
      })
    )
    const tree = await renderRequest()

    expect(idsAskedFor(apis.getById)).toEqual(['8eba4449-8a85-4954-b11c-e0590f39cbdb'])
    expectNoAcceptScreen(tree)
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    doubles.expectWentNowhere()

    await press(tree, 'AcceptCredentialOffer')

    expect(apis.acceptPresentation.mock.calls).toStrictEqual([
      [
        {
          authorizationRequestPayload: { response_uri: 'https://verifier.example/response', nonce: 'request-nonce' },
          presentationExchange: {
            credentials: { age: [{ claimFormat: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord }] },
          },
          dcql: undefined,
          origin: undefined,
        },
      ],
    ])
    expect(testW3cCredentialRecord.id).toBe('8eba4449-8a85-4954-b11c-e0590f39cbdb')
    expectNoAcceptScreen(tree)

    finishSharing()
    await waitForLateCalls()

    expectSent(tree)
    expect(idsAskedFor(useProofById)).toEqual([''])
    expect(useCredentialById).not.toHaveBeenCalled()
    expect(apis.acceptPresentation).toHaveBeenCalledTimes(1)
    expect(raised.errors).toEqual([])
    doubles.expectWentNowhere()
  })

  test('Back to home on the sent screen goes home through the hook’s parent', async () => {
    const tree = await renderRequest()
    await press(tree, 'AcceptCredentialOffer')
    expectSent(tree)
    doubles.expectWentNowhere()

    await press(tree, 'BackToHome')

    doubles.expectWentOnlyTo(doubles.hookParentNavigate, TabStacks.HomeStack, { screen: Screens.Home })
  })

  test('a failed share reports error 1027 and shows no sent screen', async () => {
    apis.acceptPresentation.mockRejectedValueOnce(new Error('share failed'))
    const tree = await renderRequest()

    await press(tree, 'AcceptCredentialOffer')

    expect(apis.acceptPresentation).toHaveBeenCalledTimes(1)
    expect(raised.errors).toHaveLength(1)
    expect(raised.errors[0]).toMatchObject({
      code: 1027,
      title: 'Error.Title1027',
      description: 'Error.Message1027',
      message: 'Error accepting proof request. share failed',
    })
    expectNoAcceptScreen(tree)
    expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
    doubles.expectWentNowhere()
  })
})
