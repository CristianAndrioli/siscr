import { applyD1Migrations, env } from 'cloudflare:test'

// Storage é isolado por arquivo de teste: aplica o schema completo antes de cada suíte.
await applyD1Migrations(env.DB_SHARED, env.TEST_MIGRATIONS)
