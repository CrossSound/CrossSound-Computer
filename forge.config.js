const path = require('path')

/** @type {import('@electron-forge/shared-types').ForgeConfig} */
module.exports = {
  packagerConfig: {
    name: 'CrossSound',
    executableName: 'crosssound',
    // icon: provide platform-specific files (icons/icon.ico, icons/icon.icns, icons/icon.png)
    // to enable app icons. Currently only icons/tray.png exists.
    asar: true,
    // castLabs' Widevine (+wvcus) Electron builds are NOT on the official electron
    // mirror, so @electron/get 404s on github.com/electron/electron during packaging.
    // Point it at castlabs/electron-releases so it fetches the right binary.
    download: {
      mirrorOptions: {
        mirror: 'https://github.com/castlabs/electron-releases/releases/download/',
        customDir: 'v{{ version }}',
      },
    },
    ignore: [
      /^\/android/,
      /^\/src/,           // all TypeScript source — compiled output is in dist/
      /^\/reference/,
      /^\/scripts/,
      /^\/capacitor\.config\.json$/,
      /^\/tsconfig\.json$/,
      /^\/\.env/,
      /^\/package-lock\.json$/,
      /^\/forge\.config\.js$/,
    ],
  },

  rebuildConfig: {},

  makers: [
    // ── Windows ────────────────────────────────────────────────────────────────
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: {
        name: 'CrossSound',
        // setupIcon: path.resolve(__dirname, 'icons/icon.ico'), // add icon.ico to enable
      },
    },

    // ── macOS ──────────────────────────────────────────────────────────────────
    {
      name: '@electron-forge/maker-dmg',
      platforms: ['darwin'],
      config: {
        format: 'ULFO',
        // icon: path.resolve(__dirname, 'icons/icon.icns'), // add icon.icns to enable
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },

    // ── Linux (Debian/Ubuntu, RPM, and AppImage for Arch + all others) ─────────
    {
      name: '@electron-forge/maker-deb',
      platforms: ['linux'],
      config: {
        options: {
          name: 'crosssound',
          productName: 'CrossSound',
          maintainer: 'RedLintu16',
          icon: path.resolve(__dirname, 'icons/tray.png'),
        },
      },
    },
    {
      name: '@electron-forge/maker-rpm',
      platforms: ['linux'],
      config: {
        options: {
          name: 'crosssound',
          productName: 'CrossSound',
          icon: path.resolve(__dirname, 'icons/tray.png'),
        },
      },
    },
    {
      // AppImage runs on any Linux distro including Arch Linux
      name: '@reforged/maker-appimage',
      platforms: ['linux'],
      config: {
        options: {
          name: 'CrossSound',
          icon: path.resolve(__dirname, 'icons/tray.png'),
        },
      },
    },
  ],

  hooks: {
    // Full production build: compile TS, copy + obfuscate renderer, minify dist/
    generateAssets: async () => {
      const { execSync } = require('child_process')
      execSync('npm run build:prod', { stdio: 'inherit' })
    },
  },
}
