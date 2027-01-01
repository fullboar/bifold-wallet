import { act, renderHook } from '@testing-library/react-native'
import { useEffect, useLayoutEffect, useState } from 'react'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { CredentialDataForProof } from '../../../types/proof-items'
import { deferred, proofRecord, requestData } from '../__fixtures__/proofRequest'
import { useCredentialsForRequest } from '../useCredentialsForRequest'
import { AskQuestion, useOpenQuestion } from '../useOpenQuestion'
import { ChooseCredentialReply } from '../useProofRequestViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

// The same cards, with `paint-old` answering the colour or not.
const answeredBy = (ids: string[]): CredentialDataForProof => {
  const data = requestData()
  const { attributes, predicates } = data.retrievedCredentials!
  const colour = attributes.colour.filter((match) => ids.includes(match.credentialId))
  return { ...data, retrievedCredentials: { attributes: { colour }, predicates } }
}

describe('useCredentialsForRequest', () => {
  // Outside act, so that passive effects run after the reply's handler, as they can on a device.
  test('takes a reply that lands in the commit that shows a new lookup result', async () => {
    jest.mocked(useServices).mockReturnValue([new MockLogger()] as any)
    const reply = deferred<ChooseCredentialReply>()
    const later = deferred<CredentialDataForProof>()
    const both = async () => answeredBy(['paint-new', 'paint-old'])
    const newOnly = async () => answeredBy(['paint-new'])
    const newService = () => later.promise
    let service = both
    const onFailed = jest.fn()
    const order: string[] = []
    const passiveEffectRan = deferred<void>()
    const proof = proofRecord()
    let renderAgain = () => {}

    const hook = renderHook(() => {
      const question = useOpenQuestion()
      const askQuestion: AskQuestion = (ask, onReply, onRejected) =>
        question.askQuestion(
          ask,
          (answer) => {
            onReply(answer)
            order.push('reply handled')
          },
          onRejected
        )
      const model = useCredentialsForRequest({
        proofId: 'proof-id',
        proof,
        getCredentialsForRequest: service,
        onFailed,
        onChooseCredential: () => reply.promise,
        askQuestion,
      })
      const [, setRenders] = useState(0)
      renderAgain = () => setRenders((renders) => renders + 1)
      const isLaterResult = !model.isLoading && service === newService
      useLayoutEffect(() => {
        if (isLaterResult) {
          reply.resolve({ status: 'chosen', credentialId: 'paint-old' })
        }
      }, [isLaterResult])
      useEffect(() => {
        if (isLaterResult) {
          order.push('passive effect')
          passiveEffectRan.resolve()
        }
      }, [isLaterResult])
      return model
    })
    const sentColour = () => hook.result.current.retrievedCredentials?.attributes.colour.map((m) => m.credentialId)
    await settle()
    act(() => hook.result.current.heldCards[0].handleChooseCredential!())

    for (const next of [newOnly, newService]) {
      service = next
      act(() => renderAgain())
      await settle()
    }

    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const wasActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT
    environment.IS_REACT_ACT_ENVIRONMENT = false
    try {
      later.resolve(answeredBy(['paint-new', 'paint-old']))
      await passiveEffectRan.promise
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment
    }
    await settle()

    // The reply was handled before any passive effect of that commit, which is the case under test.
    expect(order).toEqual(['reply handled', 'passive effect'])
    expect(sentColour()).toEqual(['paint-old'])
  })
})
