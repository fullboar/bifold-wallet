import { Kms } from '@credo-ts/core'
import { OpenId4VciCredentialFormatProfile } from '@credo-ts/openid4vc'
import { waitFor } from '@testing-library/react-native'
import { container, DependencyContainer } from 'tsyringe'

import { TOKENS } from '../../../src/container-api'
import { defaultConfig, MainContainer } from '../../../src/container-impl'
import { markOpenIDCredentialStatus } from '../../../src/modules/openid/metadata'
import { refreshAccessToken } from '../../../src/modules/openid/refresh/refreshToken'
import { credentialRegistry } from '../../../src/modules/openid/refresh/registry'
import { IRefreshOrchestrator, RefreshStatus } from '../../../src/modules/openid/refresh/types'
import { verifyCredentialStatus } from '../../../src/modules/openid/refresh/verifyCredentialStatus'
import { AgentBridge } from '../../../src/services/AgentBridge'
import { registryNow } from '../../helpers/openidFlow'

jest.mock('../../../src/modules/openid/refresh/verifyCredentialStatus', () => ({ verifyCredentialStatus: jest.fn() }))
jest.mock('../../../src/modules/openid/refresh/refreshToken', () => ({ refreshAccessToken: jest.fn() }))
jest.mock('../../../src/modules/openid/metadata', () => ({
  ...jest.requireActual('../../../src/modules/openid/metadata'),
  getRefreshCredentialMetadata: jest.fn(() => ({
    credentialConfigurationId: 'card',
    refreshToken: 'refresh-token',
    resolvedCredentialOffer: {
      offeredCredentialConfigurations: { card: {} },
      metadata: { credentialIssuer: { credential_issuer: 'https://issuer.example' } },
    },
  })),
  markOpenIDCredentialStatus: jest.fn(),
  setOpenId4VcCredentialMetadata: jest.fn(),
  setRefreshCredentialMetadata: jest.fn(),
}))

const publicJwks = {
  EdDSA: { kty: 'OKP', crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo' },
  ES256: {
    kty: 'EC',
    crv: 'P-256',
    x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU',
    y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0',
  },
}

const keyIdFor = (algorithm: keyof typeof publicJwks) => `${algorithm}-key`
const boundTo = (algorithm: keyof typeof publicJwks) => ({
  method: 'jwk',
  keys: [{ ...publicJwks[algorithm], kid: keyIdFor(algorithm) }],
})

const hardwareKey = { algorithm: 'ES256', backend: 'secureEnvironment' }
const softwareKey = { algorithm: 'EdDSA' }

const credential = (id: string) => ({ id, getTags: () => ({}) })
const first = credential('first')
const second = credential('second')
const replacementId = (id: string) => `${id}-replacement`

type CredentialRequest = {
  allowedProofOfPossessionSignatureAlgorithms: ('EdDSA' | 'ES256')[]
  credentialBindingResolver: (options: unknown) => Promise<unknown>
}

const walletAgent = (issuerAlgorithms: string[] = ['EdDSA', 'ES256']) => {
  const held = [first]
  const createKey = jest.fn(async ({ algorithm }: { algorithm: keyof typeof publicJwks; backend?: string }) => ({
    keyId: keyIdFor(algorithm),
    publicJwk: { ...publicJwks[algorithm], kid: keyIdFor(algorithm) },
  }))
  const bindings: unknown[] = []
  // As Credo does: what the wallet allows, narrowed to what the issuer offers, in the wallet's order.
  const requestCredentials = jest.fn(async (request: CredentialRequest) => {
    const binding = (await request.credentialBindingResolver({
      credentialFormat: OpenId4VciCredentialFormatProfile.SdJwtDc,
      supportsJwk: true,
      supportsAllDidMethods: false,
      proofTypes: {
        jwt: {
          supportedSignatureAlgorithms: request.allowedProofOfPossessionSignatureAlgorithms.filter((algorithm) =>
            issuerAlgorithms.includes(algorithm)
          ),
        },
      },
    })) as { method: string; keys: Kms.PublicJwk[] }
    bindings.push({ method: binding.method, keys: binding.keys.map((key) => key.toJson()) })
    return { credentials: [{ record: credential(replacementId(held[held.length - 1].id)) }] }
  })
  const none = { getAll: async () => [] }

  return {
    isInitialized: true,
    context: {},
    w3cCredentials: none,
    w3cV2Credentials: none,
    sdJwtVc: { getAll: async () => [...held] },
    mdoc: none,
    kms: { createKeyForSignatureAlgorithm: createKey },
    openid4vc: { holder: { requestCredentials } },
    hold: (next: ReturnType<typeof credential>) => held.push(next),
    createKey,
    bindings,
    allowedAlgorithms: () =>
      requestCredentials.mock.calls.map(([request]) => request.allowedProofOfPossessionSignatureAlgorithms),
  }
}

const startBifold = () => new MainContainer(container.createChildContainer()).init().container

const configure = (target: DependencyContainer, enableHardwareBackedHolderBinding: boolean | undefined) =>
  target.registerInstance(TOKENS.CONFIG, { ...defaultConfig, enableHardwareBackedHolderBinding })

const orchestratorFrom = (target: DependencyContainer) =>
  target.resolve<IRefreshOrchestrator>(TOKENS.UTIL_REFRESH_ORCHESTRATOR)

const runFinished = (orchestrator: IRefreshOrchestrator) => waitFor(() => expect(orchestrator.isRunning()).toBe(false))

// Giving the bridge an agent starts the orchestrator's first run.
const unlock = async (
  target: DependencyContainer,
  orchestrator: IRefreshOrchestrator,
  agent: ReturnType<typeof walletAgent>
) => {
  target.resolve<AgentBridge>(TOKENS.UTIL_AGENT_BRIDGE).setAgent(agent as never)
  await runFinished(orchestrator)
}

const refreshWith = async (setting: boolean | undefined, agent: ReturnType<typeof walletAgent>) => {
  const wallet = startBifold()
  configure(wallet, setting)
  await unlock(wallet, orchestratorFrom(wallet), agent)
}

const queuedReplacements = () =>
  Object.fromEntries(
    Object.entries(credentialRegistry.getState().replacements).map(([id, replacement]) => [id, replacement.id])
  )

describe('the hardware-backed key setting for a replacement OpenID credential', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    credentialRegistry.getState().reset()
    jest.mocked(verifyCredentialStatus).mockResolvedValue(RefreshStatus.Invalid)
    jest.mocked(refreshAccessToken).mockResolvedValue({ access_token: 'access-token' })
  })

  test('requests a hardware-backed ES256 key when the setting is on', async () => {
    const agent = walletAgent()

    await refreshWith(true, agent)

    expect(agent.allowedAlgorithms()).toEqual([['ES256']])
    expect(agent.createKey.mock.calls).toEqual([[hardwareKey]])
    expect(agent.bindings).toEqual([boundTo('ES256')])
    expect(queuedReplacements()).toEqual({ first: replacementId('first') })
  })

  test.each([
    { given: 'off', setting: false },
    { given: 'unset', setting: undefined },
  ])('asks for no hardware-backed key when the setting is $given', async ({ setting }) => {
    const agent = walletAgent()

    await refreshWith(setting, agent)

    expect(agent.allowedAlgorithms()).toEqual([['EdDSA', 'ES256']])
    expect(agent.createKey.mock.calls).toEqual([[softwareKey]])
    expect(agent.bindings).toEqual([boundTo('EdDSA')])
    expect(queuedReplacements()).toEqual({ first: replacementId('first') })
  })

  test('queues no replacement when the setting is on and the issuer does not offer ES256', async () => {
    const agent = walletAgent(['EdDSA'])

    await refreshWith(true, agent)

    expect(agent.createKey).not.toHaveBeenCalled()
    const { replacements, expired, checked, blocked } = registryNow()
    expect({ replacements, expired, checked, blocked }).toEqual({
      replacements: {},
      expired: ['first'],
      checked: ['first'],
      blocked: [],
    })
    expect(markOpenIDCredentialStatus).toHaveBeenCalledWith({
      credential: first,
      status: RefreshStatus.Invalid,
      agentContext: agent.context,
    })
  })

  test('queues no replacement when the key cannot be created', async () => {
    const agent = walletAgent()
    agent.hold(second)
    agent.createKey.mockRejectedValue(new Error('stub'))
    jest
      .mocked(verifyCredentialStatus)
      .mockImplementation(async (record) => (record.id === 'first' ? RefreshStatus.Invalid : RefreshStatus.Valid))

    await refreshWith(true, agent)

    expect(agent.createKey.mock.calls).toEqual([[hardwareKey]])
    const { replacements, expired, refreshing } = registryNow()
    expect({ replacements, expired, refreshing }).toEqual({ replacements: {}, expired: ['first'], refreshing: {} })
    expect(jest.mocked(verifyCredentialStatus).mock.calls.map(([record]) => record.id)).toEqual(['first', 'second'])
  })

  describe('read from the config the app registered', () => {
    const nextRun = async (orchestrator: IRefreshOrchestrator, agent: ReturnType<typeof walletAgent>) => {
      agent.createKey.mockClear()
      agent.hold(second)
      await orchestrator.runOnce('manual')
    }

    const walletInChildContainer = () => {
      const bifold = startBifold()
      const wallet = bifold.createChildContainer()
      configure(wallet, false)
      return { bifold, wallet, orchestrator: orchestratorFrom(wallet) }
    }

    test('uses the config of the container that resolved the orchestrator', async () => {
      const { wallet, orchestrator } = walletInChildContainer()
      const agent = walletAgent()

      await unlock(wallet, orchestrator, agent)
      expect(agent.createKey.mock.calls).toEqual([[softwareKey]])

      configure(wallet, true)
      await nextRun(orchestrator, agent)
      expect(agent.createKey.mock.calls).toEqual([[hardwareKey]])
    })

    test("keeps the app's config after a lookup through Bifold's own container", async () => {
      const { bifold, wallet, orchestrator } = walletInChildContainer()
      const agent = walletAgent()

      expect(orchestratorFrom(bifold)).toBe(orchestrator)
      await unlock(wallet, orchestrator, agent)

      expect(agent.createKey.mock.calls).toEqual([[softwareKey]])
    })

    test('uses a config registered again on the same container', async () => {
      const wallet = startBifold()
      configure(wallet, false)
      const orchestrator = orchestratorFrom(wallet)
      const agent = walletAgent()

      await unlock(wallet, orchestrator, agent)
      expect(agent.createKey.mock.calls).toEqual([[softwareKey]])

      configure(wallet, true)
      await nextRun(orchestrator, agent)
      expect(agent.createKey.mock.calls).toEqual([[hardwareKey]])
    })
  })
})
