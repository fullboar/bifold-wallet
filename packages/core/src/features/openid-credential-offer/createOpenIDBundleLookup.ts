import { BrandingOverlay } from '@bifold/oca'
import {
  BrandingOverlayType,
  CredentialOverlay,
  OCABundleResolveAllParams,
  OCABundleResolverType,
} from '@bifold/oca/build/legacy'

import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { getCredentialForDisplay } from '../../modules/openid/display'
import { buildFieldsFromW3cCredsCredential } from '../../utils/oca'

type OpenIDBundleLookupArgs = {
  resolveOcaBundle: OCABundleResolverType['resolveAllBundles']
  language: string
}

/**
 * The lookup rejects when the display can't be built or the resolver does. `resolveOcaBundle` is
 * called on its own, so bind it: `(params) => resolver.resolveAllBundles(params)`.
 */
export const createOpenIDBundleLookup =
  ({ resolveOcaBundle, language }: OpenIDBundleLookupArgs) =>
  async (credential: OpenIDCredentialRecord): Promise<CredentialOverlay<BrandingOverlay>> => {
    const credentialDisplay = getCredentialForDisplay(credential)

    const params: OCABundleResolveAllParams = {
      identifiers: {
        schemaId: '',
        credentialDefinitionId: credentialDisplay.id,
      },
      meta: {
        alias: credentialDisplay.display.issuer.name,
        credConnectionId: undefined,
        credName: credentialDisplay.display.name,
      },
      attributes: buildFieldsFromW3cCredsCredential(credentialDisplay, undefined, language),
      language,
    }

    const bundle = await resolveOcaBundle(params)
    const _bundle = bundle as CredentialOverlay<BrandingOverlay>

    const brandingOverlay: BrandingOverlay = new BrandingOverlay('none', {
      capture_base: 'none',
      type: BrandingOverlayType.Branding10,
      primary_background_color: credentialDisplay.display.backgroundColor,
      background_image: credentialDisplay.display.backgroundImage?.uri,
      logo: credentialDisplay.display.logo?.uri,
    })
    const ocaBundle: CredentialOverlay<BrandingOverlay> = {
      ..._bundle,
      presentationFields: bundle.presentationFields,
      brandingOverlay: brandingOverlay,
    }

    return ocaBundle
  }
