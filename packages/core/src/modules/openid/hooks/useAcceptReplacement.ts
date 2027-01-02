import { Agent } from '@credo-ts/core'
import { useCallback } from 'react'
import { TOKENS, useServices } from '../../../container-api'
import type { BifoldLogger } from '../../../services/logger'
import { useAppAgent } from '../../../utils/agent'
import { useOpenIDCredentials } from '../context/OpenIDCredentialRecordProvider'
import { credentialRegistry, selectOldIdByReplacementId } from '../refresh/registry'
import {
  deleteOpenIDCredential,
  findOpenIDCredentialById,
  OpenIDCredentialRecord,
  storeOpenIDCredential,
} from '../credentialRecord'

export async function acceptNewOpenIDCredential(agent: Agent, logger: BifoldLogger, newCred: OpenIDCredentialRecord) {
  logger.info(`🟢 [useAcceptReplacement] accepting new credential → ${newCred.id}`)

  await storeOpenIDCredential(agent, newCred)

  const oldId = selectOldIdByReplacementId(newCred.id)
  if (!oldId) {
    logger.info(`ℹ️ [useAcceptReplacement] no replacement mapping for ${newCred.id} — done`)
    return
  }

  const oldRecord = await findOpenIDCredentialById(agent, oldId)

  if (!oldRecord) {
    logger.warn(`⚠️ [useAcceptReplacement] old record ${oldId} not found — skipping delete`)
    // still accept swap in registry to avoid stuck state
    credentialRegistry.getState().acceptReplacement(oldId)
    return
  }

  await deleteOpenIDCredential(agent, oldRecord)

  credentialRegistry.getState().acceptReplacement(oldId)

  logger.info(`✅ [useAcceptReplacement] replacement complete: old=${oldId} → new=${newCred.id}`)
}

/**
 * A hook that provides functions to accept newly issued credentials, handling replacements if applicable.
 */

export function useAcceptReplacement() {
  const { getCredentialById } = useOpenIDCredentials()
  const { agent } = useAppAgent()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])

  const acceptNewCredential = useCallback(
    async (newCred: OpenIDCredentialRecord) => {
      if (!agent) {
        throw new Error('Agent not ready')
      }

      await acceptNewOpenIDCredential(agent, logger, newCred)
    },
    [agent, logger]
  )

  /**
   * Convenience: accept by new credential id (fetch via provider first).
   * Useful if your screen only carries the new id.
   */
  const acceptById = useCallback(
    async (newId: string) => {
      const rec = await getCredentialById(newId)
      if (!rec) throw new Error(`New credential not found for id=${newId}`)
      await acceptNewCredential(rec)
    },
    [getCredentialById, acceptNewCredential]
  )

  return { acceptNewCredential, acceptById }
}
