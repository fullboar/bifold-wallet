import { DidCommCredentialPreviewAttribute } from '@credo-ts/didcomm'

import { BifoldLogger } from '../../services/logger'
import { BifoldAgent } from '../../utils/agent'
import { ensureCredentialMetadata } from '../../utils/credential'

import { CredentialOfferServices } from './useCredentialOfferViewModel'

// Writes to the record the provider holds, where the credential card and the proof request read it, until #124.
const setOfferAttributes: CredentialOfferServices['setOfferAttributes'] = (credential, attributes) => {
  credential.credentialAttributes = attributes.map((item) => new DidCommCredentialPreviewAttribute(item))
}

/** Call inside `useMemo`: each call returns new functions, and preparing the offer runs again when they change. */
export const createCredentialOfferServices = (
  agent: BifoldAgent,
  logger: BifoldLogger
): Omit<CredentialOfferServices, 'resolveOcaBundle'> => ({
  acceptOffer: (credentialExchangeRecordId) =>
    agent.modules.didcomm.credentials.acceptOffer({ credentialExchangeRecordId }),
  declineOffer: (credentialExchangeRecordId) =>
    agent.modules.didcomm.credentials.declineOffer({ credentialExchangeRecordId }),
  sendProblemReport: (credentialExchangeRecordId, description) =>
    agent.modules.didcomm.credentials.sendProblemReport({ credentialExchangeRecordId, description }),
  findConnection: (connectionId) => agent.modules.didcomm.connections.findById(connectionId),
  getOfferFormatData: (credentialExchangeRecordId) =>
    agent.modules.didcomm.credentials.getFormatData(credentialExchangeRecordId),
  fillCredentialMetadata: (credential, offerIds) => ensureCredentialMetadata(credential, agent, offerIds, logger),
  setOfferAttributes,
  findGoalCode: async (outOfBandId) =>
    (await agent.modules.didcomm.oob.findById(outOfBandId))?.outOfBandInvitation?.goalCode,
})
