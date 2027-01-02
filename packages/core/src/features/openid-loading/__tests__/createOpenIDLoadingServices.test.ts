import { inspect } from 'util'

import { refreshCredentialMetadataKey } from '../../../modules/openid/metadata'
import * as offerResolve from '../../../modules/openid/offerResolve'
import { RefreshStatus } from '../../../modules/openid/refresh/types'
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
      authorization_servers: ['https://listed.example'],
      credential_configurations_supported: { card: { format: 'jwt_vc_json' } },
    },
    authorizationServers: [{ issuer: 'https://auth-server.example', token_endpoint: 'https://issuer.example/token' }],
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
  const genericRecords = { findById: jest.fn() }
  const agent = {
    config: { logger },
    genericRecords,
    openid4vc: { holder },
    modules: { openid4vc: { holder } },
  } as unknown as BifoldAgent
  const retrieveAttestationJWT = jest.fn()
  const services = (settings: { enableAttestation?: boolean; enableHardwareBackedHolderBinding?: boolean } = {}) =>
    createOpenIDLoadingServices(agent, { ...settings, retrieveAttestationJWT })

  // Everything any logger method was given, with errors shown in full.
  const logged = () =>
    inspect(
      Object.values(logger).flatMap((method) => (jest.isMockFunction(method) ? method.mock.calls : [])),
      { depth: null, breakLength: Infinity }
    )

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
    expect(retrieveAttestationJWT).not.toHaveBeenCalled()
    expect(record.metadata.set).not.toHaveBeenCalledWith(refreshCredentialMetadataKey, expect.anything())
  })

  test('openOffer hands the offer to the token request, and its response to the credential request', async () => {
    const dpop = { alg: 'ES256', jwk: { toJson: () => ({}) }, nonce: 'fake-dpop-nonce' }
    holder.requestToken.mockResolvedValue({ accessToken: 'fake-access-token', cNonce: 'fake-c-nonce', dpop })

    await services().openOffer(OFFER)

    expect(holder.requestToken.mock.calls[0][0].resolvedCredentialOffer).toBe(resolvedOffer)
    expect(holder.requestCredentials.mock.calls[0][0]).toMatchObject({
      resolvedCredentialOffer: resolvedOffer,
      accessToken: 'fake-access-token',
      cNonce: 'fake-c-nonce',
    })
    expect(holder.requestCredentials.mock.calls[0][0].dpop).toBe(dpop)
  })

  test('with attestation on, openOffer sends the stored attestation', async () => {
    await services({ enableAttestation: true }).openOffer(OFFER)
    expect(retrieveAttestationJWT.mock.calls).toEqual([[agent]])
    expect(holder.requestToken.mock.calls[0][0]).toMatchObject({ walletAttestationJwt: 'attestation' })
  })

  test('with a reader given, openOffer reads no stored attestation itself', async () => {
    await services({ enableAttestation: true }).openOffer(OFFER)
    expect(genericRecords.findById).not.toHaveBeenCalled()
  })

  test('without a reader, openOffer sends the stored attestation', async () => {
    genericRecords.findById.mockResolvedValue({ content: { attestationJwt: 'stored-marker' } })

    await createOpenIDLoadingServices(agent, { enableAttestation: true }).openOffer(OFFER)

    expect(genericRecords.findById.mock.calls).toEqual([['walletAttestStorage']])
    expect(holder.requestToken.mock.calls[0][0]).toMatchObject({ walletAttestationJwt: 'stored-marker' })
  })

  test('with attestation off, openOffer reads no attestation', async () => {
    await services({ enableAttestation: false }).openOffer(OFFER)
    await createOpenIDLoadingServices(agent, { enableAttestation: false }).openOffer(OFFER)

    expect(retrieveAttestationJWT).not.toHaveBeenCalled()
    expect(genericRecords.findById).not.toHaveBeenCalled()
  })

  test('without a reader, openOffer logs nothing more when it reads the stored attestation', async () => {
    await services({ enableAttestation: true }).openOffer(OFFER)
    const loggedWithReader = logged()
    jest.clearAllMocks()
    genericRecords.findById.mockResolvedValue({ content: { attestationJwt: 'stored-marker' } })

    await createOpenIDLoadingServices(agent, { enableAttestation: true }).openOffer(OFFER)

    expect(genericRecords.findById).toHaveBeenCalled()
    expect(logged()).toBe(loggedWithReader)
  })

  test('openOffer asks for no attestation when the offer cannot be resolved', async () => {
    const error = new Error('refused')
    holder.resolveCredentialOffer.mockRejectedValue(error)

    await expect(services({ enableAttestation: true }).openOffer(OFFER)).rejects.toBe(error)
    await expect(createOpenIDLoadingServices(agent, { enableAttestation: true }).openOffer(OFFER)).rejects.toBe(error)

    expect(retrieveAttestationJWT).not.toHaveBeenCalled()
    expect(genericRecords.findById).not.toHaveBeenCalled()
  })

  test.each([
    ['there is no stored record', () => genericRecords.findById.mockResolvedValue(null)],
    ['the stored token is empty', () => genericRecords.findById.mockResolvedValue({ content: { attestationJwt: '' } })],
    ['the read fails', () => genericRecords.findById.mockRejectedValue(new Error('marker text'))],
  ])('without a reader, openOffer stops before the token request when %s', async (_, stored) => {
    stored()
    const open = createOpenIDLoadingServices(agent, { enableAttestation: true }).openOffer(OFFER)

    await expect(open).rejects.toStrictEqual(new Error('Error retrieving attestation JWT'))
    expect(holder.requestToken).not.toHaveBeenCalled()
    expect(logged()).not.toContain('attestation')
    expect(logged()).not.toContain('marker text')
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

  const jwk = { kty: 'EC', crv: 'P-256', x: 'fake-x', y: 'fake-y' }

  test.each([
    ['Bearer', undefined, undefined],
    [
      'DPoP',
      { alg: 'ES256', jwk: { toJson: () => jwk }, nonce: 'fake-nonce' },
      { alg: 'ES256', jwk, nonce: 'fake-nonce' },
    ],
  ])('a refresh token is kept on the credential, with %s binding', async (tokenBinding, dpop, keptDpop) => {
    holder.requestToken.mockResolvedValue({
      accessToken: 'fake-access-token',
      refreshToken: 'fake-refresh-token',
      authorizationServer: 'https://auth.example',
      dpop,
    })
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000)

    await services().openOffer(OFFER)
    now.mockRestore()

    const kept = record.metadata.set.mock.calls.filter(([key]) => key === refreshCredentialMetadataKey)
    expect(kept).toHaveLength(1)
    expect(kept[0][1]).toEqual({
      tokenEndpoint: 'https://issuer.example/token',
      refreshToken: 'fake-refresh-token',
      authorizationServer: 'https://auth.example',
      issuerMetadataCache: {
        credential_issuer: 'https://auth-server.example',
        credential_endpoint: 'https://issuer.example/credential',
        token_endpoint: 'https://issuer.example/token',
        authorization_servers: ['https://listed.example'],
        credential_configurations_supported: { card: { format: 'jwt_vc_json' } },
      },
      credentialIssuer: 'https://auth-server.example',
      credentialConfigurationId: 'card',
      tokenBinding,
      dpop: keptDpop,
      lastCheckedAt: 1000,
      lastCheckResult: RefreshStatus.Valid,
      attemptCount: 0,
      resolvedCredentialOffer: resolvedOffer,
    })
  })

  test.each([
    ['step 1', () => holder.resolveCredentialOffer],
    ['step 2', () => holder.requestToken],
    ['step 3', () => holder.requestCredentials],
  ])('openOffer passes on a rejection from %s', async (_, step) => {
    const error = new Error('refused')
    step().mockRejectedValue(error)
    await expect(services().openOffer(OFFER)).rejects.toBe(error)
  })

  test('an offer that names no credential configuration is rejected', async () => {
    // Stands in for the later step, which would reject such an offer too.
    const receive = jest.spyOn(offerResolve, 'receiveCredentialFromOpenId4VciOffer').mockResolvedValue(record as never)
    holder.resolveCredentialOffer.mockResolvedValue({
      ...resolvedOffer,
      credentialOfferPayload: { credential_configuration_ids: [] },
      offeredCredentialConfigurations: {},
    })

    await expect(services().openOffer(OFFER)).rejects.toBeInstanceOf(Error)
    receive.mockRestore()
  })

  test('an offer whose authorization server has no issuer is rejected', async () => {
    holder.resolveCredentialOffer.mockResolvedValue({
      ...resolvedOffer,
      metadata: {
        ...resolvedOffer.metadata,
        authorizationServers: [{ token_endpoint: 'https://issuer.example/token' }],
      },
    })

    await expect(services().openOffer(OFFER)).rejects.toBeInstanceOf(Error)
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

  test('Bifold writes no OpenID link to the log', async () => {
    await services().openOffer(OFFER)
    await services().openPresentationRequest(REQUEST)

    expect(logged()).not.toContain(OFFER)
    expect(logged()).not.toContain(REQUEST)
    expect(logged()).not.toContain('issuer.example')
    expect(logged()).not.toContain('verifier.example')
  })

  test.each([
    {
      link: 'an offer link',
      step: () => holder.resolveCredentialOffer,
      open: () => services().openOffer(OFFER),
      uri: OFFER,
    },
    {
      link: 'a request link',
      step: () => holder.resolveOpenId4VpAuthorizationRequest,
      open: () => services().openPresentationRequest(REQUEST),
      uri: REQUEST,
    },
  ])('Bifold writes no OpenID link to the log when $link cannot be opened', async ({ step, open, uri }) => {
    step().mockRejectedValue(new Error('marker text'))

    await expect(open()).rejects.toBeInstanceOf(Error)

    expect(logged()).not.toContain('marker text')
    expect(logged()).not.toContain(uri)
  })

  test('openPresentationRequest passes a rejection on', async () => {
    const error = new Error('refused')
    holder.resolveOpenId4VpAuthorizationRequest.mockRejectedValue(error)
    await expect(services().openPresentationRequest(REQUEST)).rejects.toBe(error)
  })
})
