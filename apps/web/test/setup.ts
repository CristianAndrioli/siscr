import * as matchers from '@testing-library/jest-dom/matchers'
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers'
import { cleanup } from '@testing-library/react'
import { afterEach, expect } from 'vitest'

// Registro explícito no `expect` desta cópia do Vitest: o atalho '@testing-library/jest-dom/vitest'
// resolveria o Vitest içado no workspace (outra versão) e os matchers não apareceriam aqui.
expect.extend(matchers)

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Assertion<T = any> extends TestingLibraryMatchers<typeof expect.stringContaining, T> {}
}

afterEach(() => cleanup())
