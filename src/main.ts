import { loadFonts } from './fonts/layout';

async function start() {
  try {
    await loadFonts();
  } catch (error) {
    console.error(error);
    document.getElementById('app')!.textContent = '无法加载内置字体。请检查应用文件是否完整并重新启动。';
    return;
  }
  if (new URLSearchParams(location.search).get('workspace') === 'project') {
    await import('./project-view');
  } else {
    await import('./studio/app');
  }
}
void start();
