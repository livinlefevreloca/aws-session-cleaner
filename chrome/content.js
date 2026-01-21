// Content script to detect AWS session expiration (Chrome)
(function() {
  'use strict';

  // Extract AWS account ID from the page
  function extractAccountId() {

    // Try the most specific selector first: account-label with format "Name (123456789012)" or "Name (1234-5678-9012)"
    // This works even when modal is covering the page
    const accountLabel = document.querySelector('[data-testid="account-label"]');
    if (accountLabel) {
      const text = accountLabel.innerText || accountLabel.textContent || '';
      // Match 12 digits in parentheses with optional hyphens: "Account Name (123456789012)" or "Name (1234-5678-9012)"
      const match = text.match(/\((\d{4})-?(\d{4})-?(\d{4})\)/);
      if (match) {
        const accountId = match[1] + match[2] + match[3];
        return accountId;
      }
    }

    // Try to get account ID from URL path (many AWS services include it)
    const urlMatch = window.location.href.match(/account[=\/](\d{12})/i);
    if (urlMatch) {
      return urlMatch[1];
    }

    // Search ALL elements with data-testid attributes (even hidden ones)
    const allTestIds = document.querySelectorAll('[data-testid]');
    for (const element of allTestIds) {
      const text = element.textContent || '';
      const match = text.match(/\((\d{4})-?(\d{4})-?(\d{4})\)/);
      if (match) {
        const accountId = match[1] + match[2] + match[3];
        return accountId;
      }
    }

    // Try to get from the account selector in the header (even if hidden)
    const accountSelectors = [
      '[data-testid="account-detail-menu"]',
      '#awsc-username-menu-button',
      '.awsc-username-menu-button',
      '[data-testid="awsc-nav-account-menu-button"]',
      '#nav-usernameMenu',
      '[id*="account"]',
      '[class*="account"]'
    ];

    for (const selector of accountSelectors) {
      const elements = document.querySelectorAll(selector);
      for (const element of elements) {
        const text = element.textContent || '';
        const match = text.match(/(\d{12})/);
        if (match) {
          return match[1];
        }
      }
    }

    // Search entire DOM for 12-digit numbers with optional hyphens (using textContent to get hidden elements too)
    const allText = document.body.textContent || '';
    // Find all 12-digit numbers with or without hyphens
    const allMatches = allText.match(/\d{4}-?\d{4}-?\d{4}/g);
    if (allMatches && allMatches.length > 0) {
      for (const match of allMatches) {
        const cleaned = match.replace(/-/g, '');
        // AWS account IDs don't start with 0
        if (cleaned[0] !== '0') {
          return cleaned;
        }
      }
    }

    return null;
  }

  // Check if the "You have been signed out" modal is present
  function checkForSignOutModal() {
    // Look for the specific text in the modal
    const bodyText = document.body.innerText || document.body.textContent;

    // Check for the exact modal text
    if (bodyText.includes('You have been signed out') ||
        bodyText.includes('You\'ve been signed out of the AWS console')) {
      return true;
    }

    // Also check for the modal dialog element itself
    const modalElements = document.querySelectorAll('[role="dialog"], .awsui-modal, .modal');
    for (const modal of modalElements) {
      const modalText = modal.innerText || modal.textContent;
      if (modalText.includes('You have been signed out') ||
          modalText.includes('signed out of the AWS console')) {
        return true;
      }
    }

    return false;
  }

  // Check if extension context is still valid
  function isExtensionContextValid() {
    try {
      return chrome.runtime && chrome.runtime.id !== undefined;
    } catch (err) {
      return false;
    }
  }

  // Check if we're on the SSO sign-in page
  function isOnSSOSignInPage() {
    return window.location.hostname.endsWith('.awsapps.com') &&
           window.location.pathname.startsWith('/start');
  }

  // Check if we're on the signin.aws.amazon.com expired session page
  function isOnExpiredSignInPage() {
    if (!window.location.hostname.includes('signin.aws.amazon.com')) {
      return false;
    }

    // Look for the specific expired session content
    const contentDiv = document.getElementById('content');
    if (contentDiv) {
      const h2 = contentDiv.querySelector('h2');
      if (h2 && h2.textContent.includes('Amazon Web Services Sign In')) {
        const bodyText = contentDiv.textContent || contentDiv.innerText;
        if (bodyText.includes('Your session has expired')) {
          return true;
        }
      }
    }

    return false;
  }

  // Check if we were redirected to a sign-in page
  function isOnSignInPage() {
    const url = window.location.href;
    return url.includes('signin.aws.amazon.com') ||
           url.includes('console.aws.amazon.com/console/home') && url.includes('state=') ||
           isOnSSOSignInPage();
  }

  // Notify background script about session state
  function notifySessionExpired(reason) {
    if (!isExtensionContextValid()) return;

    const accountId = extractAccountId();
    try {
      chrome.runtime.sendMessage({
        type: 'SESSION_EXPIRED',
        url: window.location.href,
        reason: reason,
        accountId: accountId
      }).catch(err => {
        // Silently ignore errors (extension may have been reloaded)
      });
    } catch (err) {
      // Extension context invalidated - ignore
    }
  }

  // Notify background script about successful sign-in
  function notifySignInSuccess(accountId) {
    if (!isExtensionContextValid()) return;

    // If accountId is provided, use it (from stability check)
    // Otherwise extract it fresh
    const finalAccountId = accountId || extractAccountId();
    if (finalAccountId) {
      try {
        chrome.runtime.sendMessage({
          type: 'SIGN_IN_SUCCESS',
          url: window.location.href,
          accountId: finalAccountId
        }).catch(err => {
          // Silently ignore errors (extension may have been reloaded)
        });
      } catch (err) {
        // Extension context invalidated - ignore
      }
    }
  }

  // Report account ID to background (so it's stored before expiration)
  function reportAccountId(accountId) {
    if (!isExtensionContextValid()) return;

    if (accountId) {
      try {
        chrome.runtime.sendMessage({
          type: 'ACCOUNT_ID_DETECTED',
          url: window.location.href,
          accountId: accountId
        }).catch(err => {
          // Silently ignore errors (extension may have been reloaded)
        });
      } catch (err) {
        // Extension context invalidated - ignore
      }
    }
  }

  // Track previous session state
  let lastKnownState = null; // 'expired', 'signin', 'valid'
  let lastReportedAccountId = null;
  let isFreshSignIn = false;
  let freshSignInCheckDone = false;
  let hasReportedExpired = false; // Once expired, never send SIGN_IN_SUCCESS
  let lastExtractedAccountId = null;
  let accountIdStableCount = 0;
  let freshSignInStartTime = 0; // Track when we became a fresh sign-in

  // Check session status
  async function checkSessionStatus() {
    // Check if this is a fresh sign-in tab (only once)
    if (!freshSignInCheckDone) {
      if (!isExtensionContextValid()) {
        freshSignInCheckDone = true;
        return;
      }

      try {
        const response = await chrome.runtime.sendMessage({ type: 'IS_FRESH_SIGNIN' });
        isFreshSignIn = response.isFresh;
        freshSignInCheckDone = true;
        if (isFreshSignIn) {
          freshSignInStartTime = Date.now();
        }
      } catch (err) {
        freshSignInCheckDone = true;
      }
    }

    // Check for expired signin page first (immediate close)
    const isExpiredSignIn = isOnExpiredSignInPage();
    if (isExpiredSignIn) {
      if (isExtensionContextValid()) {
        try {
          chrome.runtime.sendMessage({
            type: 'CLOSE_TAB_IMMEDIATELY',
            reason: 'expired_signin_page'
          }).catch(err => {
            // Silently ignore errors (extension may have been reloaded)
          });
        } catch (err) {
          // Extension context invalidated - ignore
        }
      }
      return;
    }

    // ALWAYS extract account ID first, regardless of page state
    const accountId = extractAccountId();
    const isExpired = checkForSignOutModal();
    const isSignInPage = isOnSignInPage();

    // Always report account ID to background (even if expired, so background knows before expiration)
    if (accountId && accountId !== lastReportedAccountId) {
      reportAccountId(accountId);
      lastReportedAccountId = accountId;
    }

    // SPECIAL CASE: Fresh sign-in tabs with account ID
    // These tabs may show expired modal immediately but are actually signing in
    // But we need to wait for the account ID to be STABLE (same value 2+ times)
    // AND we need to wait 3 seconds for the NEW account to load (not the old cached one)
    if (isFreshSignIn && lastKnownState !== 'valid') {
      const timeSinceStart = Date.now() - freshSignInStartTime;

      // Wait at least 3 seconds before starting to check account IDs
      // This gives time for the page to load the NEW account, not the old cached one
      if (timeSinceStart < 3000) {
        return;
      }

      if (!accountId) {
        return;
      }

      // Check if account ID is stable
      if (accountId === lastExtractedAccountId) {
        accountIdStableCount++;

        // Only send SIGN_IN_SUCCESS if we've seen the same account ID at least 2 times
        if (accountIdStableCount >= 2) {
          notifySignInSuccess(accountId); // Pass the stable account ID
          lastKnownState = 'valid';
          isFreshSignIn = false; // Only send once
          return;
        }
      } else {
        // Account ID changed, reset counter
        lastExtractedAccountId = accountId;
        accountIdStableCount = 1;
      }
      // Don't process further, wait for stable account ID
      return;
    }

    // If expired, notify and stop
    if (isExpired) {
      if (!hasReportedExpired) {
        notifySessionExpired('modal_detected');
        hasReportedExpired = true;
      }
      lastKnownState = 'expired';
      return;
    }

    // If on sign-in page, notify and stop
    if (isSignInPage) {
      if (!hasReportedExpired) {
        notifySessionExpired('signin_redirect');
        hasReportedExpired = true;
      }
      lastKnownState = 'signin';
      return;
    }

    // Page is VALID (no modal, not sign-in page)
    // Send SIGN_IN_SUCCESS only when transitioning to valid state
    // BUT NEVER if this tab has already reported as expired
    if (accountId && lastKnownState !== 'valid' && !hasReportedExpired) {
      notifySignInSuccess(accountId); // Pass the extracted account ID
    }

    lastKnownState = 'valid';
  }

  // Run multiple checks with delays to catch account ID as it loads
  setTimeout(checkSessionStatus, 500);
  setTimeout(checkSessionStatus, 1500);
  setTimeout(checkSessionStatus, 3000);
  setTimeout(checkSessionStatus, 5000);

  // Set up a MutationObserver to watch for the modal appearing and DOM changes
  const observer = new MutationObserver((mutations) => {
    checkSessionStatus();
  });

  // Start observing the document with configured parameters
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Also check periodically (in case modal appears without DOM changes or account ID loads late)
  setInterval(checkSessionStatus, 2000);

  // Listen for messages from background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'CHECK_SESSION') {
      checkSessionStatus();
    } else if (message.type === 'GET_ACCOUNT_ID') {
      // Return the current account ID
      sendResponse({ accountId: extractAccountId() });
    }
  });
})();
