import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'

import { BifoldError } from '../../types/error'

import type { ProofRequestResult } from './useProofRequestViewModel'

export const toBifoldError = (thrown: unknown, title: string, description: string, code: number): BifoldError =>
  thrown instanceof BifoldError
    ? thrown
    : new BifoldError(title, description, (thrown as Error)?.message ?? thrown, code)

export const toProofRequestResult = (
  proofId: string,
  proof: DidCommProofExchangeRecord | undefined,
  contactName: string
): ProofRequestResult => ({ proofId, connectionId: proof?.connectionId, contactName: contactName || undefined })
