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
import { OpenIDShareError } from '../../../modules/openid/resolverProof'
import { OpenId4VPRequestRecord } from '../../../modules/openid/types'
import { createOpenIDProofRequestServices } from '../createOpenIDProofRequestServices'

const request = () => pexRequest() as unknown as OpenId4VPRequestRecord
const selection = {
  employment: { id: employeeCard.id, claimFormat: 'vc+sd-jwt' },
  identity: { id: testW3cCredentialRecord.id, claimFormat: 'ldp_vc' },
}
const payload = () => pexPayload({ employment: employeeMatch(), identity: identityMatch() })
const address = 'https://verifier.example/complete'
const marker = 'marker-7f3a'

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
      rule: 'a selection that doesn’t fit the request',
      given: () => {},
      selected: { employment: selection.employment },
      failure: { reason: 'selection-mismatch' },
      redirectUri: undefined,
    },
    {
      rule: 'an answer that can’t be sent',
      given: () => accept.mockRejectedValue(new TypeError(marker)),
      selected: selection,
      failure: { reason: 'not-sent', className: 'TypeError' },
      redirectUri: undefined,
    },
    {
      rule: 'a verifier that answers with an error',
      given: () => answers(400, { redirect_uri: address, error: marker }),
      selected: selection,
      failure: { reason: 'refused', status: 400 },
      redirectUri: address,
    },
  ])('rejects with the reason, and opens nothing, for $rule', async ({ given, selected, failure, redirectUri }) => {
    given()

    const thrown = await createOpenIDProofRequestServices(agent)
      .sharePresentation(request(), selected)
      .then(
        () => undefined,
        (error) => error
      )

    expect(thrown).toBeInstanceOf(OpenIDShareError)
    expect(thrown.failure).toStrictEqual(failure)
    expect(thrown.redirectUri).toBe(redirectUri)
    expect(thrown.message).not.toContain(marker)
    expect(openURL).not.toHaveBeenCalled()
  })
})
