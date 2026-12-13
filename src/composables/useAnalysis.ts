import { ref } from "vue"
import { database } from "../utils/database"
import { createLogger } from "../utils/logger"
import type { UserMetadata } from "../types/database"

const logger = createLogger("useAnalysis")

export interface AnalysisResult {
  followersNotFollowedBack: string[]
  followingNotFollowingBack: string[]
  userMap: Record<string, UserMetadata>
}

/** Ids in `from` that `other` lacks, in `from`'s order. */
function missingFrom(from: Set<string>, other: Set<string>): string[] {
  return [...from].filter(id => !other.has(id))
}

/**
 * Mutual-follow analysis for one profile at one point in time. The state is
 * exposed as refs, so `AnalysisContent.vue` re-renders by itself when the
 * work finishes instead of being opened again with the data.
 */
export function useAnalysis() {
  const result = ref<AnalysisResult | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function compute(userId: string, upToTimestamp: number): Promise<AnalysisResult> {
    const [followers, following] = await Promise.all([
      database.getFullList(userId, upToTimestamp, true),
      database.getFullList(userId, upToTimestamp, false),
    ])
    const followersNotFollowedBack = missingFrom(followers, following)
    const followingNotFollowingBack = missingFrom(following, followers)

    const wanted = [...new Set(followersNotFollowedBack.concat(followingNotFollowingBack))]
    const profiles = await database.userMetadata.where("id").anyOf(wanted).toArray()
    const userMap: Record<string, UserMetadata> = Object.fromEntries(profiles.map(profile => [profile.id, profile]))

    return { followersNotFollowedBack, followingNotFollowingBack, userMap }
  }

  async function analyze(userId: string, upToTimestamp: number): Promise<void> {
    result.value = null
    error.value = null
    loading.value = true
    try {
      result.value = await compute(userId, upToTimestamp)
    } catch (failure) {
      logger.error("Failed to analyze snapshot", failure)
      error.value = failure instanceof Error ? failure.message : String(failure)
    } finally {
      loading.value = false
    }
  }

  return { result, loading, error, analyze }
}
