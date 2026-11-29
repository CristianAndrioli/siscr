import * as xmldsig from 'xmldsigjs'

// No Worker o xmldsigjs usa `self.crypto`; no Node não há `self`, então registramos o WebCrypto global.
xmldsig.Application.setEngine('NodeJS', globalThis.crypto as unknown as Crypto)
