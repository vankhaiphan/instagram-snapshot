import { browser } from "../utils/polyfill"
import { createLogger } from "../utils/logger"
import { ExtensionRules } from "../constants/rules"
import { handleAutoBackupAlarm, syncAutoBackupAlarm } from "../utils/autoBackup"
import { routeMessage } from "./messageRouter"
import { handleAlarmTick, initializeAlarm } from "./cronScheduler"

// Service worker entry point: wires browser events to their handlers.

const log = createLogger("Background")

/** Each alarm is offered to every handler; a handler ignores names that aren't its own. */
const alarmHandlers: ReadonlyArray<[label: string, handle: (alarmName: string) => Promise<void>]> = [
  ["Due-cron", handleAlarmTick],
  ["Auto-backup", handleAutoBackupAlarm],
]

/** (Re)creates both alarms; needed on install and on every browser start. */
function setUpAlarms(): void {
  initializeAlarm()
  syncAutoBackupAlarm().catch(failure => log.error("Could not sync the auto-backup alarm", failure))
}

/** Replaces this extension's declarativeNetRequest rules with the current set. */
function installNetworkRules(): Promise<void> {
  const staleIds = ExtensionRules.map(({ id }) => id)
  return browser.declarativeNetRequest.updateDynamicRules({ removeRuleIds: staleIds, addRules: ExtensionRules })
}

browser.runtime.onInstalled.addListener(({ reason }) => {
  log.info(`InstagramSnapshot installed (reason: ${reason})`)
  setUpAlarms()
  installNetworkRules().catch(failure => log.error("Could not register the declarativeNetRequest rules", failure))
})

browser.runtime.onStartup.addListener(() => setUpAlarms())

browser.runtime.onMessage.addListener(routeMessage)

browser.alarms.onAlarm.addListener(({ name }) => {
  for (const [label, handle] of alarmHandlers) {
    handle(name).catch(failure => log.error(`${label} alarm handler failed`, failure))
  }
})
