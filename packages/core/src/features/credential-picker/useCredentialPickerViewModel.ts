import { useCredentials, useProofById } from '@bifold/react-hooks'
import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  arePredicatesSatisfied,
  getActiveCredentials,
  getChosenMatches,
  getCredentialErrors,
  getCredentialFields,
} from '../../state/proof-request/rules'
import { CredentialErrors } from '../../types/credentials'
import { CredentialDataForProof, ProofCredentialItems } from '../../types/proof-items'
import { evaluatePredicates } from '../../utils/helpers'
import { Failure, toBifoldError } from '../failure'
import { LookupResult, startLookup } from '../proof-request/startLookup'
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

export const useCredentialPickerViewModel = ({
  proofId,
  selectedCredentialId,
  alternativeCredentialIds,
  services,
  onChosen,
  onFailed,
}: CredentialPickerViewModelArgs): CredentialPickerViewModel => {
  const { t } = useTranslation()
  const proof = useProofById(proofId)
  const walletCredentials = useCredentials().records
  const { getCredentialsForRequest } = services
  const [isLoading, setLoading] = useState(false)
  const [found, setFound] = useState<CredentialDataForProof>()
  const reportedFailures = useRef(new WeakSet<LookupResult>())

  // Read through a ref: a new callback must not run the effect again.
  const onFailedRef = useRef(onFailed)
  useEffect(() => {
    onFailedRef.current = onFailed
  }, [onFailed])

  const lookup = useMemo(
    () => (proof ? startLookup(getCredentialsForRequest, proof, walletCredentials) : undefined),
    [proof, walletCredentials, getCredentialsForRequest]
  )

  // Nothing cancels an older lookup, as on the old screen: see "Until fixed" in feature-actions.md.
  useEffect(() => {
    setLoading(true)
    const showResult = async () => {
      const result = await lookup
      if (result?.isFailed) {
        // Several runs can wait on one lookup.
        if (!reportedFailures.current.has(result)) {
          reportedFailures.current.add(result)
          const error = toBifoldError(result.thrown, t('Error.Title1043'), t('Error.Message1043'), 1043)
          onFailedRef.current({ operation: 'load', error })
        }
      } else if (result?.value) {
        setLoading(false)
        setFound(result.value)
      }
    }

    showResult()
  }, [lookup, t])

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
