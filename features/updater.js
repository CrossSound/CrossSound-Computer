const { autoUpdater } = require('electron-updater');
const { dialog, app } = require('electron');

const CDN_BASE = 'https://cdn.redlintu16.com/Downloads/CrossSoundDownload/Latest';

autoUpdater.setFeedURL({ provider: 'generic', url: CDN_BASE });
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.logger = null;

autoUpdater.on('checking-for-update', () => console.log('[updater] Checking for updates...'));
autoUpdater.on('update-not-available', () => console.log('[updater] Up to date.'));
autoUpdater.on('update-available', (info) => console.log('[updater] Update available:', info.version));
autoUpdater.on('download-progress', (p) => console.log(`[updater] Downloading: ${Math.round(p.percent)}%`));
autoUpdater.on('error', (err) => console.error('[updater] Error:', err.message));

autoUpdater.on('update-downloaded', (info) => {
  dialog.showMessageBox({
    type: 'info',
    title: 'Update Ready',
    message: `CrossSound ${info.version} is ready to install.`,
    detail: 'Restart now to apply the update, or it will install automatically next time you launch.',
    buttons: ['Restart Now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  }).then(({ response }) => {
    if (response === 0) autoUpdater.quitAndInstall();
  });
});

function checkForUpdates() {
  if (app.isPackaged) {
    autoUpdater.checkForUpdates();
  } else {
    console.log('[updater] Skipping update check in dev mode.');
  }
}

module.exports = { checkForUpdates };
