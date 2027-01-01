import { useCredentials } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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

import { LookupResult, startLookup } from './startLookup'
import { AskQuestion } from './useOpenQuestion'
import type { ProofRequestCard, ProofRequestOutcomeActions, ProofRequestServices } from './useProofRequestViewModel'

type ShownResult = { data: CredentialDataForProof; selectedIds: string[] }

const NOTHING_SHOWN = {
  retrievedCredentials: undefined,
  activeCredentials: [] as ProofCredentialItems[],
  heldCredentials: [] as ProofCredentialItems[],
  missingCredentials: [] as ProofCredentialItems[],
  hasRevocationOffense: false,
  descriptorMetadata: undefined,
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
  handledFailures: WeakSet<LookupResult>,
  logger: BifoldLogger
) => {
  if (result?.isFailed && !handledFailures.has(result)) {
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
  const latestLookup = useRef(lookup)

  useEffect(() => {
    setLoading(true)
    latestLookup.current = lookup
    const showResult = async () => {
      const result = await lookup
      if (lookup !== latestLookup.current) {
        logReplacedFailure(result, reportedFailures.current, logger)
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

// A finished request's choice can't be shown or shared, so a reply is dropped. A missing record may come back.
const useSelection = (proof: DidCommProofExchangeRecord | undefined) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  // Read through a ref: a reply arrives after the render that asked. Set in a layout effect, because a
  // reply can land between the commit and a passive effect, and would read the old record.
  const proofRef = useRef(proof)
  useLayoutEffect(() => {
    proofRef.current = proof
  }, [proof])

  const unlessFinished = useCallback(
    <Value>(handle: (value: Value) => void) =>
      (value: Value) => {
        const record = proofRef.current
        if (!record || record.state === DidCommProofState.RequestReceived) {
          handle(value)
        }
      },
    []
  )

  return { selectedIds, setSelectedIds, unlessFinished }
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
  const { selectedIds, setSelectedIds, unlessFinished } = useSelection(proof)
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
        unlessFinished((reply) => {
          if (reply.status !== 'chosen') {
            return
          }
          if (!alternativeCredentialIds.includes(reply.credentialId)) {
            logger.warn('[ProofRequest] Ignored a credential choice that is not one of the alternatives')
            return
          }
          const others = selectionWhenAsked.filter((id) => !alternativeCredentialIds.includes(id))
          setSelectedIds([reply.credentialId, ...others])
        }),
        (thrown) => logger.warn('[ProofRequest] Ignored a failed credential choice', { errorName: errorName(thrown) })
      )
    },
    [onChooseCredential, selectedIds, setSelectedIds, current, askQuestion, proofId, logger, unlessFinished]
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
