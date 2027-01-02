import { Agent } from '@credo-ts/core'

import { deleteOpenIDCredential } from '../../modules/openid/credentialRecord'
import { credentialRegistry } from '../../modules/openid/refresh/registry'
import { OpenIDCredentialType } from '../../modules/openid/types'

import { OpenIDCredentialDetailsServices } from './useOpenIDCredentialDetailsViewModel'

/** Call inside `useMemo`. */
export const createOpenIDCredentialDetailsServices = (
  agent: Agent
): Omit<OpenIDCredentialDetailsServices, 'resolveOcaBundle'> => ({
  getCredential: (credentialId, type) => {
    if (type === OpenIDCredentialType.SdJwtVc) {
      return agent.sdJwtVc.getById(credentialId)
    }

    if (type === OpenIDCredentialType.Mdoc) {
      return agent.mdoc.getById(credentialId)
    }

    return agent.w3cCredentials.getById(credentialId)
  },
  removeCredential: async (credential) => {
    // #196: cleared first, so a delete that fails still loses the refresh notifications.
    credentialRegistry.getState().removeCredentialFromRegistry(credential.id)
    await deleteOpenIDCredential(agent, credential)
  },
})
