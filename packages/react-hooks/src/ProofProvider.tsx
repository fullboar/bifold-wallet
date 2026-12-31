import type { RecordsState } from './recordUtils'
import type { PropsWithChildren } from 'react'
import { DidCommProofState, DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useState, createContext, useContext, useEffect, useMemo } from 'react'
import * as React from 'react'

import {
  recordsRemovedByType,
  recordsUpdatedByType,
  recordsAddedByType,
  removeRecord,
  updateRecord,
  logReadFailure,
} from './recordUtils'
import { bufferUntilLoaded, upsertRecord } from './recordState'
import { BifoldAgent } from './agent'

const ProofContext = createContext<RecordsState<DidCommProofExchangeRecord> | undefined>(undefined)

export const useProofs = () => {
  const proofContext = useContext(ProofContext)
  if (!proofContext) {
    throw new Error('useProofs must be used within a ProofContextProvider')
  }
  return proofContext
}

export const useProofsByConnectionId = (connectionId: string): DidCommProofExchangeRecord[] => {
  const { records: proofs } = useProofs()
  return useMemo(
    () => proofs.filter((proof: DidCommProofExchangeRecord) => proof.connectionId === connectionId),
    [proofs, connectionId]
  )
}

export const useProofById = (id: string): DidCommProofExchangeRecord | undefined => {
  const { records: proofs } = useProofs()
  return proofs.find((p: DidCommProofExchangeRecord) => p.id === id)
}

export const useProofByState = (state: DidCommProofState | DidCommProofState[]): DidCommProofExchangeRecord[] => {
  const states = useMemo(() => (typeof state === 'string' ? [state] : state), [state])

  const { records: proofs } = useProofs()

  const filteredProofs = useMemo(
    () =>
      proofs.filter((r: DidCommProofExchangeRecord) => {
        if (states.includes(r.state)) return r
      }),
    [proofs, states]
  )

  return filteredProofs
}

export const useProofNotInState = (state: DidCommProofState | DidCommProofState[]): DidCommProofExchangeRecord[] => {
  const states = useMemo(() => (typeof state === 'string' ? [state] : state), [state])

  const { records: proofs } = useProofs()

  const filteredProofs = useMemo(
    () =>
      proofs.filter((r: DidCommProofExchangeRecord) => {
        if (!states.includes(r.state)) return r
      }),
    [proofs, states]
  )

  return filteredProofs
}

interface Props {
  agent: BifoldAgent | undefined
}

const ProofProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const [state, setState] = useState<RecordsState<DidCommProofExchangeRecord>>({
    records: [],
    loading: true,
  })

  useEffect(() => {
    if (!agent) {
      setState({ records: [], loading: true })
      return
    }

    let active = true
    const changes = bufferUntilLoaded(setState)

    const proofAdded$ = recordsAddedByType(agent, DidCommProofExchangeRecord).subscribe((record) =>
      changes.apply((current) => upsertRecord(record, current))
    )

    const proofUpdated$ = recordsUpdatedByType(agent, DidCommProofExchangeRecord).subscribe((record) =>
      changes.apply((current) => updateRecord(record, current))
    )

    const proofRemoved$ = recordsRemovedByType(agent, DidCommProofExchangeRecord).subscribe((record) =>
      changes.apply((current) => removeRecord(record, current))
    )

    const load = async () => {
      const records = await agent.modules.didcomm.proofs.getAll()
      if (active) changes.loaded({ records, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setState({ records: [], loading: true })
      logReadFailure(agent, 'error', 'ProofProvider: first load failed', error)
    })

    return () => {
      active = false
      proofAdded$?.unsubscribe()
      proofUpdated$?.unsubscribe()
      proofRemoved$?.unsubscribe()
    }
  }, [agent])

  return <ProofContext.Provider value={state}>{children}</ProofContext.Provider>
}

export default ProofProvider
