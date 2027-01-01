import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import {
  AnonCredsCredentialsForProofRequest,
  AnonCredsRequestedAttributeMatch,
  AnonCredsRequestedPredicateMatch,
} from '@credo-ts/anoncreds'
import { CredentialRecordBinding, DidCommCredentialExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import moment from 'moment'

import { CredentialErrors } from '../../types/credentials'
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

// An empty selection means the user has not picked, so default to one credential per item.
export const getChosenCredentialIds = (
  groupedProof: ProofCredentialItems[],
  selectedCredentialIds: string[]
): string[] => {
  let credList: string[] = []
  if (selectedCredentialIds.length > 0) {
    credList = selectedCredentialIds
  } else {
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

type CredentialFieldsById = { [key: string]: Attribute[] & Predicate[] }

const isLaterThan = (seconds: number | undefined, instant: moment.Moment): boolean =>
  seconds !== undefined && moment.unix(seconds) > instant

const intervalReachesPast = ({ nonRevoked }: Attribute | Predicate, instant: moment.Moment): boolean =>
  isLaterThan(nonRevoked?.to, instant) || isLaterThan(nonRevoked?.from, instant)

const isRequestedPast = (fields: CredentialFieldsById, credentialId: string, instant: moment.Moment): boolean =>
  Object.keys(fields).some((key) =>
    fields[key]?.filter((attr) => attr.credentialId === credentialId).some((attr) => intervalReachesPast(attr, instant))
  )

const containsRevokedCreds = (
  credExRecords: DidCommCredentialExchangeRecord[],
  fields: CredentialFieldsById
): boolean => {
  return credExRecords.some((record) => {
    const revocationDate = record.revocationNotification?.revocationDate
    // no revocation date means it's not revoked
    if (!revocationDate) {
      return false
    }
    const revDate = moment(revocationDate)
    return record.credentials.some((item) => isRequestedPast(fields, item.credentialRecordId, revDate))
  })
}

const unpackCredToField = (
  credentials: (ProofCredentialAttributes & ProofCredentialPredicates)[]
): CredentialFieldsById => {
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

// Callers ask before anything is retrieved, so that gives no fields.
export const getCredentialFields = (retrieved: AnonCredsCredentialsForProofRequest | undefined): Fields => ({
  ...retrieved?.attributes,
  ...retrieved?.predicates,
})

// Nothing retrieved means the request cannot be answered.
export const hasMatchForEveryItem = (retrieved: AnonCredsCredentialsForProofRequest | undefined): boolean =>
  !!retrieved &&
  [retrieved.attributes, retrieved.predicates].every((items) =>
    Object.values(items).every((matches) => matches.length > 0)
  )

// With no predicates there is nothing to fail, so the answer is yes.
export const arePredicatesSatisfied = (
  activeCredentials: ProofCredentialItems[],
  fields: Fields,
  credId?: string
): boolean => activeCredentials.flatMap((item) => evaluatePredicates(fields, credId)(item)).every((p) => p.satisfied)

// A card lists its errors in this order.
export const getCredentialErrors = (
  item: ProofCredentialItems,
  facts: { isMissing: boolean; arePredicatesSatisfied: boolean }
): CredentialErrors[] => {
  const errors: CredentialErrors[] = []
  if (facts.isMissing) {
    errors.push(CredentialErrors.NotInWallet)
  }
  if (item.credExchangeRecord?.revocationNotification?.revocationDate) {
    errors.push(CredentialErrors.Revoked)
  }
  if (!facts.arePredicatesSatisfied) {
    errors.push(CredentialErrors.PredicateError)
  }
  return errors
}

// With no proof record the state counts as wrong.
export const getShareBlockers = (facts: ProofRequestShareFacts): ShareBlockers => ({
  hasCredentialError: !facts.hasMatchForEveryItem,
  hasSatisfiedPredicateError: !facts.arePredicatesSatisfied,
  hasRevokedOffense: facts.hasRevocationOffense,
  hasProofStateReceivedError: facts.proofState !== DidCommProofState.RequestReceived,
})

export const isShareBlocked = (blockers: ShareBlockers): boolean => Object.values(blockers).some((value) => value)

type FlaggedList = { flaggedAttributes?: unknown }

// `OCABundle.bundle` is private in the types but real at runtime, and apps' resolvers return other shapes.
type ResolvedOverlay = { bundle?: FlaggedList & { bundle?: FlaggedList; captureBase?: FlaggedList } }

const getFlaggedList = (overlay: unknown): unknown => {
  const resolved = (overlay as ResolvedOverlay | undefined)?.bundle
  return (resolved?.bundle ?? resolved)?.flaggedAttributes ?? resolved?.captureBase?.flaggedAttributes
}

const getFlaggedNames = (overlay: unknown): unknown[] => {
  const flagged = getFlaggedList(overlay)
  if (!Array.isArray(flagged)) {
    return []
  }
  return flagged.every((entry) => typeof entry === 'string')
    ? flagged
    : flagged.map((entry) => entry?.name).filter(Boolean)
}

// A bundle with no flagged list flags nothing. Predicates are not looked at.
export const hasFlaggedAttribute = (attributes: Attribute[] | undefined, overlay: unknown): boolean => {
  const flaggedNames = getFlaggedNames(overlay)
  return (attributes ?? []).some((field) =>
    [field.label, field.name].some((name) => !!name && flaggedNames.includes(name))
  )
}

export enum SensitiveCheck {
  Flagged = 'flagged',
  NotFlagged = 'not-flagged',
  CouldNotCheck = 'could-not-check',
}

// An incomplete check can't rule out a sensitive attribute, so it must not clear a warning.
export const getSensitiveWarning = (checks: SensitiveCheck[], previous: boolean): boolean => {
  if (checks.includes(SensitiveCheck.Flagged)) {
    return true
  }
  return checks.includes(SensitiveCheck.CouldNotCheck) ? previous : false
}
