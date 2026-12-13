import type { z } from "zod"
import type {
  followListResponseSchema,
  rawFollowUserSchema,
  userNodeSchema,
} from "../utils/schemas"

/**
 * Session values read from the logged-in Instagram tab for one snapshot.
 * Held in memory only and never persisted.
 */
export interface InstagramCredentials {
  /** Numeric web app id embedded in the page. */
  appId: string
  /** Value of the `csrftoken` cookie. */
  csrfToken: string
  /** Can be "", since some sessions don't carry this claim. */
  wwwClaim: string
}

/** A profile's own follower/following numbers; null where no exact figure could be read. */
export interface UserCounts {
  followers: number | null
  following: number | null
}

/** One person on a list after validation and normalization: the shape `instagram.ts` returns. */
export type UserNode = z.infer<typeof userNodeSchema>

/** A follow-list entry as Instagram sends it, before normalization. */
export type RawFollowUser = z.infer<typeof rawFollowUserSchema>

/** One page of the follow-list endpoint. */
export type FollowListResponse = z.infer<typeof followListResponseSchema>
