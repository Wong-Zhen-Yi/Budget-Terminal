# Use Budget Terminal on phones and tablets

> **5-minute path & prerequisites**
> - **What you need:** Budget Terminal running on your computer + [Tailscale](https://tailscale.com/download) signed into the same account on both your computer and your phone/tablet.
> - **Steps:** Turn on **Settings → Labs → Mobile Access** → run the one-line `tailscale serve` command if prompted → click **Check connection** and scan the QR code on your phone.
> - Jump straight to [Set up the computer](#set-up-the-computer) for real-phone setup, or use the sections below to test the phone layout on your desktop first.

Mobile Access opens the Budget Terminal workspace in your phone or tablet browser while Budget Terminal is running on your computer. The browser uses the same saved records and market services. Its page navigation, chart view, and scroll positions are separate from the desktop window.

## Open the connected mobile window

In the desktop app, go to **Settings → Labs → Mobile Access**, choose a phone size, and select **Open phone viewport**. Choose Compact phone (320 × 568), Small phone (360 × 780), Phone (390 × 844), or Large phone (430 × 932). These are generic CSS viewport sizes, not device models. Resize the window to try intermediate sizes and landscape proportions. It initially fits the desktop window's monitor and works with Tailscale off.

Run `btd mobile` to build and open the current version. If the desktop is open, the command closes it gracefully and waits for pending saves before rebuilding. It opens the desktop and the viewport together. Use it after a source update.

## Preview the mobile UI with sample data

Run `btd -MobilePreview` (or `sh scripts/launch-posix.sh --mobile-preview` on macOS and Linux). It builds the current code and opens Budget Terminal's mobile interface in an Electron window. The default viewport is 390 × 844 CSS pixels at 2× device pixel ratio. The window initially fits your monitor; dragging its edges changes the viewport and reflows the interface. Actual phones use their own browser width, height, pixel density, and safe areas automatically.

Add `-Dev` (`btd -MobilePreview -Dev`, or `node scripts/launch.cjs --mobile-preview --dev`) to serve the phone interface from the Vite dev server instead of the last build. Source edits hot-reload in the window. In every development run (`btd -Dev`), the connected mobile window and Mobile Access links also load the phone UI from Vite. The mobile server keeps its own token, Tailscale owner, origin and CSP checks, proxies only page assets and the Vite HMR socket to the local dev server, and keeps `/api/call` and `/api/events` in the main process. Development pages allow only the hashed React Refresh preamble that Vite injects, never other inline scripts. Packaged and production builds still serve `out/renderer`.

The preview starts with the repository's sample records and discards edits when closed. It can run alongside the regular desktop window and needs only the local computer. Keep its terminal open. Relaunch after editing the source to rebuild, or press **F5** to reload the current build. Use Safari on an iPhone to check WebKit behavior and iOS safe areas.

## Set up the computer

1. Sign in to [Tailscale](https://tailscale.com/download) on the computer and on your phone or tablet using the same account. Turn on Tailscale on both devices. The HTTPS link uses [MagicDNS](https://tailscale.com/docs/features/magicdns).
2. Start Budget Terminal with its double-click launcher. Open **Settings → Labs → Mobile Access** and enable it.
3. If the panel asks for a proxy, expand **Set up Tailscale links** and select **Copy setup commands** to copy the commands for any links that still need configuration. Use an Administrator terminal on Windows. Follow Tailscale's prompt if HTTPS needs to be enabled. The HTTPS command uses a dedicated port, so it can coexist with an existing site on port 443. If port 8443 already hosts another service, resolve that conflict before running the command. [Tailscale Serve documentation](https://tailscale.com/docs/reference/tailscale-cli/serve)

   ```sh
   tailscale serve --bg --https=8443 http://127.0.0.1:4387
   ```

4. Click **Check connection**. Select **QR code** next to the direct or HTTPS link and scan it with your phone’s camera while Tailscale is connected. You can also copy either URL or request the links from Telegram. Keep Budget Terminal open on the computer. The links resume working when the app is relaunched. Rebuilding the app while it is open does not break an open link. Budget Terminal serves the new build to the next page load and shows a short updating page during the build. If the phone page's files fail to load, it reloads once by itself, then shows a **Reload** button.

If Budget Terminal says the computer is disconnected from Tailscale, open the **Tailscale** app on the computer and wait for it to connect before checking again. On Windows, open it from the Start menu if its icon is missing from the system tray.

## Get the link from Telegram

Enable **Receive research questions from Telegram** under **Agents → Telegram** on the computer. Send `/mobile` in the configured private bot chat to turn on Mobile Access on the computer and get the links. The setting stays on until you turn it off in **Settings → Labs**. If it is already on, you can also ask “Send me the Budget Terminal mobile link.” Tap the link while Tailscale is connected. Open it in your device browser from Telegram and optionally add it to your Home Screen. [Telegram setup](agents.md#telegram)

Budget Terminal looks up the link locally and replies in the configured private chat. Link delivery uses zero model tokens and works without Claude Code or Codex connected. The link carries no token. Budget Terminal checks that the visiting device uses the same Tailscale account as the computer on each request. Use Tailscale Serve for this port. Funnel and tagged devices do not provide the required user identity.

## Use a direct link without DNS

The direct link uses the computer’s Tailscale IPv4 address. It works with **Use Tailscale DNS** off on the phone or tablet and has no Docker, Pi-hole, or custom DNS dependency. Set it up alongside the HTTPS link with this command. Use an Administrator terminal on Windows. [Tailscale TCP forwarding and PROXY protocol](https://tailscale.com/docs/reference/tailscale-cli/serve)

```sh
tailscale serve --bg --tcp=8081 --proxy-protocol=1 tcp://127.0.0.1:4388
```

Select **Check connection** in **Settings → Labs → Mobile Access**, copy the direct link, or send `/mobile`. Connect Tailscale on the device with the same account as the computer, then paste the full `http://` link into your browser. The link uses HTTP inside Tailscale’s encrypted transport. Your browser may label the connection HTTP. The app accepts the direct connection only from the same-account devices that Tailscale identifies.

For the HTTPS link, turn on **Use Tailscale DNS** in the Tailscale app. Disconnect and reconnect in Tailscale if your browser reports that it can’t find the address. [Tailscale DNS troubleshooting](https://tailscale.com/docs/reference/troubleshooting/resolve-domain-names-failure)

## Start Mobile Access and Telegram at sign-in without the GUI

Turn on **Settings → Labs → Launch on startup** (Windows and Linux) with Mobile Access or Telegram receiving on. At sign-in Budget Terminal then starts in the background: no window, only Mobile Access and/or Telegram polling, using about a fifth of the memory of the desktop app. Data services load on demand when a phone first connects through Tailscale or when Telegram runs a research request. On Linux, Launch on startup installs the systemd user unit `budget-terminal-background.service` (`WantedBy=default.target`, `Restart=on-failure`) and starts it immediately, so phone linking works without waiting for the next login and comes back after a crash. Check it with `systemctl --user status budget-terminal-background.service`. The unit runs the same Electron binary as the desktop app, so that checkout needs the usual Linux sandbox setup (`npm run setup:linux-sandbox` once, the same as the double-click launcher). On Windows the entry is listed in **Task Manager → Startup apps**. Both run `electron <app folder> --background`.

The background server and the desktop app are the same program, so only one of them runs at a time. Opening Budget Terminal (double-click launcher, `btd`, the app menu) stops background polling, saves pending data and switches to the desktop app on the build the launcher just made. Phones and Telegram reconnect within a few seconds. Closing the desktop window switches back to the background server whenever Launch on startup and either Mobile Access or Telegram receiving are on. `btd restart` and signing out quit as usual. With both Mobile Access and Telegram receiving off, the background start exits immediately because there is nothing to serve. When the app is rebuilt, the background server restarts onto the new build once both phones and Telegram have been quiet for a minute.

Entries made by earlier versions opened the whole desktop at sign-in, or used only an XDG autostart desktop entry on Linux. Settings still shows those as on; turn the switch off and on again to replace one with the current background entry (systemd on Linux). In background mode, `/mobile` in Telegram can turn Mobile Access on and return your Tailscale link without opening the desktop window, and `/restart` restarts the background server silently. Page screenshots still require the desktop window. Design notes: [ADR 0006](adr/0006-background-mobile-server.md).

To check it by hand on Linux, start `node_modules/electron/dist/electron apps/desktop --background` with `BUDGET_TERMINAL_DATA_DIR`, `APPDATA`, `LOCALAPPDATA` and `XDG_CONFIG_HOME` pointed at a scratch folder and `BUDGET_TERMINAL_MOBILE_PORT` / `BUDGET_TERMINAL_MOBILE_DIRECT_PORT` set to free ports, so it never meets a running install. `npm run probe:background-mode-ui --workspace budget-terminal-desktop` runs the whole lifecycle that way after a build. An authorised phone call needs your Tailscale route and a real phone.

## What you can do on mobile

Tap the current page name to open **Workspaces**. Browse the page pills under each workspace or search by page or workspace name. Narrow screens collapse secondary tools and stack panels; wider or landscape screens reflow according to their available space. The list follows your navigation settings, including enabled Labs. Most research views use the same charts, filters, and tables. Swipe across wide tables and scroll through stacked panels on narrow screens. Wide tables keep their ticker or name column in place while the other columns move, and a fade at the edge of a table or tab row shows there is more to swipe to. Portfolio, Cards, Personal Finance, and Articles edits save to the shared desktop records. You can download a backup, export individual article PDFs, or export the article library as a ZIP of PDFs. The mobile ZIP accepts up to 60 articles and has a 64 MB output limit.

Your browser's Back gesture or button returns to the page you came from and closes **Workspaces**. Forward works the same way, and reloading keeps the current page. Double-tap a row or tile where the desktop uses a double-click, for example to open a stock from Technical Indicators or a tile from Heatmap. Pinch to zoom the index heatmap and the price charts. Ticker fields open the keyboard in capitals without autocorrect.

To use Budget Terminal like an app, choose **Add to Home Screen** from Safari's Share menu or Chrome's menu. It then opens full screen without browser bars. iOS has no Back gesture in that mode, so a Back button appears at the left of the header once you have moved between pages.

Browser opens searches and websites in your device browser. YouTube playback opens on the device, and Agents opens your Telegram bot. If no bot is connected yet, Agents lets you connect one from the phone ([Telegram setup](agents.md#telegram)); the token is stored only on the computer. The computer handles its signed-in Chromium profile, desktop agent history and trackers, account credentials, MCP controls, and system maintenance. Notifications are visible in the app inbox, with native desktop delivery handled by the computer.

Turn off **Mobile Access** under **Settings → Labs** to stop serving the workspace immediately. To remove its Tailscale proxies, run `tailscale serve --https=8443 off` and `tailscale serve --tcp=8081 off`. The preference is local to this computer. Demo profiles cannot be shared.

While the computer is in [low-resource idle mode](idle-mode.md), the same link keeps working without pairing again or touching the computer. Opening or using the phone page tells the computer a phone is in use, which keeps phone-facing services at their normal pace without waking the desktop window.

## Verification

Mobile service calls that finish within a quarter of a second answer at once. Slower calls release the browser connection while the computer waits for a provider, then collect results with authenticated same-origin polling. One request a second reports progress for every loading page. Data is gzip-compressed and large article pictures are shrunk for the phone. Each page's code is a separate file: the phone loads the page it opens first, then the rest in the background. This keeps startup preloading for every page from occupying the limited connections on direct HTTP Tailscale links. Results stay in memory for up to two minutes after completion and are removed when collected or mobile access disconnects.

The mobile preview probe also checks the Back gesture, double-tap, frozen table columns, 44-pixel controls and hidden repeated page titles. Add `--all-pages` to the mobile preview startup probe to check every available page for render failures or collapsed content areas at a phone viewport. This checks rendering and transport separately from live provider availability.

Run `npm run probe:desktop-startup --workspace budget-terminal-desktop -- --mobile-preview` after a build to check window resizing, temporary sample data, mobile navigation, and compact toolbars across phone widths from 320 to 430 CSS pixels plus landscape layouts in Electron.

On Windows, run `npm run probe:desktop-startup --workspace budget-terminal-desktop -- --connected-mobile` to test shared data and update events. Add `--warm` to test opening the mobile window from an already running desktop instance.

Add `--labs` to the connected mobile probe to open the window from **Settings → Labs** and check the selected viewport.

After a production build, run `npm run probe:mobile --workspace budget-terminal-desktop` and `npm run probe:telegram --workspace budget-terminal-desktop`. Check real Android and iOS browsers in both orientations, including browser chrome, the on-screen keyboard, and safe areas. Presets are examples; the layout responds continuously to available space without identifying a phone model.
