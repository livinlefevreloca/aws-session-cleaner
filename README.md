# AWS Session Cleaner

## NOTE: The extension was entirely written with claude code. I have not thourghly read through the code though I have used extensively in my day to day.

A browser extension for Firefox and Chrome that automatically detects and closes AWS console tabs with expired sessions.

## Problem

When using AWS SSO for authentication:
- Switching between accounts invalidates sessions in all open tabs
- Sessions expire after a certain period
- You end up with many tabs showing the "You have been signed out" message

## Solution

This extension automatically:
- Detects when AWS console tabs have expired sessions
- Closes those tabs immediately when you switch accounts
- Runs periodic sweeps to clean up expired sessions
- Shows notifications when tabs are closed (optional)

## Features

- **Automatic Detection**: Detects the "You have been signed out" modal
- **Redirect Detection**: Catches redirects to SSO sign-in pages
- **Periodic Sweeps**: Configurable interval (default: 5 minutes)
- **Instant Cleanup**: Closes tabs immediately when switching accounts
- **Notifications**: Optional notifications when tabs are closed
- **Configurable**: Customize behavior through options page
- **Cross-Browser Support**: Available for both Firefox and Chrome

## Repository Structure

```
aws-session-cleaner/
├── firefox/          # Firefox extension (Manifest V2)
│   ├── manifest.json
│   ├── background.js
│   ├── content.js
│   ├── options.js
│   ├── options.html
│   ├── icon.png
│   └── icon.svg
├── chrome/           # Chrome extension (Manifest V3)
│   ├── manifest.json
│   ├── background.js  (service worker)
│   ├── content.js
│   ├── options.js
│   ├── options.html
│   ├── icon.png
│   └── icon.svg
├── package.sh        # Build script
└── README.md         # This file
```

## Installation

This repository contains two versions of the extension:
- `firefox/` - Firefox extension (Manifest V2)
- `chrome/` - Chrome extension (Manifest V3)

### Firefox Installation

#### Development Mode

1. Clone or download this repository
2. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`
3. Click "Load Temporary Add-on"
4. Navigate to the `firefox/` directory and select `manifest.json`


### Chrome Installation

#### Development Mode

1. Clone or download this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable "Developer mode" (toggle in top-right corner)
4. Click "Load unpacked"
5. Navigate to and select the `chrome/` directory

## Configuration

Click the extension icon or go to Add-ons → AWS Session Cleaner → Options to configure:

- **Sweep Interval**: How often to check all AWS tabs (1-60 minutes, default: 5)
- **Auto-close**: Enable/disable automatic tab closing (default: enabled)
- **Show Notifications**: Display notifications when tabs are closed (default: enabled)
- **Log Activity**: Log extension activity to browser console for debugging (default: enabled)

## How It Works

1. **Content Script**: Injected into all AWS console pages, monitors for:
   - The "You have been signed out" modal dialog
   - Redirects to SSO sign-in pages
   - DOM changes that might indicate session expiration

2. **Background Script**: Manages tab lifecycle:
   - Receives notifications from content scripts
   - Closes tabs with expired sessions
   - Runs periodic sweeps of all AWS tabs
   - Handles configuration and settings

3. **Detection Methods**:
   - Checks for specific text: "You have been signed out"
   - Monitors for redirects to any `*.awsapps.com/start` SSO page
   - Watches for redirects to AWS sign-in pages

## Permissions

The extension requires these permissions:

- `tabs`: To list and close tabs
- `storage`: To save settings
- `alarms`: For periodic sweep scheduling
- `notifications`: To display notifications when tabs are closed
- Host permissions for AWS domains (console.aws.amazon.com, *.amazonaws.com, *.awsapps.com)

## Debugging

Enable "Log Activity" in the options page, then:

1. Open the browser console (F12)
2. Look for messages prefixed with `[AWS Session Cleaner]`
3. Check the extension debugging page:
   - Firefox: `about:debugging#/runtime/this-firefox`
   - Chrome: `chrome://extensions/` (click "Inspect views" under the extension)

## Customization

The extension works with all AWS SSO domains (`*.awsapps.com`) out of the box. If you need to customize behavior:

1. Edit `options.html` to add new configuration options
2. Edit `background.js` to modify tab closing behavior or add new URL patterns
3. Edit `content.js` to adjust session detection logic

## Privacy

This extension:
- Does not collect or transmit any data
- Only operates on AWS-related domains
- All processing happens locally in your browser
- Settings are stored locally using the browser's storage API

## License

MIT License - Feel free to modify and distribute
