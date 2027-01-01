import type { Agent } from '@credo-ts/core'
import type { PropsWithChildren } from 'react'
import { RecordNotFoundError } from '@credo-ts/core'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useState, createContext, useContext, useEffect, useLayoutEffect } from 'react'
import * as React from 'react'

import { logReadFailure, recordsAddedByType, recordsRemovedByType, recordsUpdatedByType } from './recordUtils'
import { bufferUntilLoaded, resultOrder } from './recordState'
import { BifoldAgent } from './agent'

type FormatReturn = Awaited<ReturnType<BifoldAgent['didcomm']['proofs']['getFormatData']>>

export type ProofFormatData = FormatReturn & { id: string }

type FormattedProofDataState = {
  formattedData: Array<ProofFormatData>
  loading: boolean
}

const addRecord = (record: ProofFormatData, state: FormattedProofDataState): FormattedProofDataState => {
  const newRecordsState = [...state.formattedData]
  newRecordsState.unshift(record)

  return {
    loading: state.loading,
    formattedData: newRecordsState,
  }
}

const updateRecord = (record: ProofFormatData, state: FormattedProofDataState): FormattedProofDataState => {
  const newRecordsState = [...state.formattedData]
  const index = newRecordsState.findIndex((r) => r.id === record.id)

  if (index > -1) {
    newRecordsState[index] = record
  }

  return {
    loading: state.loading,
    formattedData: newRecordsState,
  }
}

const removeRecord = (record: DidCommProofExchangeRecord, state: FormattedProofDataState): FormattedProofDataState => {
  const newRecordsState = state.formattedData.filter((r) => r.id !== record.id)

  return {
    loading: state.loading,
    formattedData: newRecordsState,
  }
}

const upsertRecord = (record: ProofFormatData, state: FormattedProofDataState): FormattedProofDataState =>
  state.formattedData.some((r) => r.id === record.id) ? updateRecord(record, state) : addRecord(record, state)

// Resolves undefined when the record was deleted before its data could be read, and null when the read failed.
const fetchProofInformation = async (
  agent: Agent,
  record: DidCommProofExchangeRecord,
  isActive: () => boolean
): Promise<ProofFormatData | null | undefined> => {
  try {
    const formatData = await agent.modules.didcomm.proofs.getFormatData(record.id)
    return { ...formatData, id: record.id }
  } catch (error) {
    if (error instanceof RecordNotFoundError) return undefined
    if (isActive()) {
      logReadFailure(agent, 'warn', "ProofFormatDataProvider: could not read a record's format data", error)
    }
    return null
  }
}

const fetchAllProofInformation = async (
  records: DidCommProofExchangeRecord[],
  fetchOne: (record: DidCommProofExchangeRecord) => Promise<ProofFormatData | undefined>,
  isActive: () => boolean
): Promise<ProofFormatData[]> => {
  const formattedData: Array<ProofFormatData> = []
  for (const record of records) {
    if (!isActive()) break
    const formatData = await fetchOne(record)
    if (formatData) formattedData.push(formatData)
  }
  return formattedData
}

const ProofFormatDataContext = createContext<FormattedProofDataState | undefined>(undefined)
const SetInUseContext = createContext<(inUse: boolean) => void>(() => undefined)

export const useProofsFormatData = () => {
  const proofFormatDataContext = useContext(ProofFormatDataContext)
  const setInUse = useContext(SetInUseContext)

  // A layout effect, so the read starts in the same task as the mount and hears what is saved after it.
  useLayoutEffect(() => setInUse(true), [setInUse])

  if (!proofFormatDataContext) {
    throw new Error('useProofFormatData must be used within a ProofFormatDataContextProvider')
  }

  return proofFormatDataContext
}

export const useProofFormatDataById = (id: string): ProofFormatData | undefined => {
  const { formattedData } = useProofsFormatData()
  return formattedData.find((c) => c.id === id)
}

// Holds the agent back until a hook is used, so an app that uses none pays for no reads. The flag is never
// cleared: a consumer that comes back, or a new agent, shouldn't wait for a hook again.
const useAgentOnceUsed = (agent: Agent | undefined, setState: (state: FormattedProofDataState) => void) => {
  const [inUse, setInUse] = useState(false)

  // Kept out of the read effect, which has no agent until a hook is used: there it would reset at every
  // mount and re-render the hook's consumers.
  useEffect(() => {
    if (!agent) setState({ formattedData: [], loading: true })
  }, [agent, setState])

  return { agent: inUse ? agent : undefined, setInUse }
}

interface Props {
  agent: Agent | undefined
}

const ProofFormatDataProvider: React.FC<PropsWithChildren<Props>> = ({ agent: providedAgent, children }) => {
  const [state, setState] = useState<{
    formattedData: Array<ProofFormatData>
    loading: boolean
  }>({
    formattedData: [],
    loading: true,
  })

  const { agent, setInUse } = useAgentOnceUsed(providedAgent, setState)

  useEffect(() => {
    if (!agent) return

    let active = true
    const changes = bufferUntilLoaded(setState)
    const order = resultOrder()

    // The first load fetches through this too. What it applies replays over the read, after any older
    // refresh that was queued before it.
    const refresh = async (record: DidCommProofExchangeRecord) => {
      const number = order.next()
      const formatData = await fetchProofInformation(agent, record, () => active)
      // Claiming the number would drop an older fetch that works.
      if (formatData === null) return undefined
      const claimed = active && order.claim(record.id, number)
      if (claimed && formatData) changes.apply((current) => upsertRecord(formatData, current))
      return formatData
    }

    const proofAdded$ = recordsAddedByType(agent, DidCommProofExchangeRecord).subscribe(refresh)

    const proofUpdate$ = recordsUpdatedByType(agent, DidCommProofExchangeRecord).subscribe(refresh)

    const proofRemove$ = recordsRemovedByType(agent, DidCommProofExchangeRecord).subscribe((record) => {
      order.claim(record.id, order.next())
      changes.apply((current) => removeRecord(record, current))
    })

    const load = async () => {
      const records = await agent.modules.didcomm.proofs.getAll()
      const formattedData = await fetchAllProofInformation(records, refresh, () => active)
      if (active) changes.loaded({ formattedData, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setState({ formattedData: [], loading: true })
      logReadFailure(agent, 'error', 'ProofFormatDataProvider: first load failed', error)
    })

    return () => {
      active = false
      proofAdded$.unsubscribe()
      proofUpdate$.unsubscribe()
      proofRemove$.unsubscribe()
    }
  }, [agent])

  return (
    <SetInUseContext.Provider value={setInUse}>
      <ProofFormatDataContext.Provider value={state}>{children}</ProofFormatDataContext.Provider>
    </SetInUseContext.Provider>
  )
}

export default ProofFormatDataProvider
