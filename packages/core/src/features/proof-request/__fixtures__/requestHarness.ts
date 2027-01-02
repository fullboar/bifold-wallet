import { useConnectionById, useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import { DifPresentationExchangeDefinition } from '@credo-ts/core'
import { act, renderHook } from '@testing-library/react-native'

import { CredentialDataForProof } from '../../../types/proof-items'
import { createAnonCredsProofRequest, DescriptorMetadata } from '../../../utils/anonCredsProofRequestMapper'
import {
  findCredentialsForProof,
  mergeAttributesAndPredicates,
  processProofAttributes,
  processProofPredicates,
} from '../../../utils/helpers'
import { ProofRequestViewModel, useProofRequestViewModel } from '../useProofRequestViewModel'

import { connectionRecord, proofRecord, walletCredential } from './proofRequest'

export const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

export type RequestedItem = {
  /** In the order the agent lists them. */
  answeredBy: string[]
  /** Attributes only: how many names the item asks for. */
  names?: number
  /** The schema name the request restricts to, which groups the items nothing answers. */
  schemaName?: string
  nonRevokedTo?: number
}

export type Request = { attributes?: Record<string, RequestedItem>; predicates?: Record<string, RequestedItem> }

/** The values of a credential in `failing` fail every predicate. */
export type Holdings = { held: string[]; revoked?: string[]; failing?: string[] }

const t = (key: string) => key

export const credentialRecord = (id: string, revoked: boolean): DidCommCredentialExchangeRecord => {
  const record = walletCredential(id, revoked ? { revocationDate: '2025-03-01T00:00:00Z' } : {})
  record.metadata.add('_anoncreds/credential', { schemaId: `${id}-schema`, credentialDefinitionId: `${id}-definition` })
  return record
}

// Every field has its own name, so a card's fields can be traced back to the item that asked for them.
const attributeNames = (key: string, count = 1) => Array.from({ length: count }, (_, i) => `attr${i}:${key}`)

export const itemOfField = (name: string) => {
  const [kind, key] = name.split(':')
  return `${kind === 'pred' ? 'predicates' : 'attributes'}:${key}`
}

const allFieldNames = ({ attributes = {}, predicates = {} }: Request) => [
  ...Object.entries(attributes).flatMap(([key, item]) => attributeNames(key, item.names)),
  ...Object.keys(predicates).map((key) => `pred:${key}`),
]

const restrictionsOf = ({ schemaName }: RequestedItem) => (schemaName ? [{ schema_name: schemaName }] : [])

const anoncredsRequest = ({ attributes = {}, predicates = {} }: Request) => ({
  requested_attributes: Object.fromEntries(
    Object.entries(attributes).map(([key, item]) => [
      key,
      {
        names: attributeNames(key, item.names),
        restrictions: restrictionsOf(item),
        ...(item.nonRevokedTo ? { non_revoked: { to: item.nonRevokedTo } } : {}),
      },
    ])
  ),
  requested_predicates: Object.fromEntries(
    Object.entries(predicates).map(([key, item]) => [
      key,
      { name: `pred:${key}`, p_type: '>=', p_value: 1, restrictions: restrictionsOf(item) },
    ])
  ),
})

/** The real lookup, over an agent that answers from `holdings`. */
export const anoncredsLookup = (request: Request, holdings: () => Holdings, groupByReferent = false) => {
  const names = allFieldNames(request)

  return async (proof: ReturnType<typeof proofRecord>, records: DidCommCredentialExchangeRecord[]) => {
    const { held, revoked = [], failing = [] } = holdings()
    const toMatch = (id: string) => ({
      credentialId: id,
      revealed: true,
      revoked: revoked.includes(id),
      credentialInfo: {
        credentialId: id,
        schemaId: `${id}-schema`,
        credentialDefinitionId: `${id}-definition`,
        attributes: Object.fromEntries(names.map((name) => [name, failing.includes(id) ? '0' : '9'])),
      },
    })
    const matchesFor = (items: Record<string, RequestedItem> = {}, includeRevoked: boolean) =>
      Object.fromEntries(
        Object.entries(items).map(([key, { answeredBy }]) => [
          key,
          answeredBy
            .filter((id) => held.includes(id) && (includeRevoked || !revoked.includes(id)))
            .map((id) => toMatch(id)),
        ])
      )
    const proofs = {
      getFormatData: async () => ({ request: { anoncreds: anoncredsRequest(request) } }),
      getCredentialsForRequest: async ({ proofFormats }: any) => {
        const includeRevoked = !proofFormats.anoncreds.filterByNonRevocationRequirements
        return {
          proofFormats: {
            anoncreds: {
              attributes: matchesFor(request.attributes, includeRevoked),
              predicates: matchesFor(request.predicates, includeRevoked),
            },
          },
        }
      },
    }

    return findCredentialsForProof(
      { modules: { didcomm: { proofs } } } as never,
      proof,
      records,
      t as never,
      groupByReferent
    )
  }
}

export type Descriptor = {
  /** In the order the descriptor's records are listed. Each answers every field, except as `lacking` says. */
  answeredBy: string[]
  /** By referent, the records that don't answer it. */
  lacking?: Record<string, string[]>
  attributes?: number
  predicates?: number
}

const toField = (path: string, predicate?: boolean) => ({
  path: [path],
  ...(predicate ? { predicate: 'required', filter: { type: 'number', minimum: 1 } } : {}),
})

const toDefinition = (descriptors: Record<string, Descriptor>) => ({
  id: 'definition',
  input_descriptors: Object.entries(descriptors).map(([id, { attributes = 0, predicates = 0 }]) => ({
    id,
    constraints: {
      fields: [
        // A path outside `credentialSubject` names nothing the request can read.
        toField('$.type'),
        ...Array.from({ length: attributes }, (_, i) => toField(`$.credentialSubject.attr${i}:${id}`)),
        ...Array.from({ length: predicates }, (_, i) => toField(`$.credentialSubject.pred:${id}_${i}`, true)),
      ],
    },
  })),
})

/** The steps the real lookup takes for a presentation exchange request, after the agent has answered. */
export const exchangeLookup = (
  descriptors: Record<string, Descriptor>,
  holdings: () => Holdings,
  groupByReferent = false
) => {
  return async (_: unknown, records: DidCommCredentialExchangeRecord[]): Promise<CredentialDataForProof> => {
    const { held } = holdings()
    const heldBy = (id: string) => descriptors[id].answeredBy.filter((credentialId) => held.includes(credentialId))
    const descriptorMetadata = Object.fromEntries(
      Object.keys(descriptors).map((id) => [
        id,
        heldBy(id).map((credentialId) => ({
          record: { id: credentialId },
          anonCredsTags: { anonCredsSchemaId: 'schema', anonCredsCredentialDefinitionId: 'definition' },
        })),
      ])
    ) as unknown as DescriptorMetadata
    const request = createAnonCredsProofRequest(
      toDefinition(descriptors) as unknown as DifPresentationExchangeDefinition,
      descriptorMetadata
    )
    const names = [
      ...Object.values(request.requested_attributes),
      ...Object.values(request.requested_predicates),
    ].flatMap((item) => ('names' in item && item.names) || [(item as { name: string }).name])
    const matchesFor = (items: Record<string, { descriptorId?: string }>) =>
      Object.fromEntries(
        Object.entries(items).map(([referent, { descriptorId }]) => [
          referent,
          heldBy(descriptorId!)
            .filter((credentialId) => !descriptors[descriptorId!].lacking?.[referent]?.includes(credentialId))
            .map((credentialId) => ({
              credentialId,
              revealed: true,
              credentialInfo: { credentialId, attributes: Object.fromEntries(names.map((name) => [name, '9'])) },
            })),
        ])
      )
    const retrievedCredentials = {
      attributes: matchesFor(request.requested_attributes),
      predicates: matchesFor(request.requested_predicates),
    } as never
    const groupedProof = Object.values(
      mergeAttributesAndPredicates(
        await processProofAttributes(t as never, request, retrievedCredentials, records, groupByReferent),
        await processProofPredicates(request, retrievedCredentials, records, groupByReferent)
      )
    )

    return { groupedProof, retrievedCredentials, fullCredentials: records, descriptorMetadata }
  }
}

type Lookup = (
  proof: ReturnType<typeof proofRecord>,
  records: DidCommCredentialExchangeRecord[]
) => Promise<CredentialDataForProof | undefined>

const fakeServices = (
  getCredentialsForRequest: Lookup,
  format: string,
  connection: ReturnType<typeof connectionRecord>
) => ({
  getCredentialsForRequest,
  getRequestFormatData: async () => ({ request: { [format]: {} } }),
  acceptRequest: jest.fn(async () => undefined),
  declineRequest: jest.fn(async () => undefined),
  sendProblemReport: jest.fn(async () => undefined),
  findConnection: async () => connection,
  deleteConnection: async () => undefined,
  resolveOcaBundle: async () => undefined,
  findGoalCode: async () => undefined,
  findInvitation: async () => undefined,
})

/** The proof request ViewModel over a wallet that can change under it. The caller mocks `useServices`. */
export const mountRequest = async ({
  lookup,
  holdings,
  format = 'anoncreds',
}: {
  lookup: Lookup
  holdings: Holdings
  format?: 'anoncreds' | 'presentationExchange'
}) => {
  const proof = proofRecord()
  const connection = connectionRecord()
  const toRecords = () => holdings.held.map((id) => credentialRecord(id, !!holdings.revoked?.includes(id)))
  let wallet = { records: toRecords() }
  let next: (() => Promise<void>) | undefined

  jest.mocked(useProofById).mockReturnValue(proof)
  jest.mocked(useConnectionById).mockReturnValue(connection)
  jest.mocked(useCredentials).mockImplementation(() => wallet as never)
  jest.mocked(useProofs).mockReturnValue({ records: [], loading: false })

  // Held or failed before the agent is asked, as a slow or unreachable store would be.
  const services = fakeServices(
    jest.fn(async (...args: Parameters<Lookup>) => {
      const first = next
      next = undefined
      await first?.()
      return lookup(...args)
    }),
    format,
    connection
  )
  const callbacks = {
    checkNetwork: () => true,
    onShared: jest.fn(),
    onDeclined: jest.fn(),
    onCancelled: jest.fn(),
    onEndedElsewhere: jest.fn(),
    onFailed: jest.fn(),
    onChooseCredential: jest.fn(),
  }
  const renders: ProofRequestViewModel[] = []

  const hook = renderHook(() => {
    const model = useProofRequestViewModel({
      proofId: 'proof-id',
      services: services as never,
      contactNames: {},
      workflowInProgress: false,
      ...callbacks,
    })
    renders.push(model)
    return model
  })
  await settle()

  const model = () => hook.result.current
  const cards = (shown: ProofRequestViewModel = model()) => [...shown.heldCards, ...shown.missingCards]

  /** For each requested item, the credentials of the cards that list it. */
  const listed = (shown: ProofRequestViewModel = model()) => {
    const byItem: Record<string, string[]> = {}
    for (const card of cards(shown)) {
      for (const id of new Set(card.displayItems.map((field) => itemOfField(field.name!)))) {
        byItem[id] = [...(byItem[id] ?? []), card.item.credId]
      }
    }
    return byItem
  }

  const reload = async ({ fails = false }: { fails?: boolean } = {}) => {
    if (fails) {
      next = async () => Promise.reject(new Error('the store is closed'))
    }
    wallet = { records: toRecords() }
    hook.rerender({})
    await settle()
  }

  // The wallet changes, and the lookup waits until the returned function is called.
  const startReload = async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    next = () => gate
    await reload()

    return async () => {
      await act(async () => release())
      await settle()
    }
  }

  // Presses the card's change control. The returned function answers the question.
  const ask = async (cardId: string) => {
    let answer: (credentialId: string) => void = () => undefined
    callbacks.onChooseCredential.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = (credentialId) => resolve({ status: 'chosen', credentialId })
        })
    )
    const card = cards().find(({ item }) => item.credId === cardId)
    await act(async () => card!.handleChooseCredential!())

    return async (credentialId: string) => {
      await act(async () => answer(credentialId))
      await settle()
    }
  }

  const choose = async (cardId: string, credentialId: string) => (await ask(cardId))(credentialId)

  /** Presses Share and returns what `acceptRequest` was given. */
  const share = async (shown: ProofRequestViewModel = model()) => {
    services.acceptRequest.mockClear()
    // The send fails, so that Share can be pressed again.
    services.acceptRequest.mockRejectedValueOnce(new Error('not sent'))
    await act(async () => shown.handleShare())
    await settle()
    return (services.acceptRequest.mock.calls[0] as unknown as [string, any] | undefined)?.[1]
  }

  /** The credential sent for each requested item of an AnonCreds request. */
  const sent = async (shown?: ProofRequestViewModel): Promise<Record<string, string> | undefined> => {
    const formats = (await share(shown))?.anoncreds
    return (
      formats &&
      Object.fromEntries(
        (['attributes', 'predicates'] as const).flatMap((kind) =>
          Object.entries(formats[kind]).map(([key, match]: [string, any]) => [`${kind}:${key}`, match?.credentialId])
        )
      )
    )
  }

  return { model, cards, listed, reload, startReload, ask, choose, share, sent, services, callbacks, renders }
}
