const { app, BrowserWindow, dialog, ipcMain, net, protocol, session } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createInterface } = require('node:readline');

// Keep IndexedDB and localStorage on the same origin across ephemeral server ports.
const home = 'dimscope://app/';
protocol.registerSchemesAsPrivileged([{
  scheme: 'dimscope',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

let window;
let service;
let quitting = false;

function fail(error) {
  if (quitting) return;
  quitting = true;
  dialog.showErrorBox('DimScope 无法继续运行', error.message);
  app.quit();
}

function startService() {
  const root = app.getAppPath();
  const dataDir = app.getPath('userData');
  const command = app.isPackaged
    ? path.join(process.resourcesPath, 'service', 'DimScopeService.exe')
    : path.join(root, '.conda', 'python.exe');
  const args = app.isPackaged ? [dataDir] : ['-m', 'desktop.service', dataDir];
  service = spawn(command, args, {
    cwd: app.isPackaged ? process.resourcesPath : root,
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1' },
  });

  return new Promise((resolve, reject) => {
    let detail = '';
    let ready = false;
    const timer = setTimeout(() => reject(new Error('本地服务启动超时，请重新打开应用。')), 60000);
    service.stderr.setEncoding('utf8');
    service.stderr.on('data', chunk => { detail = (detail + chunk).slice(-1500); });
    service.once('error', reject);
    service.once('close', code => {
      clearTimeout(timer);
      const error = new Error(`本地服务已退出（${code}）。\n${detail}`);
      if (ready) fail(error);
      else reject(error);
    });
    const lines = createInterface({ input: service.stdout });
    lines.once('line', line => {
      clearTimeout(timer);
      try {
        const { port, token } = JSON.parse(line);
        if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(token)) {
          throw new Error('本地服务未提供有效的连接信息。');
        }
        ready = true;
        resolve({ port, token });
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function launch() {
  const { port, token } = await startService();
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  protocol.handle('dimscope', async request => {
    if (!request.url.startsWith(home) || !['GET', 'POST'].includes(request.method)) {
      return new Response(null, { status: 403 });
    }
    const url = new URL(request.url);
    return net.fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: request.method,
      headers: { 'X-DimScope-Desktop': token, 'Content-Type': 'application/json' },
      body: request.method === 'POST' ? await request.arrayBuffer() : undefined,
      redirect: 'error',
      signal: request.signal,
    });
  });

  window = new BrowserWindow({
    width: 1500, height: 950, minWidth: 1024, minHeight: 680,
    title: 'DimScope', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.setMenu(null);
  const projectPage = home + '?workspace=project';
  window.webContents.on('will-navigate', (event, url) => {
    if (![home, projectPage].includes(event.url ?? url)) event.preventDefault();
  });
  function trusted(event) {
    return event.senderFrame === window.webContents.mainFrame && [home, projectPage].includes(event.senderFrame.url);
  }
  const types = [{ name: 'DimScope 图表', extensions: ['dimscope'] }];
  ipcMain.handle('diagram-open', async event => {
    if (!trusted(event)) return null;
    const result = await dialog.showOpenDialog(window, { filters: types, properties: ['openFile'] });
    if (result.canceled) return null;
    return fs.readFile(result.filePaths[0], 'utf8');
  });
  ipcMain.handle('diagram-save', async (event, title, data, format) => {
    if (!trusted(event) || !['dimscope', 'png'].includes(format)) return false;
    const image = format === 'png';
    const result = await dialog.showSaveDialog(window, {
      defaultPath: title.replace(/[\\/:*?"<>|]/g, '_') + '.' + format,
      filters: image ? [{ name: 'PNG 图片', extensions: ['png'] }] : types,
    });
    if (result.canceled) return false;
    await fs.writeFile(result.filePath, image ? Buffer.from(data.split(',')[1], 'base64') : data);
    return true;
  });
  ipcMain.handle('choose-repository', async event => {
    if (!trusted(event)) return null;
    const result = await dialog.showOpenDialog(window, {
      title: '选择 Git 仓库根目录', properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  await window.loadURL(home);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    quitting = true;
    service?.stdin.end();
  });
  app.whenReady().then(launch).catch(fail);
}
