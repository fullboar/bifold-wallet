import { Agent } from '@credo-ts/core'

import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { OpenIDShareAnswer, sendProof } from '../../modules/openid/resolverProof'
import { OpenId4VPRequestRecord, SelectedCredentialsFormat } from '../../modules/openid/types'

export type OpenIDProofRequestServices = {
  /** Resolves with nothing when the wallet holds no such credential. A new function looks up again. */
  getCredentialById: (credentialId: string) => Promise<OpenIDCredentialRecord | undefined>
  /** Sends the answer and opens nothing. Rejects with an `OpenIDShareError`. */
  sharePresentation: (
    request: OpenId4VPRequestRecord,
    selection: SelectedCredentialsFormat
  ) => Promise<OpenIDShareAnswer>
}

export const createOpenIDProofRequestServices = (
  agent: Agent
): Omit<OpenIDProofRequestServices, 'getCredentialById'> => ({
  sharePresentation: (request, selection) =>
    sendProof({ agent, requestRecord: request, selectedProofCredentials: selection }),
})
