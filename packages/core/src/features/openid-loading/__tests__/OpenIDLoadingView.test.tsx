import { render } from '@testing-library/react-native'
import React, { useState } from 'react'

import { testIdWithKey } from '../../../utils/testable'
import OpenIDLoadingView, { OpenIDLoadingViewProps } from '../OpenIDLoadingView'
import { useOpenIDLoadingViewModel } from '../useOpenIDLoadingViewModel'

jest.mock('../useOpenIDLoadingViewModel', () => ({ useOpenIDLoadingViewModel: jest.fn() }))

const props = {
  openIDUri: 'offer-link',
  services: { openOffer: jest.fn(), openPresentationRequest: jest.fn() },
  onOfferReady: jest.fn(),
  onProofRequestReady: jest.fn(),
  onFailed: jest.fn(),
} as Extract<OpenIDLoadingViewProps, { openIDUri: string }>

describe('OpenIDLoadingView', () => {
  const mountings: unknown[] = []

  beforeEach(() => {
    mountings.length = 0
    jest.mocked(useOpenIDLoadingViewModel).mockImplementation((args) => {
      useState(() => mountings.push(args.openIDUri ?? args.openIDPresentationUri))
    })
  })

  test('shows the spinner and gives the logic its props', () => {
    const tree = render(<OpenIDLoadingView {...props} />)
    expect(tree.getByTestId(testIdWithKey('Loading'))).toBeTruthy()
    expect(jest.mocked(useOpenIDLoadingViewModel).mock.calls[0][0]).toEqual(props)
  })

  test('another link starts with a fresh screen, and the same link does not', () => {
    const tree = render(<OpenIDLoadingView {...props} />)
    tree.rerender(<OpenIDLoadingView {...props} onFailed={jest.fn()} />)
    expect(mountings).toEqual(['offer-link'])
    tree.rerender(<OpenIDLoadingView {...props} openIDUri="another" />)
    tree.rerender(
      <OpenIDLoadingView
        {...({ ...props, openIDUri: undefined, openIDPresentationUri: 'another' } as OpenIDLoadingViewProps)}
      />
    )
    expect(mountings).toEqual(['offer-link', 'another', 'another'])
  })

  test('two request links in a row each start their own load', () => {
    const request = (openIDPresentationUri: string) =>
      ({ ...props, openIDUri: undefined, openIDPresentationUri }) as OpenIDLoadingViewProps
    const tree = render(<OpenIDLoadingView {...request('first')} />)

    tree.rerender(<OpenIDLoadingView {...request('second')} />)

    expect(mountings).toEqual(['first', 'second'])
  })
})
