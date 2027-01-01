import { useConnectionById } from '@bifold/react-hooks'
import { DidCommConnectionRecord, DidCommDidExchangeRole, DidCommDidExchangeState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../container-api'
import { MockLogger } from '../../testing/MockLogger'
import { FindGoalCode, useGoalCode } from '../useGoalCode'

jest.mock('../../container-api', () => ({
  ...jest.requireActual('../../container-api'),
  useServices: jest.fn(),
}))

const connection = (id: string, outOfBandId?: string) =>
  new DidCommConnectionRecord({
    id,
    outOfBandId,
    role: DidCommDidExchangeRole.Requester,
    state: DidCommDidExchangeState.Completed,
  })

const deferred = () => {
  let resolve!: (goalCode: string | undefined) => void
  const promise = new Promise<string | undefined>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

const settle = () => act(async () => {})

describe('useGoalCode', () => {
  let connections: DidCommConnectionRecord[]
  let logger: MockLogger
  let findGoalCode: jest.Mock

  type Props = { connectionId?: string; find: FindGoalCode }

  const mount = async (connectionId?: string) => {
    const hook = renderHook(({ connectionId, find }: Props) => useGoalCode(connectionId, find), {
      initialProps: { connectionId, find: findGoalCode } as Props,
    })
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof mount>>

  const change = async (hook: Hook, connectionId?: string, find: FindGoalCode = findGoalCode) => {
    hook.rerender({ connectionId, find })
    await settle()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    connections = [connection('first', 'first-invitation'), connection('second', 'second-invitation')]
    logger = new MockLogger()
    findGoalCode = jest.fn(async (outOfBandId: string) => `${outOfBandId}-goal`)
    jest.mocked(useConnectionById).mockImplementation((id) => connections.find((record) => record.id === id))
    jest.mocked(useServices).mockReturnValue([logger] as never)
  })

  test.each([
    ['without a connection id', undefined],
    ['for a connection that is not there', 'missing'],
    ['for a connection without an invitation', 'uninvited'],
  ])('is undefined %s, and looks nothing up', async (_, connectionId) => {
    connections.push(connection('uninvited'))

    const hook = await mount(connectionId)

    expect(hook.result.current).toBeUndefined()
    expect(findGoalCode).not.toHaveBeenCalled()
  })

  test('gives the goal code of the invitation, looked up once', async () => {
    const hook = await mount('first')
    await change(hook, 'first')

    expect(hook.result.current).toBe('first-invitation-goal')
    expect(findGoalCode.mock.calls).toEqual([['first-invitation']])
  })

  test('is undefined when the invitation has no goal code', async () => {
    const hook = await mount('first')
    findGoalCode.mockResolvedValueOnce(undefined)

    await change(hook, 'second')

    expect(hook.result.current).toBeUndefined()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('drops the goal code and logs only the class of a failed lookup', async () => {
    const hook = await mount('first')
    findGoalCode.mockRejectedValueOnce(Object.assign(new TypeError('private detail'), { name: 'PrivateName' }))

    await change(hook, 'second')

    expect(hook.result.current).toBeUndefined()
    expect(logger.warn.mock.calls).toEqual([['Failed to look up the goal code', { errorName: 'TypeError' }]])
  })

  test('keeps the previous goal code while the next lookup is pending', async () => {
    const hook = await mount('first')
    const second = deferred()
    findGoalCode.mockReturnValueOnce(second.promise)

    await change(hook, 'second')
    expect(hook.result.current).toBe('first-invitation-goal')

    await act(async () => second.resolve('second-goal'))
    expect(hook.result.current).toBe('second-goal')
  })

  test('looks up again with a new lookup function', async () => {
    const hook = await mount('first')
    const find = jest.fn(async () => 'another-goal')

    await change(hook, 'first', find)

    expect(find.mock.calls).toEqual([['first-invitation']])
    expect(hook.result.current).toBe('another-goal')
  })

  test('takes the lookup that settles last, even when it is the older one', async () => {
    const first = deferred()
    const second = deferred()
    findGoalCode.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const hook = await mount('first')
    await change(hook, 'second')

    await act(async () => second.resolve('second-goal'))
    expect(hook.result.current).toBe('second-goal')
    await act(async () => first.resolve('first-goal'))

    expect(hook.result.current).toBe('first-goal')
  })

  test('is undefined at once when the connection goes, until a pending lookup settles', async () => {
    const hook = await mount('first')
    const second = deferred()
    findGoalCode.mockReturnValueOnce(second.promise)
    await change(hook, 'second')

    connections = []
    await change(hook, 'second')
    expect(hook.result.current).toBeUndefined()

    await act(async () => second.resolve('second-goal'))
    expect(hook.result.current).toBe('second-goal')
  })
})
