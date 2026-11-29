/**
 * index.ts — bootstrap do servidor Express.
 *
 * O app (middlewares + rotas + error handler) vive em `src/app.ts`; aqui só fazemos o
 * `listen`. `/api/health` está definido no app (público, sem auth).
 */

import { app } from './app'

const PORT = Number(process.env.PORT ?? 4000)

app.listen(PORT, () => {
  console.log(`[sompo-field-risk-api] listening on :${PORT}`)
})
