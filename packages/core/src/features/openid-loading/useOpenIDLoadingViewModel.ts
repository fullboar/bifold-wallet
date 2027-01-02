import { TFunction } from 'i18next'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { OpenId4VPRequestRecord } from '../../modules/openid/types'
import { BifoldError } from '../../types/error'
import { errorName, Failure } from '../failure'

export type OpenIDLoadingActions = {
  onOfferReady: (result: { credential: OpenIDCredentialRecord }) => void
  onProofRequestReady: (result: { request: OpenId4VPRequestRecord }) => void
  onFailed: (failure: Failure<'load'>) => void
}

export type OpenIDLoadingServices = {
  /** Rejects when the link can't be opened, which includes an offer that needs a transaction code. */
  openOffer: (openIDUri: string) => Promise<OpenIDCredentialRecord>
  openPresentationRequest: (openIDPresentationUri: string) => Promise<OpenId4VPRequestRecord>
}

type OpenIDLink =
  | { openIDUri: string; openIDPresentationUri?: undefined }
  | { openIDUri?: undefined; openIDPresentationUri: string }

/** One mounting loads one link, once. For another link, mount again: the default view does this with a key. */
export type OpenIDLoadingViewModelArgs = OpenIDLink & { services: OpenIDLoadingServices } & OpenIDLoadingActions

// An offer carries the accept failure's text until its own is chosen:
// https://github.com/fullboar/bifold-wallet/issues/254
const toLoadError = (t: TFunction, thrown: unknown, isOffer: boolean) => {
  const text = isOffer ? '1024' : '1043'
  return new BifoldError(t(`Error.Title${text}`), t(`Error.Message${text}`), errorName(thrown) || 'Error', 1043)
}

export const useOpenIDLoadingViewModel = (args: OpenIDLoadingViewModelArgs): void => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const latest = useRef({ ...args, t, logger })
  // Layout effects, so nothing can settle between the commit and the update.
  useLayoutEffect(() => {
    latest.current = { ...args, t, logger }
  })
  const hasStarted = useRef(false)
  const isMounted = useRef(false)
  const unreported = useRef<(() => void) | undefined>(undefined)
  // Suspense hiding the screen runs the cleanup too, and showing it again runs this. A removed screen never does.
  useLayoutEffect(() => {
    isMounted.current = true
    const report = unreported.current
    unreported.current = undefined
    report?.()
    return () => {
      isMounted.current = false
    }
  }, [])

  useEffect(() => {
    const load = async () => {
      const { services, openIDUri, openIDPresentationUri } = latest.current
      let report: () => void

      try {
        if (openIDUri !== undefined) {
          const credential = await services.openOffer(openIDUri)
          report = () => latest.current.onOfferReady({ credential })
        } else {
          const request = await services.openPresentationRequest(openIDPresentationUri)
          report = () => latest.current.onProofRequestReady({ request })
        }
      } catch (thrown) {
        if (!isMounted.current) {
          latest.current.logger.warn('[OpenIDLoading] A load failed while the feature was not showing', {
            errorName: errorName(thrown),
          })
        }
        report = () => {
          const { t, onFailed } = latest.current
          onFailed({ operation: 'load', error: toLoadError(t, thrown, openIDUri !== undefined) })
        }
      }

      // Outside the `try`: an error thrown by the app's callback is not a failed load.
      if (isMounted.current) {
        report()
      } else {
        unreported.current = report
      }
    }

    // A ref, not the effect's lifetime, so one mounting loads one link, once.
    if (!hasStarted.current) {
      hasStarted.current = true
      load()
    }
  }, [])
}
