import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
import {
  arePredicatesSatisfied,
  assignCredentials,
  CredentialChoices,
  getActiveCredentials,
  getAssignedCard,
  getAssignedMatches,
  getAssignedRecords,
  getCredentialErrors,
  getCredentialFields,
  getCredentialsByOwnership,
  getReplyChoices,
  getUnitsOnCard,
  hasRecordForEveryDescriptor,
  hasRevocationOffense,
  RequestUnit,
} from '../../state/proof-request/rules'
import { ProofCredentialItems } from '../../types/proof-items'
import { evaluatePredicates } from '../../utils/helpers'
import { errorName } from '../failure'

import { ShownResult, useCredentialLookup } from './useCredentialLookup'
import { AskQuestion } from './useOpenQuestion'
import type { ProofRequestCard, ProofRequestOutcomeActions, ProofRequestServices } from './useProofRequestViewModel'

const NOTHING_SHOWN = {
  units: [] as RequestUnit[],
  retrievedCredentials: undefined,
  activeCredentials: [] as ProofCredentialItems[],
  heldCredentials: [] as ProofCredentialItems[],
  missingCredentials: [] as ProofCredentialItems[],
  hasRevocationOffense: false,
  descriptorMetadata: undefined,
  hasRecordForEveryDescriptor: true,
}

const deriveShown = (shown: ShownResult | undefined, choices: CredentialChoices) => {
  if (!shown) {
    return NOTHING_SHOWN
  }

  const { groupedProof, retrievedCredentials, fullCredentials, descriptorMetadata } = shown.data
  const assignment = assignCredentials(shown.data, choices)
  const { units, byItem, shownIds, checkedIds } = assignment
  const activeCredentials = getActiveCredentials(groupedProof, shownIds).map((item) =>
    getAssignedCard(item, assignment)
  )
  const { userCredentials, missingCredentials } = getCredentialsByOwnership(activeCredentials, fullCredentials)
  const assignedRecords = getAssignedRecords(descriptorMetadata, units)

  return {
    units,
    retrievedCredentials: getAssignedMatches(retrievedCredentials, byItem),
    activeCredentials,
    heldCredentials: userCredentials,
    missingCredentials,
    // Uses the full cards, not the narrowed ones.
    hasRevocationOffense: hasRevocationOffense(
      fullCredentials,
      checkedIds,
      getActiveCredentials(groupedProof, checkedIds)
    ),
    descriptorMetadata: assignedRecords,
    hasRecordForEveryDescriptor: hasRecordForEveryDescriptor(assignedRecords, activeCredentials),
  }
}

// A finished request's choice can't be shown or shared, so a reply is dropped. A missing record may come back.
const useSelection = (proof: DidCommProofExchangeRecord | undefined) => {
  const [choices, setChoices] = useState<CredentialChoices>({})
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

  return { choices, setChoices, unlessFinished }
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

type UseChooseCredentialArgs = Pick<UseCredentialsForRequestArgs, 'proofId' | 'onChooseCredential' | 'askQuestion'> &
  Pick<ReturnType<typeof useSelection>, 'setChoices' | 'unlessFinished'> & { units: RequestUnit[] }

const useChooseCredential = ({
  proofId,
  units,
  onChooseCredential,
  askQuestion,
  setChoices,
  unlessFinished,
}: UseChooseCredentialArgs) => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  // A reply applies to what is shown when it arrives, not when it was asked for.
  const unitsRef = useRef(units)
  useLayoutEffect(() => {
    unitsRef.current = units
  }, [units])

  return useCallback(
    (selectedCredentialId: string, alternativeCredentialIds: string[]) => {
      if (!onChooseCredential) {
        return
      }

      const askedItemIds = getUnitsOnCard(units, selectedCredentialId).flatMap((unit) => unit.itemIds)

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
          const chosen = getReplyChoices(unitsRef.current, askedItemIds, reply.credentialId)
          if (Object.keys(chosen).length === 0) {
            logger.warn('[ProofRequest] Ignored a credential choice that answers nothing that was asked about')
            return
          }
          setChoices((previous) => ({ ...previous, ...chosen }))
        }),
        (thrown) => logger.warn('[ProofRequest] Ignored a failed credential choice', { errorName: errorName(thrown) })
      )
    },
    [onChooseCredential, setChoices, units, askQuestion, proofId, logger, unlessFinished]
  )
}

export const useCredentialsForRequest = ({
  proofId,
  proof,
  getCredentialsForRequest,
  onFailed,
  onChooseCredential,
  askQuestion,
}: UseCredentialsForRequestArgs) => {
  const { choices, setChoices, unlessFinished } = useSelection(proof)
  const { isLoading, shown } = useRequestLookup({ proof, getCredentialsForRequest, onFailed, logTag })
  const current = useMemo(() => deriveShown(shown, choices), [shown, choices])
  const chooseCredential = useChooseCredential({
    proofId,
    units: current.units,
    onChooseCredential,
    askQuestion,
    setChoices,
    unlessFinished,
  })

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
    hasRecordForEveryDescriptor: current.hasRecordForEveryDescriptor,
    missingCards,
    heldCards,
  }
}
