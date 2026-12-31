const { app, BrowserWindow, Menu, dialog, shell, nativeTheme } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { readSettings, writeJson, appUrl } = require('./lib.cjs');

app.setName('AI C2M Studio');
nativeTheme.themeSource = 'dark';
app.setAppUserModelId('com.aic2m.studio');
if (process.env.STUDIO_DESKTOP_USER_DATA)
  app.setPath('userData', path.resolve(process.env.STUDIO_DESKTOP_USER_DATA));
const single = app.requestSingleInstanceLock();
let window,
  backend,
  stopping = false,
  quitting = false,
  intentionalStop = false;
let logStream, dataDirectory, logDirectory;
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function log(message) {
  logStream?.write(`${new Date().toISOString()} ${message}\n`);
}

async function portNumber(preferred) {
  const reserve = (port) =>
    new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        const selected = server.address().port;
        server.close((error) => (error ? reject(error) : resolve(selected)));
      });
    });
  try {
    return await reserve(preferred);
  } catch {
    return reserve(0);
  }
}

async function stopBackend() {
  if (!backend || backend.exitCode !== null || intentionalStop) return;
  intentionalStop = true;
  backend.stdin.end();
  const exited = new Promise((resolve) => backend.once('exit', resolve));
  await Promise.race([exited, delay(8000)]);
  if (backend.exitCode === null) {
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const taskkill = spawn(
          path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
          ['/PID', String(backend.pid), '/T', '/F'],
          { windowsHide: true, stdio: 'ignore' },
        );
        taskkill.once('exit', resolve);
        taskkill.once('error', resolve);
      });
    } else backend.kill('SIGKILL');
  }
}

async function start() {
  const profile = app.getPath('userData');
  fs.mkdirSync(profile, { recursive: true });
  logDirectory = path.join(profile, 'logs');
  fs.mkdirSync(logDirectory, { recursive: true });
  const logfile = path.join(logDirectory, 'desktop.log');
  if (fs.existsSync(logfile) && fs.statSync(logfile).size > 2 * 1024 * 1024) {
    fs.rmSync(logfile + '.old', { force: true });
    fs.renameSync(logfile, logfile + '.old');
  }
  logStream = fs.createWriteStream(logfile, { flags: 'a' });
  const settingsFile = path.join(profile, 'desktop-settings.json');
  const settings = readSettings(settingsFile);
  dataDirectory = settings.dataDirectory || path.join(profile, 'studio-data');
  const resourceBase = app.isPackaged
    ? process.resourcesPath
    : path.resolve(__dirname, '../desktop-build');
  const resources = path.join(resourceBase, 'studio');
  const python = path.join(resourceBase, 'runtime/python/python.exe');
  const node = path.join(resourceBase, 'runtime/node/node.exe');
  for (const file of [
    python,
    node,
    path.join(resources, 'dist/index.html'),
    path.join(resources, 'backend/desktop_server.py'),
  ]) {
    if (!fs.existsSync(file))
      throw new Error(
        `Application component is missing: ${path.basename(file)}. Reinstall the application.`,
      );
  }
  const port = await portNumber(settings.preferredPort);
  writeJson(settingsFile, { ...settings, preferredPort: port });
  const origin = `http://127.0.0.1:${port}`;
  const instance = randomUUID();
  const environment = { ...process.env, ...settings.engineEnvironment };
  for (const key of Object.keys(environment)) {
    if (
      ['path', 'pythonhome', 'pythonpath', 'pythonstartup', 'electron_run_as_node'].includes(
        key.toLowerCase(),
      )
    )
      delete environment[key];
  }
  Object.assign(environment, {
    PATH: [
      path.dirname(node),
      path.dirname(python),
      process.env.PATH || process.env.Path || '',
    ].join(path.delimiter),
    STUDIO_DESKTOP: '1',
    STUDIO_DESKTOP_INSTANCE: instance,
    STUDIO_RESOURCE_DIR: resources,
    STUDIO_DATA_DIR: dataDirectory,
    STUDIO_NODE: node,
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
  });
  backend = spawn(python, ['-I', '-m', 'backend.desktop_server', '--port', String(port)], {
    cwd: resources,
    env: environment,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let startupError;
  backend.once('error', (error) => {
    startupError = error;
  });
  backend.stdout.on('data', (chunk) => log(chunk.toString().trimEnd()));
  backend.stderr.on('data', (chunk) => log(chunk.toString().trimEnd()));
  backend.stdin.on('error', () => {});
  backend.once('exit', (code) => {
    log(`Backend stopped (${code}).`);
    if (!intentionalStop && window && !window.isDestroyed()) {
      dialog.showMessageBox(window, {
        type: 'error',
        title: 'Studio service stopped',
        message: 'The local studio service stopped.',
        detail:
          'Your saved projects remain on disk. Close and reopen the app. See Help → Open logs folder for details.',
      });
    }
  });
  let ready = false;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (startupError) throw startupError;
    if (backend.exitCode !== null)
      throw new Error('The studio service could not start. See the desktop log for details.');
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(600) });
      const health = await response.json();
      if (response.ok && health.instance === instance) {
        ready = true;
        break;
      }
    } catch {
      /* The bundled local service is still starting. */
    }
    await delay(100);
  }
  if (!ready) throw new Error('The studio service did not become ready within 30 seconds.');
  log(`Desktop ready at ${origin}.`);
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1000,
    minHeight: 650,
    show: false,
    title: 'AI C2M Studio',
    backgroundColor: '#090909',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) =>
    callback(false),
  );
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!appUrl(url, origin)) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      buttons: ['Keep editing', 'Discard changes'],
      defaultId: 0,
      cancelId: 0,
      title: 'Unsaved changes',
      message: 'You have unsaved source changes.',
      detail: 'Save your files before leaving to keep those changes.',
    });
    if (choice === 1) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());
  window.once('closed', () => {
    window = null;
    app.quit();
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          {
            label: 'Open projects folder',
            click: () => {
              fs.mkdirSync(path.join(dataDirectory, 'projects'), { recursive: true });
              void shell.openPath(path.join(dataDirectory, 'projects'));
            },
          },
          { type: 'separator' },
          { role: 'quit', label: 'Exit AI C2M Studio' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Help',
        submenu: [
          {
            label: 'Open desktop guide',
            click: () => {
              void shell.openPath(path.join(resources, 'docs/DESKTOP.md'));
            },
          },
          {
            label: 'Open logs folder',
            click: () => {
              void shell.openPath(logDirectory);
            },
          },
          {
            label: 'About AI C2M Studio',
            click: () => {
              void dialog.showMessageBox(window, {
                type: 'info',
                title: 'AI C2M Studio',
                message: `AI C2M Studio ${app.getVersion()}`,
                detail:
                  'Local creative coding studio. Node and Python runtimes are included. Additional engines and AI services are installed separately.',
              });
            },
          },
        ],
      },
    ]),
  );
  await window.loadURL(origin);
  if (process.env.STUDIO_DESKTOP_SMOKE_FILE) {
    fs.writeFileSync(
      process.env.STUDIO_DESKTOP_SMOKE_FILE,
      JSON.stringify({
        origin,
        dataDirectory,
        pid: process.pid,
        backendPid: backend.pid,
        title: window.getTitle(),
        resources,
        python,
        node,
      }),
    );
  }
}

if (!single) app.quit();
else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });
  app.on('before-quit', (event) => {
    // Let the window's beforeunload prompt finish before stopping the service.
    if (window && !window.isDestroyed()) {
      event.preventDefault();
      window.close();
      return;
    }
    if (!quitting && backend) {
      event.preventDefault();
      if (!stopping) {
        stopping = true;
        void stopBackend().finally(() => {
          quitting = true;
          logStream?.end();
          app.quit();
        });
      }
    }
  });
  app
    .whenReady()
    .then(start)
    .catch(async (error) => {
      log(`Startup failed: ${error.message}`);
      dialog.showErrorBox(
        'AI C2M Studio could not start',
        `${error.message}\n\nLogs: ${logDirectory || app.getPath('userData')}`,
      );
      await stopBackend();
      quitting = true;
      app.quit();
    });
}
