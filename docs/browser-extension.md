# NovaDownload Browser Extension Integration

The browser extension integrates Google Chrome and Mozilla Firefox with the NovaDownload desktop application.

## Communication Architecture

```
[ Web Browser ]
      |
 (Right-Click Context Menu / Popup Download)
      |
      v
[ Background Service Worker ]
      |
 (HTTP POST http://127.0.0.1:64123/api/v1/download)
      |
      v
[ NovaDownload Axum Bridge ]
      |
 (Tauri Event: browser:download_received)
      |
      v
[ Desktop React UI: Add Download Dialog ]
```

## Installing the extension

The built extension ships **inside the desktop installer** as Tauri resources
(`extensions/chrome`, `extensions/firefox` in the app's resource directory),
and each GitHub release also attaches `novadownload-extension-chrome.zip` and
`novadownload-extension-firefox.zip`.

On first launch the app shows an "Add the Browser Extension" setup dialog
(also reachable later from **Settings > Browser Bridge > Add / load browser
extension…**) with the exact bundled folder path for this computer, plus
Copy path / Open folder buttons.

Browsers do not let apps install extensions silently, so one manual step is
required until the extension is published on the Chrome Web Store / Firefox
Add-ons:

- **Chrome / Edge / Brave:** open `chrome://extensions` (or
  `edge://extensions` / `brave://extensions`), enable **Developer mode**,
  click **Load unpacked**, and select the bundled `extensions/chrome` folder.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click
  **Load Temporary Add-on…**, and select `manifest.json` inside the bundled
  `extensions/firefox` folder. Firefox removes temporary add-ons on restart,
  so this must be repeated after restarting Firefox (a signed/store build
  would be permanent).

## Features
1. **Context Menu**: Right-click links or media elements to download instantly with NovaDownload.
2. **Media Sniffing**: Inspects active web pages for `<video>` and `<audio>` stream URLs.
3. **Authentication**: Uses a local bearer token stored in desktop settings to secure IPC communication.
