import type { PropsWithChildren } from 'react'
import { RecordNotFoundError } from '@credo-ts/core'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import React, { useState, createContext, useContext, useEffect } from 'react'

import { recordsAddedByType, recordsRemovedByType, recordsUpdatedByType } from './recordUtils'
import { bufferUntilLoaded } from './recordState'
import { BifoldAgent } from './agent'

type FormatReturn = Awaited<ReturnType<BifoldAgent['didcomm']['credentials']['getFormatData']>>

export type CredentialFormatData = FormatReturn & {
  id: string
}

type FormattedDataState = {
  formattedData: Array<CredentialFormatData>
  loading: boolean
}

const addRecord = (record: CredentialFormatData, state: FormattedDataState): FormattedDataState => {
  const newRecordsState = [...state.formattedData]
  newRecordsState.unshift(record)

  return {
    loading: state.loading,
    formattedData: newRecordsState,
  }
}

const updateRecord = (record: CredentialFormatData, state: FormattedDataState): FormattedDataState => {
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

const removeRecord = (recordId: string, state: FormattedDataState): FormattedDataState => {
  const newRecordsState = state.formattedData.filter((r) => r.id !== recordId)

  return {
    loading: state.loading,
    formattedData: newRecordsState,
  }
}

const upsertRecord = (record: CredentialFormatData, state: FormattedDataState): FormattedDataState =>
  state.formattedData.some((r) => r.id === record.id) ? updateRecord(record, state) : addRecord(record, state)

// Resolves undefined when the record was deleted before its data could be read.
const fetchCredentialInformation = async (
  agent: BifoldAgent,
  record: DidCommCredentialExchangeRecord
): Promise<CredentialFormatData | undefined> => {
  try {
    const formatData = await agent.modules.didcomm.credentials.getFormatData(record.id)
    return { ...formatData, id: record.id }
  } catch (error) {
    if (error instanceof RecordNotFoundError) return undefined
    throw error
  }
}

const fetchAllCredentialInformation = async (
  agent: BifoldAgent,
  records: DidCommCredentialExchangeRecord[],
  isActive: () => boolean
): Promise<CredentialFormatData[]> => {
  const formattedData: Array<CredentialFormatData> = []
  for (const record of records) {
    if (!isActive()) break
    const formatData = await fetchCredentialInformation(agent, record)
    if (formatData) formattedData.push(formatData)
  }
  return formattedData
}

const CredentialFormatDataContext = createContext<FormattedDataState | undefined>(undefined)

export const useCredentialsFormatData = () => {
  const credentialFormatDataContext = useContext(CredentialFormatDataContext)

  if (!credentialFormatDataContext) {
    throw new Error('useCredentialFormatData must be used within a CredentialFormatDataContextProvider')
  }

  return credentialFormatDataContext
}

export const useCredentialFormatDataById = (id: string): CredentialFormatData | undefined => {
  const { formattedData } = useCredentialsFormatData()
  return formattedData.find((c) => c.id === id)
}

interface Props {
  agent: BifoldAgent | undefined
}

const CredentialFormatDataProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const [state, setState] = useState<{
    formattedData: Array<CredentialFormatData>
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

    const refresh = async (record: DidCommCredentialExchangeRecord) => {
      const token = Symbol()
      newest.set(record.id, token)
      const formatData = await fetchCredentialInformation(agent, record)
      if (newest.get(record.id) !== token) return
      newest.delete(record.id)
      if (formatData) changes.apply((current) => upsertRecord(formatData, current))
    }

    const credentialAdded$ = recordsAddedByType(agent, DidCommCredentialExchangeRecord).subscribe(refresh)

    const credentialUpdate$ = recordsUpdatedByType(agent, DidCommCredentialExchangeRecord).subscribe(refresh)

    const credentialRemove$ = recordsRemovedByType(agent, DidCommCredentialExchangeRecord).subscribe((record) => {
      newest.delete(record.id)
      changes.apply((current) => removeRecord(record.id, current))
    })

    const load = async () => {
      const records = await agent.modules.didcomm.credentials.getAll()
      const formattedData = await fetchAllCredentialInformation(agent, records, () => active)
      if (active) changes.loaded({ formattedData, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      throw error
    })

    return () => {
      active = false
      newest.clear()
      credentialAdded$.unsubscribe()
      credentialUpdate$.unsubscribe()
      credentialRemove$.unsubscribe()
    }
  }, [agent])

  return <CredentialFormatDataContext.Provider value={state}>{children}</CredentialFormatDataContext.Provider>
}

export default CredentialFormatDataProvider
