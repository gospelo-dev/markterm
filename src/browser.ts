import { spawn } from "child_process"
import { mkdirSync, readFileSync, writeFileSync } from "fs"
import { homedir } from "os"
import { dirname, join } from "path"

/** The browser that saved HTML files open in, unless --set-browser chose another. */
export const DEFAULT_BROWSER = "chrome"

/** Where settings are kept: $XDG_CONFIG_HOME/markterm/config.json, or under ~/.config. */
export function configPath(): string {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "markterm", "config.json")
}

/** The settings file's content; empty when there is none. Throws when it is not a JSON object. */
function readConfig(): Record<string, unknown> {
  let text: string
  try {
    text = readFileSync(configPath(), "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {}
    throw err
  }
  const config: unknown = JSON.parse(text)
  if (typeof config !== "object" || config === null || Array.isArray(config)) throw new Error("not a JSON object")
  return config as Record<string, unknown>
}

/** The saved browser name, or the default when none is set or the file cannot be read. */
export function loadBrowser(): string {
  try {
    const { browser } = readConfig()
    if (typeof browser === "string" && browser.trim()) return browser.trim()
  } catch {}
  return DEFAULT_BROWSER
}

/** Save the browser name, keeping other settings. Throws when the file cannot be read or written. */
export function saveBrowser(name: string): void {
  const config = { ...readConfig(), browser: name }
  mkdirSync(dirname(configPath()), { recursive: true })
  writeFileSync(configPath(), JSON.stringify(config, null, 2) + "\n")
}

type BrowserCommand = { cmd: string; args: string[]; env?: Record<string, string> }

/** The command that opens a file in the named browser. */
export function browserCommand(name: string, path: string, platform: NodeJS.Platform = process.platform): BrowserCommand {
  const isChrome = name.toLowerCase() === "chrome"
  if (platform === "darwin") {
    // The application is called "Google Chrome"; open -a does not know "chrome"
    return { cmd: "open", args: ["-a", isChrome ? "Google Chrome" : name, path] }
  }
  if (platform === "win32") {
    // Passed through the environment, so that no character in them is read as shell syntax
    return {
      cmd: "powershell",
      args: [
        "-NoProfile",
        "-Command",
        "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:MARKTERM_OPEN_APP -ArgumentList ([char]34 + $env:MARKTERM_OPEN_FILE + [char]34)",
      ],
      env: { MARKTERM_OPEN_APP: name, MARKTERM_OPEN_FILE: path },
    }
  }
  return { cmd: isChrome ? "google-chrome" : name, args: [path] }
}

/** Open a file in the named browser. Resolves to whether that worked. */
export function openInBrowser(name: string, path: string): Promise<boolean> {
  const { cmd, args, env } = browserCommand(name, path)
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", env: { ...process.env, ...env } })
    child.on("error", () => resolve(false))
    if (process.platform === "darwin" || process.platform === "win32") {
      // A launcher, which exits at once and fails when there is no such application
      child.on("exit", (code) => resolve(code === 0))
    } else {
      // The browser itself, which may run for as long as its window is open
      child.on("spawn", () => resolve(true))
    }
    child.unref()
  })
}
