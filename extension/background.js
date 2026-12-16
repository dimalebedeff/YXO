// Клик по иконке даёт расширению право на захват именно этой вкладки (activeTab).
// Поэтому панель открываем сами, а не через openPanelOnActionClick: с ним onClicked не приходит.
chrome.action.onClicked.addListener((tab) => {
  // open() должен вызываться сразу, пока действует жест пользователя.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
  new BroadcastChannel('yxo').postMessage({ type: 'icon', tabId: tab.id }); // открытая панель решит, закрыться ли ей
});

// Offscreen-документу недоступен chrome.action, поэтому значок записи ставим отсюда.
chrome.runtime.onMessage.addListener((message) => {
  if (message.target !== 'background' || message.type !== 'badge') return;
  chrome.action.setBadgeBackgroundColor({ color: '#FF5A36' });
  chrome.action.setBadgeText({ text: message.recording ? 'REC' : '' });
});
