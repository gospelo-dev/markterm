import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { browserCommand, configPath, loadBrowser, saveBrowser } from "../browser.js"

const root = mkdtempSync(join(tmpdir(), "markterm-browser-"))
const before = process.env.XDG_CONFIG_HOME

beforeEach(() => {
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(root, "config-"))
})

afterAll(() => {
  if (before === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = before
  rmSync(root, { recursive: true, force: true })
})

function writeConfig(text: string) {
  mkdirSync(dirname(configPath()), { recursive: true })
  writeFileSync(configPath(), text)
}

describe("browser setting", () => {
  test("is chrome until another one is saved", () => {
    expect(loadBrowser()).toBe("chrome")
    saveBrowser("dia")
    expect(loadBrowser()).toBe("dia")
  })

  test("saving keeps other settings", () => {
    writeConfig('{"other": 1}')
    saveBrowser("dia")
    expect(JSON.parse(readFileSync(configPath(), "utf-8"))).toEqual({ other: 1, browser: "dia" })
  })

  test("a broken file falls back to chrome and is not overwritten", () => {
    writeConfig("{broken")
    expect(loadBrowser()).toBe("chrome")
    expect(() => saveBrowser("dia")).toThrow()
    expect(readFileSync(configPath(), "utf-8")).toBe("{broken")
  })
})

describe("browserCommand", () => {
  test("macOS uses open -a, with chrome's application name", () => {
    expect(browserCommand("dia", "/tmp/a b.html", "darwin")).toEqual({ cmd: "open", args: ["-a", "dia", "/tmp/a b.html"] })
    expect(browserCommand("chrome", "/tmp/a.html", "darwin").args).toEqual(["-a", "Google Chrome", "/tmp/a.html"])
  })

  test("Linux runs the browser's command", () => {
    expect(browserCommand("chrome", "/tmp/a.html", "linux")).toEqual({ cmd: "google-chrome", args: ["/tmp/a.html"] })
    expect(browserCommand("firefox", "/tmp/a.html", "linux").cmd).toBe("firefox")
  })

  test("Windows keeps the name and path out of the command line", () => {
    const { args, env } = browserCommand("chrome", "C:\\a&b.html", "win32")
    expect(args.join(" ")).not.toContain("a&b")
    expect(env).toEqual({ MARKTERM_OPEN_APP: "chrome", MARKTERM_OPEN_FILE: "C:\\a&b.html" })
  })
})
