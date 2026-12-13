import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { dispose } from "../render/screenshot.js"
import { AUTOSCROLL_INTERVAL_MS, terminalScale, Viewer, viewportFor, type ViewerSize } from "../viewer/viewer.js"

const dir = mkdtempSync(join(tmpdir(), "markterm-viewer-"))
const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} with some words.`).join("\n\n")
const A = join(dir, "a.md")
const B = join(dir, "b.md")
writeFileSync(A, `# A\n\n[next](b.md) [web](https://example.com/x) [jump](#part-two)\n\n${filler}\n\n## Part two\n\nend\n`)
writeFileSync(B, "# B\n\n[back to part two](a.md#part-two)\n")

const size: ViewerSize = { cols: 80, rows: 24, cell: { width: 10, height: 20 } }

let viewer: Viewer
let output: string[]
let opened: string[]
/** Files handed to the browser after saving, and whether opening them succeeds. */
const browsed: string[] = []
let browserWorks = true

async function open(path: string) {
  await viewer.open({ source: readFileSync(path, "utf-8"), path, basePath: dir })
}

/** The terminal cell over the centre of the first element matching a selector. */
async function cellOf(selector: string): Promise<{ x: number; y: number }> {
  const page = (viewer as unknown as { page: import("playwright").Page }).page
  const c = await page.evaluate((sel) => {
    const r = document.querySelector(sel)!.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, selector)
  return { x: Math.floor(c.x / size.cell.width) + 1, y: Math.floor(c.y / size.cell.height) + 1 }
}

async function click(selector: string) {
  // Measure the link where it is on screen, after pending frames
  await viewer.idle()
  const { x, y } = await cellOf(selector)
  return viewer.handle({ type: "click", x, y })
}

beforeAll(async () => {
  output = []
  opened = []
  viewer = await Viewer.create({
    output: { write: (s: string) => output.push(s) },
    size,
    scale: 1,
    render: { highlight: false },
    openExternal: (url) => opened.push(url),
    browser: {
      name: "dia",
      open: async (path) => {
        browsed.push(path)
        return browserWorks
      },
    },
  })
})

afterAll(async () => {
  await viewer.close()
  await dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe("Viewer", () => {
  test("viewportFor fills the cells above the status line", () => {
    expect(viewportFor(size, 1)).toEqual({ width: 800, height: 460 })
    expect(viewportFor(size, 2)).toEqual({ width: 400, height: 230 })
  })

  test("opening draws a frame placed in cells, and a status line", async () => {
    output.length = 0
    await open(A)
    const frame = output.join("")
    expect(frame).toContain("\x1b_Ga=T,f=100,i=")
    expect(frame).toContain("c=80,r=23,C=1")
    expect(frame).toContain("\x1b[24;1H")
    expect(frame).toContain(" a.md ")
    expect(frame).toContain("Top")
  }, 30_000)

  test("each frame replaces the previous image by id", async () => {
    output.length = 0
    await viewer.handle({ type: "key", key: "j" })
    await viewer.handle({ type: "key", key: "j" })
    await viewer.idle()
    const frames = output.join("")
    const ids = [...frames.matchAll(/a=T,f=100,i=(\d)/g)].map((m) => m[1])
    expect(ids.length).toBe(2)
    expect(ids[0]).not.toBe(ids[1])
    expect(frames).toContain(`\x1b_Ga=d,d=I,i=${ids[0]},q=2\x1b\\`)
  }, 30_000)

  test("keys scroll by lines and pages, and to the top and bottom", async () => {
    await viewer.handle({ type: "key", key: "g" })
    expect(viewer.scrollTop).toBe(0)
    await viewer.handle({ type: "key", key: "j" })
    expect(viewer.scrollTop).toBe(40)
    await viewer.handle({ type: "key", key: " " })
    expect(viewer.scrollTop).toBe(40 + 23 * 20 - 40)
    await viewer.handle({ type: "wheel", direction: "up", x: 1, y: 1 })
    expect(viewer.scrollTop).toBe(460 - 60)
    output.length = 0
    await viewer.handle({ type: "key", key: "G" })
    await viewer.idle()
    expect(viewer.scrollTop).toBeGreaterThan(460)
    expect(output.join("")).toContain("Bot")
    await viewer.handle({ type: "key", key: "G" })
    const bottom = viewer.scrollTop
    await viewer.handle({ type: "key", key: "j" })
    expect(viewer.scrollTop).toBe(bottom)
  }, 30_000)

  test("f searches, counts matches, and highlights them", async () => {
    await open(A)
    await viewer.handle({ type: "key", key: "g" })
    const start = viewer.scrollTop
    output.length = 0

    await viewer.handle({ type: "key", key: "f" })
    expect(viewer.scrollTop).toBe(start)
    for (const key of "paragraph") await viewer.handle({ type: "key", key })
    await viewer.idle()

    const page = (viewer as unknown as { page: import("playwright").Page }).page
    expect(await page.locator(".markterm-search-match").count()).toBe(40)
    expect(output.join("")).toContain("Search: /paragraph")
    expect(output.join("")).toContain("40件")

    await viewer.handle({ type: "key", key: "enter" })
    await viewer.idle()
    expect(await page.locator(".markterm-search-match").count()).toBe(40)
    expect(output.join("")).toContain("40件")
    await open(A)
  }, 30_000)

  test("search supports backspace and escape restores the previous result", async () => {
    await open(A)
    await viewer.handle({ type: "key", key: "f" })
    for (const key of "words") await viewer.handle({ type: "key", key })
    await viewer.handle({ type: "key", key: "enter" })
    await viewer.idle()

    const page = (viewer as unknown as { page: import("playwright").Page }).page
    expect(await page.locator(".markterm-search-match").count()).toBe(40)
    await viewer.handle({ type: "key", key: "f" })
    await viewer.handle({ type: "key", key: "backspace" })
    await viewer.handle({ type: "key", key: "escape" })
    await viewer.idle()
    expect(await page.locator(".markterm-search-match").count()).toBe(40)
    await open(A)
  }, 30_000)

  test("a burst of wheel events collapses into a few frames and stops at the latest position", async () => {
    await viewer.handle({ type: "key", key: "g" })
    await viewer.idle()
    output.length = 0
    // Like trackpad momentum: many events arriving faster than frames can be drawn
    for (let i = 0; i < 10; i++) await viewer.handle({ type: "wheel", direction: "down", x: 1, y: 1 })
    const target = viewer.scrollTop
    expect(target).toBe(10 * 3 * 20)
    await viewer.idle()
    const frames = [...output.join("").matchAll(/a=T,f=100/g)].length
    expect(frames).toBeGreaterThanOrEqual(1)
    expect(frames).toBeLessThan(5)
    // Nothing keeps scrolling after the burst
    expect(viewer.scrollTop).toBe(target)
    output.length = 0
    await new Promise((r) => setTimeout(r, 200))
    expect(output.join("")).toBe("")
  }, 30_000)

  test("clicking an in-page link scrolls to the heading", async () => {
    await viewer.handle({ type: "key", key: "g" })
    await click('a[href="#part-two"]')
    expect(viewer.currentPath).toBe(A)
    expect(viewer.scrollTop).toBeGreaterThan(460)
  }, 30_000)

  test("clicking a web link opens it externally and stays on the page", async () => {
    await viewer.handle({ type: "key", key: "g" })
    output.length = 0
    await click('a[href="https://example.com/x"]')
    expect(opened).toEqual(["https://example.com/x"])
    expect(viewer.currentPath).toBe(A)
    expect(output.join("")).toContain("Opened https://example.com/x")
  }, 30_000)

  test("hovering a link switches to the hand pointer and shows its target", async () => {
    await viewer.handle({ type: "key", key: "g" })
    await viewer.idle()
    const { x, y } = await cellOf('a[href="https://example.com/x"]')
    output.length = 0
    await viewer.handle({ type: "move", x, y })
    await viewer.idle()
    expect(viewer.hoveredLink).toBe("https://example.com/x")
    const out = output.join("")
    expect(out).toContain("\x1b]22;pointer\x1b\\")
    expect(out).toContain("https://example.com/x")
    // Only the status line is redrawn, not the image
    expect(out).not.toContain("a=T,f=100")

    // Moving within the same cell does not test again
    output.length = 0
    await viewer.handle({ type: "move", x, y })
    await viewer.idle()
    expect(output.join("")).toBe("")

    // Off the link: back to the default pointer
    output.length = 0
    await viewer.handle({ type: "move", x: 70, y: 20 })
    await viewer.idle()
    expect(viewer.hoveredLink).toBeNull()
    expect(output.join("")).toContain("\x1b]22;default\x1b\\")
  }, 30_000)

  test("a burst of motion events is tested at the latest position only", async () => {
    await viewer.handle({ type: "move", x: 70, y: 20 })
    await viewer.idle()
    const { x, y } = await cellOf('a[href$="b.md"]')
    for (let i = 1; i <= 40; i++) await viewer.handle({ type: "move", x: 40 + (i % 20), y: 15 })
    await viewer.handle({ type: "move", x, y })
    await viewer.idle()
    expect(viewer.hoveredLink).toBe(`file://${B}`)
    await viewer.handle({ type: "move", x: 70, y: 20 })
    await viewer.idle()
  }, 30_000)

  test("scrolling re-tests the link under a still pointer", async () => {
    await viewer.handle({ type: "key", key: "g" })
    await viewer.idle()
    const { x, y } = await cellOf('a[href$="b.md"]')
    await viewer.handle({ type: "move", x, y })
    await viewer.idle()
    expect(viewer.hoveredLink).toBe(`file://${B}`)
    await viewer.handle({ type: "key", key: "j" })
    await viewer.handle({ type: "key", key: "j" })
    await viewer.idle()
    expect(viewer.hoveredLink).toBeNull()
    await viewer.handle({ type: "move", x: 70, y: 20 })
    await viewer.idle()
  }, 30_000)

  test("a click on the status line or on plain text does nothing", async () => {
    await viewer.handle({ type: "click", x: 1, y: 24 })
    await viewer.handle({ type: "click", x: 70, y: 20 })
    expect(viewer.currentPath).toBe(A)
    expect(opened.length).toBe(1)
  }, 30_000)

  test("clicking a .md link renders it in place, and back returns to the same scroll position", async () => {
    await viewer.handle({ type: "key", key: "g" })
    await click('a[href$="b.md"]')
    expect(viewer.currentPath).toBe(B)
    expect(viewer.scrollTop).toBe(0)
    await viewer.handle({ type: "key", key: "h" })
    expect(viewer.currentPath).toBe(A)
    expect(viewer.scrollTop).toBe(0)
  }, 30_000)

  test("a .md link with a fragment opens the file at that heading", async () => {
    await viewer.handle({ type: "key", key: "g" })
    await click('a[href$="b.md"]')
    await click('a[href*="a.md#part-two"]')
    expect(viewer.currentPath).toBe(A)
    expect(viewer.scrollTop).toBeGreaterThan(460)
  }, 30_000)

  test("+ and - zoom through the steps, 0 resets, and the status shows the level", async () => {
    const page = () => (viewer as unknown as { page: import("playwright").Page }).page
    await viewer.handle({ type: "key", key: "g" })
    output.length = 0
    await viewer.handle({ type: "key", key: "+" })
    expect(viewer.zoomLevel).toBe(1.1)
    // The same layout width, each CSS pixel rendered at more device pixels:
    // the page is now wider than the terminal and scrolls sideways
    expect(page().viewportSize()).toEqual({ width: 800, height: Math.round(460 / 1.1) })
    expect(await page().evaluate(() => window.devicePixelRatio)).toBeCloseTo(1.1)
    expect(output.join("")).toContain("110%")
    // The frame still fills the same cells
    expect(output.join("")).toContain("c=80,r=23,C=1")

    await viewer.handle({ type: "key", key: "=" })
    expect(viewer.zoomLevel).toBe(1.25)
    await viewer.handle({ type: "key", key: "-" })
    await viewer.handle({ type: "key", key: "-" })
    await viewer.handle({ type: "key", key: "-" })
    expect(viewer.zoomLevel).toBe(0.9)
    await viewer.handle({ type: "key", key: "0" })
    expect(viewer.zoomLevel).toBe(1)
    expect(page().viewportSize()).toEqual({ width: 800, height: 460 })
  }, 30_000)

  test("zooming keeps the relative position in the document", async () => {
    await viewer.handle({ type: "key", key: "G" })
    await viewer.idle()
    await viewer.handle({ type: "key", key: "+" })
    // Still at the bottom after re-rendering at the new zoom
    expect(output.slice(-1)[0]).toContain("Bot")
    await viewer.handle({ type: "key", key: "0" })
  }, 30_000)

  test("links are hit-tested correctly while zoomed", async () => {
    await viewer.setZoom(1.5)
    await viewer.handle({ type: "key", key: "g" })
    await viewer.idle()
    const page = (viewer as unknown as { page: import("playwright").Page }).page
    // cellOf assumes scale 1; convert with the zoomed scale instead
    const c = await page.evaluate(() => {
      const r = document.querySelector('a[href$="b.md"]')!.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    await viewer.handle({
      type: "click",
      x: Math.floor((c.x * 1.5) / size.cell.width) + 1,
      y: Math.floor((c.y * 1.5) / size.cell.height) + 1,
    })
    expect(viewer.currentPath).toBe(B)
    await viewer.handle({ type: "key", key: "B" })
    await viewer.setZoom(1)
  }, 30_000)

  describe("text selection", () => {
    const S = join(dir, "select.md")
    const pageOf = () => (viewer as unknown as { page: import("playwright").Page }).page
    const selection = () => pageOf().evaluate(() => getSelection()?.toString() ?? "")
    /** The text sent to the clipboard with OSC 52, or null. */
    const copied = () => {
      const m = /\x1b\]52;c;([A-Za-z0-9+/=]*)\x1b\\/.exec(output.join(""))
      return m ? Buffer.from(m[1], "base64").toString("utf-8") : null
    }
    /**
     * A cell on the line of a one-line element: over the start of its text, or
     * in the blank space after its end. The viewer hit-tests the centre of a
     * cell, which can fall anywhere inside a glyph depending on the fonts, so
     * the end is taken past the text, where Chromium puts the caret at the end
     * of the line on every platform.
     */
    async function edgeOf(selector: string, side: "start" | "after") {
      await viewer.idle()
      const r = await pageOf().evaluate(([sel, side]) => {
        const range = document.createRange()
        range.selectNodeContents(document.querySelector(sel)!)
        // One rectangle per text run (a link is its own run)
        const rects = range.getClientRects()
        const rect = side === "start" ? rects[0] : rects[rects.length - 1]
        return { left: rect.left, right: rect.right, top: rect.top, height: rect.height }
      }, [selector, side] as const)
      const y = Math.floor((r.top + r.height / 2) / size.cell.height) + 1
      if (side === "start") return { x: Math.floor((r.left + 1) / size.cell.width) + 1, y }
      // Two cells on, so the centre is at least 1.5 cells past the last glyph
      return { x: Math.floor(r.right / size.cell.width) + 3, y }
    }

    beforeAll(() => {
      writeFileSync(
        S,
        `# Select\n\n日本語の段落です。English words here.\n\n[a link](https://example.com/sel) after the link\n\n${filler}\n`,
      )
    })

    test("dragging selects the text, and releasing copies it with OSC 52", async () => {
      await open(S)
      const from = await edgeOf("p", "start")
      const to = await edgeOf("p", "after")
      output.length = 0
      await viewer.handle({ type: "press", ...from })
      await viewer.handle({ type: "drag", x: from.x + 3, y: from.y })
      await viewer.handle({ type: "drag", ...to })
      await viewer.handle({ type: "release", ...to })
      const text = await selection()
      // Up to the end of the line; the first character depends on where the
      // centre of the first cell falls, which is Chromium's and the fonts' business
      expect(text).toEndWith("段落です。English words here.")
      // What the viewer sends is exactly what Chromium selected
      expect(copied()).toBe(text)
      // Counted in characters, not UTF-16 units or bytes
      expect(output.join("")).toContain(`Copied ${[...text].length} characters`)
      // The selection stays on screen after the release
      expect(output.join("")).toContain("a=T,f=100")
      expect(await selection()).toBe(text)
    }, 30_000)

    test("a drag that starts on a link selects instead of opening it", async () => {
      await open(S)
      const before = opened.length
      const from = await edgeOf("a", "start")
      const to = await edgeOf("p:nth-of-type(2)", "after")
      output.length = 0
      await viewer.handle({ type: "press", ...from })
      await viewer.handle({ type: "drag", ...to })
      await viewer.handle({ type: "release", ...to })
      expect(opened.length).toBe(before)
      expect(viewer.currentPath).toBe(S)
      expect(copied()).toBe(await selection())
      expect(copied()).toEndWith("link after the link")
    }, 30_000)

    test("press and release in the same cell is a click: links open, the selection is cleared", async () => {
      await open(S)
      const p = await edgeOf("p", "start")
      await viewer.handle({ type: "press", ...p })
      await viewer.handle({ type: "drag", x: p.x + 5, y: p.y })
      await viewer.handle({ type: "release", x: p.x + 5, y: p.y })
      expect(await selection()).not.toBe("")

      const link = await cellOf("a")
      output.length = 0
      await viewer.handle({ type: "press", ...link })
      expect(await selection()).toBe("")
      // Clearing the selection draws a frame without it
      expect(output.join("")).toContain("a=T,f=100")
      await viewer.handle({ type: "release", ...link })
      expect(opened.slice(-1)).toEqual(["https://example.com/sel"])
      expect(copied()).toBeNull()
    }, 30_000)

    test("dragging over the status line selects up to the last row", async () => {
      await open(S)
      const from = await edgeOf("p", "start")
      await viewer.handle({ type: "press", ...from })
      await viewer.handle({ type: "drag", x: 40, y: size.rows })
      await viewer.handle({ type: "drag", x: 200, y: 99 })
      await viewer.handle({ type: "release", x: 200, y: 99 })
      const text = await selection()
      expect(text).toContain("Paragraph 0")
      expect(copied()).toBe(text)
    }, 30_000)

    test("drag and release without a press, or a press on the status line, do nothing", async () => {
      await open(S)
      output.length = 0
      await viewer.handle({ type: "drag", x: 10, y: 5 })
      await viewer.handle({ type: "release", x: 10, y: 5 })
      await viewer.handle({ type: "press", x: 10, y: size.rows })
      await viewer.handle({ type: "drag", x: 10, y: 5 })
      await viewer.handle({ type: "release", x: 10, y: 5 })
      await viewer.idle()
      expect(output.join("")).toBe("")
      expect(await selection()).toBe("")
    }, 30_000)

    test("a burst of drag events collapses into a few frames", async () => {
      await open(S)
      const from = await edgeOf("p", "start")
      output.length = 0
      await viewer.handle({ type: "press", ...from })
      for (let i = 0; i < 30; i++) await viewer.handle({ type: "drag", x: 5 + (i % 60), y: 3 + (i % 15) })
      await viewer.handle({ type: "release", x: 60, y: 10 })
      const frames = [...output.join("").matchAll(/a=T,f=100/g)].length
      expect(frames).toBeLessThan(10)
      expect(copied()).toBe(await selection())
    }, 30_000)

    test("zooming and opening another document drop the selection", async () => {
      await open(S)
      const from = await edgeOf("p", "start")
      await viewer.handle({ type: "press", ...from })
      await viewer.handle({ type: "drag", x: 40, y: 10 })
      await viewer.handle({ type: "release", x: 40, y: 10 })
      expect(await selection()).not.toBe("")
      await viewer.handle({ type: "key", key: "+" })
      expect(await selection()).toBe("")
      // A drag in progress does not survive the new page either
      await viewer.handle({ type: "press", x: 10, y: 5 })
      await viewer.handle({ type: "key", key: "0" })
      output.length = 0
      await viewer.handle({ type: "drag", x: 40, y: 10 })
      await viewer.handle({ type: "release", x: 40, y: 10 })
      expect(copied()).toBeNull()
    }, 30_000)

    test("an image document has no text to copy", async () => {
      const P = join(dir, "select.png")
      require("node:fs").copyFileSync(join(import.meta.dir, "fixtures", "red-1x1.png"), P)
      await viewer.open({ source: "", path: P, basePath: dir, kind: "image" })
      output.length = 0
      await viewer.handle({ type: "press", x: 5, y: 3 })
      await viewer.handle({ type: "drag", x: 60, y: 15 })
      await viewer.handle({ type: "release", x: 60, y: 15 })
      expect(copied()).toBeNull()
    }, 30_000)

    describe("autoscroll at the edges", () => {
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
      /** Wait for a condition that the autoscroll timer makes true. */
      async function until(check: () => boolean, what: string) {
        const end = Date.now() + 10_000
        while (!check()) {
          if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
          await wait(20)
        }
      }
      /** The scroll position stays where it is for several steps. */
      async function expectStill() {
        await viewer.idle()
        const top = viewer.scrollTop
        await wait(AUTOSCROLL_INTERVAL_MS * 5)
        await viewer.idle()
        expect(viewer.scrollTop).toBe(top)
      }
      const bottom = async () => {
        await viewer.handle({ type: "key", key: "G" })
        await viewer.idle()
        const max = viewer.scrollTop
        await viewer.handle({ type: "key", key: "g" })
        await viewer.idle()
        return max
      }

      test("a drag held on the status line scrolls down, and the selection follows past the first screen", async () => {
        await open(S)
        // The first paragraph below the first screen
        const below = await pageOf().evaluate(
          () => Array.from(document.querySelectorAll("p")).find((p) => p.getBoundingClientRect().top > innerHeight)!.textContent!,
        )
        const from = await edgeOf("p", "start")
        await viewer.handle({ type: "press", ...from })
        await viewer.handle({ type: "drag", x: 40, y: size.rows })
        await until(() => viewer.scrollTop > 200, "scrolling down")
        // The end of the selection moves with the last row, onto text that was off screen
        await viewer.idle()
        expect(await selection()).toContain(below)
        // Back inside the page: the scrolling stops, and the selection ends at that row
        await viewer.handle({ type: "drag", x: 40, y: 10 })
        await expectStill()
        output.length = 0
        await viewer.handle({ type: "release", x: 40, y: 10 })
        expect(copied()).toBe(await selection())
      }, 30_000)

      test("a drag held on the first row scrolls back up", async () => {
        await open(S)
        const max = await bottom()
        await viewer.handle({ type: "key", key: "G" })
        await viewer.idle()
        await viewer.handle({ type: "press", x: 40, y: 10 })
        await viewer.handle({ type: "drag", x: 40, y: 1 })
        await until(() => viewer.scrollTop < max - 200, "scrolling up")
        output.length = 0
        await viewer.handle({ type: "release", x: 40, y: 1 })
        expect(copied()).toBe(await selection())
        expect(copied()!.length).toBeGreaterThan(0)
      }, 30_000)

      test("further below the window scrolls faster, and the scrolling stops at the end", async () => {
        await open(S)
        const max = await bottom()
        await viewer.handle({ type: "press", x: 40, y: 3 })
        await viewer.handle({ type: "drag", x: 40, y: size.rows + 10 })
        // Ten rows below the window: five rows per step (the most), not one
        await until(() => viewer.scrollTop > 0, "scrolling down")
        expect(viewer.scrollTop).toBeGreaterThanOrEqual(5 * size.cell.height)
        await until(() => viewer.scrollTop === max, "the end of the document")
        // Nothing more is drawn once the end is reached
        await viewer.idle()
        output.length = 0
        await wait(AUTOSCROLL_INTERVAL_MS * 5)
        expect(output.join("")).toBe("")
        await viewer.handle({ type: "release", x: 40, y: size.rows + 10 })
        expect(copied()).toContain("Paragraph 39")
      }, 30_000)

      test("releasing stops the scrolling", async () => {
        await open(S)
        await viewer.handle({ type: "press", x: 40, y: 3 })
        await viewer.handle({ type: "drag", x: 40, y: size.rows })
        await until(() => viewer.scrollTop > 0, "scrolling down")
        await viewer.handle({ type: "release", x: 40, y: size.rows })
        await expectStill()
      }, 30_000)

      test("the first row at the top of the document does not scroll", async () => {
        await open(S)
        await viewer.handle({ type: "press", x: 40, y: 10 })
        await viewer.handle({ type: "drag", x: 40, y: 1 })
        await expectStill()
        expect(viewer.scrollTop).toBe(0)
        await viewer.handle({ type: "release", x: 40, y: 1 })
      }, 30_000)

      test("zooming stops the scrolling", async () => {
        await open(S)
        await viewer.handle({ type: "press", x: 40, y: 3 })
        await viewer.handle({ type: "drag", x: 40, y: size.rows })
        await until(() => viewer.scrollTop > 0, "scrolling down")
        await viewer.handle({ type: "key", key: "+" })
        await expectStill()
        await viewer.handle({ type: "key", key: "0" })
      }, 30_000)
    })
  })

  describe("animated GIFs", () => {
    const GIF_1PX = "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="
    const G = join(dir, "gif.md")
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const overlays = (text: string) => [...text.matchAll(/\x1b\[(\d+);(\d+)H\x1b_Ga=T,f=100,i=(\d+),q=2,c=(\d+),r=(\d+),C=1,z=1/g)]

    const S = join(dir, "static-gif.md")
    const W = join(dir, "webp.md")
    const img = (src: string) => `<img src="${src}" width="200" height="100" style="display:block">`

    beforeAll(() => {
      const fs = require("node:fs")
      // Red/blue animations, slower than the capture interval so every change
      // is caught: the GIF switches every 0.6 s, the WebP every 0.3 s
      fs.copyFileSync(join(import.meta.dir, "fixtures", "anim-2frames.gif"), join(dir, "anim.gif"))
      fs.copyFileSync(join(import.meta.dir, "fixtures", "anim-2frames.webp"), join(dir, "anim.webp"))
      writeFileSync(G, `# GIF\n\n${img("anim.gif")}\n\n${filler}\n`)
      writeFileSync(W, `# WebP\n\n${img("anim.webp")}\n\n${filler}\n`)
      writeFileSync(S, `# Static\n\n${img(`data:image/gif;base64,${GIF_1PX}`)}\n\n${filler}\n`)
    })

    test("a visible GIF is redrawn over its own cells when its frame changes", async () => {
      await open(G)
      output.length = 0
      await wait(900)
      const found = overlays(output.join(""))
      expect(found.length).toBeGreaterThanOrEqual(2)
      const [, row, col, , cols, rows] = found[0].map(Number)
      // Only the GIF's cells (200 x 100 CSS px at 10 x 20 px cells), not the page
      expect(cols).toBeGreaterThanOrEqual(20)
      expect(cols).toBeLessThanOrEqual(21)
      expect(rows).toBeGreaterThanOrEqual(5)
      expect(rows).toBeLessThanOrEqual(6)
      expect(row).toBeGreaterThan(1)
      expect(col).toBeGreaterThanOrEqual(1)
      // No full page frame was drawn meanwhile
      expect(output.join("")).not.toContain("\x1b[H\x1b_Ga=T")
    }, 30_000)

    test("overlays alternate between two ids and remove the previous one", async () => {
      output.length = 0
      await wait(1400)
      const text = output.join("")
      const ids = overlays(text).map((m) => Number(m[3]))
      expect(new Set(ids)).toEqual(new Set([100, 101]))
      expect(text).toContain("\x1b_Ga=d,d=I,i=100,q=2\x1b\\")
      expect(text).toContain("\x1b_Ga=d,d=I,i=101,q=2\x1b\\")
    }, 30_000)

    test("an animated WebP is redrawn the same way", async () => {
      await open(W)
      output.length = 0
      await wait(900)
      const text = output.join("")
      const ids = overlays(text).map((m) => Number(m[3]))
      expect(ids.length).toBeGreaterThanOrEqual(2)
      expect(new Set(ids)).toEqual(new Set([100, 101]))
    }, 30_000)

    test("a static image is sent once, then nothing while its frame does not change", async () => {
      // Not the overlays of the previous test
      output.length = 0
      await open(S)
      // The first capture is always sent; wait for it instead of assuming how
      // long it takes (a slow CI runner can send it after a fixed wait)
      const end = Date.now() + 10_000
      while (overlays(output.join("")).length === 0) {
        if (Date.now() > end) throw new Error("no overlay was sent")
        await wait(20)
      }
      output.length = 0
      await wait(400)
      expect(overlays(output.join("")).length).toBe(0)
      expect(output.join("")).toBe("")
    }, 30_000)

    test("scrolling the GIF off screen removes its overlay and stops the updates", async () => {
      await open(G)
      await wait(250)
      await viewer.handle({ type: "key", key: "G" })
      await viewer.idle()
      const frame = output.join("")
      expect(frame).toMatch(/\x1b_Ga=d,d=I,i=10[01],q=2\x1b\\\x1b\[24;1H/)
      output.length = 0
      await wait(350)
      expect(overlays(output.join("")).length).toBe(0)
    }, 30_000)

    test("a page without GIFs never starts the updates", async () => {
      await open(A)
      output.length = 0
      await wait(350)
      expect(output.join("")).toBe("")
    }, 30_000)
  })

  describe("image files", () => {
    const P = join(dir, "dot.png")
    const M = join(dir, "pics.md")
    const pageOf = () => (viewer as unknown as { page: import("playwright").Page }).page
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

    beforeAll(() => {
      const fs = require("node:fs")
      fs.copyFileSync(join(import.meta.dir, "fixtures", "red-1x1.png"), P)
      fs.copyFileSync(join(import.meta.dir, "fixtures", "anim-2frames.gif"), join(dir, "moving.gif"))
      writeFileSync(M, "[picture](dot.png) [moving](moving.gif)\n")
    })

    test("an image file is shown on a generated page with the theme's background", async () => {
      await viewer.open({ source: "", path: P, basePath: dir, kind: "image" })
      expect(viewer.currentPath).toBe(P)
      const state = await pageOf().evaluate(() => {
        const img = document.querySelector("img") as HTMLImageElement
        return {
          embedded: img.src.startsWith("data:image/png;base64,"),
          width: img.naturalWidth,
          alt: img.alt,
          bg: getComputedStyle(document.documentElement).backgroundColor,
        }
      })
      // render: { highlight: false } uses the default dark theme (#1e1e2e)
      expect(state).toEqual({ embedded: true, width: 1, alt: "dot.png", bg: "rgb(30, 30, 46)" })
    }, 30_000)

    test("a link to an image opens it in the viewer, and back returns", async () => {
      await open(M)
      const before = opened.length
      await click('a[href$="dot.png"]')
      expect(viewer.currentPath).toBe(P)
      // Not handed to the system browser any more
      expect(opened.length).toBe(before)
      await viewer.handle({ type: "key", key: "h" })
      expect(viewer.currentPath).toBe(M)
    }, 30_000)

    test("an animated GIF opened as a file animates like one inside a page", async () => {
      await open(M)
      await click('a[href$="moving.gif"]')
      expect(viewer.currentPath).toBe(join(dir, "moving.gif"))
      output.length = 0
      await wait(900)
      expect(output.join("")).toMatch(/\x1b_Ga=T,f=100,i=10[01],q=2,[^;]*z=1/)
      await viewer.handle({ type: "key", key: "h" })
    }, 30_000)

    test("saving is not offered for an image", async () => {
      await viewer.open({ source: "", path: P, basePath: dir, kind: "image" })
      output.length = 0
      await viewer.handle({ type: "key", key: "s" })
      expect(output.join("")).toContain("Saving is available for Markdown documents")
      expect(require("node:fs").existsSync(join(dir, "dot.html"))).toBe(false)
    }, 30_000)
  })

  describe("PDF files", () => {
    const F = join(dir, "doc.pdf")
    const pageOf = () => (viewer as unknown as { page: import("playwright").Page }).page

    beforeAll(async () => {
      // A three-page PDF made by Chromium itself
      const { getBrowser } = await import("../render/screenshot.js")
      const maker = await (await getBrowser()).newPage()
      await maker.setContent(
        [1, 2, 3].map((n) => `<h1 style="color:#ff0000;page-break-after:always">Page ${n}</h1>`).join(""),
      )
      writeFileSync(F, await maker.pdf({ format: "A6" }))
      await maker.close()
    })

    test("every page is drawn by pdf.js at the page width", async () => {
      await viewer.open({ source: "", path: F, basePath: dir, kind: "pdf" })
      const state = await pageOf().evaluate(() => {
        const canvases = Array.from(document.querySelectorAll("#pdf canvas")) as HTMLCanvasElement[]
        // Is there red text (the heading) on the first page?
        const c = canvases[0]
        const px = c.getContext("2d")!.getImageData(0, 0, c.width, Math.floor(c.height / 3)).data
        let red = false
        for (let i = 0; i < px.length; i += 4) if (px[i] > 200 && px[i + 1] < 80 && px[i + 2] < 80) red = true
        return {
          status: document.body.dataset.pdf,
          pages: canvases.length,
          cssWidth: canvases[0].getBoundingClientRect().width,
          red,
        }
      })
      expect(state.status).toBe("ready")
      expect(state.pages).toBe(3)
      // Fills the content width (800 px viewport minus the page padding)
      expect(state.cssWidth).toBeGreaterThan(700)
      expect(state.red).toBe(true)
      await pageOf().screenshot({ path: join(tmpdir(), "markterm-viewer-pdf.png") })
    }, 60_000)

    test("zooming re-renders the pages at the new resolution", async () => {
      await viewer.open({ source: "", path: F, basePath: dir, kind: "pdf" })
      const before = await pageOf().evaluate(() => (document.querySelector("#pdf canvas") as HTMLCanvasElement).width)
      await viewer.handle({ type: "key", key: "+" })
      const after = await pageOf().evaluate(() => ({
        width: (document.querySelector("#pdf canvas") as HTMLCanvasElement).width,
        status: document.body.dataset.pdf,
      }))
      expect(after.status).toBe("ready")
      // Narrower CSS width at 1.1x device pixels: about the same pixels, not upscaled
      expect(Math.abs(after.width - before)).toBeLessThan(before * 0.1)
      await viewer.handle({ type: "key", key: "0" })
    }, 60_000)

    test("PDFs open from links and are not offered for saving", async () => {
      writeFileSync(join(dir, "with-pdf.md"), "[the pdf](doc.pdf)\n")
      await open(join(dir, "with-pdf.md"))
      await click('a[href$="doc.pdf"]')
      expect(viewer.currentPath).toBe(F)
      output.length = 0
      await viewer.handle({ type: "key", key: "s" })
      expect(output.join("")).toContain("Saving is available for Markdown documents")
      const { documentKind } = await import("../viewer/viewer.js")
      expect(documentKind("x.PDF")).toBe("pdf")
    }, 60_000)
  })

  describe("saving", () => {
    test("s saves the Markdown page as HTML next to the file, never overwriting", async () => {
      await open(A)
      output.length = 0
      await viewer.handle({ type: "key", key: "s" })
      const saved = readFileSync(join(dir, "a.html"), "utf-8")
      // The page as shown: rendered Markdown with heading ids and the theme
      expect(saved).toContain('id="part-two"')
      expect(saved).toContain("<h1")
      expect(output.join("")).toContain("Saved")
      expect(output.join("")).toContain("a.html")

      await viewer.handle({ type: "key", key: "s" })
      expect(readFileSync(join(dir, "a-2.html"), "utf-8")).toContain('id="part-two"')
    }, 30_000)

    test("s opens the saved HTML in the browser, and says when that fails", async () => {
      writeFileSync(join(dir, "browse.md"), "# Browse\n")
      await open(join(dir, "browse.md"))
      browsed.length = 0
      output.length = 0
      await viewer.handle({ type: "key", key: "s" })
      expect(browsed).toEqual([join(dir, "browse.html")])
      expect(output.join("")).toContain("Saved browse.html, opened in dia")
      browserWorks = false
      try {
        await viewer.handle({ type: "key", key: "s" })
      } finally {
        browserWorks = true
      }
      expect(output.join("")).toContain("Saved browse-2.html, could not open dia")
    }, 30_000)

    test("p saves the whole page as a PNG at the current width", async () => {
      await open(A)
      browsed.length = 0
      await viewer.handle({ type: "key", key: "p" })
      expect(browsed).toEqual([])
      const png = readFileSync(join(dir, "a.png"))
      expect(Array.from(png.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
      // PNG width is at bytes 16-19; 800 CSS px at scale 1
      expect(png.readUInt32BE(16)).toBe(800)
      // Taller than one screen: the whole page, not just the visible part
      expect(png.readUInt32BE(20)).toBeGreaterThan(460)
      // The viewer keeps showing the same position afterwards
      expect(viewer.scrollTop).toBe(0)
    }, 30_000)

    test("exportPath uses the file's name and folder, or markterm.* in the cwd for stdin", async () => {
      const { exportPath } = await import("../viewer/viewer.js")
      expect(exportPath({ path: join(dir, "b.md") }, "png")).toBe(join(dir, "b.png"))
      expect(exportPath({}, "html")).toBe(join(process.cwd(), "markterm.html"))
    })
  })

  describe("HTML files", () => {
    const H = join(dir, "page.html")
    const O = join(dir, "other.html")
    const pageOf = () => (viewer as unknown as { page: import("playwright").Page }).page

    beforeAll(() => {
      const fs = require("node:fs")
      fs.mkdirSync(join(dir, "img"), { recursive: true })
      fs.copyFileSync(join(import.meta.dir, "fixtures", "red-1x1.png"), join(dir, "img", "dot.png"))
      writeFileSync(
        H,
        `<!DOCTYPE html><html><head><style>body { background: rgb(1, 2, 3); }</style></head><body>
<p><a href="b.md">md</a> <a href="other.html#sec">other</a> <a href="#local">local</a> <img src="img/dot.png" width="10"></p>
${"<p>filler</p>".repeat(80)}
<h2 id="local">Local</h2>
<script>document.body.dataset.js = "ran"</script>
</body></html>`,
      )
      writeFileSync(O, `<!DOCTYPE html><html><body>${"<p>x</p>".repeat(80)}<h2 id="sec">Sec</h2></body></html>`)
      writeFileSync(join(dir, "to-html.md"), "[page](page.html)\n")
    })

    async function openHtml(path: string) {
      await viewer.open({ source: readFileSync(path, "utf-8"), path, basePath: dir, kind: "html" })
    }

    test("an HTML file is shown as it is: its styles, relative images and scripts load", async () => {
      await openHtml(H)
      expect(viewer.currentPath).toBe(H)
      const state = await pageOf().evaluate(() => ({
        bg: getComputedStyle(document.body).backgroundColor,
        js: document.body.dataset.js,
        img: (document.querySelector("img") as HTMLImageElement).naturalWidth,
      }))
      expect(state).toEqual({ bg: "rgb(1, 2, 3)", js: "ran", img: 1 })
    }, 30_000)

    test("links in HTML open .md files, other .html files at a fragment, and in-page anchors", async () => {
      await openHtml(H)
      await click('a[href="#local"]')
      expect(viewer.currentPath).toBe(H)
      expect(viewer.scrollTop).toBeGreaterThan(460)

      await viewer.handle({ type: "key", key: "g" })
      await click('a[href="other.html#sec"]')
      expect(viewer.currentPath).toBe(O)
      expect(viewer.scrollTop).toBeGreaterThan(460)

      await viewer.handle({ type: "key", key: "h" })
      expect(viewer.currentPath).toBe(H)
      await click('a[href="b.md"]')
      expect(viewer.currentPath).toBe(B)
      // Back from Markdown to the HTML page
      await viewer.handle({ type: "key", key: "h" })
      expect(viewer.currentPath).toBe(H)
    }, 30_000)

    test("a Markdown link to an .html file opens it in the viewer", async () => {
      await open(join(dir, "to-html.md"))
      await click('a[href$="page.html"]')
      expect(viewer.currentPath).toBe(H)
      expect(await pageOf().evaluate(() => document.body.dataset.js)).toBe("ran")
      // Markdown still renders after an HTML page was shown in the same tab
      await viewer.handle({ type: "key", key: "h" })
      expect(viewer.currentPath).toBe(join(dir, "to-html.md"))
      expect(await pageOf().evaluate(() => document.querySelector("a")?.textContent)).toBe("page")
    }, 30_000)

    test("a page wider than the viewport is zoomed out to fit the width", async () => {
      const W = join(dir, "wide.html")
      writeFileSync(
        W,
        `<!DOCTYPE html><html><body style="margin:0"><div style="width:1600px;height:2000px">wide</div><a href="a.md">a</a></body></html>`,
      )
      output.length = 0
      await openHtml(W)
      // 800 CSS px across at 100%; the page needs 1600
      expect(viewer.zoomLevel).toBeCloseTo(0.5, 2)
      const fits = await pageOf().evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
      expect(fits).toBe(true)
      expect(output.join("")).toContain("50%")
      // The frame still fills the terminal width
      expect(output.join("")).toContain("c=80,r=23,C=1")

      // A normal-width page goes back to the user's zoom
      await open(A)
      expect(viewer.zoomLevel).toBe(1)

      // + on a fitted page zooms in from the fitted level, and is kept as asked
      await openHtml(W)
      await viewer.handle({ type: "key", key: "+" })
      expect(viewer.zoomLevel).toBe(0.67)
      await viewer.handle({ type: "key", key: "0" })
      expect(viewer.zoomLevel).toBe(1)

      // A resize fits the page to the new width
      await openHtml(W)
      await viewer.resize({ ...size, cols: 40 })
      expect(viewer.zoomLevel).toBeCloseTo(0.25, 2)
      await viewer.resize(size)
      expect(viewer.zoomLevel).toBeCloseTo(0.5, 2)
    }, 60_000)

    test("saving is only offered for Markdown", async () => {
      await openHtml(H)
      output.length = 0
      await viewer.handle({ type: "key", key: "s" })
      expect(output.join("")).toContain("Saving is available for Markdown documents")
      expect(require("node:fs").existsSync(join(dir, "page-2.html"))).toBe(false)
    }, 30_000)

    test("documentKind picks the viewer mode from the extension", async () => {
      const { documentKind } = await import("../viewer/viewer.js")
      expect(documentKind("a.md")).toBe("markdown")
      expect(documentKind("a.MARKDOWN")).toBe("markdown")
      expect(documentKind("a.html")).toBe("html")
      expect(documentKind("a.htm")).toBe("html")
      for (const ext of ["png", "JPG", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico"]) {
        expect(documentKind(`a.${ext}`)).toBe("image")
      }
      expect(documentKind("a.pdf")).toBe("pdf")
      expect(documentKind("a.txt")).toBeNull()
      expect(documentKind("a.docx")).toBeNull()
    })
  })

  test("q and Ctrl-C quit", async () => {
    expect(await viewer.handle({ type: "key", key: "q" })).toBe("quit")
    expect(await viewer.handle({ type: "key", key: "ctrl-c" })).toBe("quit")
  })

  test("a new cell size (terminal font change) re-renders at the new pixel size", async () => {
    await open(A)
    await viewer.resize(size)
    await viewer.resize({ ...size, cell: { width: 20, height: 40 } })
    const page = (viewer as unknown as { page: import("playwright").Page }).page
    // Same cells, twice the pixels: the CSS viewport doubles at scale 1
    expect(page.viewportSize()).toEqual({ width: 1600, height: 920 })
    expect(viewer.currentPath).toBe(A)
    await viewer.resize(size)
  }, 30_000)

  test("resize changes the viewport and clears the screen", async () => {
    output.length = 0
    await viewer.resize({ ...size, cols: 60, rows: 20 })
    const page = (viewer as unknown as { page: import("playwright").Page }).page
    expect(page.viewportSize()).toEqual({ width: 600, height: 380 })
    expect(output.join("")).toContain("\x1b[2J")
    expect(output.join("")).toContain("c=60,r=19,C=1")
  }, 30_000)

  test("B goes back and N forward again, until a link is followed", async () => {
    await open(A)
    await click('a[href$="b.md"]')
    expect(viewer.currentPath).toBe(B)
    await viewer.handle({ type: "key", key: "B" })
    expect(viewer.currentPath).toBe(A)
    await viewer.handle({ type: "key", key: "N" })
    expect(viewer.currentPath).toBe(B)
    // Nothing further forward
    await viewer.handle({ type: "key", key: "N" })
    expect(viewer.currentPath).toBe(B)
    // Following a link starts a new branch: there is nothing to go forward to
    await viewer.handle({ type: "key", key: "B" })
    await click('a[href$="b.md"]')
    await viewer.handle({ type: "key", key: "N" })
    expect(viewer.currentPath).toBe(B)
    await viewer.handle({ type: "key", key: "B" })
    expect(viewer.currentPath).toBe(A)
  }, 30_000)

  test("the status line shows the keys that apply now, as many as fit", async () => {
    await viewer.resize(size)
    await open(A)
    output.length = 0
    await click('a[href$="b.md"]')
    expect(output.join("")).toContain("  [B] back  [+/-] zoom  [s] save html  [q] quit  [click] link ")
    output.length = 0
    await viewer.handle({ type: "key", key: "B" })
    expect(output.join("")).toContain("[N] forward")
    // A narrow terminal keeps the first keys instead of dropping them all
    output.length = 0
    await viewer.resize({ ...size, cols: 40 })
    expect(output.join("")).toContain("[N] forward")
    expect(output.join("")).not.toContain("[drag] copy")
    await viewer.resize(size)
  }, 30_000)

  test("a Markdown page with content wider than the terminal stays at 100% and scrolls sideways", async () => {
    const M = join(dir, "overflow.md")
    writeFileSync(
      M,
      `# Wide\n\n<div style="width:1200px;height:40px">wide</div>\n\n` +
        `<a href="b.md" style="position:absolute;left:1100px;top:0;width:60px;height:40px">far</a>\n`,
    )
    const page = () => (viewer as unknown as { page: import("playwright").Page }).page
    output.length = 0
    await open(M)
    // Not zoomed out to fit, as an HTML page would be
    expect(viewer.zoomLevel).toBe(1)
    expect(page().viewportSize()!.width).toBe(800)
    for (let i = 0; i < 100; i++) await viewer.handle({ type: "key", key: "right" })
    await viewer.idle()
    // The page itself is scrolled, to its right edge
    const left = await page().evaluate(() => window.scrollX)
    expect(left).toBeGreaterThanOrEqual(400)
    expect(viewer.scrollLeft).toBeCloseTo(left, 0)
    // The link's centre is at 1130 CSS px of the page
    await viewer.handle({ type: "click", x: Math.floor((1130 - left) / 10) + 1, y: 1 })
    expect(viewer.currentPath).toBe(B)
    await viewer.handle({ type: "key", key: "B" })
    expect(viewer.currentPath).toBe(M)
    // h scrolls on this page instead of going back
    await viewer.handle({ type: "key", key: "right" })
    await viewer.handle({ type: "key", key: "h" })
    await viewer.idle()
    expect(viewer.currentPath).toBe(M)
    expect(viewer.scrollLeft).toBe(0)
  }, 30_000)

  test("right and l do nothing on a page as wide as the terminal", async () => {
    await open(A)
    await viewer.handle({ type: "key", key: "right" })
    await viewer.handle({ type: "key", key: "l" })
    await viewer.handle({ type: "wheel", direction: "right", x: 1, y: 1 })
    await viewer.idle()
    expect(viewer.scrollLeft).toBe(0)
  }, 30_000)
})

describe("Viewer without a given scale", () => {
  test("the page's text is as large as the terminal's, also after the terminal's font changes", async () => {
    // A 12 px wide cell is a 20 px font: 16 CSS px at a scale of 1.25
    expect(terminalScale({ width: 12, height: 24 })).toBeCloseTo(1.25, 10)
    const auto = await Viewer.create({
      output: { write: () => {} },
      size: { cols: 80, rows: 24, cell: { width: 12, height: 24 } },
      render: { highlight: false },
      openExternal: () => {},
    })
    const page = () => (auto as unknown as { page: import("playwright").Page }).page
    const fontPx = () =>
      page().evaluate(() => parseFloat(getComputedStyle(document.body).fontSize) * window.devicePixelRatio)
    try {
      await auto.open({ source: "# T\n\ntext\n", basePath: dir })
      expect(page().viewportSize()).toEqual({ width: 768, height: Math.round((23 * 24) / 1.25) })
      expect(await fontPx()).toBeCloseTo(20, 5)
      // A larger terminal font (e.g. Cmd + in Ghostty)
      await auto.resize({ cols: 64, rows: 20, cell: { width: 15, height: 30 } })
      expect(await fontPx()).toBeCloseTo(25, 5)
      expect(auto.zoomLevel).toBe(1)
    } finally {
      await auto.close()
    }
  }, 30_000)
})

describe("Viewer wider than the terminal", () => {
  // As the CLI does for -z 150
  let wide: Viewer
  let frames: string[]
  const W = join(dir, "sideways.html")
  const pageOf = () => (wide as unknown as { page: import("playwright").Page }).page
  // 80 columns show 533 of the page's 800 CSS px
  const maxLeft = 800 - 800 / 1.5

  beforeAll(async () => {
    writeFileSync(
      W,
      `<!DOCTYPE html><html><body style="margin:0"><div style="height:2000px">left</div>` +
        `<a href="a.md" style="position:absolute;left:700px;top:20px;width:60px;height:20px">far</a></body></html>`,
    )
    frames = []
    wide = await Viewer.create({
      output: { write: (s: string) => frames.push(s) },
      size,
      scale: 1,
      zoom: 1.5,
      render: { highlight: false },
      openExternal: () => {},
    })
    await wide.open({ source: readFileSync(W, "utf-8"), path: W, basePath: dir, kind: "html" })
  })

  afterAll(async () => {
    await wide.close()
  })

  test("the page keeps its 100% layout width, and the frame shows the terminal's part of it", async () => {
    expect(viewportFor(size, 1.5, 1.5)).toEqual({ width: 800, height: 307 })
    expect(pageOf().viewportSize()).toEqual({ width: 800, height: 307 })
    // Not fitted to the width: the overflow is scrolled to instead
    expect(wide.zoomLevel).toBe(1.5)
    expect(wide.scrollLeft).toBe(0)
    const frame = frames.join("")
    expect(frame).toContain("150%")
    expect(frame).toContain("c=80,r=23,C=1")
    // Saving is for Markdown; this is an HTML page
    expect(frame).not.toContain("[s] save html")
    // The captured frame is as wide as the terminal in pixels, not as the page
    const png = Buffer.from(/\x1b_Ga=T[^;]*;([^\x1b]*)\x1b\\/.exec(frame)![1], "base64")
    expect(png.readUInt32BE(16)).toBe(800)
  }, 30_000)

  test("right, l and the wheel scroll sideways up to the page's right edge", async () => {
    await wide.handle({ type: "key", key: "right" })
    await wide.idle()
    // 4 columns of 10 device px at scale 1.5
    expect(wide.scrollLeft).toBeCloseTo(40 / 1.5, 5)
    await wide.handle({ type: "key", key: "l" })
    await wide.handle({ type: "wheel", direction: "right", x: 1, y: 1 })
    await wide.idle()
    expect(wide.scrollLeft).toBeCloseTo(140 / 1.5, 5)
    for (let i = 0; i < 20; i++) await wide.handle({ type: "wheel", direction: "right", x: 1, y: 1 })
    await wide.idle()
    expect(wide.scrollLeft).toBeCloseTo(maxLeft, 5)
    // Scrolling down still works, and keeps the sideways position
    await wide.handle({ type: "key", key: "j" })
    await wide.idle()
    expect(wide.scrollTop).toBeGreaterThan(0)
    expect(wide.scrollLeft).toBeCloseTo(maxLeft, 5)
    await wide.handle({ type: "key", key: "g" })
    await wide.idle()
  }, 30_000)

  test("left scrolls back instead of going back in the history", async () => {
    await wide.handle({ type: "key", key: "left" })
    await wide.handle({ type: "wheel", direction: "left", x: 1, y: 1 })
    await wide.idle()
    expect(wide.scrollLeft).toBeCloseTo(maxLeft - 100 / 1.5, 5)
    expect(wide.currentPath).toBe(W)
  }, 30_000)

  test("zooming and resizing keep the relative sideways position", async () => {
    for (let i = 0; i < 20; i++) await wide.handle({ type: "key", key: "right" })
    await wide.idle()
    // + and - change the zoom the viewer started at: more of the page is off screen,
    // and the same part of it stays at the left edge
    await wide.handle({ type: "key", key: "+" })
    expect(wide.zoomLevel).toBe(1.75)
    expect(pageOf().viewportSize()!.width).toBe(800)
    expect(wide.scrollLeft).toBeCloseTo(maxLeft, 5)
    // At 100% and below the page fits again
    for (let i = 0; i < 4; i++) await wide.handle({ type: "key", key: "-" })
    expect(wide.zoomLevel).toBe(1)
    expect(wide.scrollLeft).toBe(0)
    // 0 goes back to the starting zoom
    await wide.handle({ type: "key", key: "0" })
    expect(wide.zoomLevel).toBe(1.5)
    for (let i = 0; i < 20; i++) await wide.handle({ type: "key", key: "right" })
    await wide.idle()
    expect(wide.scrollLeft).toBeCloseTo(maxLeft, 5)
    await wide.resize({ ...size, cols: 100 })
    expect(wide.scrollLeft).toBeCloseTo(1000 - 1000 / 1.5, 0)
    await wide.resize(size)
    expect(wide.scrollLeft).toBeCloseTo(maxLeft, 0)
  }, 30_000)

  test("a click is hit-tested at the sideways position, and h goes back", async () => {
    // The link's centre is at 730 CSS px; the frame starts at maxLeft
    const x = Math.floor((730 - wide.scrollLeft) / (10 / 1.5)) + 1
    const y = Math.floor(30 / (20 / 1.5)) + 1
    await wide.handle({ type: "click", x, y })
    expect(wide.currentPath).toBe(A)
    // A new document starts at the left
    expect(wide.scrollLeft).toBe(0)
    // h scrolls left on this page (already at the left here); B goes back
    await wide.handle({ type: "key", key: "h" })
    expect(wide.currentPath).toBe(A)
    await wide.handle({ type: "key", key: "B" })
    expect(wide.currentPath).toBe(W)
  }, 30_000)
})
