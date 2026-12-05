import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

// The users and authAccounts validators are adapted from Convex Auth v1 (Apache-2.0).
export default defineSchema({
  // Keep legacy profile fields valid on existing users. Account settings only reads googleEmail.
  users: defineTable({
    githubLogin: v.optional(v.string()),
    googleEmail: v.optional(v.string()),
    authProvider: v.optional(v.union(v.literal('github'), v.literal('google'))),
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
  }).index('email', ['email']).index('phone', ['phone']),
  // Google sign-in still looks up v1 provider IDs to reuse existing user IDs and snapshots.
  authAccounts: defineTable({
    userId: v.id('users'),
    provider: v.string(),
    providerAccountId: v.string(),
    secret: v.optional(v.string()),
    emailVerified: v.optional(v.string()),
    phoneVerified: v.optional(v.string()),
  }).index('userIdAndProvider', ['userId', 'provider'])
    .index('providerAndAccountId', ['provider', 'providerAccountId']),
  oauthLimits: defineTable({ key: v.string(), windowStart: v.number(), count: v.number() })
    .index('by_key', ['key']).index('by_window', ['windowStart']),
  oauthRequests: defineTable({ stateHash: v.string(), purpose: v.union(v.literal('signIn'), v.literal('revokeOthers')),
    expiresAt: v.number(), userId: v.optional(v.id('users')), sessionId: v.optional(v.string()),
    // Rows created before Google sign-in have no provider and belong to the retired GitHub sign-in.
    provider: v.optional(v.union(v.literal('github'), v.literal('google'))) })
    .index('by_state', ['stateHash']).index('by_expiry', ['expiresAt'])
    .index('by_purpose_expiry', ['purpose', 'expiresAt'])
    .index('by_user_purpose_expiry', ['userId', 'purpose', 'expiresAt']),
  sessionActionGrants: defineTable({ secretHash: v.string(), sessionId: v.string(), userId: v.id('users'),
    purpose: v.literal('revokeOtherSessions'), expiresAt: v.number() }).index('by_secret', ['secretHash']).index('by_expiry', ['expiresAt']),
  syncWriteLimits: defineTable({ userId: v.id('users'), windowStart: v.number(), writes: v.number(),
    dayStart: v.number(), dailyBytes: v.number() }).index('by_user', ['userId']).index('by_day', ['dayStart']),
  syncSnapshots: defineTable({
    userId: v.id('users'),
    revision: v.number(),
    payload: v.string(),
    updatedAt: v.number(),
  }).index('by_user', ['userId']),
})
