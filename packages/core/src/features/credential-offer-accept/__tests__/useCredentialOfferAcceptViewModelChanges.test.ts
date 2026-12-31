import { useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import {
  CredentialOfferAcceptViewModelArgs,
  useCredentialOfferAcceptViewModel,
} from '../useCredentialOfferAcceptViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const record = (state: DidCommCredentialState) =>
  new DidCommCredentialExchangeRecord({
    state,
    threadId: 'offer-being-accepted-thread',
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })

describe('useCredentialOfferAcceptViewModel, when its arguments change after mount', () => {
  const services = { fillCredentialMetadata: jest.fn().mockResolvedValue(true) }

  const mount = (args: CredentialOfferAcceptViewModelArgs) =>
    renderHook((props: CredentialOfferAcceptViewModelArgs) => useCredentialOfferAcceptViewModel(props), {
      initialProps: args,
    })

  const args = (overrides: Partial<CredentialOfferAcceptViewModelArgs> = {}): CredentialOfferAcceptViewModelArgs => ({
    visible: true,
    credentialId: 'offer-being-accepted',
    services,
    onDone: jest.fn(),
    onLeft: jest.fn(),
    ...overrides,
  })

  const holds = (state: DidCommCredentialState) => {
    const current = record(state)
    jest.mocked(useCredentialById).mockReturnValue(current)
  }

  beforeEach(() => {
    jest.mocked(useServices).mockReturnValue([new MockLogger()] as never)
  })

  test('counts as delivered once confirmationOnly is turned on', () => {
    holds(DidCommCredentialState.RequestSent)
    const hook = mount(args())

    hook.rerender(args({ confirmationOnly: true }))

    expect(hook.result.current.isDelivered).toBe(true)
  })

  test.each([
    ['onLeft', DidCommCredentialState.RequestSent],
    ['onDone', DidCommCredentialState.Done],
  ] as const)('closing calls the %s passed last', async (callback, state) => {
    holds(state)
    const first = jest.fn()
    const last = jest.fn()
    const base = args()
    const hook = mount({ ...base, [callback]: first })

    hook.rerender({ ...base, [callback]: last })
    await act(async () => hook.result.current.handleClose())

    expect(last).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })
})
