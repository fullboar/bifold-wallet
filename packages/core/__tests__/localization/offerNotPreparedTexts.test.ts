import en from '../../src/localization/en/en.json'
import fr from '../../src/localization/fr/fr.json'
import ptBr from '../../src/localization/pt-br/pt-br.json'

describe('the texts of an offer that could not be prepared', () => {
  test('en: 1051 says what happened and what can be done', () => {
    expect(en.Error.Title1051).toBe('Unable to show credential offer.')
    expect(en.Error.Message1051).toBe(
      'There was a problem while preparing the credential offer. You can decline it, or leave and open it again later.'
    )
  })

  test.each([
    { language: 'fr', errors: fr.Error, offer: "offre d'attestation", decline: 'refuser' },
    { language: 'pt-BR', errors: ptBr.Error, offer: 'oferta de credencial', decline: 'recusá-la' },
  ])('$language: 1051 is translated, about the credential offer', ({ errors, offer, decline }) => {
    expect(errors.Title1051.toLowerCase()).toContain(offer)
    expect(errors.Message1051.toLowerCase()).toContain(offer)
    expect(errors.Message1051.toLowerCase()).toContain(decline)
  })
})
