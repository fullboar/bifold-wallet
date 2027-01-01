import { useProofById, useProofs } from '@bifold/react-hooks'
import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import { DidCommProofState } from '@credo-ts/didcomm'
import { useMemo } from 'react'

import {
  arePredicatesSatisfied,
  getActiveCredentials,
  getChosenMatches,
  getCredentialErrors,
  getCredentialFields,
} from '../../state/proof-request/rules'
import { CredentialErrors } from '../../types/credentials'
import { ProofCredentialItems } from '../../types/proof-items'
import { evaluatePredicates } from '../../utils/helpers'
import { Failure } from '../failure'
import { useCredentialLookup } from '../proof-request/useCredentialLookup'
import type { ChooseCredentialRequest, ProofRequestServices } from '../proof-request/useProofRequestViewModel'

export type CredentialPickerActions = {
  /** The user tapped a credential. Fires for each tap. A stored credential record id. Nothing changes in Credo. */
  onChosen: (credentialId: string) => void
  /** The credentials couldn't be read (1043). Can fire more than once, and after the feature is removed. */
  onFailed: (failure: Failure<'load'>) => void
}

export type CredentialPickerServices = {
  /** The same lookup the proof request is given. A new identity starts a new lookup. */
  getCredentialsForRequest: ProofRequestServices['getCredentialsForRequest']
}

// The three ids are the fields of ChooseCredentialRequest, so a wallet can spread the request in.
/** One mounting handles one proof request. For another `proofId`, mount again: the default view does this with a key. */
export type CredentialPickerViewModelArgs = ChooseCredentialRequest & {
  services: CredentialPickerServices
} & CredentialPickerActions

export type CredentialPickerCard = {
  item: ProofCredentialItems
  displayItems: (Attribute | Predicate)[]
  errors: CredentialErrors[]
  isSelected: boolean
  handleChoose: () => void
}

export type CredentialPickerViewModel = { isLoading: boolean; cards: CredentialPickerCard[] }

// Outside the hook: a new array on each render would apply the lookup's result again, without end.
const NO_SELECTION: string[] = []

export const useCredentialPickerViewModel = ({
  proofId,
  selectedCredentialId,
  alternativeCredentialIds,
  services,
  onChosen,
  onFailed,
}: CredentialPickerViewModelArgs): CredentialPickerViewModel => {
  const proof = useProofById(proofId)
  const { loading: isRecordListLoading } = useProofs()
  const { shown, isFinished } = useCredentialLookup({
    proof,
    selectedIds: NO_SELECTION,
    getCredentialsForRequest: services.getCredentialsForRequest,
    onFailed,
    logTag: '[CredentialPicker]',
  })
  const isWaitingForAnswer = proof?.state === DidCommProofState.RequestReceived
  // Until this render's lookup has finished: a record that has just arrived must not look empty for one render.
  const isLoading = proof ? isWaitingForAnswer && !isFinished : isRecordListLoading
  // The proof request ignores a choice once the request has been answered or has ended.
  const found = isWaitingForAnswer ? shown?.data : undefined

  const cards = useMemo(() => {
    if (!found) {
      return []
    }

    const items = getActiveCredentials(found.groupedProof, alternativeCredentialIds)
    const listedIds = items.map((item) => item.credId)
    const fields = getCredentialFields(getChosenMatches(found.retrievedCredentials, listedIds))

    return items.map(
      (item): CredentialPickerCard => ({
        item,
        displayItems: [...(item.attributes ?? []), ...evaluatePredicates(fields, item.credId)(item)],
        errors: getCredentialErrors(item, {
          isMissing: false,
          arePredicatesSatisfied: arePredicatesSatisfied(items, fields, item.credId),
        }),
        isSelected: item.credId === selectedCredentialId,
        handleChoose: () => onChosen(item.credId ?? ''),
      })
    )
  }, [found, alternativeCredentialIds, selectedCredentialId, onChosen])

  return { isLoading, cards }
}
