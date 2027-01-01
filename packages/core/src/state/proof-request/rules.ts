import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import {
  AnonCredsCredentialsForProofRequest,
  AnonCredsRequestedAttributeMatch,
  AnonCredsRequestedPredicateMatch,
} from '@credo-ts/anoncreds'
import { CredentialRecordBinding, DidCommCredentialExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import moment from 'moment'

import { CredentialErrors } from '../../types/credentials'
import {
  CredentialDataForProof,
  ProofCredentialAttributes,
  ProofCredentialItems,
  ProofCredentialPredicates,
} from '../../types/proof-items'
import { DescriptorMetadata } from '../../utils/anonCredsProofRequestMapper'
import {
  credentialSortFn,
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

// The default list: the first credential each card offers.
export const getChosenCredentialIds = (groupedProof: ProofCredentialItems[]): string[] => {
  const credList: string[] = []
  groupedProof.forEach((item) => {
    const credId = item.altCredentials?.[0]
    if (credId && !credList.includes(credId)) {
      credList.push(credId)
    }
  })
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

type RequestMatches = (AnonCredsRequestedAttributeMatch | AnonCredsRequestedPredicateMatch)[]

// An item id is `attributes:<key>` or `predicates:<key>`, because the two kinds can use one key.
type RequestItem = { id: string; descriptorId: string | undefined; matches: RequestMatches }

/** The credential the user chose, by item id. */
export type CredentialChoices = Record<string, string>

/** Items that one credential answers together: one item, or the items of a presentation exchange descriptor. */
export type RequestUnit = {
  itemIds: string[]
  /** By position in `itemIds`. `undefined` with no match. */
  credentialIds: (string | undefined)[]
  /** The only credentials that can be chosen. */
  candidates: string[]
  isChosen: boolean
  descriptorId: string | undefined
  recordId: string | undefined
}

const getDescriptorId = (
  kind: 'attributes' | 'predicates',
  key: string,
  descriptorMetadata: DescriptorMetadata | undefined
): string | undefined => {
  // The mapper names a predicate `<descriptor id>_<n>`.
  const id = kind === 'predicates' ? key.split('_').slice(0, -1).join('_') : key
  return descriptorMetadata && Object.prototype.hasOwnProperty.call(descriptorMetadata, id) ? id : undefined
}

const groupRequestItems = ({
  groupedProof,
  retrievedCredentials,
  descriptorMetadata,
}: Pick<CredentialDataForProof, 'groupedProof' | 'retrievedCredentials' | 'descriptorMetadata'>): RequestItem[][] => {
  // Share can only send a credential that has a card.
  const cardIds = new Set(groupedProof.map((card) => card.credId))
  const groups = new Map<string, RequestItem[]>()
  for (const kind of ['attributes', 'predicates'] as const) {
    for (const [key, matches] of Object.entries(retrievedCredentials?.[kind] ?? {})) {
      const descriptorId = getDescriptorId(kind, key, descriptorMetadata)
      const id = `${kind}:${key}`
      const group = descriptorId === undefined ? id : `descriptor:${descriptorId}`
      const onCards = matches.filter((match) => cardIds.has(match.credentialId))
      groups.set(group, [...(groups.get(group) ?? []), { id, descriptorId, matches: onCards }])
    }
  }
  return [...groups.values()]
}

const hasMatch = (matches: RequestMatches, credentialId: string): boolean =>
  matches.some((match) => match.credentialId === credentialId)

// Non-revoked first, as on the cards.
const getSortedIds = (matches: RequestMatches): string[] =>
  [...matches].sort(credentialSortFn).map((match) => match.credentialId)

const assignUnit = (
  items: RequestItem[],
  descriptorMetadata: DescriptorMetadata | undefined,
  defaultIds: string[],
  choices: CredentialChoices
): RequestUnit => {
  const [first, ...rest] = items
  const candidates = getSortedIds(first.matches).filter((id) => rest.every((item) => hasMatch(item.matches, id)))
  const chosen = items.map((item) => choices[item.id]).find((id) => candidates.includes(id))
  const { descriptorId } = first
  const recordIds =
    descriptorId === undefined ? undefined : descriptorMetadata?.[descriptorId].map(({ record }) => record.id)
  // Records keep their own order. A default that answers every item comes first, then any record that does.
  const defaultRecordId =
    recordIds &&
    (recordIds.find((id) => defaultIds.includes(id) && candidates.includes(id)) ??
      candidates[0] ??
      recordIds.find((id) => defaultIds.includes(id)))
  const pick = chosen ?? defaultRecordId
  const getDefault = (matches: RequestMatches) =>
    matches.find((match) => defaultIds.includes(match.credentialId))?.credentialId ?? getSortedIds(matches)[0]

  return {
    itemIds: items.map((item) => item.id),
    credentialIds: items.map((item) => (pick && hasMatch(item.matches, pick) ? pick : getDefault(item.matches))),
    candidates,
    isChosen: chosen !== undefined,
    descriptorId,
    recordId: recordIds && pick,
  }
}

const getUnitCredentialIds = (units: RequestUnit[]): string[] =>
  units.flatMap((unit) => [...unit.credentialIds, unit.recordId]).filter((id): id is string => id !== undefined)

/** Gives each requested item the one credential it is sent from. Defaults never look at the choices. */
export const assignCredentials = (data: CredentialDataForProof, choices: CredentialChoices) => {
  const defaultIds = getChosenCredentialIds(data.groupedProof)
  const groups = groupRequestItems(data)
  const units = groups.map((items) => assignUnit(items, data.descriptorMetadata, defaultIds, choices))
  const assignedIds = getUnitCredentialIds(units)
  const getMatchedIds = (items: RequestItem[]) =>
    items.flatMap((item) => item.matches.map((match) => match.credentialId))
  const matchedIds = getMatchedIds(groups.flat())
  const replacedIds = new Set(getMatchedIds(groups.filter((_, index) => units[index].isChosen).flat()))

  return {
    units,
    byItem: new Map(units.flatMap((unit) => unit.itemIds.map((id, index) => [id, unit.credentialIds[index]] as const))),
    // A card for items the wallet has no match for is no match itself, and stays.
    shownIds: [...assignedIds, ...defaultIds.filter((id) => !matchedIds.includes(id))],
    checkedIds: [...new Set([...assignedIds, ...defaultIds.filter((id) => !replacedIds.has(id))])],
  }
}

export const getUnitsOnCard = (units: RequestUnit[], credentialId: string): RequestUnit[] =>
  units.filter((unit) => unit.recordId === credentialId || unit.credentialIds.includes(credentialId))

// A field with no key can't be told apart, so it stays.
const keepFields = <Field>(fields: Field[], keys: string[], isKept: (key: string) => boolean) => {
  const kept = fields.map((_, index) => keys[index] === undefined || isKept(keys[index]))
  return { fields: fields.filter((_, index) => kept[index]), keys: keys.filter((_, index) => kept[index]) }
}

/** The card as it is sent: its own items, and every credential that can answer one of them. */
export const getAssignedCard = (
  card: ProofCredentialItems,
  { units, byItem }: Pick<ReturnType<typeof assignCredentials>, 'units' | 'byItem'>
): ProofCredentialItems => {
  const isOwn = (itemId: string) => [undefined, card.credId].includes(byItem.get(itemId))
  const assigned = { ...card }

  if (card.attributes && card.attributeKeys) {
    const own = keepFields(card.attributes, card.attributeKeys, (key) => isOwn(`attributes:${key}`))
    assigned.attributes = own.fields
    assigned.attributeKeys = own.keys
  }
  if (card.predicates && card.predicateKeys) {
    const own = keepFields(card.predicates, card.predicateKeys, (key) => isOwn(`predicates:${key}`))
    assigned.predicates = own.fields
    assigned.predicateKeys = own.keys
  }

  const held = getUnitsOnCard(units, card.credId)
  if (held.length > 0) {
    assigned.altCredentials = [...new Set([...held.flatMap((unit) => unit.candidates), card.credId])]
  }

  return assigned
}

/** Only the match each item is sent from. Nothing retrieved stays undefined. */
export const getAssignedMatches = (
  retrieved: AnonCredsCredentialsForProofRequest | undefined,
  byItem: Map<string, string | undefined>
): AnonCredsCredentialsForProofRequest | undefined => {
  const narrow = <Match extends RequestMatches[number]>(
    kind: 'attributes' | 'predicates',
    matches: Record<string, Match[]>
  ): Record<string, Match[]> =>
    Object.fromEntries(
      Object.entries(matches).map(([key, options]) => [
        key,
        options.filter((match) => match.credentialId === byItem.get(`${kind}:${key}`)),
      ])
    )

  return (
    retrieved && {
      ...retrieved,
      attributes: narrow('attributes', retrieved.attributes),
      predicates: narrow('predicates', retrieved.predicates),
    }
  )
}

// A descriptor with no requested item keeps all its records.
export const getAssignedRecords = (
  descriptorMetadata: DescriptorMetadata | undefined,
  units: RequestUnit[]
): DescriptorMetadata | undefined => {
  if (!descriptorMetadata) {
    return undefined
  }
  const picks = new Map(units.filter((unit) => unit.recordId).map((unit) => [unit.descriptorId, unit.recordId]))

  return Object.fromEntries(
    Object.entries(descriptorMetadata).map(([descriptorId, records]) => [
      descriptorId,
      picks.has(descriptorId) ? records.filter(({ record }) => record.id === picks.get(descriptorId)) : records,
    ])
  )
}

// Share sends each descriptor's first record that is on a card. There has to be one, even for a descriptor with no
// requested item, and it has to answer each of the descriptor's items.
export const hasRecordForEveryDescriptor = (
  descriptorMetadata: DescriptorMetadata | undefined,
  activeCredentials: ProofCredentialItems[],
  retrievedCredentials: AnonCredsCredentialsForProofRequest | undefined
): boolean => {
  const items = groupRequestItems({ groupedProof: activeCredentials, retrievedCredentials, descriptorMetadata }).flat()

  return Object.entries(descriptorMetadata ?? {}).every(([descriptorId, records]) => {
    const sent = records.find(({ record }) => activeCredentials.some((item) => item.credId === record.id))
    return (
      !!sent &&
      items.filter((item) => item.descriptorId === descriptorId).every((item) => hasMatch(item.matches, sent.record.id))
    )
  })
}

/** What a reply chooses: the items asked about that `credentialId` can answer now. */
export const getReplyChoices = (
  units: RequestUnit[],
  askedItemIds: string[],
  credentialId: string
): CredentialChoices =>
  Object.fromEntries(
    units
      .filter((unit) => unit.candidates.includes(credentialId))
      .filter((unit) => unit.itemIds.some((id) => askedItemIds.includes(id)))
      .flatMap((unit) => unit.itemIds.map((id) => [id, credentialId]))
  )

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

type CredentialFieldsById = { [key: string]: (Attribute | Predicate)[] }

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
    return { ...prev, [current.credId]: [...(current.attributes ?? []), ...(current.predicates ?? [])] }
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

export const hasKeyForEveryField = (cards: ProofCredentialItems[]): boolean =>
  cards.every(
    ({ attributes, attributeKeys, predicates, predicateKeys }) =>
      (attributes?.length ?? 0) <= (attributeKeys?.length ?? 0) &&
      (predicates?.length ?? 0) <= (predicateKeys?.length ?? 0)
  )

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
