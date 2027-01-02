import { Agent } from '@credo-ts/core'
import { Linking } from 'react-native'

import { employeeCard } from '../../../../__tests__/screens/fixtures/openid-credentials'
import {
  employeeMatch,
  identityMatch,
  pexPayload,
  pexRequest,
} from '../../../../__tests__/screens/fixtures/openid-proof-requests'
import { testW3cCredentialRecord } from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import { OpenIDShareError, shareProof } from '../../../modules/openid/resolverProof'
import { OpenId4VPRequestRecord } from '../../../modules/openid/types'
import { createOpenIDProofRequestServices } from '../createOpenIDProofRequestServices'

const request = () => pexRequest() as unknown as OpenId4VPRequestRecord
const selection = {
  employment: { id: employeeCard.id, claimFormat: 'vc+sd-jwt' },
  identity: { id: testW3cCredentialRecord.id, claimFormat: 'ldp_vc' },
}
const payload = () => pexPayload({ employment: employeeMatch(), identity: identityMatch() })
const address = 'https://verifier.example/complete'

describe('createOpenIDProofRequestServices', () => {
  let openURL: jest.SpyInstance
  const accept = jest.fn()
  const agent = { openid4vc: { holder: { acceptOpenId4VpAuthorizationRequest: accept } } } as unknown as Agent

  const send = () => createOpenIDProofRequestServices(agent).sharePresentation(request(), selection)

  const answers = (status: number, body: unknown) => accept.mockResolvedValue({ serverResponse: { status, body } })

  beforeEach(() => {
    jest.clearAllMocks()
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  })

  afterEach(() => {
    openURL.mockRestore()
  })

  test.each([
    { rule: 'with the address', body: { redirect_uri: address }, expected: { redirectUri: address } },
    { rule: 'with none', body: {}, expected: { redirectUri: undefined } },
    { rule: 'with none for a body that is text', body: 'ok', expected: { redirectUri: undefined } },
  ])('sends the selected credentials, resolves $rule, and opens nothing', async ({ body, expected }) => {
    answers(200, body)

    await expect(send()).resolves.toStrictEqual(expected)

    expect(accept.mock.calls).toStrictEqual([[payload()]])
    expect(openURL).not.toHaveBeenCalled()
  })

  test.each([
    {
      rule: 'with the address when the verifier answers with an error',
      given: () => answers(400, { redirect_uri: address }),
      redirectUri: address,
    },
    {
      rule: 'with none when the answer can’t be sent',
      given: () => accept.mockRejectedValue(new Error('no network')),
      redirectUri: undefined,
    },
  ])('rejects with the same message as shareProof, $rule', async ({ given, redirectUri }) => {
    given()
    const expected: Error = await shareProof({
      agent,
      requestRecord: request(),
      selectedProofCredentials: selection,
    }).then(
      () => new Error('resolved'),
      (error) => error
    )
    openURL.mockClear()

    const thrown = await send().then(
      () => undefined,
      (error) => error
    )

    expect(thrown).toBeInstanceOf(OpenIDShareError)
    expect(thrown.message).toBe(expected.message)
    expect(thrown.redirectUri).toBe(redirectUri)
    expect(openURL).not.toHaveBeenCalled()
  })
})
