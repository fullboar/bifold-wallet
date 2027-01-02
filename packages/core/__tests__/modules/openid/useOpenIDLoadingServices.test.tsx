import { renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'
import { container } from 'tsyringe'

import { ContainerProvider, TOKENS } from '../../../src/container-api'
import { MainContainer } from '../../../src/container-impl'
import { StoreContext } from '../../../src/contexts/store'
import { useOpenIDLoadingServices } from '../../../src/modules/openid/hooks/openid'
import { MockLogger } from '../../../src/testing/MockLogger'
import { BifoldAgent } from '../../../src/utils/agent'
import { testDefaultState } from '../../contexts/store'
import { OFFER_URI, resolvedOffer } from '../../helpers/openidFlow'

describe('useOpenIDLoadingServices', () => {
  test.each([
    [true, false, 'fake-attestation', ['EdDSA', 'ES256']],
    [false, true, undefined, ['ES256']],
  ])(
    'openOffer follows the wallet config, with attestation %s and hardware-backed holder binding %s',
    async (enableAttestation, enableHardwareBackedHolderBinding, attestation, algorithms) => {
      const record = { id: 'offered', metadata: { set: jest.fn(), get: jest.fn() } }
      const holder = {
        resolveCredentialOffer: jest.fn(async () => resolvedOffer()),
        requestToken: jest.fn<Promise<unknown>, [Record<string, unknown>]>(async () => ({
          accessToken: 'fake-access-token',
        })),
        requestCredentials: jest.fn<Promise<unknown>, [Record<string, unknown>]>(async () => ({
          credentials: [{ record }],
        })),
      }
      const agent = {
        config: { logger: new MockLogger() },
        openid4vc: { holder },
        modules: { openid4vc: { holder } },
        genericRecords: { findById: jest.fn(async () => ({ content: { attestationJwt: 'fake-attestation' } })) },
      } as unknown as BifoldAgent
      const services = new MainContainer(container.createChildContainer()).init()
      services.container.registerInstance(TOKENS.UTIL_LOGGER, new MockLogger())
      services.container.registerInstance(TOKENS.CONFIG, {
        ...services.resolve(TOKENS.CONFIG),
        enableAttestation,
        enableHardwareBackedHolderBinding,
      })
      const wrapper = ({ children }: PropsWithChildren) => (
        <ContainerProvider value={services}>
          <StoreContext.Provider value={[testDefaultState, jest.fn()]}>{children}</StoreContext.Provider>
        </ContainerProvider>
      )
      const { result } = renderHook(() => useOpenIDLoadingServices(agent), { wrapper })

      await result.current?.openOffer(OFFER_URI)

      expect(holder.requestToken.mock.calls[0][0].walletAttestationJwt).toBe(attestation)
      expect(holder.requestCredentials.mock.calls[0][0].allowedProofOfPossessionSignatureAlgorithms).toEqual(algorithms)
    }
  )
})
