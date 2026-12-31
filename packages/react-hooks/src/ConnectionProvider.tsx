import type { RecordsState } from './recordUtils'
import { DidCommDidExchangeState, DidCommConnectionType, DidCommConnectionRecord } from '@credo-ts/didcomm'
import type { PropsWithChildren } from 'react'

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

export type UseConnectionsOptions = {
  excludedTypes?: Array<DidCommConnectionType | string>
  connectionState?: DidCommDidExchangeState
}

const ConnectionContext = createContext<RecordsState<DidCommConnectionRecord> | undefined>(undefined)

/**
 * This method retrieves the connection context for the current agent.
 * From this you can access all connection records for the agent.
 * @param options options for useConnections hook, lets us filter out specific types and limit states
 * @returns a connection context containing information about the agents connections
 */
export const useConnections = (options: UseConnectionsOptions = {}) => {
  const connectionContext = useContext(ConnectionContext)

  let connections = connectionContext?.records
  connections = useMemo(() => {
    if (!connections) {
      throw new Error('useConnections must be used within a ConnectionContextProvider')
    }
    // do not filter if not filter options are provided to save on a loop
    if (!options.connectionState && !options.excludedTypes) return connections

    return connections.filter((record: DidCommConnectionRecord) => {
      // By default we include this connection
      // Filter by state (if connectionState is defined)
      if (options.connectionState && options.connectionState !== record.state) return false

      // Exclude records with certain connection types (if defined)
      const recordTypes = record.connectionTypes as Array<DidCommConnectionType | string> | null
      if (options.excludedTypes && recordTypes && recordTypes.length !== 0) {
        return recordTypes.some((connectionType) => !options.excludedTypes?.includes(connectionType))
      }
      return true
    })
  }, [connections, options.connectionState, options.excludedTypes])

  return { ...connectionContext, records: connections }
}

export const useConnectionById = (id: string): DidCommConnectionRecord | undefined => {
  const { records: connections } = useConnections()
  return connections.find((c: DidCommConnectionRecord) => c.id === id)
}

interface Props {
  agent: BifoldAgent | undefined
}

const ConnectionProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const [state, setState] = useState<RecordsState<DidCommConnectionRecord>>({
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

    const connectionAdded$ = recordsAddedByType(agent, DidCommConnectionRecord).subscribe((record) =>
      changes.apply((current) => upsertRecord(record, current))
    )

    const connectionUpdated$ = recordsUpdatedByType(agent, DidCommConnectionRecord).subscribe((record) =>
      changes.apply((current) => updateRecord(record, current))
    )

    const connectionRemoved$ = recordsRemovedByType(agent, DidCommConnectionRecord).subscribe((record) =>
      changes.apply((current) => removeRecord(record, current))
    )

    const load = async () => {
      const records = await agent.modules.didcomm.connections.getAll()
      if (active) changes.loaded({ records, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setState({ records: [], loading: true })
      logReadFailure(agent, 'error', 'ConnectionProvider: first load failed', error)
    })

    return () => {
      active = false
      connectionAdded$.unsubscribe()
      connectionUpdated$.unsubscribe()
      connectionRemoved$.unsubscribe()
    }
  }, [agent])

  return <ConnectionContext.Provider value={state}>{children}</ConnectionContext.Provider>
}

export default ConnectionProvider
