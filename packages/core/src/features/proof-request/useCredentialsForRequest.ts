import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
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
import { ProofCredentialItems } from '../../types/proof-items'
import { evaluatePredicates } from '../../utils/helpers'
import { errorName } from '../failure'

import { ShownResult, useCredentialLookup } from './useCredentialLookup'
import { AskQuestion } from './useOpenQuestion'
import type { ProofRequestCard, ProofRequestOutcomeActions, ProofRequestServices } from './useProofRequestViewModel'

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

const logTag = '[ProofRequest]'

// The lookup raises `isLoading` in an effect, which is a render too late to hide the controls.
const useRequestLookup = (args: Parameters<typeof useCredentialLookup>[0]) => {
  const { isLoading, shown, isFinished } = useCredentialLookup(args)

  return { isLoading: isLoading || !isFinished, shown }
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
  const { isLoading, shown } = useRequestLookup({ proof, selectedIds, getCredentialsForRequest, onFailed, logTag })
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
