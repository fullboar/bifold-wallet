import { BrandingOverlayType } from '@bifold/oca/build/legacy'
import { render } from '@testing-library/react-native'
import React from 'react'
import { container } from 'tsyringe'

import CredentialCardGen from '../../src/components/misc/CredentialCardGen'
import { ContainerProvider, TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { processProofAttributes } from '../../src/utils/helpers'

const request = { requested_attributes: { paint: { name: 'colour' } } } as any
const match = { credentialId: 'paint', credentialInfo: { attributes: { colour: 'green' } } }
const matches = { attributes: { paint: [match] }, predicates: {} } as any

describe('a proof request card', () => {
  test.each([
    { when: 'with an OCA label', attributeLabels: { colour: 'Paint colour' }, rowName: 'Paint colour' },
    { when: 'without an OCA label', attributeLabels: {}, rowName: 'colour' },
  ])("shows the requested attribute's own name and value, $when", async ({ attributeLabels, rowName }) => {
    const items = await processProofAttributes(jest.fn() as any, request, matches, [])
    const services = new MainContainer(container.createChildContainer()).init()
    services.container.registerInstance(TOKENS.UTIL_OCA_RESOLVER, {
      getBrandingOverlayType: () => BrandingOverlayType.Branding10,
      resolveAllBundles: async () => ({ bundle: { labelOverlay: { attributeLabels } } }),
    })

    const tree = render(
      <ContainerProvider value={services}>
        <CredentialCardGen credDefId="paint-definition" displayItems={items.paint.attributes} proof />
      </ContainerProvider>
    )

    expect(await tree.findByText(rowName)).toBeTruthy()
    expect(tree.getByText('green')).toBeTruthy()
  })
})
