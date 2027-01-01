# Heimdall M01 Chrome extension

This unpacked Manifest V3 extension probes instance selection on the local blog demo. It uses `activeTab` and `scripting` only. It has no persistent site access, storage, network requests, audio capture, or host bridge. Its highlight and status styles are injected as the external `content.css` file so page CSP does not require inline styles.

## Start the probe

1. In the repository root, run `npm run dev` and open `http://127.0.0.1:4173/` in Chrome.
2. Open `chrome://extensions/`, enable Developer mode, choose **Load unpacked**, and select this `packages/extension` folder. Chrome 159 may ignore `--load-extension`. When upgrading, reload the extension and refresh the demo tab.
3. Click the Heimdall extension icon, then **授权并启用页面命中**. The popup closes after it enables the current tab.
4. Move over either **阅读全文** button, wait a second without moving and press F8 or F13. Check the purple outline and the selected `data-instance` in the status badge.
5. Move away and release the same key. The same instance should stay selected. Press either key over the other button to replace the selection.
6. Open the extension again and choose **停止页面命中** to remove its listeners and indicator.

The extension accepts only the local root page titled `Heimdall · 个人博客预览` with the two expected instance IDs. It injects into the top frame after an explicit action and does not reinject after a page reload.

## Selection in 0.2.0

The [Windows 0.1.0 test](../../docs/m01-windows-test-2026-12-26.md) found that the 500 ms cutoff rejected stationary pointers. A trusted mouse or pen movement now identifies a candidate. At F8 keydown the same node must still match `:hover`, pass the `elementFromPoint` check and have the same unique ID. Leaving the button discards the candidate for the next press. Moving away during a press keeps the locked target. Missing candidates, frame hits, duplicate IDs, node replacement, page focus loss, hiding the page or no F8 release within 30 seconds cancel the selection.

The extension reports the ID or `null` via `heimdall:m01-target` during keydown capture and prevents the default action for F8 or F13. The page skips its second hit test and still receives the trusted keydown and matching keyup. Clicking an article button or resetting the demo removes the extension outline. The extension never writes the app's `aria-pressed` state. Repeat B1 and C in the [manual guide](../../docs/team-manual-test.md) to verify the fix with a physical mouse.

## 0.4.0 hold cancellation

F8 keeps the 30-second limit. F13 has a 10-second limit in the demo and extension. Bench firmware retains its independent 30-second limit. The page cancels an outstanding extension hold on Escape, edits and mode changes even if no physical keyup arrives. The extension can notify the page that a hold expired. Neither cancellation event starts capture. Repeats cannot arm a new turn. Keyboard events do not identify the physical device, so a release inside the time limit still cannot prove a cable stayed connected. Keep the Pico microphone off during [bench testing](../../docs/pico-bench.md).
