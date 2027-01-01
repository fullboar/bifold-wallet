import { TFunction } from 'i18next'
import { createContext } from 'react'

import { BifoldError } from '../types/error'

/** True inside a screen that raises attestation failures itself, so a screen it draws doesn't raise them again. */
export const AttestationFailureRaisedByParent = createContext(false)

export const toAttestationFailure = (payload: unknown, t: TFunction<'translation', undefined>): BifoldError => {
  const candidate = payload as Partial<BifoldError> | null | undefined
  // A `BifoldError` is always passed on. Anything else is replaced unless it has the title and
  // message that `ErrorModal` needs to show it.
  if (payload instanceof BifoldError || (candidate?.title && candidate.message)) {
    return payload as BifoldError
  }

  return new BifoldError(t('Error.Unknown'), t('Error.Problem'), t('Error.Problem'), 1052)
}
