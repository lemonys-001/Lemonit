/**
 * Lemonit desktop shell (Electron main process).
 *
 * The entire editor is the same web build that runs in the browser. We serve
 * it from a custom `lemonit://` scheme registered as a *standard, secure*
 * origin. That gives us:
 *   - a STABLE origin across launches  -> IndexedDB projects/media persist
 *   - a secure context                 -> WebCodecs, WebGPU, getUserMedia work
 *   - no network port, no localhost    -> nothing leaves the machine
 *
 * There is no backend: the protocol handler just reads files bundled in the
 * app (dist/). All editing, encoding and AI run locally, exactly like the PWA.
 */
'use strict';

const { app, BrowserWindow, shell, session, Menu, protocol } = require('electron');
const path = require('node:path');
const { createProtocolHandler } = require('./serve.cjs');

const DIST = path.join(__dirname, 'dist');
const SCHEME = 'lemonit';
const APP_ID = 'com.lemonit.app';
const serve = createProtocolHandler(DIST);

// Must be registered before app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
]);

let mainWindow = null;

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [isMac ? { role: 'close' } : { role: 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' }, { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }])],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Lemonit on GitHub',
          click: () => shell.openExternal('https://github.com/lemonys-001/Lemonit'),
        },
        {
          label: 'About Lemonit',
          click: () => {
            const { dialog } = require('electron');
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About Lemonit',
              message: 'Lemonit ' + app.getVersion(),
              detail: 'A free, local-first video editor.\nNo backend, no accounts, no watermark.\nEverything runs on your device.',
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0b0d10',
    title: 'Lemonit',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    autoHideMenuBar: !app.isPackaged ? false : process.platform !== 'darwin',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false, // keep encoding/AI running when unfocused
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  // Open external links in the user's browser, never inside the editor.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(SCHEME + '://')) e.preventDefault();
  });

  mainWindow.loadURL(`${SCHEME}://app/`);
}

// ---- single instance -------------------------------------------------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.setName('Lemonit');
  app.setAppUserModelId(APP_ID);

  // WebGPU is behind a flag on Linux; harmless elsewhere. The app falls back
  // to wasm CPU automatically when WebGPU is unavailable.
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');

  app.whenReady().then(() => {
    protocol.handle(SCHEME, serve);

    // Grant the microphone (voiceover recording); deny everything else.
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
      cb(permission === 'media' || permission === 'clipboard-sanitized-write');
    });

    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
