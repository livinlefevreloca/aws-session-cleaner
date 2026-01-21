// Background service worker for AWS Session Cleaner (Chrome)

// Default settings
const DEFAULT_SETTINGS = {
  sweepInterval: 5, // minutes
  autoClose: true,
  showNotifications: true,
  logActivity: true
};

let settings = { ...DEFAULT_SETTINGS };

// Track account IDs for all AWS tabs (so we know the account before expiration)
// Map: tabId -> accountId
const tabAccountIds = new Map();

// Track tabs that have been identified as having expired sessions
// Map: tabId -> { accountId: string, timeoutId: number }
// Note: In a service worker, we need to persist this in storage (without timeoutIds)
let expiredTabs = new Map();

// Track tabs that are fresh sign-ins (navigated from SSO portal)
// Set: tabId
const freshSignInTabs = new Set();

// Load expired tabs from storage
async function loadExpiredTabs() {
  try {
    const result = await chrome.storage.local.get('expiredTabs');
    if (result.expiredTabs) {
      // Convert array back to Map (timeoutIds won't be restored, they'll be recreated if needed)
      expiredTabs = new Map(result.expiredTabs.map(item => [item.tabId, { accountId: item.accountId, timeoutId: null }]));
    }
  } catch (error) {
    log(`Error loading expired tabs: ${error.message}`);
  }
}

// Save expired tabs to storage
async function saveExpiredTabs() {
  try {
    // Convert Map to array for storage (excluding timeoutIds which can't be serialized)
    const tabsArray = Array.from(expiredTabs.entries()).map(([tabId, data]) => ({
      tabId,
      accountId: data.accountId
    }));
    await chrome.storage.local.set({ expiredTabs: tabsArray });
  } catch (error) {
    log(`Error saving expired tabs: ${error.message}`);
  }
}

// AWS-related URL patterns
function isAWSConsoleURL(url) {
  if (!url) return false;
  return url.includes('console.aws.amazon.com') ||
         url.includes('.console.aws.amazon.com') ||
         url.includes('.amazonaws.com') ||
         url.includes('signin.aws.amazon.com');
}

// Log activity if enabled
function log(message) {
  if (settings.logActivity) {
    console.log(`[AWS Session Cleaner] ${message}`);
  }
}

// Refresh a tab
async function refreshTab(tabId, reason = 'User signed back in') {
  try {
    const tab = await chrome.tabs.get(tabId);
    log(`Refreshing tab ${tabId}: ${tab.url} (${reason})`);

    if (settings.showNotifications) {
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icon.png',
        title: 'AWS Session Cleaner',
        message: `Refreshing tab: ${new URL(tab.url).hostname}`
      });
    }

    // Clear timeout if exists, but DON'T delete from expiredTabs yet
    // Keep it there until it successfully sends SIGN_IN_SUCCESS
    // This way, if a different account signs in before the refresh completes,
    // we'll still have this tab in the list to close
    const expiredTab = expiredTabs.get(tabId);
    if (expiredTab && expiredTab.timeoutId) {
      clearTimeout(expiredTab.timeoutId);
      expiredTab.timeoutId = null; // Clear but don't delete
    }

    await chrome.tabs.reload(tabId);
    log(`Tab ${tabId} refreshed, keeping in expiredTabs until it sends SIGN_IN_SUCCESS`);
  } catch (error) {
    log(`Error refreshing tab ${tabId}: ${error.message}`);
    expiredTabs.delete(tabId);
    await saveExpiredTabs();
  }
}

// Close a tab
async function closeTab(tabId, reason) {
  try {
    const tab = await chrome.tabs.get(tabId);
    log(`Closing tab ${tabId}: ${tab.url} (Reason: ${reason})`);

    if (settings.showNotifications) {
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icon.png',
        title: 'AWS Session Cleaner',
        message: `Closed expired session tab: ${new URL(tab.url).hostname}`
      });
    }

    // Clear timeout if exists
    const expiredTab = expiredTabs.get(tabId);
    if (expiredTab && expiredTab.timeoutId) {
      clearTimeout(expiredTab.timeoutId);
    }

    await chrome.tabs.remove(tabId);
    expiredTabs.delete(tabId);
    await saveExpiredTabs();
  } catch (error) {
    log(`Error closing tab ${tabId}: ${error.message}`);
    expiredTabs.delete(tabId); // Remove from tracking if tab no longer exists
    await saveExpiredTabs();
  }
}

// Check a single tab for expired session
async function checkTab(tab) {
  if (!tab || !tab.id || !isAWSConsoleURL(tab.url)) {
    return;
  }

  try {
    // Send message to content script to check session
    await chrome.tabs.sendMessage(tab.id, { type: 'CHECK_SESSION' });
  } catch (error) {
    // Content script might not be loaded yet or tab might be closed
    log(`Could not check tab ${tab.id}: ${error.message}`);
  }
}

// Sweep all AWS console tabs
async function sweepAWSTabs() {
  log('Starting periodic sweep of AWS console tabs');

  try {
    const tabs = await chrome.tabs.query({});
    const awsTabs = tabs.filter(tab => isAWSConsoleURL(tab.url));

    log(`Found ${awsTabs.length} AWS console tabs`);

    for (const tab of awsTabs) {
      await checkTab(tab);
    }
  } catch (error) {
    log(`Error during sweep: ${error.message}`);
  }
}

// Track navigation to detect fresh sign-ins from SSO portal
chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return; // Only track main frame navigation

  const { tabId, url, transitionType, transitionQualifiers } = details;

  // Check if this is a navigation from SSO portal to AWS console
  if (isAWSConsoleURL(url)) {
    // Only mark as fresh sign-in if this tab is NOT already tracked as expired
    // If it's already expired, it's not a fresh sign-in, just a page reload/mutation
    if (!expiredTabs.has(tabId)) {
      // Mark this tab as a fresh sign-in for the next 15 seconds
      freshSignInTabs.add(tabId);
      log(`Tab ${tabId} marked as fresh sign-in (navigated to AWS console)`);

      // Remove the mark after 15 seconds (sign-in should complete by then)
      setTimeout(() => {
        freshSignInTabs.delete(tabId);
        log(`Tab ${tabId} fresh sign-in mark expired`);
      }, 15000);
    } else {
      log(`Tab ${tabId} navigated to AWS console but is already expired, NOT marking as fresh sign-in`);
    }
  }
});

// Handle messages from content scripts
chrome.runtime.onMessage.addListener(async (message, sender, sendResponse) => {
  if (message.type === 'CLOSE_TAB_IMMEDIATELY') {
    // Close tab immediately (e.g., expired signin page)
    const tabId = sender.tab.id;
    log(`*** CLOSE_TAB_IMMEDIATELY received for tab ${tabId}, reason: ${message.reason} ***`);
    closeTab(tabId, message.reason);
  } else if (message.type === 'IS_FRESH_SIGNIN') {
    // Check if this tab is a fresh sign-in
    const isFresh = freshSignInTabs.has(sender.tab.id);
    sendResponse({ isFresh });
    return true; // Keep channel open for async response
  } else if (message.type === 'ACCOUNT_ID_DETECTED') {
    const tabId = sender.tab.id;
    const accountId = message.accountId;
    if (accountId) {
      log(`Account ID detected in tab ${tabId}: ${accountId}`);
      tabAccountIds.set(tabId, accountId);
    }
  } else if (message.type === 'SESSION_EXPIRED') {
    const tabId = sender.tab.id;
    // Use the stored account ID (from before expiration) instead of trying to extract it from expired page
    const accountId = tabAccountIds.get(tabId) || message.accountId;
    log(`*** SESSION_EXPIRED detected in tab ${tabId}, account: ${accountId || 'unknown'}, reason: ${message.reason} ***`);

    if (settings.autoClose) {
      // Set a timeout to close the tab if no sign-in happens within 30 seconds
      const timeoutId = setTimeout(() => {
        if (expiredTabs.has(tabId)) {
          log(`Tab ${tabId} timeout reached with no sign-in, closing`);
          closeTab(tabId, 'timeout_no_signin');
        }
      }, 30000); // 30 seconds

      // Track this expired tab with its account ID and timeout
      expiredTabs.set(tabId, { accountId, timeoutId });
      log(`Expired tabs tracking: ${Array.from(expiredTabs.entries()).map(([id, data]) => `tab ${id}: ${data.accountId}`).join(', ')}`);
      saveExpiredTabs();
    }
  } else if (message.type === 'SIGN_IN_SUCCESS') {
    const signedInAccountId = message.accountId;
    const signedInTabId = sender.tab.id;
    log(`*** Sign-in SUCCESS detected for account: ${signedInAccountId} in tab ${signedInTabId} ***`);

    // Remove this tab from expiredTabs if it was there (e.g., after being refreshed)
    if (expiredTabs.has(signedInTabId)) {
      log(`Tab ${signedInTabId} successfully signed in, removing from expired tabs`);
      expiredTabs.delete(signedInTabId);
      await saveExpiredTabs();
    }

    if (!settings.autoClose) {
      return;
    }

    // Wait 0.5 seconds to ensure sign-in is fully complete
    log(`Waiting 0.5 seconds before processing expired tabs...`);
    log(`Current expired tabs: ${Array.from(expiredTabs.entries()).map(([id, data]) => `tab ${id}: ${data.accountId}`).join(', ')}`);
    setTimeout(() => {
      log(`Processing expired tabs for sign-in to account ${signedInAccountId}`);
      log(`Expired tabs at processing time: ${Array.from(expiredTabs.entries()).map(([id, data]) => `tab ${id}: ${data.accountId}`).join(', ')}`);

      // Process all expired tabs
      const tabsToRefresh = [];
      const tabsToClose = [];

      for (const [tabId, tabData] of expiredTabs.entries()) {
        log(`Evaluating tab ${tabId}: has accountId="${tabData.accountId}", signedIn="${signedInAccountId}"`);
        if (tabData.accountId === signedInAccountId) {
          // Same account - refresh the tab
          log(`✓ Tab ${tabId} MATCHES signed-in account (${signedInAccountId}), will REFRESH`);
          tabsToRefresh.push(tabId);
        } else if (tabData.accountId && tabData.accountId !== signedInAccountId) {
          // Different account - close the tab
          log(`✗ Tab ${tabId} is DIFFERENT account (${tabData.accountId} vs ${signedInAccountId}), will CLOSE`);
          tabsToClose.push(tabId);
        } else {
          log(`? Tab ${tabId} has unknown account ID, leaving for timeout`);
        }
        // If accountId is null/unknown, leave it for timeout
      }

      log(`Summary: ${tabsToRefresh.length} tabs to refresh, ${tabsToClose.length} tabs to close`);

      // Refresh tabs from the same account
      for (const tabId of tabsToRefresh) {
        refreshTab(tabId, `Signed back into account ${signedInAccountId}`);
      }

      // Close tabs from different accounts
      for (const tabId of tabsToClose) {
        const tabData = expiredTabs.get(tabId);
        closeTab(tabId, `Switched from account ${tabData.accountId} to ${signedInAccountId}`);
      }
    }, 500);
  }
});

// Set up periodic sweep alarm
function setupAlarm() {
  chrome.alarms.clear('sweepAWSTabs');
  chrome.alarms.create('sweepAWSTabs', {
    periodInMinutes: settings.sweepInterval
  });
  log(`Sweep alarm set to run every ${settings.sweepInterval} minutes`);
}

// Handle alarm events
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sweepAWSTabs') {
    sweepAWSTabs();
  }
});

// Clean up when tabs are closed
chrome.tabs.onRemoved.addListener((tabId) => {
  const tabData = expiredTabs.get(tabId);
  if (tabData && tabData.timeoutId) {
    clearTimeout(tabData.timeoutId);
  }
  if (expiredTabs.has(tabId)) {
    expiredTabs.delete(tabId);
    saveExpiredTabs();
  }
  tabAccountIds.delete(tabId);
  freshSignInTabs.delete(tabId);
});

// Load settings
async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get('settings');
    if (stored.settings) {
      settings = { ...DEFAULT_SETTINGS, ...stored.settings };
      log('Settings loaded');
    }
    setupAlarm();
  } catch (error) {
    log(`Error loading settings: ${error.message}`);
    setupAlarm();
  }
}

// Listen for settings changes
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.settings) {
    settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
    log('Settings updated');
    setupAlarm();
  }
});

// Initialize on service worker startup
log('AWS Session Cleaner service worker starting');
loadExpiredTabs().then(() => {
  loadSettings();
  // Run initial sweep after a short delay
  setTimeout(sweepAWSTabs, 10000); // 10 seconds after startup
});
