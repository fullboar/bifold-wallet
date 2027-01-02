import { fireEvent, render } from '@testing-library/react-native'
import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useServices } from '../../src/container-api'
import ScreenLayout, { LayoutProps } from '../../src/layout/ScreenLayout'
import { Screens } from '../../src/types/navigators'

jest.mock('../../src/container-api', () => ({
  ...jest.requireActual('../../src/container-api'),
  useServices: jest.fn(),
}))

const childMounted = jest.fn()
const headerMounted = jest.fn()

const Child = () => {
  const [presses, setPresses] = useState(0)

  useEffect(() => {
    childMounted()
  }, [])

  return (
    <Text testID="child" onPress={() => setPresses((count) => count + 1)}>
      {presses}
    </Text>
  )
}

const Header = () => {
  useEffect(() => {
    headerMounted()
  }, [])

  return <Text testID="header">header</Text>
}

const layout = () => (
  <ScreenLayout screen={Screens.Terms}>
    <Child />
  </ScreenLayout>
)

const renderWith = (options?: LayoutProps) => {
  jest.mocked(useServices).mockReturnValue([{ [Screens.Terms]: options }] as never)
  return render(layout())
}

const allEdges = ['top', 'left', 'right', 'bottom']

describe('ScreenLayout', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test.each([
    { kind: 'no options', options: undefined },
    { kind: 'a plain view', options: { Header } },
    { kind: 'a safe area', options: { safeArea: true, Header } },
  ])('with $kind, keeps its contents when it renders again', ({ options }) => {
    const tree = renderWith(options)
    fireEvent.press(tree.getByTestId('child'))

    tree.rerender(layout())
    tree.rerender(layout())

    expect(tree.getByTestId('child')).toHaveTextContent('1')
    expect(childMounted).toHaveBeenCalledTimes(1)
    expect(headerMounted).toHaveBeenCalledTimes(options ? 1 : 0)
  })

  test('with no options, draws a full-size view without a header', () => {
    const tree = renderWith()

    expect(tree.UNSAFE_getByType(View).props.style).toEqual([{ flex: 1 }, {}])
    expect(tree.UNSAFE_queryByType(SafeAreaView)).toBeNull()
    expect(tree.queryByTestId('header')).toBeNull()
  })

  test.each([false, true])('adds the style after its own, safe area: %s', (safeArea) => {
    const tree = renderWith({ safeArea, style: { padding: 1 } })

    const container = safeArea ? tree.UNSAFE_getByType(SafeAreaView) : tree.UNSAFE_getByType(View)
    expect(container.props.style).toEqual([{ flex: 1 }, { padding: 1 }])
  })

  test.each([false, true])('draws the header before the contents, safe area: %s', (safeArea) => {
    const tree = renderWith({ safeArea, Header })

    expect(tree.toJSON()).toMatchObject({ children: [{ props: { testID: 'header' } }, { props: { testID: 'child' } }] })
  })

  test.each([
    { kind: 'the edges it is given', customEdges: ['bottom' as const], edges: ['bottom'] },
    { kind: 'all four edges when given none', customEdges: undefined, edges: allEdges },
  ])('draws a safe area with $kind', ({ customEdges, edges }) => {
    const tree = renderWith({ safeArea: true, customEdges })

    expect(tree.UNSAFE_getByType(SafeAreaView).props.edges).toEqual(edges)
  })
})
