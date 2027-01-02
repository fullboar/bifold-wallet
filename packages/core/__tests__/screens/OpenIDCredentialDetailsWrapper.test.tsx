import { useAgent } from '@bifold/react-hooks'
import { render, within } from '@testing-library/react-native'
import React from 'react'

import { TOKENS, useServices } from '../../src/container-api'
import OpenIDCredentialDetails from '../../src/modules/openid/screens/OpenIDCredentialDetails'
import { OpenIDCredentialType } from '../../src/modules/openid/types'
import { Screens } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { settle } from '../helpers/screen'
import { employeeCard } from './fixtures/openid-credentials'

jest.mock('../../src/layout/ScreenLayout', () => {
  const { View } = jest.requireActual('react-native')

  return {
    __esModule: true,
    default: ({ screen, children }: React.PropsWithChildren<{ screen: string }>) => (
      <View testID={`layout:${screen}`}>{children}</View>
    ),
  }
})

describe('OpenIDCredentialDetails wrapper', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let resolver: { resolveAllBundles: jest.Mock }

  const ResolverProbe = () => {
    const [registered] = useServices([TOKENS.UTIL_OCA_RESOLVER])
    resolver = registered as unknown as typeof resolver
    return null
  }

  const renderDetails = async () => {
    const tree = render(
      <BasicAppContext>
        <ResolverProbe />
        <OpenIDCredentialDetails
          navigation={routeNavigation().navigation as never}
          route={{ params: { credentialId: employeeCard.id, type: OpenIDCredentialType.SdJwtVc } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    apis = addOpenIdApis(useAgent(), [employeeCard])
  })

  afterEach(() => {
    apis.remove()
  })

  test('draws the credential in the layout of its route', async () => {
    const tree = await renderDetails()

    const layout = tree.getByTestId(`layout:${Screens.OpenIDCredentialDetails}`)
    expect(within(layout).getByTestId(testIdWithKey('RemoveFromWallet'))).toBeTruthy()
  })

  // The app's resolver is a class, whose method uses `this`.
  test('calls the registered bundle resolver on the resolver itself', async () => {
    await renderDetails()

    expect(resolver.resolveAllBundles.mock.contexts).toEqual([resolver])
  })
})
