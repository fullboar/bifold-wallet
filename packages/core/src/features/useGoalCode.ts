import { useConnectionById } from '@bifold/react-hooks'
import { useEffect, useState } from 'react'

import { TOKENS, useServices } from '../container-api'

import { errorName } from './failure'

export type FindGoalCode = (outOfBandId: string) => Promise<string | undefined>

/**
 * The goal code of the invitation behind a connection. `undefined` until the first lookup settles, without an
 * invitation, or after a failed lookup. While another lookup is pending it keeps the previous result.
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

    // Nothing cancels an older lookup, as in `useOutOfBandById`: whichever settles last wins.
    findGoalCode(outOfBandId)
      .then(setGoalCode)
      .catch((error) => {
        setGoalCode(undefined)
        logger.warn('Failed to look up the goal code', { errorName: errorName(error) })
      })
  }, [outOfBandId, findGoalCode, logger])

  return goalCode
}
