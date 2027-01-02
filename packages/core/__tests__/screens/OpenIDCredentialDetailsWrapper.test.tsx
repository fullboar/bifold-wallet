import { useAgent } from '@bifold/react-hooks'
import { render, RenderAPI, within } from '@testing-library/react-native'
import React from 'react'

import { TOKENS, useServices } from '../../src/container-api'
import OpenIDCredentialDetails from '../../src/modules/openid/screens/OpenIDCredentialDetails'
import { OpenIDCredentialType } from '../../src/modules/openid/types'
import { Screens } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { collectErrors, press, settle, shown } from '../helpers/screen'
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

// Gives the display an attribute that can't be turned into a field.
let mockUnbuildable = false
jest.mock('../../src/modules/openid/display', () => {
  const actual = jest.requireActual('../../src/modules/openid/display')

  return {
    ...actual,
    getCredentialForDisplay: (record: unknown) => {
      const display = actual.getCredentialForDisplay(record)
      const loop: Record<string, unknown> = {}
      loop.self = loop
      return mockUnbuildable ? { ...display, attributes: { ...display.attributes, loop } } : display
    },
  }
})

const attributeNames = (tree: RenderAPI) =>
  tree.queryAllByTestId(testIdWithKey('AttributeName')).map((name) => name.props.children)

describe('OpenIDCredentialDetails wrapper', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let resolver: { resolveAllBundles: jest.Mock }

  const ResolverProbe = () => {
    const [registered] = useServices([TOKENS.UTIL_OCA_RESOLVER])
    resolver = registered as unknown as typeof resolver
    // Never answers, so a screen that waits for a lookup shows no attribute.
    resolver.resolveAllBundles.mockReturnValue(new Promise(() => {}))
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
    mockUnbuildable = false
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

  test('shows the attributes without a bundle lookup', async () => {
    const tree = await renderDetails()

    expect(attributeNames(tree)).toEqual(['Employee Number', 'Department'])
    expect(resolver.resolveAllBundles).not.toHaveBeenCalled()
  })

  test('keeps the card and Remove when the fields can’t be built', async () => {
    mockUnbuildable = true
    const raised = collectErrors()

    const tree = await renderDetails()

    expect(tree.getByTestId(testIdWithKey('CredentialCard'))).toBeTruthy()
    expect(attributeNames(tree)).toEqual([])
    await press(tree, 'RemoveFromWallet')
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(true)
    expect(raised.errors).toEqual([])
    raised.stop()
  })
})
