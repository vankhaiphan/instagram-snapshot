import type { z } from "zod"
import type { backupFileSchema } from "../utils/schemas"

import type { settingRowSchema } from "../utils/schemas"

export type BackupFile = z.infer<typeof backupFileSchema>
export type SettingRow = z.infer<typeof settingRowSchema>
