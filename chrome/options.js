// Options page script (Chrome)
(function() {
  'use strict';

  const DEFAULT_SETTINGS = {
    sweepInterval: 5,
    autoClose: true,
    showNotifications: true,
    logActivity: true
  };

  // Load settings
  async function loadSettings() {
    try {
      const stored = await chrome.storage.local.get('settings');
      const settings = stored.settings || DEFAULT_SETTINGS;

      document.getElementById('sweepInterval').value = settings.sweepInterval;
      document.getElementById('autoClose').checked = settings.autoClose;
      document.getElementById('showNotifications').checked = settings.showNotifications;
      document.getElementById('logActivity').checked = settings.logActivity;
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  }

  // Save settings
  async function saveSettings() {
    const settings = {
      sweepInterval: parseInt(document.getElementById('sweepInterval').value, 10),
      autoClose: document.getElementById('autoClose').checked,
      showNotifications: document.getElementById('showNotifications').checked,
      logActivity: document.getElementById('logActivity').checked
    };

    try {
      await chrome.storage.local.set({ settings });

      // Show success message
      const status = document.getElementById('saveStatus');
      status.style.display = 'block';
      setTimeout(() => {
        status.style.display = 'none';
      }, 3000);
    } catch (error) {
      console.error('Error saving settings:', error);
      alert('Error saving settings. Please try again.');
    }
  }

  // Initialize
  document.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    document.getElementById('save').addEventListener('click', saveSettings);
  });
})();
