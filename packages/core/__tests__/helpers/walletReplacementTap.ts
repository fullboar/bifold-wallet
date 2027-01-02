import { useMemo } from 'react'

import {
  IRefreshOrchestrator,
  NotificationItemType,
  NotificationReturnType,
  NotificationsInputProps,
  TOKENS,
  useNotifications,
  useServices,
} from '../../src'

export type WalletReplacementTap = {
  openMyOffer: (credential: NonNullable<ReturnType<IRefreshOrchestrator['resolveFull']>>) => void
  showMyNotReady: () => void
}

const replacementIdOf = (row: NotificationItemType): string | undefined => {
  if (!('type' in row) || row.type !== 'CredentialRefresh') return undefined
  const { metadata } = row as { metadata?: { replacementId?: unknown } }
  const id = metadata?.replacementId
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** A notification hook as a wallet would write it, to handle a replacement's tap itself. */
export const walletNotifications = ({ openMyOffer, showMyNotReady }: WalletReplacementTap) =>
  function useWalletNotifications(props: NotificationsInputProps): NotificationReturnType {
    const rows = useNotifications(props)
    const [orchestrator] = useServices([TOKENS.UTIL_REFRESH_ORCHESTRATOR])
    return useMemo(
      () =>
        rows.map((row) => {
          const id = replacementIdOf(row)
          if (!id) return row
          const onPressAction = () => {
            const credential = orchestrator.resolveFull(id)
            return credential ? openMyOffer(credential) : showMyNotReady()
          }
          return Object.assign({}, row, { onPressAction })
        }),
      [rows, orchestrator]
    )
  }
