import { useCredentials } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { BifoldLogger } from '../../services/logger'
import { CredentialDataForProof } from '../../types/proof-items'
import { errorName, Failure, toBifoldError } from '../failure'

import { LookupResult, startLookup } from './startLookup'
import type { ProofRequestServices } from './useProofRequestViewModel'

export type ShownResult = { data: CredentialDataForProof; selectedIds: string[] }

const logReplacedFailure = (
  result: LookupResult | undefined,
  handledFailures: WeakSet<LookupResult>,
  logger: BifoldLogger,
  logTag: string
) => {
  if (result?.isFailed && !handledFailures.has(result)) {
    handledFailures.add(result)
    logger.warn(`${logTag} Ignored a failed credential lookup that a newer one replaced`, {
      errorName: errorName(result.thrown),
    })
  }
}

type UseLookupArgs = {
  proof: DidCommProofExchangeRecord | undefined
  selectedIds: string[]
  getCredentialsForRequest: ProofRequestServices['getCredentialsForRequest']
  onFailed: (failure: Failure<'load'>) => void
  logTag: string
}

export const useCredentialLookup = ({
  proof,
  selectedIds,
  getCredentialsForRequest,
  onFailed,
  logTag,
}: UseLookupArgs) => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const walletCredentials = useCredentials().records
  const [isLoading, setLoading] = useState(true)
  const [shown, setShown] = useState<ShownResult>()
  const [finishedLookup, setFinishedLookup] = useState<Promise<LookupResult>>()
  const reportedFailures = useRef(new WeakSet<LookupResult>())

  // Read through a ref: a new callback must not start a run.
  const onFailedRef = useRef(onFailed)
  useEffect(() => {
    onFailedRef.current = onFailed
  }, [onFailed])

  const lookup = useMemo(
    () => (proof ? startLookup(getCredentialsForRequest, proof, walletCredentials) : undefined),
    [proof, walletCredentials, getCredentialsForRequest]
  )
  // Not an effect cleanup: a load still running when the feature is removed must still report its failure.
  const latestLookup = useRef(lookup)
  // A layout effect: an older lookup can settle between the commit and a passive effect.
  useLayoutEffect(() => {
    latestLookup.current = lookup
  }, [lookup])

  useEffect(() => {
    setLoading(true)
    const showResult = async () => {
      const result = await lookup
      if (lookup !== latestLookup.current) {
        logReplacedFailure(result, reportedFailures.current, logger, logTag)
        return
      }
      setLoading(false)

      if (result?.isFailed) {
        // Several runs can wait on one lookup.
        if (!reportedFailures.current.has(result)) {
          reportedFailures.current.add(result)
          const error = toBifoldError(result.thrown, t('Error.Title1043'), t('Error.Message1043'), 1043)
          onFailedRef.current({ operation: 'load', error })
        }
      } else if (result?.value) {
        setShown({ data: result.value, selectedIds })
      }
      // Last: where updates aren't batched, a caller must not see a finished lookup before its result.
      setFinishedLookup(lookup)
    }

    showResult()
  }, [lookup, selectedIds, t, logger, logTag])

  return { isLoading, shown, isFinished: finishedLookup === lookup }
}
