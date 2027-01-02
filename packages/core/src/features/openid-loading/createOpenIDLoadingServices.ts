import { Agent } from '@credo-ts/core'

import { setRefreshCredentialMetadata, temporaryMetaVanillaObject } from '../../modules/openid/metadata'
import {
  acquirePreAuthorizedAccessToken,
  receiveCredentialFromOpenId4VciOffer,
  resolveOpenId4VciOffer,
} from '../../modules/openid/offerResolve'
import { RefreshStatus } from '../../modules/openid/refresh/types'
import { getCredentialsForProofRequest } from '../../modules/openid/resolverProof'
import { getCredentialConfigurationIds } from '../../modules/openid/utils/utils'
import { BifoldAgent } from '../../utils/agent'

import { OpenIDLoadingServices } from './useOpenIDLoadingViewModel'

export type OpenIDOfferSettings = {
  enableAttestation?: boolean
  enableHardwareBackedHolderBinding?: boolean
  /** Asked only when `enableAttestation` is on. */
  retrieveAttestationJWT: (agent: Agent) => Promise<string>
}

const openOffer = async (
  agent: BifoldAgent,
  uri: string,
  { enableAttestation, enableHardwareBackedHolderBinding, retrieveAttestationJWT }: OpenIDOfferSettings
) => {
  const resolvedCredentialOffer = await resolveOpenId4VciOffer({
    agent: agent,
    uri: uri,
  })

  let walletAttestationJwt: string | undefined
  if (enableAttestation) walletAttestationJwt = await retrieveAttestationJWT(agent)

  const authServers = resolvedCredentialOffer.metadata.credentialIssuer.authorization_servers
  const authServer = resolvedCredentialOffer.metadata.authorizationServers[0]
  const credentialIssuer = authServer.issuer
  const issuerMetadata = resolvedCredentialOffer.metadata.credentialIssuer
  const configID = getCredentialConfigurationIds(resolvedCredentialOffer)?.[0]
  const tokenEndpoint = authServer?.token_endpoint
  const credentialEndpoint = issuerMetadata.credential_endpoint

  if (!configID) {
    throw new Error('No credential configuration ID found in the credential offer metadata')
  }
  if (!credentialIssuer) {
    throw new Error('No credential issuer found in the credential offer metadata')
  }

  const tokenResponse = await acquirePreAuthorizedAccessToken({
    agent,
    resolvedCredentialOffer,
    ...(enableAttestation ? { walletAttestationJwt: walletAttestationJwt } : {}),
  })
  const refreshToken = tokenResponse.refreshToken

  temporaryMetaVanillaObject.tokenResponse = tokenResponse

  const credential = await receiveCredentialFromOpenId4VciOffer({
    agent,
    resolvedCredentialOffer,
    tokenResponse: tokenResponse,
    enableHardwareBackedHolderBinding,
  })

  if (refreshToken) {
    setRefreshCredentialMetadata(credential, {
      tokenEndpoint: tokenEndpoint,
      refreshToken: refreshToken,
      authorizationServer: tokenResponse.authorizationServer,
      issuerMetadataCache: {
        credential_issuer: credentialIssuer,
        credential_endpoint: credentialEndpoint,
        token_endpoint: tokenEndpoint,
        authorization_servers: authServers,
        credential_configurations_supported: issuerMetadata?.credential_configurations_supported,
      },
      credentialIssuer: credentialIssuer,
      credentialConfigurationId: configID,
      tokenBinding: tokenResponse.dpop ? 'DPoP' : 'Bearer',
      dpop: tokenResponse.dpop
        ? {
            alg: tokenResponse.dpop.alg,
            jwk: tokenResponse.dpop.jwk.toJson(),
            nonce: tokenResponse.dpop.nonce,
          }
        : undefined,
      lastCheckedAt: Date.now(),
      lastCheckResult: RefreshStatus.Valid,
      attemptCount: 0,
      resolvedCredentialOffer: resolvedCredentialOffer,
    })
  }

  return credential
}

export const createOpenIDLoadingServices = (
  agent: BifoldAgent,
  settings: OpenIDOfferSettings
): OpenIDLoadingServices => ({
  openOffer: (uri) => openOffer(agent, uri, settings),
  openPresentationRequest: (uri) => getCredentialsForProofRequest({ agent, request: uri }),
})
