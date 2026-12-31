import {
  QuestionAnswerApi,
  QuestionAnswerRecord,
  QuestionAnswerRole,
  QuestionAnswerState,
} from '@credo-ts/question-answer'

import QuestionAnswerProvider, { useQuestionAnswer } from '../src/QuestionAnswerProvider'

import { fakeAgent, renderProvider, settle } from './helpers'

const question = (id: string, state = QuestionAnswerState.QuestionReceived) =>
  new QuestionAnswerRecord({
    id,
    threadId: id,
    connectionId: 'connection',
    questionText: 'Question',
    role: QuestionAnswerRole.Responder,
    signatureRequired: false,
    validResponses: [],
    state,
  })

// The hook's declared type leaves out `loading`, which the context carries.
const useContextValue = () =>
  useQuestionAnswer() as { loading: boolean; questionAnswerMessages: QuestionAnswerRecord[] }

describe('QuestionAnswerProvider', () => {
  const setup = (fake = fakeAgent()) => {
    const view = renderProvider(QuestionAnswerProvider, useContextValue, fake)

    return {
      ...view,
      fake,
      load: (...records: QuestionAnswerRecord[]) => settle(() => fake.reads[0].resolve(records)),
      listed: () => view.latest.current.questionAnswerMessages.map((record) => `${record.id}:${record.state}`),
    }
  }

  it('loads the stored records', async () => {
    const { fake, latest, load, listed } = setup()

    await load(question('a'))

    expect(fake.reads[0].from).toEqual([QuestionAnswerApi])
    expect(latest.current.loading).toBe(false)
    expect(listed()).toEqual(['a:question-received'])
  })

  it('keeps both of two changes before a re-render', async () => {
    const { fake, load, listed } = setup()
    await load(question('a'))

    await settle(() => {
      fake.questionAnswerChanged(question('a', QuestionAnswerState.AnswerSent))
      fake.questionAnswerChanged(question('b'))
    })

    expect(listed()).toEqual(['b:question-received', 'a:answer-sent'])
  })

  it('keeps a new record and a change that arrive during the read', async () => {
    const { fake, load, listed } = setup()

    await settle(() => fake.questionAnswerChanged(question('a', QuestionAnswerState.AnswerSent)))
    await settle(() => fake.questionAnswerChanged(question('b')))
    await load(question('a'))

    expect(listed()).toEqual(['b:question-received', 'a:answer-sent'])
  })

  it('lists a new record once when the read returns it too', async () => {
    const { fake, load, listed } = setup()

    await settle(() => fake.questionAnswerChanged(question('a')))
    await load(question('a'))

    expect(listed()).toEqual(['a:question-received'])
  })

  it('ignores the events and the read of a replaced agent', async () => {
    const { fake, setAgent, load, listed } = setup()
    const next = fakeAgent()
    setAgent(next)

    await settle(() => fake.questionAnswerChanged(question('c')))
    await settle(() => next.reads[0].resolve([question('b')]))
    await load(question('a'))

    expect(listed()).toEqual(['b:question-received'])
    expect(fake.listenerCount()).toBe(0)
  })

  it.each(['while loading', 'after loading'])('leaves no listener when unmounted %s', async (when) => {
    const { fake, unmount, load } = setup()
    if (when === 'after loading') await load()

    unmount()

    expect(fake.listenerCount()).toBe(0)
  })

  it('stays empty and loading without its module', () => {
    const fake = fakeAgent()
    fake.agent.dependencyManager.registeredModules = {}
    const { latest } = setup(fake)

    expect(latest.current).toEqual({ loading: true, questionAnswerMessages: [] })
    expect(fake.reads).toHaveLength(0)
    expect(fake.listenerCount()).toBe(0)
  })
})
