# Changelog

All notable changes to markterm are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 0.9.0 - 2026-12-13

### Added

- `--set-browser <name>` saves the browser that saved HTML files open in (default: `chrome`) to `~/.config/markterm/config.json`, e.g. `markterm --set-browser dia` (#41)

### Changed

- Viewer: after `s` saves the page as HTML, the file opens in that browser. The status line says whether it opened (#41)

## 0.8.1 - 2026-11-06

### Changed

- When Chromium has not been downloaded, the command markterm prints is `npx playwright@N.N.N install --only-shell chromium`. It downloads only the headless shell that markterm runs, and skips the full Chrome for Testing build (about 170 MB) that markterm does not use (#39)
- README, README_ja, QUICKSTART and QUICKSTART_ja install Chromium with `npx playwright install --only-shell chromium` (#39)

## 0.8.0 - 2026-11-06

### Added

- Mermaid diagrams that set `layout: elk` (in the frontmatter, or `"layout": "elk"` in an `%%{init}%%` directive) are drawn with the ELK layout, which keeps edges from one node apart instead of drawing them on top of each other. markterm loads `@mermaid-js/layout-elk` from jsDelivr only for documents that ask for it, and falls back to Mermaid's default layout if it cannot be loaded. Needs MermaidJS 11 or later (#34)

## 0.7.0 - 2026-10-25

### Added

- Viewer: press `f` to search the document. The status line shows `Search: /keyword` while you type, with the number of matches on the right, and every match is highlighted. `Enter` confirms and scrolls to the first match, `Escape` cancels and restores the previous search, and `Backspace` deletes a character. The search ignores case and can match text across inline markup (links, emphasis, code)
- Search is kept across reloads, zoom changes and window resizes, and is cleared when the viewer opens another document

### Changed

- Viewer: `f` no longer pages down. Use `Space` or `PgDn` to page down, and `b` or `PgUp` to page up

### Fixed

- Viewer: the status line counts East Asian wide characters as two cells, so Japanese text in the status line no longer overflows and wraps the bottom row

## 0.6.1 - 2026-10-14

### Fixed

- When Playwright's Chromium has not been downloaded (a new install, or an upgrade that brought a newer Playwright), markterm prints `Chromium for Playwright N.N.N is not installed` with the command that installs that build (`npx playwright@N.N.N install chromium`) and exits with code `1`, instead of a stack trace. The check runs before the viewer takes over the screen

### Added

- Library API: `ChromiumMissingError`, thrown by the render functions in that case

## 0.6.0 - 2026-10-14

### Added

- Viewer: `-z` above 100 (up to 400) draws the page wider than the terminal and scrolls sideways to the part that does not fit, with `l` / `Right` and `h` / `Left`, a sideways wheel or `Shift` + wheel. The page keeps its 100% layout, and clicks, hover, text selection and animated images follow the sideways position
- Viewer: `N` goes forward again after going back, and `B` goes back like `h`

### Changed

- Viewer: at 100% the page's text is as large as the terminal's own text, estimated from the cell width, and follows a change of the terminal's font size. `-s` now defaults to `auto`; `-s 2` gives the fixed scale used before. Image mode still renders at 2
- Viewer: `+` and `-` change the zoom given with `-z`, up to 400%, and `0` goes back to it. The status line shows that zoom (`150%` for `-z 150`). Zooming in above 100% no longer re-flows the page into the terminal width: it keeps its 100% layout and scrolls sideways
- Viewer: Markdown, image and PDF pages are no longer zoomed out when their content is wider than the terminal (a README could open at 86% on a narrow terminal). They open at the `-z` zoom and scroll sideways. HTML pages are still fitted to the width
- Viewer: on a page wider than the terminal, `h` and `Left` scroll sideways instead of going back; `B` and `Backspace` still go back
- Viewer: the status line shows `[B] back`, `[N] forward` and `[s] save html` when they apply, no longer shows `[j/k] scroll`, and on a narrow terminal shows as many keys as fit instead of none

## 0.5.0 - 2026-10-01

### Added

- Viewer: drag with the left button to select text; releasing copies it to the clipboard with OSC 52 (also over SSH) and the status line shows `Copied N characters`. The selection is made in Chromium with the Selection API, so it follows the page's text across paragraphs, tables and code blocks
- Viewer: dragging onto the status line or the first row scrolls the page, so a selection can extend past the screen

### Changed

- Viewer: a link opens when the button is released in the cell where it was pressed, so that a drag starting on a link selects text instead

## 0.4.0 - 2026-09-25

### Added

- Viewer: a full-screen page in the terminal, drawn with Kitty graphics from headless Chromium. It scrolls (keys, mouse wheel), zooms (`+`, `-`, `0`, re-rendered so text stays sharp), follows clicked links with a history (`h` to go back), reloads the file (`r`) and quits with `q`
- The viewer opens HTML files as they are (own CSS, images and scripts), image files (png, jpg, gif, webp, svg, avif, bmp, ico) on a generated page, and PDF files drawn with pdf.js from jsDelivr. Links to local `.md`, `.html`, image and `.pdf` files open in the viewer; other links open with the system's default handler
- Hovering a link shows its target in the status line; in Ghostty and Kitty the mouse pointer turns into a hand (OSC 22)
- Pages wider than the terminal are zoomed out to fit, down to 25%
- Animated GIFs and WebPs play in the viewer: only their cells are captured and drawn over the page, and unchanged frames are not sent again
- Saving from the viewer: `s` writes a self-contained HTML file and `p` a PNG of the whole page, next to the Markdown file, never overwriting an existing file
- `-o file.html` writes a self-contained HTML page: local images embedded as data URIs, Mermaid diagrams drawn as SVG
- `-i` / `--image` prints one inline image instead of opening the viewer
- iTerm2 opens the viewer when it answers a Kitty graphics query (verified with 3.7.2). The terminal cell size is read from `CSI 16 t`, iTerm2's `ReportCellSize` or `CSI 14 t`, so frames keep the right aspect ratio
- The viewer follows the terminal: after a window resize it re-renders once the size has been stable for 0.25 s, and a new font size (e.g. `Cmd` + `+` in Ghostty) is detected and the page re-rendered at the new cell size
- Library API: `markdownToDocument`, `markdownToStandaloneHtml`, `DocumentOptions` type

### Changed

- **The viewer is the default** when stdout is a terminal with Kitty graphics (Ghostty, Kitty, WezTerm, iTerm2 that supports it) outside tmux/screen. Image mode, the previous behavior, is used with `-i` or `-o`, when output is piped, in tmux/screen, and in other terminals, like `less` pages on a terminal and prints through a pipe
- HTML, image and PDF files can only be shown in the viewer; in image mode markterm exits with code 1 and explains why
- Requires Playwright 1.63 or later (was 1.52). An install that kept an older Playwright looked for a Chromium build that is no longer downloaded. Run `npx playwright install chromium` after upgrading if Chromium is missing
- The npm description and keywords describe the viewer (`viewer`, `preview`, `markdown-viewer`, `html`, `pdf` added)
- Faster rendering: MermaidJS is loaded from the CDN only for documents that contain a diagram, so other documents render without network access, and pages are captured once loaded instead of after the network has been idle for 500 ms. Each render, and each page the viewer opens, is about 0.5 s faster

## 0.3.0 - 2026-09-23

### Added

- Built-in color themes for `-t`: `catppuccin-mocha`, `catppuccin-latte`, `dracula`, `nord`, `gruvbox-dark`, `gruvbox-light`, `solarized-dark`, `solarized-light`, `tokyo-night`, `one-dark`, `github-dark`, `github-light`, in addition to `dark` and `light`. Each sets background, foreground and link color at once; `--help` lists them
- `MARKTERM_THEME` environment variable: default theme, as with `-t` (`-t` takes precedence)
- `--font` / `--code-font` options and `MARKTERM_FONT` / `MARKTERM_CODE_FONT` environment variables to set the body and code fonts. A generic fallback (`sans-serif` / `monospace`) is appended
- Library API: `getTheme`, `THEME_NAMES`, `normalizeHex`, and the `codeFontFamily` render option
- Syntax highlighting of fenced code blocks that name a language, with [Shiki](https://shiki.style/). Colors follow the theme (each built-in theme maps to a Shiki theme; detected colors use `github-dark-default` / `github-light-default`). Runs locally, no network needed. `--no-highlight` disables it
- Library API: `renderMarkdownHighlighted`, the `highlight` render option, and `ThemeColors.codeTheme`
- Link list: links in the rendered image cannot be clicked, so the document's links are printed after the image, numbered, as OSC 8 hyperlinks when stdout is a terminal. `[0]` is the rendered PNG itself. Relative paths become `file://` URLs. `--no-links` turns it off; `-o` never prints it
- Printed file paths (the temp PNG, the `-o` file) are OSC 8 hyperlinks when the output stream is a terminal
- Library API: `extractLinks`, `formatLinkList`, `formatFilePath`, `MarkdownLink` type

### Changed

- With the link list enabled (the default), the temp PNG path after an inline image is shown as `[0]` in the list on stdout instead of on its own line on stderr. `--no-links` restores the previous stderr line
- `-t <name>` now always applies the named theme and skips the terminal color query. Previously it was only a fallback used when auto-detection failed, so `-t light` had no effect in a terminal that answered the query. `--bg`/`--fg` still override individual colors on top of the theme
- `--bg`/`--fg` must be hex colors (`#rgb` or `#rrggbb`). Other values such as `--bg light` now exit with code 1 instead of rendering with an invalid color. An unknown `-t` name also exits with code 1
- Node.js support: the CLI and the library now run on Node.js 20+ as well as Bun 1.1+. `npm install -g markterm` and `npx markterm` work without Bun
- The `markterm` command runs on Node.js (`#!/usr/bin/env node`). Environments without Node.js can use `bunx --bun markterm`
- The library is published as compiled ES modules with `.d.ts` type definitions (`dist/`) instead of TypeScript source (`src/`)

## 0.2.0 - 2026-09-23

### Added

- Local image support: relative and absolute paths, `file://` URIs, and HTML `<img>` tags in Markdown are embedded as data URIs before rendering, so local images display correctly
- Multiplexer detection: `detectMultiplexer()` detects tmux and screen via `TMUX` and `STY` environment variables
- herdr support: inline images display correctly inside herdr sessions with no special configuration
- tmux/screen detection with guidance: when a terminal multiplexer is detected, inline display is skipped and a message recommends migrating to herdr for image support
- `--help` now shows the detected multiplexer
- Library API: `detectMultiplexer`, `Multiplexer` type

## 0.1.0 - 2026-09-22

Initial release.

### Added

- CLI that renders Markdown + MermaidJS to a PNG with headless Chromium (Playwright) and displays it inline in the terminal
- Image protocols: Kitty Graphics (Ghostty, Kitty, WezTerm), iTerm2 inline images, Sixel via `img2sixel`, and a `file` fallback that saves the PNG and prints its path
- Automatic splitting of tall renders into bands, cut at block, table row, list item and text line boundaries measured in Chromium: at most 10000 px per band for Kitty Graphics (Ghostty rejects larger images), and at most 255 rows per band for iTerm2 (its per-image limit; it also rejects 10000 px images)
- iTerm2 multipart transfer (`MultipartFile` / `FilePart` / `FileEnd`, iTerm2 3.5+) for bands over iTerm2's 1 MiB per-sequence limit; smaller ones keep the single `File=` sequence
- Automatic protocol detection from environment variables, with `-p` and `MARKTERM_PROTOCOL` overrides
- Theme auto-detection from the terminal's own colors via OSC 10/11/4, with `-t dark|light` fallback and `--bg`/`--fg` overrides
- `-w auto` viewport width estimation from terminal columns, `-z` zoom, `-s` device scale factor, `--font-size`
- `--mermaid <version>` to select the MermaidJS version loaded from jsDelivr (default 11.16.0)
- `-o` to save the PNG to a file
- Library API: `markdownToImage`, `dispose`, `renderMarkdown`, `buildHtml`, `detectProtocol`, `displayInline`, `getTerminalSize`, `estimateViewportWidth`, `queryTerminalColors`, `deriveTheme`, `fallbackTheme`, `isDark`
