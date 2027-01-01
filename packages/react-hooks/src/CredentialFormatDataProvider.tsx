import type { PropsWithChildren } from 'react'
import { RecordNotFoundError } from '@credo-ts/core'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import React, { useState, createContext, useContext, useEffect, useLayoutEffect } from 'react'

import { logReadFailure, recordsAddedByType, recordsRemovedByType, recordsUpdatedByType } from './recordUtils'
import { bufferUntilLoaded, resultOrder } from './recordState'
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

// Resolves undefined when the record was deleted before its data could be read, and null when the read failed.
const fetchCredentialInformation = async (
  agent: BifoldAgent,
  record: DidCommCredentialExchangeRecord,
  isActive: () => boolean
): Promise<CredentialFormatData | null | undefined> => {
  try {
    const formatData = await agent.modules.didcomm.credentials.getFormatData(record.id)
    return { ...formatData, id: record.id }
  } catch (error) {
    if (error instanceof RecordNotFoundError) return undefined
    if (isActive()) {
      logReadFailure(agent, 'warn', "CredentialFormatDataProvider: could not read a record's format data", error)
    }
    return null
  }
}

const fetchAllCredentialInformation = async (
  records: DidCommCredentialExchangeRecord[],
  fetchOne: (record: DidCommCredentialExchangeRecord) => Promise<CredentialFormatData | undefined>,
  isActive: () => boolean
): Promise<CredentialFormatData[]> => {
  const formattedData: Array<CredentialFormatData> = []
  for (const record of records) {
    if (!isActive()) break
    const formatData = await fetchOne(record)
    if (formatData) formattedData.push(formatData)
  }
  return formattedData
}

const CredentialFormatDataContext = createContext<FormattedDataState | undefined>(undefined)
const SetInUseContext = createContext<(inUse: boolean) => void>(() => undefined)

export const useCredentialsFormatData = () => {
  const credentialFormatDataContext = useContext(CredentialFormatDataContext)
  const setInUse = useContext(SetInUseContext)

  // A layout effect, so the read starts in the same task as the mount and hears what is saved after it.
  useLayoutEffect(() => setInUse(true), [setInUse])

  if (!credentialFormatDataContext) {
    throw new Error('useCredentialFormatData must be used within a CredentialFormatDataContextProvider')
  }

  return credentialFormatDataContext
}

export const useCredentialFormatDataById = (id: string): CredentialFormatData | undefined => {
  const { formattedData } = useCredentialsFormatData()
  return formattedData.find((c) => c.id === id)
}

// Holds the agent back until a hook is used, so an app that uses none pays for no reads. The flag is never
// cleared: a consumer that comes back, or a new agent, shouldn't wait for a hook again.
// Repeated in the proof provider: a shared module would be a new import path in build/.
const useAgentOnceUsed = (agent: BifoldAgent | undefined, setState: (state: FormattedDataState) => void) => {
  const [inUse, setInUse] = useState(false)

  // Kept out of the read effect, which has no agent until a hook is used: there it would reset at every
  // mount and re-render the hook's consumers.
  useEffect(() => {
    if (!agent) setState({ formattedData: [], loading: true })
  }, [agent, setState])

  return { agent: inUse ? agent : undefined, setInUse }
}

interface Props {
  agent: BifoldAgent | undefined
}

const CredentialFormatDataProvider: React.FC<PropsWithChildren<Props>> = ({ agent: providedAgent, children }) => {
  const [state, setState] = useState<{
    formattedData: Array<CredentialFormatData>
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
    const refresh = async (record: DidCommCredentialExchangeRecord) => {
      const number = order.next()
      const formatData = await fetchCredentialInformation(agent, record, () => active)
      // Claiming the number would drop an older fetch that works.
      if (formatData === null) return undefined
      const claimed = active && order.claim(record.id, number)
      if (claimed && formatData) changes.apply((current) => upsertRecord(formatData, current))
      return formatData
    }

    const credentialAdded$ = recordsAddedByType(agent, DidCommCredentialExchangeRecord).subscribe(refresh)

    const credentialUpdate$ = recordsUpdatedByType(agent, DidCommCredentialExchangeRecord).subscribe(refresh)

    const credentialRemove$ = recordsRemovedByType(agent, DidCommCredentialExchangeRecord).subscribe((record) => {
      order.claim(record.id, order.next())
      changes.apply((current) => removeRecord(record.id, current))
    })

    const load = async () => {
      const records = await agent.modules.didcomm.credentials.getAll()
      const formattedData = await fetchAllCredentialInformation(records, refresh, () => active)
      if (active) changes.loaded({ formattedData, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setState({ formattedData: [], loading: true })
      logReadFailure(agent, 'error', 'CredentialFormatDataProvider: first load failed', error)
    })

    return () => {
      active = false
      credentialAdded$.unsubscribe()
      credentialUpdate$.unsubscribe()
      credentialRemove$.unsubscribe()
    }
  }, [agent])

  return (
    <SetInUseContext.Provider value={setInUse}>
      <CredentialFormatDataContext.Provider value={state}>{children}</CredentialFormatDataContext.Provider>
    </SetInUseContext.Provider>
  )
}

export default CredentialFormatDataProvider
