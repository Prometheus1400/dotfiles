# Live Markdown viewer for Pi

`/md` opens a live Markdown widget above the composer. It fills the available terminal height without taking keyboard focus or changing Pi's TUI mode. In regular mode, the chat is still above the widget in normal terminal scrollback.

- `/md` opens the last file (or a fuzzy picker), or closes the widget if it is open.
- `/md <path>` opens a relative, absolute, or `~/` path. `/md pick` lists project Markdown and recent agent edits; type a full path to open a file outside the list.
- `/md text` uses Pi's native Markdown renderer. `/md image` switches back to image mode. `/md close` closes the widget.
- **Ctrl+U / Ctrl+D** scroll up/down by half a page. **Page Up / Page Down** (Fn+↑/↓ on a Mac keyboard) scroll by a page in regular mode. **Alt+Page Up / Alt+Page Down** work in either Pi mode, and **Alt+↑/↓** scroll a few lines. The composer keeps focus.
- `/md style` picks an image style: **Classic** (default, automatic light/dark), **Match Pi** (active theme colors), **Cursor Light** (Light Modern–inspired white page with system sans-serif), or **Paper** (warm background with serif body text). Use `/md style classic`, `/md style pi`, `/md style cursor`, or `/md style paper` to switch directly. The selection lasts until you reload Pi.
- `/md zoom 125` sets image zoom to 125%; `/md zoom 100` resets it. The image is centered, and the frame crops to the content for short documents.
- The preview follows saves, including atomic replacements, and Pi gives the active file path to the agent with new prompts.

Image mode uses a local Chrome/Chromium to render styled Markdown, tables, checklists, highlighted code, and embedded raster images. It sends the visible slice via Kitty graphics (supported by Rex). Raw HTML is escaped, and linked images show their alt text without fetching any local or remote assets. Use `PI_MD_CHROME` to point to a Chromium executable if it is not found. Pi falls back to native Markdown when the browser or graphics protocol is unavailable.

## Install

Install the dependencies with `npm run setup` in `~/dotfiles/.pi`, make this directory discoverable under `~/.pi/agent/extensions/md-viewer`, then `/reload` in Pi. The viewer uses Pi's public widget API and works in regular mode. It needs no Pi patch or settings change.

Run `node --test *.test.ts` to check Chromium rendering and widget geometry.
