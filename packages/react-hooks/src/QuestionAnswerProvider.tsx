import type { Agent } from '@credo-ts/core'
import type { QuestionAnswerRecord, QuestionAnswerStateChangedEvent } from '@credo-ts/question-answer'
import type { PropsWithChildren } from 'react'

import { QuestionAnswerApi, QuestionAnswerEventTypes, QuestionAnswerModule } from '@credo-ts/question-answer'
import { createContext, useState, useEffect, useContext, useMemo } from 'react'
import * as React from 'react'

import { logReadFailure, useIsModuleRegistered } from './recordUtils'
import { bufferUntilLoaded } from './recordState'

interface QuestionAnswerContextInterface {
  loading: boolean
  questionAnswerMessages: QuestionAnswerRecord[]
}

const QuestionAnswerContext = createContext<QuestionAnswerContextInterface | undefined>(undefined)

export const useQuestionAnswer = (): { questionAnswerMessages: QuestionAnswerRecord[] } => {
  const questionAnswerContext = useContext(QuestionAnswerContext)
  if (!questionAnswerContext) {
    throw new Error('useQuestionAnswer must be used within a QuestionAnswerContextProvider')
  }
  return questionAnswerContext
}

export const useQuestionAnswerByConnectionId = (connectionId: string): QuestionAnswerRecord[] => {
  const { questionAnswerMessages } = useQuestionAnswer()
  const messages = useMemo(
    () => questionAnswerMessages.filter((m) => m.connectionId === connectionId),
    [questionAnswerMessages, connectionId]
  )
  return messages
}

export const useQuestionAnswerById = (id: string): QuestionAnswerRecord | undefined => {
  const { questionAnswerMessages } = useQuestionAnswer()
  return questionAnswerMessages.find((c) => c.id === id)
}

interface Props {
  agent: Agent | undefined
}

const QuestionAnswerProvider: React.FC<PropsWithChildren<Props>> = ({ agent, children }) => {
  const isRegistered = useIsModuleRegistered(agent, QuestionAnswerModule)
  const [questionAnswerState, setQuestionAnswerState] = useState<QuestionAnswerContextInterface>({
    questionAnswerMessages: [],
    loading: true,
  })

  useEffect(() => {
    if (!agent || !isRegistered) {
      setQuestionAnswerState({ questionAnswerMessages: [], loading: true })
      return
    }

    let active = true
    const changes = bufferUntilLoaded(setQuestionAnswerState)

    const listener = (event: QuestionAnswerStateChangedEvent) => {
      const record = event.payload.questionAnswerRecord
      changes.apply((current) => {
        const messages = [...current.questionAnswerMessages]
        const index = messages.findIndex((questionAnswerMessage) => questionAnswerMessage.id === record.id)
        if (index > -1) {
          messages[index] = record
        } else {
          messages.unshift(record)
        }

        return { loading: current.loading, questionAnswerMessages: messages }
      })
    }

    agent.events.on(QuestionAnswerEventTypes.QuestionAnswerStateChanged, listener)

    const load = async () => {
      const questionAnswerMessages = await agent.dependencyManager.resolve(QuestionAnswerApi).getAll()
      if (active) changes.loaded({ questionAnswerMessages, loading: false })
    }
    void load().catch((error) => {
      changes.discard()
      if (!active) return
      setQuestionAnswerState({ questionAnswerMessages: [], loading: true })
      logReadFailure(agent, 'error', 'QuestionAnswerProvider: first load failed', error)
    })

    return () => {
      active = false
      agent.events.off(QuestionAnswerEventTypes.QuestionAnswerStateChanged, listener)
    }
  }, [agent, isRegistered])

  return <QuestionAnswerContext.Provider value={questionAnswerState}>{children}</QuestionAnswerContext.Provider>
}

export default QuestionAnswerProvider
