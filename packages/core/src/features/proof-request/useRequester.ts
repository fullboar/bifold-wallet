import { useConnectionById } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { getConnectionName } from '../../utils/helpers'
import { errorName } from '../failure'
import { useGoalCode } from '../useGoalCode'

import type { ProofRequestServices } from './useProofRequestViewModel'

const useInvitationLabel = (
  receivedInvitationId: string,
  findInvitation: ProofRequestServices['findInvitation']
): string | undefined => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const [invitation, setInvitation] = useState<{ label?: string }>()

  useEffect(() => {
    let isMounted = true
    if (invitation) return

    if (!receivedInvitationId) return

    findInvitation(receivedInvitationId)
      .then((found) => {
        if (isMounted && found) setInvitation(found)
      })
      .catch((thrown) =>
        logger.warn('[ProofRequest] Failed to look up the invitation', { errorName: errorName(thrown) })
      )

    return () => {
      isMounted = false
    }
  }, [findInvitation, receivedInvitationId, invitation, logger])

  return invitation?.label
}

/** Who is asking: the names to show for them, and the goal code of their invitation. */
export const useRequester = (
  proof: DidCommProofExchangeRecord | undefined,
  contactNames: Record<string, string>,
  { findGoalCode, findInvitation }: Pick<ProofRequestServices, 'findGoalCode' | 'findInvitation'>
) => {
  const { t } = useTranslation()
  const connection = useConnectionById(proof?.connectionId ?? '')
  const contactName = useMemo(() => getConnectionName(connection, contactNames), [connection, contactNames])
  const goalCode = useGoalCode(proof?.connectionId, findGoalCode)
  const invitationLabel = useInvitationLabel(proof?.parentThreadId ?? '', findInvitation)

  return {
    contactName,
    headerContactName: contactName || invitationLabel || t('ContactDetails.AContact'),
    goalCode,
  }
}
