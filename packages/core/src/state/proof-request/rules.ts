import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import {
  AnonCredsCredentialsForProofRequest,
  AnonCredsRequestedAttributeMatch,
  AnonCredsRequestedPredicateMatch,
} from '@credo-ts/anoncreds'
import { CredentialRecordBinding, DidCommCredentialExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import moment from 'moment'

import { ProofCredentialAttributes, ProofCredentialItems, ProofCredentialPredicates } from '../../types/proof-items'
import {
  evaluatePredicates,
  Fields,
  getCredentialDefinitionIdForRecord,
  getCredentialSchemaIdForRecord,
} from '../../utils/helpers'

export type ProofRequestShareFacts = {
  hasMatchForEveryItem: boolean
  arePredicatesSatisfied: boolean
  hasRevocationOffense: boolean
  proofState: DidCommProofState | undefined
}

export type ShareBlockers = {
  hasCredentialError: boolean
  hasSatisfiedPredicateError: boolean
  hasRevokedOffense: boolean
  hasProofStateReceivedError: boolean
}

export enum ShareBlockReason {
  CredentialMissing = 'credential-missing',
  PredicateNotSatisfied = 'predicate-not-satisfied',
  CredentialRevoked = 'credential-revoked',
  ProofNotInRequestReceived = 'proof-not-in-request-received',
}

// With nothing selected, each item contributes its first alternative.
export const getChosenCredentialIds = (
  groupedProof: ProofCredentialItems[],
  selectedCredentialIds: string[]
): string[] => {
  let credList: string[] = []
  if (selectedCredentialIds.length > 0) {
    credList = selectedCredentialIds
  } else {
    // we only want one of each satisfying credential
    groupedProof.forEach((item) => {
      const credId = item.altCredentials?.[0]
      if (credId && !credList.includes(credId)) {
        credList.push(credId)
      }
    })
  }
  return credList
}

// Nothing retrieved stays undefined, which is not the same as no matches.
export const getChosenMatches = (
  retrieved: AnonCredsCredentialsForProofRequest | undefined,
  credentialIds: string[]
): AnonCredsCredentialsForProofRequest | undefined => {
  const formatCredentials = (
    retrievedItems: Record<string, (AnonCredsRequestedAttributeMatch | AnonCredsRequestedPredicateMatch)[]>,
    credList: string[]
  ) => {
    return Object.keys(retrievedItems)
      .map((key) => {
        return {
          [key]: retrievedItems[key].filter((attr) => credList.includes(attr.credentialId)),
        }
      })
      .reduce((prev, curr) => {
        return {
          ...prev,
          ...curr,
        }
      }, {})
  }

  return retrieved
    ? {
        ...retrieved,
        attributes: formatCredentials(retrieved.attributes, credentialIds) as Record<
          string,
          AnonCredsRequestedAttributeMatch[]
        >,
        predicates: formatCredentials(retrieved.predicates, credentialIds) as Record<
          string,
          AnonCredsRequestedPredicateMatch[]
        >,
      }
    : undefined
}

// An id that matches no item is ignored.
export const getActiveCredentials = (
  groupedProof: ProofCredentialItems[],
  credentialIds: string[]
): ProofCredentialItems[] => groupedProof.filter((item) => credentialIds.includes(item.credId))

// A wallet credential with no AnonCreds metadata holds no schema or definition id.
export const getCredentialsByOwnership = (
  activeCredentials: ProofCredentialItems[],
  walletCredentials: DidCommCredentialExchangeRecord[]
): { userCredentials: ProofCredentialItems[]; missingCredentials: ProofCredentialItems[] } => {
  const userCredentials: ProofCredentialItems[] = []
  const missingCredentials: ProofCredentialItems[] = []
  const schemaIds = new Set(
    walletCredentials
      .map((fullCredential) => getCredentialSchemaIdForRecord(fullCredential))
      .filter((id) => id !== null)
  )
  const credDefIds = new Set(
    walletCredentials
      .map((fullCredential) => getCredentialDefinitionIdForRecord(fullCredential))
      .filter((id) => id !== null)
  )
  activeCredentials.forEach((cred) => {
    const isMissing = !schemaIds.has(cred.schemaId ?? '') && !credDefIds.has(cred.credDefId ?? '')
    const isUserCredential = schemaIds.has(cred.schemaId ?? '') || credDefIds.has(cred.credDefId ?? '')

    if (isMissing && !cred.credExchangeRecord) {
      missingCredentials.push(cred)
    }

    if (isUserCredential || cred.credExchangeRecord) {
      userCredentials.push(cred)
    }
  })

  return { userCredentials, missingCredentials }
}

const containsRevokedCreds = (
  credExRecords: DidCommCredentialExchangeRecord[],
  fields: {
    [key: string]: Attribute[] & Predicate[]
  }
): boolean => {
  const revList = credExRecords.map((cred) => {
    return {
      id: cred.credentials.map((item) => item.credentialRecordId),
      revocationDate: cred.revocationNotification?.revocationDate,
    }
  })

  return revList.some((item) => {
    // no revocation date means it's not revoked, leave early
    if (!item.revocationDate) {
      return false
    }
    const revDate = moment(item.revocationDate)
    return item.id.some((id) => {
      return Object.keys(fields).some((key) => {
        const dateIntervals = fields[key]
          ?.filter((attr) => attr.credentialId === id)
          .map((attr) => {
            return {
              to: attr.nonRevoked?.to !== undefined ? moment.unix(attr.nonRevoked.to) : undefined,
              from: attr.nonRevoked?.from !== undefined ? moment.unix(attr.nonRevoked.from) : undefined,
            }
          })
        return dateIntervals?.some(
          (inter) =>
            (inter.to !== undefined && inter.to > revDate) || (inter.from !== undefined && inter.from > revDate)
        )
      })
    })
  })
}

const unpackCredToField = (
  credentials: (ProofCredentialAttributes & ProofCredentialPredicates)[]
): { [key: string]: Attribute[] & Predicate[] } => {
  return credentials.reduce((prev, current) => {
    return { ...prev, [current.credId]: current.attributes ?? current.predicates ?? [] }
  }, {})
}

// A field with no interval is never an offense. Compares instants, so the time of day counts.
export const hasRevocationOffense = (
  walletCredentials: DidCommCredentialExchangeRecord[],
  credentialIds: string[],
  activeCredentials: ProofCredentialItems[]
): boolean => {
  const records = walletCredentials.filter((record) =>
    record.credentials.some((cred: CredentialRecordBinding) => credentialIds.includes(cred.credentialRecordId))
  )
  return containsRevokedCreds(records, unpackCredToField(activeCredentials))
}

// Nothing retrieved means no fields.
export const getCredentialFields = (retrieved: AnonCredsCredentialsForProofRequest | undefined): Fields => ({
  ...retrieved?.attributes,
  ...retrieved?.predicates,
})

// Nothing retrieved means the request cannot be answered.
export const hasMatchForEveryItem = (retrieved: AnonCredsCredentialsForProofRequest | undefined): boolean =>
  !!retrieved && Object.values(getCredentialFields(retrieved)).every((c) => c.length > 0)

// With no predicates there is nothing to fail, so the answer is yes.
export const arePredicatesSatisfied = (
  activeCredentials: ProofCredentialItems[],
  fields: Fields,
  credId?: string
): boolean => activeCredentials.flatMap((item) => evaluatePredicates(fields, credId)(item)).every((p) => p.satisfied)

// With no proof record the state counts as wrong.
export const getShareBlockers = (facts: ProofRequestShareFacts): ShareBlockers => ({
  hasCredentialError: !facts.hasMatchForEveryItem,
  hasSatisfiedPredicateError: !facts.arePredicatesSatisfied,
  hasRevokedOffense: facts.hasRevocationOffense,
  hasProofStateReceivedError: facts.proofState !== DidCommProofState.RequestReceived,
})

export const isShareBlocked = (blockers: ShareBlockers): boolean => Object.values(blockers).some((value) => value)

export const getShareBlockReasons = (blockers: ShareBlockers): ShareBlockReason[] => {
  const reasons: ShareBlockReason[] = []
  if (blockers.hasCredentialError) {
    reasons.push(ShareBlockReason.CredentialMissing)
  }
  if (blockers.hasSatisfiedPredicateError) {
    reasons.push(ShareBlockReason.PredicateNotSatisfied)
  }
  if (blockers.hasRevokedOffense) {
    reasons.push(ShareBlockReason.CredentialRevoked)
  }
  if (blockers.hasProofStateReceivedError) {
    reasons.push(ShareBlockReason.ProofNotInRequestReceived)
  }
  return reasons
}
