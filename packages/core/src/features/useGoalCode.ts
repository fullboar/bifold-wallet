import { useConnectionById } from '@bifold/react-hooks'
import { useEffect, useState } from 'react'

import { TOKENS, useServices } from '../container-api'

import { errorName } from './failure'

export type FindGoalCode = (outOfBandId: string) => Promise<string | undefined>

/**
 * The goal code of the invitation behind a connection. `undefined` if there is none, none yet, or the lookup failed.
 * It can be an earlier connection's: the last result stays while a new lookup is pending, and an older lookup that
 * settles late still sets it, even after the connection has gone.
 */
export const useGoalCode = (connectionId: string | undefined, findGoalCode: FindGoalCode): string | undefined => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const outOfBandId = useConnectionById(connectionId ?? '')?.outOfBandId
  const [goalCode, setGoalCode] = useState<string>()

  useEffect(() => {
    if (!outOfBandId) {
      setGoalCode(undefined)
      return
    }

    // An older lookup isn't cancelled, to match `useOutOfBandById`.
    findGoalCode(outOfBandId)
      .then(setGoalCode)
      .catch((error) => {
        setGoalCode(undefined)
        logger.warn('Failed to look up the goal code', { errorName: errorName(error) })
      })
  }, [outOfBandId, findGoalCode, logger])

  return goalCode
}
