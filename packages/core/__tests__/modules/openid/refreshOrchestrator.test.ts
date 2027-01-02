import { RefreshOrchestrator } from '../../../src/modules/openid/refresh/refreshOrchestrator'
import { AgentBridge } from '../../../src/services/AgentBridge'
import { BifoldLogger } from '../../../src/services/logger'
import { credentialRegistry } from '../../../src/modules/openid/refresh/registry'
import { verifyCredentialStatus } from '../../../src/modules/openid/refresh/verifyCredentialStatus'
import { refreshAndQueueReplacement } from '../../../src/modules/openid/refresh/operations'
import {
  getRefreshCredentialMetadata,
  markOpenIDCredentialStatus,
  persistCredentialRecord,
  setRefreshCredentialMetadata,
} from '../../../src/modules/openid/metadata'
import {
  OpenIDCredentialRefreshFlowType,
  RefreshOrchestratorOpts,
  RefreshStatus,
} from '../../../src/modules/openid/refresh/types'

jest.mock('../../../src/modules/openid/refresh/verifyCredentialStatus', () => ({
  verifyCredentialStatus: jest.fn(),
}))

jest.mock('../../../src/modules/openid/refresh/operations', () => ({
  refreshAndQueueReplacement: jest.fn(),
}))

jest.mock('../../../src/modules/openid/metadata', () => ({
  getRefreshCredentialMetadata: jest.fn(),
  markOpenIDCredentialStatus: jest.fn(),
  persistCredentialRecord: jest.fn(),
  setRefreshCredentialMetadata: jest.fn(),
}))

const mockVerifyCredentialStatus = verifyCredentialStatus as jest.Mock
const mockRefreshAndQueueReplacement = refreshAndQueueReplacement as jest.Mock
const mockGetRefreshCredentialMetadata = getRefreshCredentialMetadata as jest.Mock
const mockMarkOpenIDCredentialStatus = markOpenIDCredentialStatus as jest.Mock
const mockPersistCredentialRecord = persistCredentialRecord as jest.Mock
const mockSetRefreshCredentialMetadata = setRefreshCredentialMetadata as jest.Mock

describe('RefreshOrchestrator', () => {
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    credentialRegistry.getState().reset()
  })

  test('skips runOnce when the agent is not ready', async () => {
    const bridge = new AgentBridge()
    const orchestrator = new RefreshOrchestrator(logger as any, bridge, {
      autoStart: false,
      listRecords: async () => [{ id: 'cred-1' }],
    })

    await orchestrator.runOnce('manual')

    expect(logger.warn).toHaveBeenCalledWith('⚠️ [RefreshOrchestrator] runOnce skipped: agent not ready')
  })

  test('records invalid credentials in invalid-then-on-demand mode', async () => {
    const bridge = new AgentBridge()
    const agent = {
      isInitialized: true,
      context: { id: 'agent-context' },
    }
    const rec = { id: 'cred-1' }
    const orchestrator = new RefreshOrchestrator(logger as any, bridge, {
      autoStart: false,
      flowType: OpenIDCredentialRefreshFlowType.InvalidThenOnDemand,
      listRecords: async () => [rec],
      toLite: (record) => ({ id: record.id, format: 'jwt_vc' as any }),
    })

    mockVerifyCredentialStatus.mockResolvedValue(RefreshStatus.Invalid)
    mockGetRefreshCredentialMetadata.mockReturnValue({
      attemptCount: 1,
    })

    bridge.setAgent(agent as any)
    await orchestrator.runOnce('manual')

    expect(mockSetRefreshCredentialMetadata).toHaveBeenCalledWith(
      rec,
      expect.objectContaining({
        lastCheckResult: RefreshStatus.Invalid,
        attemptCount: 2,
      })
    )
    expect(mockPersistCredentialRecord).toHaveBeenCalledWith(agent.context, rec)
    expect(credentialRegistry.getState().expired).toEqual(['cred-1'])
    expect(credentialRegistry.getState().checked).toEqual(['cred-1'])
  })

  test('attempts full replacement for invalid credentials and stores the new record in memory', async () => {
    const bridge = new AgentBridge()
    const agent = {
      isInitialized: true,
      context: { id: 'agent-context' },
    }
    const rec = { id: 'cred-2' }
    const newRecord = { id: 'cred-2-new' }
    const orchestrator = new RefreshOrchestrator(logger as any, bridge, {
      autoStart: false,
      flowType: OpenIDCredentialRefreshFlowType.FullReplacement,
      listRecords: async () => [rec],
      toLite: (record) => ({ id: record.id, format: 'jwt_vc' as any }),
    })

    mockVerifyCredentialStatus.mockResolvedValue(RefreshStatus.Invalid)
    mockRefreshAndQueueReplacement.mockResolvedValue(newRecord)

    bridge.setAgent(agent as any)
    await orchestrator.runOnce('manual')

    expect(mockMarkOpenIDCredentialStatus).toHaveBeenCalledWith({
      credential: rec,
      status: RefreshStatus.Invalid,
      agentContext: agent.context,
    })
    expect(mockRefreshAndQueueReplacement).toHaveBeenCalledWith({
      agent,
      logger,
      record: rec,
      toLite: expect.any(Function),
      enableHardwareBackedHolderBinding: true,
    })
    expect(credentialRegistry.getState().blocked['cred-2']?.reason).toBe('succeeded')
    expect(orchestrator.resolveFull('cred-2-new')).toBe(newRecord)
  })

  test('marks refresh errors without attempting re-issuance when verification errors in full replacement mode', async () => {
    const bridge = new AgentBridge()
    const agent = {
      isInitialized: true,
      context: { id: 'agent-context' },
    }
    const rec = { id: 'cred-3' }
    const orchestrator = new RefreshOrchestrator(logger as any, bridge, {
      autoStart: false,
      flowType: OpenIDCredentialRefreshFlowType.FullReplacement,
      listRecords: async () => [rec],
      toLite: (record) => ({ id: record.id, format: 'jwt_vc' as any }),
    })

    mockVerifyCredentialStatus.mockResolvedValue(RefreshStatus.Error)

    bridge.setAgent(agent as any)
    await orchestrator.runOnce('manual')

    expect(mockMarkOpenIDCredentialStatus).toHaveBeenCalledWith({
      credential: rec,
      status: RefreshStatus.Error,
      agentContext: agent.context,
    })
    expect(mockRefreshAndQueueReplacement).not.toHaveBeenCalled()
  })

  describe('the hardware-backed key setting', () => {
    const agent = { isInitialized: true, context: { id: 'agent-context' } }

    const orchestratorWith = (opts: Partial<RefreshOrchestratorOpts>) => {
      const bridge = new AgentBridge()
      const orchestrator = new RefreshOrchestrator(logger as any, bridge, {
        autoStart: false,
        listRecords: async () => [{ id: 'cred-1' }],
        toLite: (record) => ({ id: record.id, format: 'jwt_vc' as any }),
        ...opts,
      })
      bridge.setAgent(agent as any)
      return orchestrator
    }

    const settingsAskedFor = () =>
      mockRefreshAndQueueReplacement.mock.calls.map(([options]) => options.enableHardwareBackedHolderBinding)

    beforeEach(() => {
      mockVerifyCredentialStatus.mockResolvedValue(RefreshStatus.Invalid)
      mockRefreshAndQueueReplacement.mockResolvedValue(undefined)
    })

    test('is read again for each re-issue', async () => {
      const isHardwareBackedHolderBindingEnabled = jest.fn().mockReturnValueOnce(true).mockReturnValueOnce(false)
      const orchestrator = orchestratorWith({ isHardwareBackedHolderBindingEnabled })

      await orchestrator.runOnce('manual')
      credentialRegistry.getState().reset()
      await orchestrator.runOnce('manual')

      expect(isHardwareBackedHolderBindingEnabled).toHaveBeenCalledTimes(2)
      expect(settingsAskedFor()).toEqual([true, false])
    })

    test.each([
      { given: 'no function', opts: {}, next: undefined, setting: true },
      {
        given: 'undefined for the function',
        opts: { isHardwareBackedHolderBindingEnabled: undefined },
        next: undefined,
        setting: true,
      },
      {
        given: 'the function configured away',
        opts: { isHardwareBackedHolderBindingEnabled: () => false },
        next: { isHardwareBackedHolderBindingEnabled: undefined },
        setting: true,
      },
      {
        given: 'a function that returns undefined',
        opts: { isHardwareBackedHolderBindingEnabled: () => undefined },
        next: undefined,
        setting: undefined,
      },
    ])('is $setting with $given', async ({ opts, next, setting }) => {
      const orchestrator = orchestratorWith(opts)
      if (next) orchestrator.configure(next)

      await orchestrator.runOnce('manual')

      expect(settingsAskedFor()).toEqual([setting])
    })

    test('queues nothing and leaves the credential expired when it cannot be read', async () => {
      const stub = new Error('stub')
      const onError = jest.fn()
      const orchestrator = orchestratorWith({
        onError,
        isHardwareBackedHolderBindingEnabled: () => {
          throw stub
        },
      })

      await orchestrator.runOnce('manual')

      expect(mockRefreshAndQueueReplacement).not.toHaveBeenCalled()
      expect(onError.mock.calls).toEqual([[stub]])
      const { replacements, expired, refreshing } = credentialRegistry.getState()
      expect({ replacements, expired, refreshing }).toEqual({ replacements: {}, expired: ['cred-1'], refreshing: {} })
    })
  })

  describe('a failed run', () => {
    class MarkerError extends Error {}
    const agent = { isInitialized: true, context: { id: 'agent-context' } }

    const run = async (opts: Partial<RefreshOrchestratorOpts>, log: any = logger) => {
      const bridge = new AgentBridge()
      const orchestrator = new RefreshOrchestrator(log, bridge, {
        autoStart: false,
        listRecords: async () => [{ id: 'cred-1' }],
        toLite: (record) => ({ id: record.id, format: 'jwt_vc' as any }),
        ...opts,
      })
      bridge.setAgent(agent as any)
      await orchestrator.runOnce('manual')
    }

    beforeEach(() => {
      mockVerifyCredentialStatus.mockResolvedValue(RefreshStatus.Invalid)
      mockRefreshAndQueueReplacement.mockResolvedValue(undefined)
    })

    describe.each([
      { kind: 'an error', thrown: new MarkerError('marker'), type: 'MarkerError' },
      { kind: 'null', thrown: null, type: 'object' },
    ])('that throws $kind', ({ thrown, type }) => {
      test.each([
        {
          place: 'for a record',
          arrange: (): Partial<RefreshOrchestratorOpts> => ({
            toLite: () => {
              throw thrown
            },
          }),
          message: '💥 [Refresh] record cred-1 failed',
        },
        {
          place: 'for the whole run',
          arrange: (): Partial<RefreshOrchestratorOpts> => ({
            listRecords: async () => {
              throw thrown
            },
          }),
          message: '💥 [Refresh] global error',
        },
        {
          place: 'while checking a status',
          arrange: (): Partial<RefreshOrchestratorOpts> => {
            mockVerifyCredentialStatus.mockRejectedValue(thrown)
            return { flowType: OpenIDCredentialRefreshFlowType.InvalidThenOnDemand }
          },
          message: '💥 [Refresh] error checking cred-1',
        },
        {
          place: 'while replacing',
          arrange: (): Partial<RefreshOrchestratorOpts> => {
            mockRefreshAndQueueReplacement.mockRejectedValue(thrown)
            return {}
          },
          message: '💥 [Refresh] error on cred-1',
        },
      ])('logs a failed refresh by type $place', async ({ arrange, message }) => {
        const onError = jest.fn()

        await run({ ...arrange(), onError })

        expect(logger.error.mock.calls).toEqual([[`${message}: ${type}`]])
        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][0]).toBe(thrown)
      })

      test('logs by type without an onError', async () => {
        mockRefreshAndQueueReplacement.mockRejectedValue(thrown)

        await run({})

        expect(logger.error.mock.calls).toEqual([
          [`💥 [Refresh] error on cred-1: ${type}`],
          [`💥 [Refresh] error: ${type}`],
        ])
      })
    })

    test("logs something thrown that isn't an error by its type", async () => {
      mockRefreshAndQueueReplacement.mockRejectedValue('marker')

      await run({ onError: jest.fn() })

      expect(logger.error.mock.calls).toEqual([['💥 [Refresh] error on cred-1: string']])
    })

    test('prints a failed refresh by type', async () => {
      const print = jest.spyOn(console, 'log').mockImplementation()
      mockRefreshAndQueueReplacement.mockRejectedValue(new MarkerError('marker'))

      await run({ onError: jest.fn() }, new BifoldLogger())
      await new Promise((resolve) => setTimeout(resolve))

      expect(print).toHaveBeenCalledWith(expect.stringContaining('[Refresh] error on cred-1: MarkerError'))
      print.mockRestore()
    })
  })
})
