import { defineApp } from 'convex/server'
import { v } from 'convex/values'
import auth from '@convex-dev/auth/convex.config.js'
import authGoogle from '@convex-dev/auth/components/google/convex.config.js'

const app = defineApp({ env: {
  AUTH_GOOGLE_ID: v.string(), AUTH_GOOGLE_SECRET: v.string(),
} })
app.use(auth)
// Google's Authorized redirect URI must be this prefix plus /callback.
app.use(authGoogle, {
  httpPrefix: '/api/auth/callback/google',
  env: { CLIENT_ID: app.env.AUTH_GOOGLE_ID, CLIENT_SECRET: app.env.AUTH_GOOGLE_SECRET },
})
export default app
