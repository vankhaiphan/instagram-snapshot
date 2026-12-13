// The only module allowed to use console.* (see eslint.config.js); everything
// else logs through createLogger(scope).

type Severity = "debug" | "info" | "warn" | "error"

interface Channel {
  write: (...parts: unknown[]) => void
  css: string
}

// `write` resolves the console method at call time, so spies installed after import still see the output.
const channels: Record<Severity, Channel> = {
  debug: { write: (...parts) => console.debug(...parts), css: "color: #8b5cf6" },
  info: { write: (...parts) => console.log(...parts), css: "color: #3b82f6; font-weight: bold" },
  warn: { write: (...parts) => console.warn(...parts), css: "color: #f59e0b; font-weight: bold" },
  error: { write: (...parts) => console.error(...parts), css: "color: #ef4444; font-weight: bold" },
}

/** Console logger that tags each line with the app name, a scope, the severity and the time. */
export class Logger {
  private readonly tag: string
  private readonly verbose: boolean

  constructor(scope: string) {
    this.tag = `[InstagramSnapshot:${scope}]`
    // Debug lines only show up in `vite dev` builds.
    this.verbose = import.meta.env.MODE === "development"
  }

  debug(message: string, ...args: unknown[]): void {
    if (this.verbose) this.emit("debug", message, args)
  }

  info(message: string, ...args: unknown[]): void {
    this.emit("info", message, args)
  }

  warn(message: string, ...args: unknown[]): void {
    this.emit("warn", message, args)
  }

  error(message: string, ...args: unknown[]): void {
    this.emit("error", message, args)
  }

  private emit(severity: Severity, message: string, extra: unknown[]): void {
    const { write, css } = channels[severity]
    const clock = new Date().toLocaleTimeString()
    const line = [this.tag, severity.toUpperCase(), `[${clock}]`, message].join(" ")
    write(`%c${line}`, css, ...extra)
  }
}

export const createLogger = (scope: string): Logger => new Logger(scope)
