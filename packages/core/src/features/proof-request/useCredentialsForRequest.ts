import { useCredentials } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { BifoldLogger } from '../../services/logger'
import {
  arePredicatesSatisfied,
  getActiveCredentials,
  getChosenCredentialIds,
  getChosenMatches,
  getCredentialErrors,
  getCredentialFields,
  getCredentialsByOwnership,
  hasRevocationOffense,
} from '../../state/proof-request/rules'
import { CredentialDataForProof, ProofCredentialItems } from '../../types/proof-items'
import { evaluatePredicates } from '../../utils/helpers'
import { errorName, toBifoldError } from '../failure'

import { AskQuestion } from './useOpenQuestion'
import type { ProofRequestCard, ProofRequestOutcomeActions, ProofRequestServices } from './useProofRequestViewModel'

type LookupResult = { isFailed: false; value: CredentialDataForProof | undefined } | { isFailed: true; thrown: unknown }

type ShownResult = { data: CredentialDataForProof; selectedIds: string[] }

const NOTHING_SHOWN = {
  retrievedCredentials: undefined,
  activeCredentials: [] as ProofCredentialItems[],
  heldCredentials: [] as ProofCredentialItems[],
  missingCredentials: [] as ProofCredentialItems[],
  hasRevocationOffense: false,
  descriptorMetadata: undefined,
}

// The rejection is handled here, where the promise is made: a render that React throws away never runs the effect.
const startLookup = (
  getCredentialsForRequest: ProofRequestServices['getCredentialsForRequest'],
  proof: DidCommProofExchangeRecord,
  walletCredentials: DidCommCredentialExchangeRecord[]
): Promise<LookupResult> => {
  const failed = (thrown: unknown): LookupResult => ({ isFailed: true, thrown })
  try {
    return getCredentialsForRequest(proof, walletCredentials).then(
      (value): LookupResult => ({ isFailed: false, value }),
      failed
    )
  } catch (thrown) {
    return Promise.resolve(failed(thrown))
  }
}

const deriveShown = (shown: ShownResult | undefined) => {
  if (!shown) {
    return NOTHING_SHOWN
  }

  const { groupedProof, retrievedCredentials, fullCredentials, descriptorMetadata } = shown.data
  const credentialIds = getChosenCredentialIds(groupedProof, shown.selectedIds)
  const activeCredentials = getActiveCredentials(groupedProof, credentialIds)
  const { userCredentials, missingCredentials } = getCredentialsByOwnership(activeCredentials, fullCredentials)

  return {
    retrievedCredentials: getChosenMatches(retrievedCredentials, credentialIds),
    activeCredentials,
    heldCredentials: userCredentials,
    missingCredentials,
    hasRevocationOffense: hasRevocationOffense(fullCredentials, credentialIds, activeCredentials),
    descriptorMetadata,
  }
}

const logReplacedFailure = (
  result: LookupResult | undefined,
  isShared: boolean,
  handledFailures: WeakSet<LookupResult>,
  logger: BifoldLogger
) => {
  // The newest run reports a failure of the lookup it shares with this one.
  if (!result?.isFailed || isShared) {
    return
  }
  if (!handledFailures.has(result)) {
    handledFailures.add(result)
    logger.warn('[ProofRequest] Ignored a failed credential lookup that a newer one replaced', {
      errorName: errorName(result.thrown),
    })
  }
}

type UseLookupArgs = {
  proof: DidCommProofExchangeRecord | undefined
  selectedIds: string[]
  getCredentialsForRequest: ProofRequestServices['getCredentialsForRequest']
  onFailed: ProofRequestOutcomeActions['onFailed']
}

const useCredentialLookup = ({ proof, selectedIds, getCredentialsForRequest, onFailed }: UseLookupArgs) => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const walletCredentials = useCredentials().records
  const [isLoading, setLoading] = useState(true)
  const [shown, setShown] = useState<ShownResult>()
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
  const latestRun = useRef({ lookup })

  useEffect(() => {
    setLoading(true)
    const run = { lookup }
    latestRun.current = run
    const showResult = async () => {
      const result = await lookup
      if (run !== latestRun.current) {
        logReplacedFailure(result, lookup === latestRun.current.lookup, reportedFailures.current, logger)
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
    }

    showResult()
  }, [lookup, selectedIds, t, logger])

  return { isLoading, shown }
}

type UseCredentialsForRequestArgs = {
  proofId: string
  proof: DidCommProofExchangeRecord | undefined
  getCredentialsForRequest: ProofRequestServices['getCredentialsForRequest']
  onFailed: ProofRequestOutcomeActions['onFailed']
  onChooseCredential: ProofRequestOutcomeActions['onChooseCredential']
  askQuestion: AskQuestion
}

export const useCredentialsForRequest = ({
  proofId,
  proof,
  getCredentialsForRequest,
  onFailed,
  onChooseCredential,
  askQuestion,
}: UseCredentialsForRequestArgs) => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const { isLoading, shown } = useCredentialLookup({ proof, selectedIds, getCredentialsForRequest, onFailed })
  const current = useMemo(() => deriveShown(shown), [shown])

  const chooseCredential = useCallback(
    (selectedCredentialId: string, alternativeCredentialIds: string[]) => {
      if (!onChooseCredential) {
        return
      }

      const selectionWhenAsked =
        selectedIds.length > 0 ? selectedIds : current.activeCredentials.map((item) => item.credId)

      askQuestion(
        () => onChooseCredential({ proofId, selectedCredentialId, alternativeCredentialIds }),
        (reply) => {
          if (reply.status !== 'chosen') {
            return
          }
          if (!alternativeCredentialIds.includes(reply.credentialId)) {
            logger.warn('[ProofRequest] Ignored a credential choice that is not one of the alternatives')
            return
          }
          const others = selectionWhenAsked.filter((id) => !alternativeCredentialIds.includes(id))
          setSelectedIds([reply.credentialId, ...others])
        },
        (thrown) => logger.warn('[ProofRequest] Ignored a failed credential choice', { errorName: errorName(thrown) })
      )
    },
    [onChooseCredential, selectedIds, current, askQuestion, proofId, logger]
  )

  const { missingCards, heldCards } = useMemo(() => {
    const fields = getCredentialFields(current.retrievedCredentials)
    const toCard = (item: ProofCredentialItems, isMissing: boolean): ProofRequestCard => {
      const { altCredentials } = item
      return {
        item,
        displayItems: [...(item.attributes ?? []), ...evaluatePredicates(fields, item.credId)(item)],
        errors: getCredentialErrors(item, {
          isMissing,
          arePredicatesSatisfied: arePredicatesSatisfied(current.activeCredentials, fields, item.credId),
        }),
        handleChooseCredential:
          onChooseCredential && altCredentials && altCredentials.length > 1
            ? () => chooseCredential(item.credId, altCredentials)
            : undefined,
      }
    }

    return {
      missingCards: current.missingCredentials.map((item) => toCard(item, true)),
      heldCards: current.heldCredentials.map((item) => toCard(item, false)),
    }
  }, [current, onChooseCredential, chooseCredential])

  return {
    isLoading,
    retrievedCredentials: current.retrievedCredentials,
    activeCredentials: current.activeCredentials,
    descriptorMetadata: current.descriptorMetadata,
    hasRevocationOffense: current.hasRevocationOffense,
    missingCards,
    heldCards,
  }
}
