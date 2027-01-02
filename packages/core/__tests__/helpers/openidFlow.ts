import { useAgent } from '@bifold/react-hooks'

import { OpenIDCredentialRecord } from '../../src/modules/openid/credentialRecord'
import { credentialRegistry } from '../../src/modules/openid/refresh/registry'

export const OFFER_URI = 'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fissuer.example%2Foffer'
export const REQUEST_URI = 'openid4vp://?request_uri=https%3A%2F%2Fverifier.example%2Frequest'

export const resolvedRequest = {
  presentationExchange: { credentialsForRequest: { areRequirementsSatisfied: true, requirements: [] } },
  authorizationRequestPayload: { response_uri: 'https://verifier.example/response' },
}

export const resolvedOffer = (notificationEndpoint?: string) => ({
  credentialOfferPayload: { credential_configuration_ids: ['card'] },
  offeredCredentialConfigurations: { card: { format: 'jwt_vc_json' } },
  metadata: {
    credentialIssuer: {
      credential_issuer: 'https://issuer.example',
      credential_endpoint: 'https://issuer.example/credential',
      authorization_servers: ['https://issuer.example'],
      ...(notificationEndpoint && { notification_endpoint: notificationEndpoint }),
    },
    authorizationServers: [{ issuer: 'https://issuer.example', token_endpoint: 'https://issuer.example/token' }],
  },
})

type Holder = Record<string, jest.Mock>

// Call after `addOpenIdApis`, whose `remove` takes these away too.
export const addIssuerAndVerifier = (
  mocked: ReturnType<typeof useAgent>,
  { issues, notificationEndpoint }: { issues: OpenIDCredentialRecord; notificationEndpoint?: string }
) => {
  const agent = mocked.agent as unknown as { openid4vc: { holder: Holder }; modules: { openid4vc: { holder: Holder } } }
  const resolveOffer = jest.fn<Promise<unknown>, [uri: string]>(async () => resolvedOffer(notificationEndpoint))
  const resolveRequest = jest.fn<Promise<unknown>, [uri: string]>(async () => resolvedRequest)

  // Credo exposes one holder through both paths, so a call made through either is seen.
  agent.modules.openid4vc.holder = Object.assign(agent.openid4vc.holder, agent.modules.openid4vc.holder, {
    resolveCredentialOffer: resolveOffer,
    resolveOpenId4VpAuthorizationRequest: resolveRequest,
    requestToken: jest.fn(async () => ({ accessToken: 'token' })),
    requestCredentials: jest.fn(async () => ({ credentials: [{ record: issues, notificationId: 'notification-1' }] })),
  })

  return { resolveOffer, resolveRequest }
}

// The shared mock gives the screen and its parent one `navigate`; here each records its own.
export const screenNavigation = () => {
  const parentNavigate = jest.fn()
  const navigation = { navigate: jest.fn(), replace: jest.fn(), getParent: () => ({ navigate: parentNavigate }) }

  return { navigation, parentNavigate }
}

export const takeAgentAway = () => {
  const mock = jest.mocked(useAgent)
  const withAgent = mock()
  mock.mockReturnValue({ agent: undefined } as never)

  return () => {
    mock.mockReturnValue(withAgent)
  }
}

// A copy, so a snapshot taken earlier can't change along with the registry.
export const registryNow = () => {
  const { byId, expired, checked, replacements, refreshing, blocked } = credentialRegistry.getState()

  return structuredClone({ byId, expired, checked, replacements, refreshing, blocked: Object.keys(blocked) })
}
