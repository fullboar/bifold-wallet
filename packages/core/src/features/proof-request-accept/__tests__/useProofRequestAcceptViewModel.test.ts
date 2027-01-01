import { useProofById } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofRole, DidCommProofState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'

import { ProofRequestAcceptViewModelArgs, useProofRequestAcceptViewModel } from '../useProofRequestAcceptViewModel'

const record = (state: DidCommProofState) =>
  new DidCommProofExchangeRecord({
    id: 'proof-being-sent',
    state,
    threadId: 'proof-being-sent-thread',
    protocolVersion: 'v2',
    role: DidCommProofRole.Prover,
  })

describe('useProofRequestAcceptViewModel', () => {
  let current: DidCommProofExchangeRecord | undefined
  let onDone: jest.Mock
  let onLeft: jest.Mock

  const args = (overrides: Partial<ProofRequestAcceptViewModelArgs> = {}): ProofRequestAcceptViewModelArgs => ({
    proofId: 'proof-being-sent',
    onDone,
    onLeft,
    ...overrides,
  })

  const mount = (overrides?: Partial<ProofRequestAcceptViewModelArgs>) =>
    renderHook(() => useProofRequestAcceptViewModel(args(overrides)))

  const expectClosingReports = (hook: ReturnType<typeof mount>, reported: 'done' | 'left') => {
    act(() => hook.result.current.handleClose())

    expect(onDone).toHaveBeenCalledTimes(reported === 'done' ? 1 : 0)
    expect(onLeft).toHaveBeenCalledTimes(reported === 'left' ? 1 : 0)
  }

  beforeEach(() => {
    jest.clearAllMocks()
    current = record(DidCommProofState.RequestReceived)
    onDone = jest.fn()
    onLeft = jest.fn()
    jest.mocked(useProofById).mockImplementation(() => current)
  })

  test('while sending, closing reports that the user left', () => {
    const hook = mount()

    expect(hook.result.current.isSent).toBe(false)
    expectClosingReports(hook, 'left')
  })

  test.each([DidCommProofState.PresentationSent, DidCommProofState.Done])(
    'once the record is %s it is sent, and closing reports done',
    (state) => {
      const hook = mount()

      current = record(state)
      hook.rerender({})

      expect(hook.result.current.isSent).toBe(true)
      expectClosingReports(hook, 'done')
    }
  )

  test('stays sent when the verifier abandons afterwards', () => {
    current = record(DidCommProofState.PresentationSent)
    const hook = mount()

    current = record(DidCommProofState.Abandoned)
    hook.rerender({})

    expect(hook.result.current.isSent).toBe(true)
    expectClosingReports(hook, 'done')
  })

  test.each([DidCommProofState.Declined, DidCommProofState.Abandoned])(
    'a record that is %s from the start was not sent',
    (state) => {
      current = record(state)
      const hook = mount()

      expect(hook.result.current.isSent).toBe(false)
      expectClosingReports(hook, 'left')
    }
  )

  test('confirmation only needs no record', () => {
    current = undefined
    const hook = mount({ proofId: '', confirmationOnly: true })

    expect(hook.result.current.isSent).toBe(true)
    expect(useProofById).toHaveBeenCalled()
    expect(jest.mocked(useProofById).mock.calls.every(([id]) => id === '')).toBe(true)
    expectClosingReports(hook, 'done')
  })

  test('confirmation only is sent whatever the record says', () => {
    const hook = mount({ confirmationOnly: true })

    expect(hook.result.current.isSent).toBe(true)
    expectClosingReports(hook, 'done')
  })

  describe('without a record', () => {
    test('is sending, and closing reports that the user left', () => {
      current = undefined
      const hook = mount()

      expect(hook.result.current.isSent).toBe(false)
      expectClosingReports(hook, 'left')
    })

    test('keeps sending when the record goes', () => {
      const hook = mount()

      current = undefined
      hook.rerender({})

      expect(hook.result.current.isSent).toBe(false)
      expectClosingReports(hook, 'left')
    })

    test('stays sent when the record goes after it was sent', () => {
      current = record(DidCommProofState.PresentationSent)
      const hook = mount()

      current = undefined
      hook.rerender({})

      expect(hook.result.current.isSent).toBe(true)
      expectClosingReports(hook, 'done')
    })
  })
})
