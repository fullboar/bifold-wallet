import { OCABundleResolverType } from '@bifold/oca/build/legacy'
import { useLayoutEffect, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
import { getSensitiveWarning, hasFlaggedAttribute, SensitiveCheck } from '../../state/proof-request/rules'
import { ProofCredentialItems } from '../../types/proof-items'

export type ResolveOcaBundle = OCABundleResolverType['resolveAllBundles']

/** One credential's answer. Never rejects: a failed lookup or an unreadable bundle is `CouldNotCheck`. */
export const checkSensitiveAttributes = async (
  item: ProofCredentialItems,
  resolveOcaBundle: ResolveOcaBundle
): Promise<SensitiveCheck> => {
  if (!(item.credDefId || item.schemaId)) {
    return SensitiveCheck.NotFlagged
  }
  try {
    const overlay = await resolveOcaBundle({
      identifiers: { credentialDefinitionId: item.credDefId, schemaId: item.schemaId },
    })
    return hasFlaggedAttribute(item.attributes, overlay) ? SensitiveCheck.Flagged : SensitiveCheck.NotFlagged
  } catch {
    return SensitiveCheck.CouldNotCheck
  }
}

/** Whether to warn that `credentials` hold a sensitive attribute. A new argument identity restarts the check. */
export const useSensitiveAttributeWarning = (
  credentials: ProofCredentialItems[],
  resolveOcaBundle: ResolveOcaBundle
): boolean => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const [warning, setWarning] = useState(false)

  // A layout effect so the cleanup runs during the commit. A passive one runs later, and an old
  // lookup could answer in between, before it is marked stale.
  useLayoutEffect(() => {
    // A check started for other credentials must not set the answer.
    let isStale = false

    const checks = credentials.map((item) => checkSensitiveAttributes(item, resolveOcaBundle))
    // Attached before `Promise.all`, so a flag is never set after the final answer.
    checks.forEach((pending) =>
      pending.then((check) => {
        // One flag is enough, without waiting for the other lookups.
        if (check === SensitiveCheck.Flagged && !isStale) {
          setWarning(true)
        }
      })
    )

    Promise.all(checks).then((results) => {
      if (isStale) {
        return
      }
      if (results.includes(SensitiveCheck.CouldNotCheck)) {
        logger.warn('[ProofRequest] Could not check every credential for sensitive attributes')
      }
      setWarning((previous) => getSensitiveWarning(results, previous))
    })

    return () => {
      isStale = true
    }
  }, [credentials, resolveOcaBundle, logger])

  return warning
}
