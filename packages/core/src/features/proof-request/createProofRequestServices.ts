import { BifoldAgent } from '../../utils/agent'

import { ProofRequestServices } from './useProofRequestViewModel'

const findInvitationWith =
  (agent: BifoldAgent): ProofRequestServices['findInvitation'] =>
  async (receivedInvitationId) => {
    const found = await agent?.modules?.didcomm?.oob?.findByReceivedInvitationId?.(receivedInvitationId)
    return found ? { label: found.outOfBandInvitation?.label } : undefined
  }

/** Call inside `useMemo`: each call returns new functions, and the feature starts work again when one changes. */
export const createProofRequestServices = (
  agent: BifoldAgent
): Omit<ProofRequestServices, 'resolveOcaBundle' | 'getCredentialsForRequest'> => ({
  getRequestFormatData: (proofId) => agent.modules.didcomm.proofs.getFormatData(proofId),
  acceptRequest: (proofExchangeRecordId, proofFormats) =>
    agent.modules.didcomm.proofs.acceptRequest({ proofExchangeRecordId, proofFormats }),
  declineRequest: (proofExchangeRecordId) => agent.modules.didcomm.proofs.declineRequest({ proofExchangeRecordId }),
  sendProblemReport: (proofExchangeRecordId, description) =>
    agent.modules.didcomm.proofs.sendProblemReport({ proofExchangeRecordId, description }),
  findConnection: (connectionId) => agent.modules.didcomm.connections.findById(connectionId),
  deleteConnection: (connectionId) => agent.modules.didcomm.connections.deleteById(connectionId),
  findGoalCode: async (outOfBandId) =>
    (await agent.modules.didcomm.oob.findById(outOfBandId))?.outOfBandInvitation?.goalCode,
  findInvitation: findInvitationWith(agent),
})
