import { Field } from '@bifold/oca/build/legacy'
import { Agent } from '@credo-ts/core'

import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { acceptNewOpenIDCredential } from '../../modules/openid/hooks/useAcceptReplacement'
import { declineReplacementByNewId } from '../../modules/openid/hooks/useDeclineReplacement'
import { BifoldLogger } from '../../services/logger'

export type OpenIDCredentialOfferServices = {
  /** Saves the credential. For a replacement, then removes the older one if found and ends the replacement. Rejects if a step fails; the new one may already be saved (#216). */
  saveCredential: (credential: OpenIDCredentialRecord) => Promise<void>
  /** Clears a replacement's notification from the in-memory registry. Does nothing for an offer that replaces nothing. */
  declineCredential: (credential: OpenIDCredentialRecord) => Promise<void>
  /** Called once for each mounting. */
  resolveBundle: (credential: OpenIDCredentialRecord) => Promise<{ presentationFields?: Field[] }>
}

export const createOpenIDCredentialOfferServices = (
  agent: Agent,
  logger: BifoldLogger
): Omit<OpenIDCredentialOfferServices, 'resolveBundle'> => ({
  saveCredential: (credential) => acceptNewOpenIDCredential(agent, logger, credential),
  declineCredential: async (credential) => declineReplacementByNewId(credential.id, logger),
})
