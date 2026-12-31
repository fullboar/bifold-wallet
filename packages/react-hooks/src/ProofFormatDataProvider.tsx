import type { Agent } from '@credo-ts/core'
import type { PropsWithChildren } from 'react'
import { RecordNotFoundError } from '@credo-ts/core'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useState, createContext, useContext, useEffect } from 'react'
import * as React from 'react'

import { recordsAddedByType, recordsRemovedByType, recordsUpdatedByType } from './recordUtils'
import { bufferUntilLoaded } from './recordState'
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

// Resolves undefined when the record was deleted before its data could be read.
const fetchProofInformation = async (
  agent: Agent,
  record: DidCommProofExchangeRecord
): Promise<ProofFormatData | undefined> => {
  try {
    const formatData = await agent.modules.didcomm.proofs.getFormatData(record.id)
    return { ...formatData, id: record.id }
  } catch (error) {
    if (error instanceof RecordNotFoundError) return undefined
    throw error
  }
}

const fetchAllProofInformation = async (
  agent: Agent,
  records: DidCommProofExchangeRecord[],
  isActive: () => boolean
): Promise<ProofFormatData[]> => {
  const formattedData: Array<ProofFormatData> = []
  for (const record of records) {
    if (!isActive()) break
    const formatData = await fetchProofInformation(agent, record)
    if (formatData) formattedData.push(formatData)
  }
  return formattedData
}

const ProofFormatDataContext = createContext<FormattedProofDataState | undefined>(undefined)

export const useProofsFormatData = () => {
  const proofFormatDataContext = useContext(ProofFormatDataContext)

  if (!proofFormatDataContext) {
    throw new Error('useProofFormatData must be used within a ProofFormatDataContextProvider')
  }

  return proofFormatDataContext
}

export const useProofFormatDataById = (id: string): ProofFormatData | undefined => {
  const { formattedData } = useProofsFormatData()
  return formattedData.find((c) => c.id === id)
}

interface Props {
  agent: Agent | undefined
}

const ProofFormatDataProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const [state, setState] = useState<{
    formattedData: Array<ProofFormatData>
    loading: boolean
  }>({
    formattedData: [],
    loading: true,
  })

  useEffect(() => {
    if (!agent) {
      setState({ formattedData: [], loading: true })
      return
    }

    let active = true
    const changes = bufferUntilLoaded(setState)
    // The newest fetch for each record. A removal or cleanup clears it, so a late fetch writes nothing.
    const newest = new Map<string, symbol>()

    const refresh = async (record: DidCommProofExchangeRecord) => {
      const token = Symbol()
      newest.set(record.id, token)
      const formatData = await fetchProofInformation(agent, record)
      if (newest.get(record.id) !== token) return
      newest.delete(record.id)
      if (formatData) changes.apply((current) => upsertRecord(formatData, current))
    }

    const proofAdded$ = recordsAddedByType(agent, DidCommProofExchangeRecord).subscribe(refresh)

    const proofUpdate$ = recordsUpdatedByType(agent, DidCommProofExchangeRecord).subscribe(refresh)

    const proofRemove$ = recordsRemovedByType(agent, DidCommProofExchangeRecord).subscribe((record) => {
      newest.delete(record.id)
      changes.apply((current) => removeRecord(record, current))
    })

    const load = async () => {
      const records = await agent.modules.didcomm.proofs.getAll()
      const formattedData = await fetchAllProofInformation(agent, records, () => active)
      if (active) changes.loaded({ formattedData, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      throw error
    })

    return () => {
      active = false
      newest.clear()
      proofAdded$.unsubscribe()
      proofUpdate$.unsubscribe()
      proofRemove$.unsubscribe()
    }
  }, [agent])

  return <ProofFormatDataContext.Provider value={state}>{children}</ProofFormatDataContext.Provider>
}

export default ProofFormatDataProvider
