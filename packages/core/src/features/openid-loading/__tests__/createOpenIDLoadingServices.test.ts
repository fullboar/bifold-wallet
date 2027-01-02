import { refreshCredentialMetadataKey } from '../../../modules/openid/metadata'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldAgent } from '../../../utils/agent'
import { createOpenIDLoadingServices } from '../createOpenIDLoadingServices'

const OFFER = 'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fissuer.example%2Foffer'
const REQUEST = 'openid4vp://?request_uri=https%3A%2F%2Fverifier.example%2Frequest'

const resolvedOffer = {
  credentialOfferPayload: { credential_configuration_ids: ['card'] },
  offeredCredentialConfigurations: { card: { format: 'jwt_vc_json' } },
  metadata: {
    credentialIssuer: {
      credential_issuer: 'https://issuer.example',
      credential_endpoint: 'https://issuer.example/credential',
      authorization_servers: ['https://issuer.example'],
    },
    authorizationServers: [{ issuer: 'https://issuer.example', token_endpoint: 'https://issuer.example/token' }],
  },
}
const resolvedRequest = {
  presentationExchange: { credentialsForRequest: { areRequirementsSatisfied: true, requirements: [] } },
  authorizationRequestPayload: { response_uri: 'https://verifier.example/response' },
}

describe('createOpenIDLoadingServices', () => {
  const record = { id: 'offered', metadata: { set: jest.fn(), get: jest.fn() } }
  const holder = {
    resolveCredentialOffer: jest.fn(),
    requestToken: jest.fn(),
    requestCredentials: jest.fn(),
    resolveOpenId4VpAuthorizationRequest: jest.fn(),
  }
  const logger = new MockLogger()
  const agent = {
    config: { logger },
    openid4vc: { holder },
    modules: { openid4vc: { holder } },
  } as unknown as BifoldAgent
  const retrieveAttestationJWT = jest.fn()
  const services = (settings: { enableAttestation?: boolean; enableHardwareBackedHolderBinding?: boolean } = {}) =>
    createOpenIDLoadingServices(agent, { ...settings, retrieveAttestationJWT })

  beforeEach(() => {
    jest.resetAllMocks()
    holder.resolveCredentialOffer.mockResolvedValue(resolvedOffer)
    holder.requestToken.mockResolvedValue({ accessToken: 'token' })
    holder.requestCredentials.mockResolvedValue({ credentials: [{ record }] })
    holder.resolveOpenId4VpAuthorizationRequest.mockResolvedValue(resolvedRequest)
    retrieveAttestationJWT.mockResolvedValue('attestation')
  })

  test('reads nothing from the agent until a function is called', () => {
    const untouchable = new Proxy({} as BifoldAgent, {
      get: (_, property) => {
        throw new Error(`read ${String(property)}`)
      },
    })
    expect(() => createOpenIDLoadingServices(untouchable, { retrieveAttestationJWT })).not.toThrow()
  })

  test('openOffer gives the offered credential', async () => {
    await expect(services().openOffer(OFFER)).resolves.toBe(record)
    expect(holder.resolveCredentialOffer.mock.calls).toEqual([[OFFER]])
    expect(holder.requestToken).toHaveBeenCalledTimes(1)
    expect(holder.requestCredentials).toHaveBeenCalledTimes(1)
    expect(retrieveAttestationJWT).not.toHaveBeenCalled()
    expect(record.metadata.set).not.toHaveBeenCalledWith(refreshCredentialMetadataKey, expect.anything())
  })

  test('with attestation on, openOffer sends the stored attestation', async () => {
    await services({ enableAttestation: true }).openOffer(OFFER)
    expect(retrieveAttestationJWT.mock.calls).toEqual([[agent]])
    expect(holder.requestToken.mock.calls[0][0]).toMatchObject({ walletAttestationJwt: 'attestation' })
  })

  test.each([
    [true, ['ES256']],
    [false, ['EdDSA', 'ES256']],
  ])('with hardware-backed holder binding %s, openOffer allows %j', async (enableHardwareBackedHolderBinding, algs) => {
    await services({ enableHardwareBackedHolderBinding }).openOffer(OFFER)
    expect(holder.requestCredentials.mock.calls[0][0]).toMatchObject({
      allowedProofOfPossessionSignatureAlgorithms: algs,
    })
  })

  test('a refresh token is kept on the credential', async () => {
    holder.requestToken.mockResolvedValue({ accessToken: 'token', refreshToken: 'refresh' })
    await services().openOffer(OFFER)
    expect(record.metadata.set).toHaveBeenCalledWith(
      refreshCredentialMetadataKey,
      expect.objectContaining({ refreshToken: 'refresh', credentialConfigurationId: 'card', tokenBinding: 'Bearer' })
    )
  })

  test.each([
    ['the link', () => holder.resolveCredentialOffer, [] as jest.Mock[]],
    ['the token', () => holder.requestToken, []],
    ['the credential', () => holder.requestCredentials, []],
  ])('openOffer passes on a rejection for %s', async (_, step) => {
    const error = new Error('refused')
    step().mockRejectedValue(error)
    await expect(services().openOffer(OFFER)).rejects.toBe(error)
  })

  test('openPresentationRequest gives the request', async () => {
    await expect(services().openPresentationRequest(REQUEST)).resolves.toMatchObject({
      ...resolvedRequest,
      type: 'OpenId4VPRequestRecord',
      verifierHostName: 'verifier.example',
      createdAt: expect.any(Date),
    })
    expect(holder.resolveOpenId4VpAuthorizationRequest.mock.calls).toEqual([[REQUEST]])
    expect(holder.resolveCredentialOffer).not.toHaveBeenCalled()
  })

  test("Bifold's own log lines carry neither the offer link nor the request link", async () => {
    await services().openOffer(OFFER)
    await services().openPresentationRequest(REQUEST)

    const lines = JSON.stringify(
      Object.values(logger).flatMap((method) => (jest.isMockFunction(method) ? method.mock.calls : []))
    )

    expect(lines).not.toContain(OFFER)
    expect(lines).not.toContain(REQUEST)
    expect(lines).not.toContain('issuer.example')
    expect(lines).not.toContain('verifier.example')
  })

  test('openPresentationRequest passes a rejection on', async () => {
    const error = new Error('refused')
    holder.resolveOpenId4VpAuthorizationRequest.mockRejectedValue(error)
    await expect(services().openPresentationRequest(REQUEST)).rejects.toBe(error)
  })
})
