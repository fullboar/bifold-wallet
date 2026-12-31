import type { RecordsState } from './recordUtils'
import type { Agent } from '@credo-ts/core'
import type { PropsWithChildren } from 'react'
import { DidCommCredentialExchangeRecord, DidCommCredentialState } from '@credo-ts/didcomm'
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

const CredentialContext = createContext<RecordsState<DidCommCredentialExchangeRecord> | undefined>(undefined)

export const useCredentials = () => {
  const credentialContext = useContext(CredentialContext)
  if (!credentialContext) {
    throw new Error('useCredentials must be used within a CredentialContextProvider')
  }
  return credentialContext
}

export const useCredentialsByConnectionId = (connectionId: string): DidCommCredentialExchangeRecord[] => {
  const { records: credentials } = useCredentials()
  return useMemo(
    () => credentials.filter((credential: DidCommCredentialExchangeRecord) => credential.connectionId === connectionId),
    [credentials, connectionId]
  )
}

export const useCredentialById = (id: string): DidCommCredentialExchangeRecord | undefined => {
  const { records: credentials } = useCredentials()
  return credentials.find((c: DidCommCredentialExchangeRecord) => c.id === id)
}

export const useCredentialByState = (
  state: DidCommCredentialState | DidCommCredentialState[]
): DidCommCredentialExchangeRecord[] => {
  const states = useMemo(() => (typeof state === 'string' ? [state] : state), [state])

  const { records: credentials } = useCredentials()

  const filteredCredentials = useMemo(
    () => credentials.filter((r: DidCommCredentialExchangeRecord) => states.includes(r.state)),
    [credentials, states]
  )
  return filteredCredentials
}

export const useCredentialNotInState = (state: DidCommCredentialState | DidCommCredentialState[]) => {
  const states = useMemo(() => (typeof state === 'string' ? [state] : state), [state])

  const { records: credentials } = useCredentials()

  const filteredCredentials = useMemo(
    () => credentials.filter((r: DidCommCredentialExchangeRecord) => !states.includes(r.state)),
    [credentials, states]
  )

  return filteredCredentials
}

interface Props {
  agent: Agent | undefined
}

const CredentialProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const [state, setState] = useState<RecordsState<DidCommCredentialExchangeRecord>>({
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

    const credentialAdded$ = recordsAddedByType(agent, DidCommCredentialExchangeRecord).subscribe((record) =>
      changes.apply((current) => upsertRecord(record, current))
    )

    const credentialUpdated$ = recordsUpdatedByType(agent, DidCommCredentialExchangeRecord).subscribe((record) =>
      changes.apply((current) => updateRecord(record, current))
    )

    const credentialRemoved$ = recordsRemovedByType(agent, DidCommCredentialExchangeRecord).subscribe((record) =>
      changes.apply((current) => removeRecord(record, current))
    )

    const load = async () => {
      const records: DidCommCredentialExchangeRecord[] = await agent.modules.didcomm.credentials.getAll()
      if (active) changes.loaded({ records, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setState({ records: [], loading: true })
      logReadFailure(agent, 'error', 'CredentialProvider: first load failed', error)
    })

    return () => {
      active = false
      credentialAdded$?.unsubscribe()
      credentialUpdated$?.unsubscribe()
      credentialRemoved$?.unsubscribe()
    }
  }, [agent])

  return <CredentialContext.Provider value={state}>{children}</CredentialContext.Provider>
}

export default CredentialProvider
