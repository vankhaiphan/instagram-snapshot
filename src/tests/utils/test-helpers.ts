import { IDBFactory } from "fake-indexeddb"
import type { UserMetadataInput } from "../../types/database"

/** Call in `beforeEach` to give each test a fresh, isolated IndexedDB. */
export function resetFakeIndexedDb(): void {
  globalThis.indexedDB = new IDBFactory()
}

export function makeUser(id: string, overrides: Partial<UserMetadataInput> = {}): UserMetadataInput {
  return {
    id,
    username: `user_${id}`,
    fullName: `User ${id}`,
    avatarURL: `https://example.com/${id}.jpg`,
    ...overrides,
  }
}

export function makeUsers(ids: string[]): UserMetadataInput[] {
  return ids.map(id => makeUser(id))
}
