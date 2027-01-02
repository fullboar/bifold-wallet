import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
  DidCommProofExchangeRecord,
  DidCommProofExchangeRecordProps,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'

import { ProofCredentialItems } from '../../../types/proof-items'
import type { KeyedCredentialData } from '../useProofRequestViewModel'

export const proofRecord = (
  state: DidCommProofState = DidCommProofState.RequestReceived,
  overrides: Partial<DidCommProofExchangeRecordProps> = {}
) =>
  new DidCommProofExchangeRecord({
    id: 'proof-id',
    connectionId: 'connection-id',
    threadId: 'thread-id',
    role: DidCommProofRole.Prover,
    protocolVersion: 'v2',
    state,
    ...overrides,
  })

export const connectionRecord = (id = 'connection-id') =>
  new DidCommConnectionRecord({
    id,
    theirLabel: 'Library Desk',
    outOfBandId: 'out-of-band-id',
    role: DidCommDidExchangeRole.Requester,
    state: DidCommDidExchangeState.Completed,
  })

export const walletCredential = (name: string, { revocationDate }: { revocationDate?: string } = {}) => {
  const record = new DidCommCredentialExchangeRecord({
    id: `${name}-exchange`,
    role: DidCommCredentialRole.Holder,
    threadId: `${name}-thread`,
    state: DidCommCredentialState.Done,
    protocolVersion: 'v2',
    credentials: [{ credentialRecordType: 'anoncreds', credentialRecordId: name }],
  })
  if (revocationDate) {
    record.revocationNotification = { revocationDate: new Date(revocationDate) }
  }
  return record
}

const match = (credentialId: string, attributes: Record<string, string>) => ({
  credentialId,
  revealed: true,
  credentialInfo: { credentialId, attributes },
})

const heldItem = (credId: string, overrides: Partial<ProofCredentialItems>): ProofCredentialItems => ({
  credId,
  credName: credId,
  altCredentials: [credId],
  schemaId: `${credId}-schema`,
  credDefId: `${credId}-definition`,
  credExchangeRecord: walletCredential(credId),
  ...overrides,
})

const paintItem = ({ credId, colour }: { credId: string; colour: string }) =>
  heldItem(credId, {
    altCredentials: ['paint-new', 'paint-old'],
    attributes: [{ name: 'colour', value: colour, credentialId: credId } as any],
    attributeKeys: ['colour'],
  })

/**
 * A request for a colour, which two paint credentials answer, and for a shelf number of 3 or more, which the library
 * credential answers.
 */
export const requestData = (overrides: Partial<KeyedCredentialData> = {}): KeyedCredentialData =>
  ({
    groupedProof: [
      paintItem({ credId: 'paint-new', colour: 'green' }),
      paintItem({ credId: 'paint-old', colour: 'blue' }),
      heldItem('library', {
        predicates: [{ name: 'shelf', pType: '>=', pValue: 3, credentialId: 'library' } as any],
        predicateKeys: ['shelf'],
      }),
    ],
    retrievedCredentials: {
      attributes: {
        colour: [match('paint-new', { colour: 'green' }), match('paint-old', { colour: 'blue' })],
      },
      predicates: { shelf: [match('library', { shelf: '4' })] },
    },
    fullCredentials: [walletCredential('paint-new'), walletCredential('paint-old'), walletCredential('library')],
    ...overrides,
  }) as KeyedCredentialData

export const deferred = <Value = void>() => {
  let resolve!: (value: Value) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Value>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })

  return { promise, resolve, reject }
}
