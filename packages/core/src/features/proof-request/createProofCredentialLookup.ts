import { TFunction } from 'i18next'

import { BifoldAgent } from '../../utils/agent'
import { findCredentialsForProof } from '../../utils/helpers'

import type { KeyedCredentialData, ProofRequestServices } from './useProofRequestViewModel'

/**
 * The lookup resolves with nothing without an agent, and emits nothing when it rejects: the feature reports that.
 * Call inside `useMemo`: each call returns a new function, and a new one starts a new lookup.
 */
export const createProofCredentialLookup =
  ({
    agent,
    t,
    groupByReferent,
  }: {
    agent: BifoldAgent | undefined
    t: TFunction<'translation', undefined>
    groupByReferent: boolean
  }): ProofRequestServices['getCredentialsForRequest'] =>
  async (proof, walletCredentials) =>
    // This lookup gives the request's key for each item on a card, which its declared type doesn't say.
    agent
      ? (findCredentialsForProof(agent, proof, walletCredentials, t, groupByReferent) as Promise<
          KeyedCredentialData | undefined
        >)
      : undefined
