import { log } from './lib/log.js';

chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) =>
  log('установка', { reason, previousVersion, version: chrome.runtime.getManifest().version }));

// Клик по иконке даёт расширению право на захват именно этой вкладки (activeTab).
// Поэтому панель открываем сами, а не через openPanelOnActionClick: с ним onClicked не приходит.
chrome.action.onClicked.addListener((tab) => {
  // open() должен вызываться сразу, пока действует жест пользователя.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => log('панель не открылась', error));
  new BroadcastChannel('yxo').postMessage({ type: 'icon', tabId: tab.id }); // открытая панель решит, закрыться ли ей
});

// Offscreen-документу недоступен chrome.action, поэтому значок записи ставим отсюда.
chrome.runtime.onMessage.addListener((message) => {
  if (message.target !== 'background' || message.type !== 'badge') return;
  chrome.action.setBadgeBackgroundColor({ color: '#ff8f35' });
  chrome.action.setBadgeText({ text: message.recording ? 'REC' : '' });
});
