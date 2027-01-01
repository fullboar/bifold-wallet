import { useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import {
  CredentialOfferAcceptViewModel,
  CredentialOfferAcceptViewModelArgs,
  useCredentialOfferAcceptViewModel,
} from '../useCredentialOfferAcceptViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const record = (state: DidCommCredentialState) =>
  new DidCommCredentialExchangeRecord({
    id: 'offer-being-accepted',
    state,
    threadId: 'offer-being-accepted-thread',
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })

const settle = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })

describe('useCredentialOfferAcceptViewModel', () => {
  let current: DidCommCredentialExchangeRecord | undefined
  let logger: MockLogger
  let fillCredentialMetadata: jest.Mock
  let onDone: jest.Mock
  let onLeft: jest.Mock
  let renders: CredentialOfferAcceptViewModel[]

  const args = (overrides: Partial<CredentialOfferAcceptViewModelArgs> = {}): CredentialOfferAcceptViewModelArgs => ({
    visible: true,
    credentialId: 'offer-being-accepted',
    services: { fillCredentialMetadata },
    onDone,
    onLeft,
    ...overrides,
  })

  const mount = async (overrides?: Partial<CredentialOfferAcceptViewModelArgs>) => {
    const hook = renderHook(
      (props: CredentialOfferAcceptViewModelArgs) => {
        const viewModel = useCredentialOfferAcceptViewModel(props)
        renders.push(viewModel)
        return viewModel
      },
      { initialProps: args(overrides) }
    )
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof mount>>

  const update = async (hook: Hook, overrides?: Partial<CredentialOfferAcceptViewModelArgs>) => {
    hook.rerender(args(overrides))
    await settle()
  }

  const close = (hook: Hook) => act(() => hook.result.current.handleClose())

  const expectDone = () => {
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onLeft).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    current = record(DidCommCredentialState.RequestSent)
    logger = new MockLogger()
    fillCredentialMetadata = jest.fn().mockResolvedValue(true)
    onDone = jest.fn()
    onLeft = jest.fn()
    renders = []
    jest.mocked(useCredentialById).mockImplementation(() => current)
    jest.mocked(useServices).mockReturnValue([logger] as never)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('while the credential is on its way, closing reports that the user left', async () => {
    const hook = await mount()

    expect(hook.result.current.isDelivered).toBe(false)
    expect(hook.result.current.isTakingTooLong).toBe(false)

    close(hook)

    expect(onLeft).toHaveBeenCalledTimes(1)
    expect(onDone).not.toHaveBeenCalled()
    expect(fillCredentialMetadata).not.toHaveBeenCalled()
  })

  test.each([DidCommCredentialState.CredentialReceived, DidCommCredentialState.Done])(
    'once the record is %s it is delivered, restored, and closing reports done',
    async (state) => {
      const hook = await mount()

      current = record(state)
      await update(hook)

      expect(hook.result.current.isDelivered).toBe(true)
      expect(fillCredentialMetadata.mock.calls).toEqual([[current]])
      expect(fillCredentialMetadata.mock.calls[0][0]).toBe(current)

      close(hook)

      expectDone()
    }
  )

  test('stays delivered when the record moves back', async () => {
    current = record(DidCommCredentialState.CredentialReceived)
    const hook = await mount()

    current = record(DidCommCredentialState.RequestSent)
    await update(hook)

    expect(hook.result.current.isDelivered).toBe(true)
    close(hook)
    expectDone()
  })

  test('counts from when the view is shown', async () => {
    const hook = await mount({ visible: false })
    await settle(10_000)
    await update(hook)

    await settle(9_999)
    expect(hook.result.current.isTakingTooLong).toBe(false)

    await settle(1)
    expect(hook.result.current.isTakingTooLong).toBe(true)
  })

  test('counts from zero again when shown again', async () => {
    const hook = await mount()
    await settle(6_000)
    await update(hook, { visible: false })
    await update(hook)

    await settle(9_999)
    expect(hook.result.current.isTakingTooLong).toBe(false)

    await settle(1)
    expect(hook.result.current.isTakingTooLong).toBe(true)
  })

  test.each([
    [3_000, 3_000],
    [undefined, 10_000],
  ])('with a timeout of %s it is taking too long after %s ms', async (timeoutMs, after) => {
    const hook = await mount({ timeoutMs })

    await settle(after - 1)
    expect(hook.result.current.isTakingTooLong).toBe(false)

    await settle(1)
    expect(hook.result.current.isTakingTooLong).toBe(true)
  })

  test('with a timeout of 0 it is taking too long at once', async () => {
    const hook = await mount({ timeoutMs: 0 })

    expect(hook.result.current.isTakingTooLong).toBe(true)
  })

  test('a credential that arrives first is never slow', async () => {
    const hook = await mount()

    current = record(DidCommCredentialState.CredentialReceived)
    await update(hook)
    expect(jest.getTimerCount()).toBe(0)
    await settle(30_000)

    expect(hook.result.current.isTakingTooLong).toBe(false)
  })

  test('is no longer slow once a late credential arrives', async () => {
    const hook = await mount()
    await settle(10_000)
    expect(hook.result.current.isTakingTooLong).toBe(true)

    current = record(DidCommCredentialState.CredentialReceived)
    await update(hook)

    expect(hook.result.current.isTakingTooLong).toBe(false)
    expect(renders.some(({ isDelivered, isTakingTooLong }) => isDelivered && isTakingTooLong)).toBe(false)
  })

  test('restores while hidden, and runs no timer', async () => {
    current = record(DidCommCredentialState.CredentialReceived)
    await mount({ visible: false })

    expect(fillCredentialMetadata.mock.calls).toEqual([[current]])
    expect(jest.getTimerCount()).toBe(0)
  })

  test('confirmation only needs no record', async () => {
    current = undefined
    const hook = await mount({ credentialId: '', confirmationOnly: true })

    expect(hook.result.current.isDelivered).toBe(true)
    expect(jest.mocked(useCredentialById).mock.calls.every(([id]) => id === '')).toBe(true)
    expect(useCredentialById).toHaveBeenCalled()
    expect(fillCredentialMetadata).not.toHaveBeenCalled()

    close(hook)

    expectDone()
  })

  test('confirmation only is delivered whatever the record says', async () => {
    const hook = await mount({ confirmationOnly: true })

    expect(hook.result.current.isDelivered).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
    expect(fillCredentialMetadata).not.toHaveBeenCalled()

    close(hook)

    expectDone()
  })

  test('confirmation only still restores a delivered record', async () => {
    current = record(DidCommCredentialState.Done)
    await mount({ confirmationOnly: true })

    expect(fillCredentialMetadata.mock.calls).toEqual([[current]])
  })

  describe('without a record', () => {
    test('waits, and is not delivered', async () => {
      current = undefined

      const hook = await mount()

      expect(hook.result.current).toMatchObject({ isDelivered: false, isTakingTooLong: false })
      expect(fillCredentialMetadata).not.toHaveBeenCalled()
      expect(onDone).not.toHaveBeenCalled()
      expect(onLeft).not.toHaveBeenCalled()
    })

    test('says it is taking too long, and closing reports onLeft', async () => {
      current = undefined
      const hook = await mount()

      await settle(9_999)
      expect(hook.result.current.isTakingTooLong).toBe(false)
      await settle(1)
      expect(hook.result.current.isTakingTooLong).toBe(true)
      close(hook)

      expect(onLeft).toHaveBeenCalledTimes(1)
      expect(onDone).not.toHaveBeenCalled()
    })

    test('keeps waiting, on the same timer, when the record goes', async () => {
      const hook = await mount()
      await settle(5_000)

      current = undefined
      await update(hook)
      expect(hook.result.current.isDelivered).toBe(false)
      await settle(5_000)

      expect(hook.result.current.isTakingTooLong).toBe(true)
      close(hook)
      expect(onLeft).toHaveBeenCalledTimes(1)
      expect(onDone).not.toHaveBeenCalled()
    })

    test('stays delivered when the record goes after delivery', async () => {
      current = record(DidCommCredentialState.CredentialReceived)
      const hook = await mount()

      current = undefined
      await update(hook)

      expect(hook.result.current.isDelivered).toBe(true)
      expect(fillCredentialMetadata).toHaveBeenCalledTimes(1)
      close(hook)
      expectDone()
    })
  })

  test.each([
    [
      'rejects',
      (error: Error) => {
        fillCredentialMetadata.mockRejectedValue(error)
      },
    ],
    [
      'throws before returning a promise',
      (error: Error) => {
        fillCredentialMetadata.mockImplementation(() => {
          throw error
        })
      },
    ],
  ])('a restore that %s is logged and reports nothing', async (_, fail) => {
    const error = new Error('storage is unavailable')
    fail(error)
    current = record(DidCommCredentialState.CredentialReceived)

    const hook = await mount()

    expect(logger.warn.mock.calls).toEqual([['Failed to restore credential metadata', { errorName: 'Error' }]])
    expect(hook.result.current.isDelivered).toBe(true)
    expect(onDone).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()
  })

  test('a failed restore logs the class of an Error subclass', async () => {
    class StorageError extends Error {}
    fillCredentialMetadata.mockRejectedValue(new StorageError('storage is unavailable'))
    current = record(DidCommCredentialState.CredentialReceived)

    await mount()

    expect(logger.warn.mock.calls).toEqual([['Failed to restore credential metadata', { errorName: 'StorageError' }]])
  })

  test('counts as delivered once confirmationOnly is turned on', async () => {
    const hook = await mount()

    await update(hook, { confirmationOnly: true })

    expect(hook.result.current.isDelivered).toBe(true)
  })

  test.each([
    ['onLeft', DidCommCredentialState.RequestSent],
    ['onDone', DidCommCredentialState.Done],
  ] as const)('closing calls the %s passed last', async (callback, state) => {
    current = record(state)
    const hook = await mount()
    const replacement = jest.fn()

    await update(hook, { [callback]: replacement })
    close(hook)

    expect(replacement).toHaveBeenCalledTimes(1)
    expect(onDone).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()
  })

  test('restores once when mounted with a delivered record', async () => {
    current = record(DidCommCredentialState.Done)
    await mount()

    expect(fillCredentialMetadata).toHaveBeenCalledTimes(1)
  })

  test('does not restore again for a new services object with the same function', async () => {
    current = record(DidCommCredentialState.Done)
    const hook = await mount()

    await update(hook, { services: { fillCredentialMetadata } })

    expect(fillCredentialMetadata).toHaveBeenCalledTimes(1)
  })

  test('restores once more when the function is replaced', async () => {
    current = record(DidCommCredentialState.Done)
    const hook = await mount()
    const replacement = jest.fn().mockResolvedValue(true)

    await update(hook, { services: { fillCredentialMetadata: replacement } })

    expect(fillCredentialMetadata).toHaveBeenCalledTimes(1)
    expect(replacement.mock.calls).toEqual([[current]])
  })

  test('restores for each delivered record, received and then done', async () => {
    const received = record(DidCommCredentialState.CredentialReceived)
    current = received
    const hook = await mount()

    const done = record(DidCommCredentialState.Done)
    current = done
    await update(hook)

    expect(fillCredentialMetadata).toHaveBeenCalledTimes(2)
    expect(fillCredentialMetadata.mock.calls[0][0]).toBe(received)
    expect(fillCredentialMetadata.mock.calls[1][0]).toBe(done)
  })

  test('counts from zero again when shown again after it was slow', async () => {
    const hook = await mount()
    await settle(10_000)
    expect(hook.result.current.isTakingTooLong).toBe(true)

    await update(hook, { visible: false })
    expect(hook.result.current.isTakingTooLong).toBe(false)
    await update(hook)

    await settle(9_999)
    expect(hook.result.current.isTakingTooLong).toBe(false)

    await settle(1)
    expect(hook.result.current.isTakingTooLong).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('counts a changed timeout from the change', async () => {
    const hook = await mount()
    await settle(6_000)

    await update(hook, { timeoutMs: 5_000 })

    await settle(4_999)
    expect(hook.result.current.isTakingTooLong).toBe(false)

    await settle(1)
    expect(hook.result.current.isTakingTooLong).toBe(true)
  })

  test('leaves no timer behind when unmounted', async () => {
    const hook = await mount()
    expect(jest.getTimerCount()).toBe(1)

    hook.unmount()

    expect(jest.getTimerCount()).toBe(0)
  })
})
