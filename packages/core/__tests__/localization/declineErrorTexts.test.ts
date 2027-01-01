import en from '../../src/localization/en/en.json'
import fr from '../../src/localization/fr/fr.json'
import ptBr from '../../src/localization/pt-br/pt-br.json'

const languages = [
  { language: 'en', errors: en.Error, offer: 'credential offer', proof: 'proof request' },
  { language: 'fr', errors: fr.Error, offer: "offre d'attestation", proof: 'demande de preuve' },
  { language: 'pt-BR', errors: ptBr.Error, offer: 'oferta de credencial', proof: 'requisição de prova' },
]

describe('the texts of a failed decline', () => {
  test.each(languages)('$language: 1025 is about the credential offer', ({ errors, offer, proof }) => {
    for (const text of [errors.Title1025, errors.Message1025]) {
      expect(text.toLowerCase()).toContain(offer)
      expect(text.toLowerCase()).not.toContain(proof)
    }
  })

  test.each(languages)('$language: 1028 is about the proof request', ({ errors, offer, proof }) => {
    for (const text of [errors.Title1028, errors.Message1028]) {
      expect(text.toLowerCase()).toContain(proof)
      expect(text.toLowerCase()).not.toContain(offer)
    }
  })
})
