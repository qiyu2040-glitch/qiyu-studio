import {installDownloads} from './services/downloads';
import {useStudioStore} from './store/studioStore';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

const root = document.getElementById('root')!;
const probe = document.createElement('div');
probe.className = 'flex absolute invisible';
document.body.appendChild(probe);
const stylesReady = getComputedStyle(probe).display === 'flex' && getComputedStyle(probe).position === 'absolute';
probe.remove();
if (!stylesReady) {
  root.style.cssText = 'padding:48px;background:#141414;color:#eee;font:16px/1.8 sans-serif';
  root.textContent = '工作台样式加载不完整。请按 Ctrl + F5 刷新。如仍异常，请关闭旧版后台并重新解压完整安装包，保留原有数据目录。';
  throw new Error('Studio CSS not loaded');
}
ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

installDownloads(message => useStudioStore.getState().pushToast(message, 'error'));
