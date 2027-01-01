import { useCredentials } from '@bifold/react-hooks'
import { DidCommProofState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import { useEffect, useLayoutEffect, useState } from 'react'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { deferred, proofRecord, requestData } from '../__fixtures__/proofRequest'
import { useCredentialsForRequest } from '../useCredentialsForRequest'
import { AskQuestion, useOpenQuestion } from '../useOpenQuestion'
import { ChooseCredentialReply } from '../useProofRequestViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

describe('useCredentialsForRequest', () => {
  // Outside act, so that passive effects run after the reply's handler, as they can on a device.
  test('ignores a reply that lands in the commit that finishes the request', async () => {
    const wallet = { records: [] }
    jest.mocked(useServices).mockReturnValue([new MockLogger()] as any)
    jest.mocked(useCredentials).mockImplementation(() => wallet as any)
    const reply = deferred<ChooseCredentialReply>()
    const getCredentialsForRequest = async () => requestData()
    const onFailed = jest.fn()
    const onChooseCredential = jest.fn(() => reply.promise)
    const order: string[] = []
    const passiveEffectRan = deferred<void>()
    let proof = proofRecord()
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
        getCredentialsForRequest,
        onFailed,
        onChooseCredential,
        askQuestion,
      })
      const [, setRenders] = useState(0)
      renderAgain = () => setRenders((renders) => renders + 1)
      useLayoutEffect(() => {
        if (proof.state === DidCommProofState.Done) {
          reply.resolve({ status: 'chosen', credentialId: 'paint-old' })
        }
      })
      const { state } = proof
      useEffect(() => {
        if (state === DidCommProofState.Done) {
          order.push('passive effect')
          passiveEffectRan.resolve()
        }
      }, [state])
      return model
    })
    const heldIds = () => hook.result.current.heldCards.map((card) => card.item.credId)
    await settle()
    expect(heldIds()).toEqual(['paint-new', 'library'])
    act(() => hook.result.current.heldCards[0].handleChooseCredential!())
    expect(onChooseCredential).toHaveBeenCalledTimes(1)

    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const wasActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT
    environment.IS_REACT_ACT_ENVIRONMENT = false
    try {
      proof = proofRecord(DidCommProofState.Done)
      renderAgain()
      await passiveEffectRan.promise
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment
    }
    await settle()

    // The reply was handled before any passive effect of that commit, which is the case under test.
    expect(order).toEqual(['reply handled', 'passive effect'])
    expect(heldIds()).toEqual(['paint-new', 'library'])
  })
})
