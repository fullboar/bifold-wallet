import { useCallback } from 'react'

import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'

export type OpenIDReplacementActions = {
  /** The same result as OpenID loading. The replacement is not saved, and the older credential stays. */
  onOfferReady: (result: { credential: OpenIDCredentialRecord }) => void
  /** The wallet doesn't hold this replacement now. Not a failure: nothing changed. */
  onNotReady: () => void
}

export type OpenIDReplacementServices = {
  /** The replacement held under this id, or `undefined`. Must not throw. */
  findReplacement: (replacementId: string) => OpenIDCredentialRecord | undefined
}

type OpenIDReplacementArgs = { services: OpenIDReplacementServices } & OpenIDReplacementActions

/** Each call reports exactly one action, before it returns. */
export const useOpenIDReplacement = ({ services, onOfferReady, onNotReady }: OpenIDReplacementArgs) => {
  const { findReplacement } = services

  return useCallback(
    (replacementId: string) => {
      const credential = findReplacement(replacementId)
      if (credential) {
        onOfferReady({ credential })
      } else {
        onNotReady()
      }
    },
    [findReplacement, onOfferReady, onNotReady]
  )
}
