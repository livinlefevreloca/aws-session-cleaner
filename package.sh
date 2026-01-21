#!/bin/bash

# Package both Firefox and Chrome extensions

EXTENSION_NAME="aws-session-cleaner"
VERSION="1.0.0"

echo "Packaging ${EXTENSION_NAME} v${VERSION}..."
echo ""

# Package Firefox extension
echo "Building Firefox extension..."
cd firefox
rm -f "../${EXTENSION_NAME}-firefox.xpi"
zip -r "../${EXTENSION_NAME}-firefox.xpi" \
  manifest.json \
  background.js \
  content.js \
  options.html \
  options.js \
  icon.png \
  icon.svg \
  -x ".*"
cd ..
echo "✓ Firefox package created: ${EXTENSION_NAME}-firefox.xpi"

# Package Chrome extension
echo "Building Chrome extension..."
cd chrome
rm -f "../${EXTENSION_NAME}-chrome.zip"
zip -r "../${EXTENSION_NAME}-chrome.zip" \
  manifest.json \
  background.js \
  content.js \
  options.html \
  options.js \
  icon.png \
  icon.svg \
  -x ".*"
cd ..
echo "✓ Chrome package created: ${EXTENSION_NAME}-chrome.zip"

echo ""
echo "Installation:"
echo ""
echo "Firefox:"
echo "  1. Open about:debugging#/runtime/this-firefox"
echo "  2. Click 'Load Temporary Add-on'"
echo "  3. Select firefox/manifest.json"
echo ""
echo "Chrome:"
echo "  1. Open chrome://extensions/"
echo "  2. Enable 'Developer mode'"
echo "  3. Click 'Load unpacked'"
echo "  4. Select the chrome/ directory"
echo ""
echo "For more details, see README.md"
