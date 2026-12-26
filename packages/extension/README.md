# Heimdall M01 Chrome extension

This unpacked Manifest V3 extension probes instance selection on the local blog demo. It uses `activeTab` and `scripting` only. It has no persistent site access, storage, network requests, audio capture, or host bridge. Its highlight and status styles are injected as the external `content.css` file so page CSP does not require inline styles.

## Start the probe

1. In the repository root, run `npm run dev` and open `http://127.0.0.1:4173/` in Chrome.
2. Open `chrome://extensions/`, enable Developer mode, choose **Load unpacked**, and select this `packages/extension` folder.
3. Click the Heimdall extension icon, then **授权并启用页面命中**. The popup closes after it enables the current tab.
4. Move over either **阅读全文** button and press F8. The selected `data-instance` is outlined and shown in the page status badge.
5. Move away and release F8. The same instance should stay selected. Press F8 over the other button to replace the selection.
6. Open the extension again and choose **停止页面命中** to remove its listeners and indicator.

The extension accepts only the local root page titled `Heimdall · 个人博客预览` with the two expected instance IDs. It injects into the top frame after an explicit action and does not reinject after a page reload. Pointer samples expire after 500 ms. Missing samples, frame hits, duplicate IDs, node replacement, page focus loss, or no F8 release within five seconds clear the extension selection and ask for a new one.

This is the first M01 implementation pass. Browser behavior, especially returning page focus after the popup closes and receiving F8 keyup from the real mouse mapping, still needs manual validation. The existing demo also has its own F8 behavior. The extension keeps its indicator separate and does not write the app's `aria-pressed` state.
