import type { SendEmailBinding } from '../../src/lib/email'

export type SentEmail = Parameters<SendEmailBinding['send']>[0]

/** Binding `EMAIL` falso: guarda as mensagens; `failNext()` simula erro do provedor. */
export function fakeEmail() {
  const sent: SentEmail[] = []
  let fail: Error | null = null
  const binding: SendEmailBinding = {
    async send(message) {
      if (fail) {
        const e = fail
        fail = null
        throw e
      }
      sent.push(message)
      return { messageId: `msg-${sent.length}` }
    },
  }
  return {
    binding,
    sent,
    failNext(message = 'falha simulada do provedor de e-mail') {
      fail = new Error(message)
    },
  }
}

export type FakeEmail = ReturnType<typeof fakeEmail>
