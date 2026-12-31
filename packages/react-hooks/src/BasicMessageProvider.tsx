import type { RecordsState } from './recordUtils'
import type { PropsWithChildren } from 'react'
import { DidCommBasicMessageRecord } from '@credo-ts/didcomm'
import { useState, createContext, useContext, useEffect, useMemo } from 'react'
import * as React from 'react'
import {
  recordsAddedByType,
  recordsRemovedByType,
  recordsUpdatedByType,
  removeRecord,
  updateRecord,
  logReadFailure,
} from './recordUtils'
import { bufferUntilLoaded, upsertRecord } from './recordState'
import { BifoldAgent } from './agent'

const BasicMessageContext = createContext<RecordsState<DidCommBasicMessageRecord> | undefined>(undefined)

export const useBasicMessages = () => {
  const basicMessageContext = useContext(BasicMessageContext)
  if (!basicMessageContext) {
    throw new Error('useBasicMessages must be used within a BasicMessageContextProvider')
  }
  return basicMessageContext
}

export const useBasicMessagesByConnectionId = (connectionId: string): DidCommBasicMessageRecord[] => {
  const { records: basicMessages } = useBasicMessages()

  const messages = useMemo(
    () => basicMessages.filter((m) => m.connectionId === connectionId),
    [basicMessages, connectionId]
  )

  return messages
}

interface Props {
  agent: BifoldAgent | undefined
}

const BasicMessageProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const [state, setState] = useState<RecordsState<DidCommBasicMessageRecord>>({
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

    const basicMessageAdded$ = recordsAddedByType(agent, DidCommBasicMessageRecord).subscribe((record) =>
      changes.apply((current) => upsertRecord(record, current))
    )

    const basicMessageUpdated$ = recordsUpdatedByType(agent, DidCommBasicMessageRecord).subscribe((record) =>
      changes.apply((current) => updateRecord(record, current))
    )

    const basicMessageRemoved$ = recordsRemovedByType(agent, DidCommBasicMessageRecord).subscribe((record) =>
      changes.apply((current) => removeRecord(record, current))
    )

    const load = async () => {
      const records = await agent.modules.didcomm.basicMessages.findAllByQuery({})
      if (active) changes.loaded({ records, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setState({ records: [], loading: true })
      logReadFailure(agent, 'error', 'BasicMessageProvider: first load failed', error)
    })

    return () => {
      active = false
      basicMessageAdded$?.unsubscribe()
      basicMessageUpdated$?.unsubscribe()
      basicMessageRemoved$?.unsubscribe()
    }
  }, [agent])

  return <BasicMessageContext.Provider value={state}>{children}</BasicMessageContext.Provider>
}

export default BasicMessageProvider
