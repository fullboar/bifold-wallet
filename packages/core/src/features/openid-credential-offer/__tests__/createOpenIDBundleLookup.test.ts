import { BrandingOverlay } from '@bifold/oca'
import { BrandingOverlayType, OCABundleResolveAllParams, OCABundleResolverType } from '@bifold/oca/build/legacy'

import { OpenIDCredentialRecord } from '../../../modules/openid/credentialRecord'
import { getCredentialForDisplay } from '../../../modules/openid/display'
import { createOpenIDBundleLookup } from '../createOpenIDBundleLookup'

jest.mock('../../../modules/openid/display', () => ({ getCredentialForDisplay: jest.fn() }))

const credential = { id: 'offered' } as OpenIDCredentialRecord
const display = {
  id: 'display-id',
  display: {
    name: 'Member card',
    issuer: { name: 'Example Issuer' },
    backgroundColor: '#0a7f3f',
    backgroundImage: { uri: 'https://issuer.example/background.png' },
    logo: { uri: 'https://issuer.example/logo.png' },
  },
  attributes: { given_name: 'Ada' },
  credentialSubject: {
    given_name: {
      display: [
        { locale: 'en', name: 'Given name' },
        { locale: 'fr', name: 'Prénom' },
      ],
    },
  },
}

class Resolver {
  private metaOverlay = { name: 'from the resolver' }
  public asked: OCABundleResolveAllParams[] = []

  public async resolveAllBundles(params: OCABundleResolveAllParams) {
    this.asked.push(params)

    return {
      metaOverlay: this.metaOverlay,
      presentationFields: params.attributes,
      brandingOverlay: new BrandingOverlay('none', {
        capture_base: 'none',
        type: BrandingOverlayType.Branding10,
        primary_background_color: '#ffffff',
        logo: 'https://resolver.example/logo.png',
      }),
    }
  }
}

const build = (language = 'en', resolver = new Resolver()) => {
  const resolveOcaBundle = ((params: OCABundleResolveAllParams) =>
    resolver.resolveAllBundles(params)) as unknown as OCABundleResolverType['resolveAllBundles']

  return { lookup: createOpenIDBundleLookup({ resolveOcaBundle, language }), resolver }
}

describe('createOpenIDBundleLookup', () => {
  beforeEach(() => {
    jest.mocked(getCredentialForDisplay).mockReturnValue(display as never)
  })

  test('works with a resolver that is a class, through a bound callback', async () => {
    const { lookup } = build()

    await expect(lookup(credential)).resolves.toMatchObject({
      metaOverlay: { name: 'from the resolver' },
      presentationFields: [{ name: 'Given name', value: 'Ada' }],
    })
    expect(getCredentialForDisplay).toHaveBeenCalledWith(credential)
  })

  test('gives the language to the field labels and to the resolver', async () => {
    const { lookup, resolver } = build('fr')

    await expect(lookup(credential)).resolves.toMatchObject({ presentationFields: [{ name: 'Prénom' }] })
    expect(resolver.asked).toEqual([
      expect.objectContaining({
        identifiers: { schemaId: '', credentialDefinitionId: 'display-id' },
        meta: { alias: 'Example Issuer', credName: 'Member card' },
        language: 'fr',
      }),
    ])
  })

  test("replaces the resolver's branding with the credential's", async () => {
    const { brandingOverlay } = await build().lookup(credential)

    expect(brandingOverlay).toMatchObject({
      primaryBackgroundColor: '#0a7f3f',
      backgroundImage: 'https://issuer.example/background.png',
      logo: 'https://issuer.example/logo.png',
    })
  })

  test('rejects when the resolver does', async () => {
    const error = new Error('marker text')
    const resolver = new Resolver()
    jest.spyOn(resolver, 'resolveAllBundles').mockRejectedValue(error)

    await expect(build('en', resolver).lookup(credential)).rejects.toBe(error)
  })
})
