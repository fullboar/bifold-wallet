import { useCallback, useEffect, useRef } from 'react'

/**
 * At most one question is open. It closes on its first reply, a newer question, `abandonQuestion` or unmount, and a
 * reply to a closed question runs neither handler.
 */
export const useOpenQuestion = () => {
  const openQuestion = useRef<symbol | undefined>(undefined)

  const abandonQuestion = useCallback(() => {
    openQuestion.current = undefined
  }, [])

  useEffect(() => abandonQuestion, [abandonQuestion])

  const askQuestion = useCallback(
    <Reply>(ask: () => Promise<Reply>, onReply: (reply: Reply) => void, onRejected: (thrown: unknown) => void) => {
      const question = Symbol()
      openQuestion.current = question
      const ifStillOpen =
        <Value>(handle: (value: Value) => void) =>
        (value: Value) => {
          if (openQuestion.current === question) {
            openQuestion.current = undefined
            handle(value)
          }
        }

      // The executor runs at once, so the app is asked during the press, and a synchronous throw is a rejection.
      new Promise<Reply>((resolve) => resolve(ask())).then(ifStillOpen(onReply), ifStillOpen(onRejected))
    },
    []
  )

  return { askQuestion, abandonQuestion }
}

export type AskQuestion = ReturnType<typeof useOpenQuestion>['askQuestion']
