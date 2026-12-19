// DOM Elements
const container = document.getElementById('posts-container');
const postsList = document.getElementById('posts-list');
const loadingSpinner = document.getElementById('loading-spinner');
const emptyMessage = document.getElementById('empty-message');
const refreshButton = document.getElementById('refresh-button');
const selectiveRefreshButton = document.getElementById('selective-refresh-button');
const markAllReadButton = document.getElementById('mark-all-read');
const markAllUnreadButton = document.getElementById('mark-all-unread');
const settingsButton = document.getElementById('settings-button');
const openFullPageButton = document.getElementById('open-full-page');
const openFavoritesPageButton = document.getElementById('open-favorites-page');
const openKeywordsPageButton = document.getElementById('open-keywords-page');

// Custom dropdown elements
const selectTrigger = document.getElementById('custom-select-trigger');
const selectOptions = document.getElementById('custom-select-options');
const selectTriggerText = selectTrigger.querySelector('.select-trigger-text'); 
const selectTriggerIcon = selectTrigger.querySelector('img');

const searchBox = document.getElementById('search-box');
const scanResultsContainer = document.getElementById('scan-results-container');
const scanPageButton = document.getElementById('scan-page-button'); 
const aiAnalyzePageButton = document.getElementById('ai-analyze-page-button');
const footerStatus = document.getElementById('footer-status');

let isScanning = false; // Lock variable for the scanning process
const BADGE_COLOR_DEFAULT = '#0066CC'; // Blue

let currentFeedTree = []; // New: Store the hierarchical feed and folder data

function getFirstFeedNodeId(nodes) {
  for (const n of (nodes || [])) {
    if (n && n.type === 'feed' && n.id) return n.id;
    if (n && n.type === 'folder' && Array.isArray(n.children)) {
      const found = getFirstFeedNodeId(n.children);
      if (found) return found;
    }
  }
  return null;
}

// On popup open
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const sizeData = await chrome.storage.sync.get(['popupWidth', 'popupHeight']);
    document.body.style.width = (sizeData.popupWidth || 430) + 'px';
    document.body.style.height = (sizeData.popupHeight || 530) + 'px';

    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR_DEFAULT });

    // Satellite Integration: Check if PureTidings Desktop is running
    const status = await SatelliteBridge.checkStatus(600);
    const offlineContainer = document.getElementById('offline-container');
    const mainContainer = document.getElementById('posts-container');
    const searchBar = document.getElementById('search-bar-container');
    const btnLaunchDesktop = document.getElementById('btn-launch-desktop');
    const offlineStatus = document.getElementById('offline-retry-status');

    if (!status.connected) {
      const localData = await chrome.storage.local.get(['feedTree', 'posts']);
      if (!localData.feedTree || localData.feedTree.length === 0) {
        if (offlineContainer) offlineContainer.classList.remove('hidden');
        if (mainContainer) mainContainer.classList.add('hidden');
        if (searchBar) searchBar.classList.add('hidden');
      } else {
        currentFeedTree = localData.feedTree;
        showFooterStatus("Desktop offline - showing cached data");
      }
    } else {
      if (offlineContainer) offlineContainer.classList.add('hidden');
      if (mainContainer) mainContainer.classList.remove('hidden');
      if (searchBar) searchBar.classList.remove('hidden');

      // Fetch live snapshot from Desktop
      const desktopData = await SatelliteBridge.fetchData();
      if (desktopData) {
        currentFeedTree = desktopData.feedTree || [];
        await chrome.storage.local.set({
          feedTree: desktopData.feedTree || [],
          allPosts: desktopData.allPosts || {},
          readLinks: desktopData.readLinks || [],
          favoritedLinks: desktopData.favoritedLinks || [],
          summaryLinks: desktopData.summaryLinks || [],
          unreadCounts: desktopData.unreadCounts || {},
          hasGeminiApiKey: !!(desktopData.hasGeminiApiKey || desktopData.geminiApiKey)
        });
        const syncUpdates = {};
        try {
          const curSync = await chrome.storage.sync.get(['rules']).catch(() => ({}));
          if (desktopData.rules && JSON.stringify(curSync?.rules) !== JSON.stringify(desktopData.rules)) {
            syncUpdates.rules = desktopData.rules;
          }
          if (Object.keys(syncUpdates).length > 0) {
            await chrome.storage.sync.set(syncUpdates);
          }
        } catch (syncErr) {
          console.warn('[Satellite] Non-critical sync settings warning:', syncErr);
        }
      }
    }

    if (btnLaunchDesktop) {
      btnLaunchDesktop.addEventListener('click', async (e) => {
        e.preventDefault();
        if (offlineStatus) offlineStatus.style.display = 'block';
        SatelliteBridge.launchDesktop();

        for (let i = 0; i < 15; i++) {
          await new Promise(r => setTimeout(r, 800));
          const st = await SatelliteBridge.checkStatus(400);
          if (st.connected) {
            if (offlineContainer) offlineContainer.classList.add('hidden');
            if (mainContainer) mainContainer.classList.remove('hidden');
            if (searchBar) searchBar.classList.remove('hidden');
            const freshData = await SatelliteBridge.fetchData();
            if (freshData) {
              currentFeedTree = freshData.feedTree || [];
              await chrome.storage.local.set({
                feedTree: freshData.feedTree || [],
                allPosts: freshData.allPosts || {},
                readLinks: freshData.readLinks || [],
                unreadCounts: freshData.unreadCounts || {}
              });
            }
            await populateFeedSelector();
            const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');
            await switchActiveFeed(activeFeedId || (currentFeedTree[0]?.id));
            break;
          }
        }
      });
    }

    if (currentFeedTree.length === 0) {
      const localData = await chrome.storage.local.get('feedTree');
      currentFeedTree = localData.feedTree || [];
    }

    let curActiveFeedId = null;
    try {
      const syncData = await chrome.storage.sync.get('activeFeedId');
      curActiveFeedId = syncData?.activeFeedId;
    } catch (_) {}
    if (!curActiveFeedId) {
      const localData = await chrome.storage.local.get('activeFeedId');
      curActiveFeedId = localData?.activeFeedId;
    }

    let activeFeedId = curActiveFeedId;
    if (!activeFeedId || !findNodeById(currentFeedTree, activeFeedId)) {
      activeFeedId = getFirstFeedNodeId(currentFeedTree);
      if (activeFeedId) {
        await chrome.storage.local.set({ activeFeedId });
        try {
          await chrome.storage.sync.set({ activeFeedId });
        } catch (_) {}
      }
    }

    if (activeFeedId) {
      await syncActiveFeedPosts(activeFeedId);
    }

    await populateFeedSelector();
    await loadPostsFromStorage();
    await checkSyncWarnings();

    // Live synchronization with Desktop while popup remains open
    let lastDesktopSnapshotSig = '';
    async function refreshFromDesktopLive() {
      try {
        const st = await SatelliteBridge.checkStatus(300);
        if (!st.connected) return;
        const fresh = await SatelliteBridge.fetchData();
        if (!fresh) return;

        const postSig = Object.keys(fresh.allPosts || {}).sort().map(k => {
          const arr = fresh.allPosts[k] || [];
          return `${k}:${arr.length}:${arr[0]?.link || ''}`;
        }).join('|');
        const nextSig = JSON.stringify({
          t: fresh.feedTree || [],
          u: fresh.unreadCounts || {},
          r: (fresh.readLinks || []).length,
          f: (fresh.favoritedLinks || []).length,
          s: (fresh.summaryLinks || []).length,
          p: postSig
        });
        if (nextSig === lastDesktopSnapshotSig) {
          return;
        }
        lastDesktopSnapshotSig = nextSig;

        const oldTreeStr = JSON.stringify(currentFeedTree);
        const newTreeStr = JSON.stringify(fresh.feedTree || []);
        const treeChanged = oldTreeStr !== newTreeStr;

        currentFeedTree = fresh.feedTree || [];
        await chrome.storage.local.set({
          feedTree: fresh.feedTree || [],
          allPosts: fresh.allPosts || {},
          readLinks: fresh.readLinks || [],
          favoritedLinks: fresh.favoritedLinks || [],
          summaryLinks: fresh.summaryLinks || [],
          unreadCounts: fresh.unreadCounts || {}
        });

        if (treeChanged) {
          await populateFeedSelector();
        }

        let targetFeedId = selectTriggerText.dataset?.feedId;
        if (!targetFeedId) {
          try {
            const syncData = await chrome.storage.sync.get('activeFeedId');
            targetFeedId = syncData?.activeFeedId;
          } catch (_) {}
        }
        if (!targetFeedId) {
          const localData = await chrome.storage.local.get('activeFeedId');
          targetFeedId = localData?.activeFeedId;
        }

        if (targetFeedId) {
          const { posts: oldPosts = [] } = await chrome.storage.local.get('posts');
          const syncedPosts = extractFeedPosts(targetFeedId, fresh.allPosts || {}, currentFeedTree);
          const postsChanged = JSON.stringify(syncedPosts.map(p => p.link || p.id)) !== JSON.stringify(oldPosts.map(p => p.link || p.id));
          if (treeChanged || postsChanged) {
            await chrome.storage.local.set({ posts: syncedPosts });
            await loadPostsFromStorage();
          }
        }
      } catch (_) {}
    }

    window.addEventListener('focus', () => {
      refreshFromDesktopLive().catch(() => {});
    });

    const liveSyncInterval = setInterval(refreshFromDesktopLive, 2500);
    window.addEventListener('unload', () => clearInterval(liveSyncInterval));
    
    searchBox.addEventListener('input', handleSearch);
    scanPageButton.addEventListener('click', handleScanPage);
    
    openKeywordsPageButton.addEventListener('click', async (e) => { 
      e.preventDefault();
      const st = await SatelliteBridge.checkStatus(400);
      if (st.connected) {
        await SatelliteBridge.openView('keywords');
      } else {
        SatelliteBridge.launchDesktop();
        setTimeout(() => SatelliteBridge.openView('keywords'), 1000);
      }
      window.close();
    });
    
    openFavoritesPageButton.addEventListener('click', async (e) => {
      e.preventDefault();
      const st = await SatelliteBridge.checkStatus(400);
      if (st.connected) {
        await SatelliteBridge.openView('favorites');
      } else {
        SatelliteBridge.launchDesktop();
        setTimeout(() => SatelliteBridge.openView('favorites'), 1000);
      }
      window.close();
    });
    
    openFullPageButton.addEventListener('click', async (e) => {
      e.preventDefault();
      const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');
      const st = await SatelliteBridge.checkStatus(400);
      if (st.connected) {
        if (activeFeedId) {
          await SatelliteBridge.openFeed(activeFeedId);
        } else {
          await SatelliteBridge.openView('all');
        }
      } else {
        SatelliteBridge.launchDesktop();
        setTimeout(() => {
          if (activeFeedId) SatelliteBridge.openFeed(activeFeedId);
          else SatelliteBridge.openView('all');
        }, 1000);
      }
      window.close();
    });
    
    settingsButton.addEventListener('click', async (e) => {
      e.preventDefault();
      let st = await SatelliteBridge.checkStatus(500);
      if (!st.connected) {
        SatelliteBridge.launchDesktop();
        for (let i = 0; i < 5; i++) {
          await new Promise(r => setTimeout(r, 400));
          st = await SatelliteBridge.checkStatus(300);
          if (st.connected) break;
        }
      }
      if (st.connected) {
        await SatelliteBridge.openSettings();
      }
      window.close();
    });
    
    refreshButton.addEventListener('click', async (e) => {
      e.preventDefault();
      await triggerRefresh(false); 
    });

    selectiveRefreshButton.addEventListener('click', async (e) => {
      e.preventDefault();
      await triggerRefresh(true);
    });
    
    markAllReadButton.addEventListener('click', async (e) => {
      e.preventDefault();
      const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');
      showFooterStatus("Marking feed as read...");
      try {
        if (activeFeedId) {
          await SatelliteBridge.markFeedRead(activeFeedId);
        } else {
          await SatelliteBridge.markAllRead();
        }
        const response = await chrome.runtime.sendMessage({ 
          action: "doMarkAllAsRead",
          feedId: activeFeedId
        });
        if (response && response.status === 'ok') {
          showFooterStatus("Feed marked as read!");
          setTimeout(hideFooterStatus, 2000);
        }
      } catch (err) {
        showFooterStatus("Error: " + err.message, true);
      }
    });
    
    markAllUnreadButton.addEventListener('click', async (e) => {
      e.preventDefault();
      const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');
      showFooterStatus("Marking feed as unread...");
      try {
        if (activeFeedId) {
          await SatelliteBridge.markFeedUnread(activeFeedId);
        } else {
          await SatelliteBridge.markAllUnread();
        }
        const response = await chrome.runtime.sendMessage({ 
          action: "doMarkAllAsUnread",
          feedId: activeFeedId
        });
        if (response && response.status === 'ok') {
          showFooterStatus("Feed marked as unread!");
          setTimeout(hideFooterStatus, 2000);
        }
      } catch (err) {
        showFooterStatus("Error: " + err.message, true);
      }
    });

    // Add storage listener for real-time updates
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') {
        if (changes.unreadCounts || changes.readLinks || changes.feedTree || changes.favoritedLinks || 
            changes.summaryLinks || changes.posts || changes.allPosts) {
          console.log("Storage changed, refreshing popup UI...");
          if (changes.feedTree) {
            currentFeedTree = changes.feedTree.newValue || [];
          }
          populateFeedSelector();
          loadPostsFromStorage();
        }
        
        // Check if any quota warning keys changed
        const quotaKeys = ['quotaWarning_feedTree', 'quotaWarning_favoritedLinks', 'quotaWarning_summaryLinks'];
        if (quotaKeys.some(key => changes[key])) {
           checkSyncWarnings();
        }
      }
    });

    // Check for AI availability flag (or legacy key) to show the button
    const localAiData = await chrome.storage.local.get('hasGeminiApiKey');
    const aiData = await chrome.storage.sync.get('geminiApiKey');
    if (localAiData.hasGeminiApiKey || (aiData.geminiApiKey && aiData.geminiApiKey.trim() !== '')) {
        aiAnalyzePageButton.classList.remove('hidden');
    }
    aiAnalyzePageButton.addEventListener('click', handleAiAnalyzePage);

  } catch (error) {
    console.error("Error on initial popup load:", error);
    loadingSpinner.classList.add('hidden');
    let isEmail = false;
    try {
      const curFeed = (await chrome.storage.local.get('activeFeedId'))?.activeFeedId;
      const node = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, curFeed) : null;
      isEmail = isEmailFeed(node, curFeed);
    } catch (_) {}
    emptyMessage.innerText = isEmail ? "Inbox is empty." : "No posts found.";
    emptyMessage.classList.remove('hidden');
  }
});

// Listener to open/close the dropdown
selectTrigger.addEventListener('click', (e) => {
  e.stopPropagation(); 
  selectOptions.classList.toggle('hidden');
});

// Listener to close the dropdown
document.addEventListener('click', () => {
  selectOptions.classList.add('hidden');
});

// Fills the NEW dropdown menu (with folder logic)
async function populateFeedSelector() {
  try {
    const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');
    const { unreadCounts = {} } = await chrome.storage.local.get('unreadCounts');
    
    selectOptions.innerHTML = ""; 
    
    if (currentFeedTree.length === 0) {
      selectTriggerText.textContent = "No feeds";
      selectTriggerIcon.src = "128.png"; 
      emptyMessage.innerText = "Please add feeds in the settings.";
      emptyMessage.classList.remove('hidden');
      loadingSpinner.classList.add('hidden');
      return;
    }
    
    let activeFeedName = "Select Feed";
    let activeFeedIcon = "128.png";
    let activeFeedIsSet = false;
    const renderedFolderNames = new Set(); // <-- FIX: Track rendered folder names

    function renderOptions(nodes, level = 0) {
      nodes.forEach(node => {
        if (!node || !node.id) { 
          return;
        }

        if (node.type === 'folder') {
          // Check if this folder has already been rendered at this level to prevent duplicates
          // (Though duplicates shouldn't exist in a clean tree)
          
          const header = document.createElement('li');
          header.className = 'folder-option-header';
          header.style.paddingLeft = `${level * 12 + 10}px`;
          const headerSpan = document.createElement('span');
          headerSpan.textContent = `📁 ${decodeHTML(node.name)}`;
          header.appendChild(headerSpan);
          selectOptions.appendChild(header);
          
          if (node.children && node.children.length > 0) {
            renderOptions(node.children, level + 1);
          }
        } else if (node.type === 'feed') {
          const li = document.createElement('li');
          li.dataset.id = node.id; 
          li.classList.add('feed-option');
          if (level > 0) li.classList.add('in-folder');
          li.style.paddingLeft = `${level * 12 + 10}px`;
        
          const count = unreadCounts[node.id] || 0;
          const faviconUrl = getFaviconUrl(node.url); 

          const img = document.createElement('img');
          img.src = faviconUrl;
          img.className = 'feed-favicon';
          img.alt = '';
          img.addEventListener('error', () => { img.src = '128.png'; }, { once: true });

          const nameSpan = document.createElement('span');
          nameSpan.className = 'feed-option-name';
          nameSpan.textContent = decodeHTML(node.name);

          li.appendChild(img);
          li.appendChild(nameSpan);
          if (count > 0) {
            const countSpan = document.createElement('span');
            countSpan.className = 'option-count';
            countSpan.textContent = `(${count})`;
            li.appendChild(countSpan);
          }
          
          li.addEventListener('click', async (e) => {
            e.stopPropagation(); 
            const newFeedId = li.dataset.id;
            
            const currentCount = unreadCounts[node.id] || 0;
            const countText = (currentCount > 0) ? ` (${currentCount})` : '';
            selectTriggerText.textContent = decodeHTML(node.name) + countText; 
            selectTriggerText.dataset.feedId = newFeedId;
            
            selectTriggerIcon.src = faviconUrl;
            selectTriggerIcon.onerror = () => { selectTriggerIcon.src = '128.png'; };
            selectOptions.classList.add('hidden');
            
            await switchActiveFeed(newFeedId);
          });
          
          selectOptions.appendChild(li);
          
          if (String(node.id) === String(activeFeedId)) {
            activeFeedName = (count > 0) ? `${decodeHTML(node.name)} (${count})` : decodeHTML(node.name);
            activeFeedIcon = faviconUrl;
            activeFeedIsSet = true;
          }
        }
      });
    }

    renderOptions(currentFeedTree);
    
    if (activeFeedIsSet) {
      selectTriggerText.textContent = activeFeedName;
      selectTriggerText.dataset.feedId = activeFeedId;
      selectTriggerIcon.src = activeFeedIcon;
      selectiveRefreshButton.classList.remove('hidden'); // Show selective refresh
    } else {
      // If we have an activeFeedId but it wasn't found in the current tree (yet),
      // we don't want to show "Select Feed" if we can help it.
      // But for now, we reset to default.
      selectTriggerText.textContent = "Select Feed";
      delete selectTriggerText.dataset.feedId;
      selectTriggerIcon.src = "128.png";
      selectiveRefreshButton.classList.add('hidden'); // Hide selective refresh
    }
    
  } catch (error) {
    console.error("Error filling feed selector:", error);
  }
}

// Checks if a feed node or feedId represents an email inbox
function isEmailFeed(node, feedId) {
  if (node && (node.isEmail || (node.url && node.url.startsWith('imap:')) || (node.id && String(node.id).startsWith('email_')))) {
    return true;
  }
  if (feedId && (String(feedId).startsWith('email_') || String(feedId).startsWith('imap:'))) {
    return true;
  }
  return false;
}

// Synchronously extracts posts for a given feedId from allPosts mapping
function extractFeedPosts(feedId, allPosts = {}, feedTree = []) {
  if (!feedId || !allPosts) return [];
  const strFeedId = String(feedId);

  // 1. Direct match by ID
  if (Array.isArray(allPosts[strFeedId])) return allPosts[strFeedId];
  if (Array.isArray(allPosts[feedId])) return allPosts[feedId];

  // 2. Case-insensitive / string key match
  for (const k in allPosts) {
    if (String(k) === strFeedId && Array.isArray(allPosts[k])) {
      return allPosts[k];
    }
  }

  // 3. Match by node URL or email account
  const node = (typeof findNodeById === 'function') ? findNodeById(feedTree, feedId) : null;
  if (node) {
    if (node.url && Array.isArray(allPosts[node.url])) {
      return allPosts[node.url];
    }
    if (node.url) {
      const normUrl = node.url.trim().replace(/\/+$/, '');
      for (const k in allPosts) {
        if (k.trim().replace(/\/+$/, '') === normUrl && Array.isArray(allPosts[k])) {
          return allPosts[k];
        }
      }
    }
    // Match by email account ID or feedId on post items
    const emailAccId = String(node.emailAccountId || strFeedId.replace(/^email_/, ''));
    for (const k in allPosts) {
      const pList = allPosts[k];
      if (Array.isArray(pList) && pList.length > 0) {
        if (String(pList[0].feedId) === strFeedId || (node.isEmail && String(pList[0].accountId) === emailAccId)) {
          return pList;
        }
      }
    }
  }

  return [];
}

// Ensures posts for the active feed are retrieved (from allPosts or directly refreshed from Desktop)
async function syncActiveFeedPosts(feedId) {
  if (!feedId) return [];
  const strFeedId = String(feedId);
  const { allPosts = {} } = await chrome.storage.local.get('allPosts');
  let posts = extractFeedPosts(feedId, allPosts, currentFeedTree);

  // Check if target is an email inbox or already present in allPosts
  const node = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, feedId) : null;
  const isEmail = isEmailFeed(node, feedId);
  const isKnownInAllPosts = (strFeedId in allPosts) || (feedId in allPosts) || (node?.url && node.url in allPosts);

  // If already found with posts, or is an email inbox (which is legitimately empty when posts is empty), return immediately without polling
  if (posts.length > 0 || isEmail) {
    await chrome.storage.local.set({ posts: posts || [] });
    return posts || [];
  }

  // Only if feed is completely unknown in allPosts, not an email inbox, and desktop is reachable: perform a single quick check
  try {
    const st = await SatelliteBridge.checkStatus(300);
    if (st.connected) {
      SatelliteBridge.refresh(feedId).catch(() => {});
      await new Promise(r => setTimeout(r, 600));
      const fresh = await SatelliteBridge.fetchData();
      if (fresh && fresh.allPosts) {
        posts = extractFeedPosts(feedId, fresh.allPosts, currentFeedTree);
        await chrome.storage.local.set({
          allPosts: fresh.allPosts,
          unreadCounts: fresh.unreadCounts || {},
          posts: posts
        });
        return posts;
      }
    }
  } catch (_) {}

  await chrome.storage.local.set({ posts: posts || [] });
  return posts || [];
}

// Logic for switching the active feed
async function switchActiveFeed(newFeedId) {
  const pList = document.getElementById('posts-list') || container;
  pList.innerHTML = ''; 
  loadingSpinner.classList.remove('hidden');
  emptyMessage.classList.add('hidden');
  searchBox.value = ""; 
  scanResultsContainer.classList.add('hidden'); 
  scanResultsContainer.innerHTML = '';

  try {
    // Persist active feed safely in local and try sync without quota crash
    await chrome.storage.local.set({ activeFeedId: newFeedId });
    try {
      const curSync = await chrome.storage.sync.get('activeFeedId').catch(() => ({}));
      if (curSync?.activeFeedId !== newFeedId) {
        await chrome.storage.sync.set({ activeFeedId: newFeedId });
      }
    } catch (syncErr) {
      console.warn('[Satellite] Non-critical sync activeFeedId warning:', syncErr);
    }

    await syncActiveFeedPosts(newFeedId);
    await loadPostsFromStorage();
    await populateFeedSelector(); // Ensure counts and buttons are in sync
    
    // Background refetch of missing images for the selected feed (RSS only, skip emails)
    if (newFeedId && !String(newFeedId).startsWith('email_')) {
      chrome.runtime.sendMessage({ action: "refetchOgImages", feedId: newFeedId }).catch(() => {});
    }
  } catch (error) {
    console.error("Error changing feed:", error);
    loadingSpinner.classList.add('hidden');
    const node = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, newFeedId) : null;
    const isEmail = isEmailFeed(node, newFeedId);
    emptyMessage.innerText = isEmail ? "Inbox is empty." : "No posts found.";
    emptyMessage.classList.remove('hidden');
  } finally {
    loadingSpinner.classList.add('hidden');
  }
}

// Logic for triggering a refresh
async function triggerRefresh(isSelective = false) {
  const targetButton = isSelective ? selectiveRefreshButton : refreshButton;
  if (targetButton.disabled) return;

  targetButton.classList.add('is-loading');
  targetButton.disabled = true;
  
  const pList = document.getElementById('posts-list') || container;
  pList.innerHTML = '';
  loadingSpinner.classList.remove('hidden');
  emptyMessage.classList.add('hidden');
  searchBox.value = ""; 
  scanResultsContainer.classList.add('hidden'); 
  scanResultsContainer.innerHTML = '';
  
  try {
    const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');
    const activeFeedNode = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, activeFeedId) : null;
    const activeFeedName = activeFeedNode?.name || activeFeedNode?.title || 'Feed';

    if (isSelective) {
      showFooterStatus(`Refreshing "${activeFeedName}"...`);
    } else {
      showFooterStatus("Refreshing all feeds in PureTidings Desktop...");
    }

    const st = await SatelliteBridge.checkStatus(400);
    if (st.connected) {
      await SatelliteBridge.refresh(isSelective ? activeFeedId : null);
      if (isSelective) {
        // Poll for single feed refresh completion
        for (let i = 0; i < 20; i++) {
          await new Promise(r => setTimeout(r, 400));
          const fresh = await SatelliteBridge.fetchData();
          if (fresh) {
            currentFeedTree = fresh.feedTree || [];
            await chrome.storage.local.set({
              feedTree: fresh.feedTree || [],
              allPosts: fresh.allPosts || {},
              readLinks: fresh.readLinks || [],
              unreadCounts: fresh.unreadCounts || {}
            });
            await populateFeedSelector();
            if (i >= 2 && fresh.refreshingFeedId !== activeFeedId) {
              break;
            }
          }
        }
        showFooterStatus(`"${activeFeedName}" updated!`);
      } else {
        // Poll for global refresh completion (isRefreshing === false)
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 500));
          const fresh = await SatelliteBridge.fetchData();
          if (fresh) {
            currentFeedTree = fresh.feedTree || [];
            await chrome.storage.local.set({
              feedTree: fresh.feedTree || [],
              allPosts: fresh.allPosts || {},
              readLinks: fresh.readLinks || [],
              unreadCounts: fresh.unreadCounts || {}
            });
            await populateFeedSelector();
            if (i >= 3 && fresh.isRefreshing === false) {
              break;
            }
          }
        }
        showFooterStatus("All feeds updated!");
      }
      setTimeout(hideFooterStatus, 2500);
    } else {
      const action = isSelective ? "forceFetchSingle" : "forceFetch";
      const payload = isSelective ? { action, feedId: activeFeedId } : { action };
      await chrome.runtime.sendMessage(payload);
      if (isSelective) {
        showFooterStatus(`"${activeFeedName}" updated!`);
      } else {
        showFooterStatus("All feeds updated!");
      }
      setTimeout(hideFooterStatus, 2500);
    }
    await syncActiveFeedPosts(activeFeedId);
    await populateFeedSelector();
    await loadPostsFromStorage();
  } catch (error) {
    console.error("Refresh failed:", error);
    let curActiveFeed = selectTriggerText.dataset?.feedId;
    const activeFeedNode = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, curActiveFeed) : null;
    const isEmail = isEmailFeed(activeFeedNode, curActiveFeed);
    emptyMessage.innerText = isEmail ? "Inbox is empty." : "No posts found.";
    emptyMessage.classList.remove('hidden');
    showFooterStatus("Error during refresh.", true);
  } finally {
    loadingSpinner.classList.add('hidden');
    targetButton.classList.remove('is-loading');
    targetButton.disabled = false;
  }
}

// Loads posts from chrome.storage
async function loadPostsFromStorage() {
  const container = document.getElementById('posts-container');
  const pList = document.getElementById('posts-list') || container;
  const scrollPos = container ? container.scrollTop : 0;

  const { posts = [], readLinks = [], favoritedLinks = [] } = await chrome.storage.local.get(['posts', 'readLinks', 'favoritedLinks']);
  const { rules = [] } = await chrome.storage.sync.get(['rules']);

  const readLinksSet = new Set(readLinks);
  const favoritedLinksSet = new Set(favoritedLinks);

  pList.innerHTML = '';

  // NEW: Re-apply rules to ensure matches are up-to-date
  if (rules.length > 0) {
      posts.forEach(post => {
          applyRulesToPost(post, rules, readLinksSet);
      });
  }

  // Filter posts that should be hidden
  const visiblePosts = posts.filter(post => !post.isHidden);

  if (visiblePosts.length === 0) {
    loadingSpinner.classList.add('hidden');
    if (selectTriggerText.textContent !== "No feeds") {
      let curFeedId = selectTriggerText.dataset?.feedId;
      if (!curFeedId) {
        try {
          const syncData = await chrome.storage.sync.get('activeFeedId');
          curFeedId = syncData?.activeFeedId;
        } catch (_) {}
      }
      if (!curFeedId) {
        const localData = await chrome.storage.local.get('activeFeedId');
        curFeedId = localData?.activeFeedId;
      }
      const activeNode = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, curFeedId) : null;
      const isEmail = isEmailFeed(activeNode, curFeedId);
      emptyMessage.innerText = isEmail ? "Inbox is empty." : "No posts found.";
      emptyMessage.classList.remove('hidden');
    }
    return;
  }

  loadingSpinner.classList.add('hidden');
  emptyMessage.classList.add('hidden');

  visiblePosts.forEach(post => {
    const isRead = readLinksSet.has(post.link);
    const isFavorited = favoritedLinksSet.has(post.link);
    // Check if the new matchedRules array has entries
    const isKeywordMatch = post.matchedRules && post.matchedRules.length > 0; 
    
    const postElement = createPostElement(post, isRead, isFavorited, isKeywordMatch); 
    
    addTitleClickListener(postElement, post); 
    addFavoriteMarkerListener(postElement, post);
    addReaderModeListener(postElement, post);
    addMarkAsUnreadListener(postElement, post);
    addSummaryBtnListener(postElement, post);
    
    pList.appendChild(postElement);
  });
  
  handleSearch();

  // Restore scroll position
  if (container) {
    container.scrollTop = scrollPos;
  }
}

/**
 * NEW: Adds the click listener for the Summary button (Clipboard)
 */
function addSummaryBtnListener(element, post) {
   const summaryBtn = element.querySelector('.summary-btn');
   if (!summaryBtn) return;

   // Check initial state
   chrome.storage.local.get('summaryLinks', (data) => {
     const summaryLinks = data.summaryLinks || [];
     if (summaryLinks.includes(post.link)) {
       summaryBtn.classList.add('active');
       summaryBtn.title = 'Remove from summary list';
     }
   });

   summaryBtn.addEventListener('click', async (e) => {
     e.stopPropagation();
     e.preventDefault();

     const { summaryLinks = [], summaryArticleUrls = {}, unsummaryArticleUrls = {} } = await chrome.storage.local.get(['summaryLinks', 'summaryArticleUrls', 'unsummaryArticleUrls']);
     const index = summaryLinks.indexOf(post.link);
     const newSums = { ...summaryArticleUrls };
     const newUnsums = { ...unsummaryArticleUrls };
     const now = Date.now();

     if (index > -1) {
       summaryLinks.splice(index, 1);
       newUnsums[post.link] = now;
       delete newSums[post.link];
       summaryBtn.classList.remove('active');
       summaryBtn.title = 'Add to summary list';
       await SatelliteBridge.toggleSummary(post.link, false);
     } else {
       summaryLinks.push(post.link);
       newSums[post.link] = now;
       delete newUnsums[post.link];
       summaryBtn.classList.add('active');
       summaryBtn.title = 'Remove from summary list';
       await SatelliteBridge.toggleSummary(post.link, true);
     }

     await chrome.storage.local.set({ summaryLinks, summaryArticleUrls: newSums, unsummaryArticleUrls: newUnsums });
   });
}

/**
 * NEW: Adds the click listener for "Mark as unread"
 */
function addMarkAsUnreadListener(element, post) {
  const unreadBtn = element.querySelector('.mark-unread-btn');
  
  unreadBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    
    element.classList.remove('read'); // Visually mark as unread immediately

    try {
      const { readLinks = [], readArticleUrls = {}, unreadArticleUrls = {} } = await chrome.storage.local.get(['readLinks', 'readArticleUrls', 'unreadArticleUrls']);
      const updatedReadLinks = readLinks.filter(link => link !== post.link);
      const now = Date.now();
      const updatedUnread = { ...unreadArticleUrls, [post.link]: now };
      const updatedRead = { ...readArticleUrls };
      delete updatedRead[post.link];
      await chrome.storage.local.set({ 
        readLinks: updatedReadLinks,
        readArticleUrls: updatedRead,
        unreadArticleUrls: updatedUnread
      });
      
      // Sync to PureTidings Desktop
      await SatelliteBridge.markRead(post.link, false, post.feedId || null);

      // Manually increase the counter
      await updateCountsAfterLocalChange(1);
    } catch (error) {
      console.error("Error marking post as unread:", error);
    }
  });
}

/**
 * NEW: Adjusts the counters after a local change
 */
async function updateCountsAfterLocalChange(countChange) {
  try {
    let { unreadCounts = {} } = await chrome.storage.local.get('unreadCounts');
    const { activeFeedId } = await chrome.storage.sync.get('activeFeedId');

    // Update the counter for the current feed
    const fid = String(activeFeedId);
    if (unreadCounts[fid] !== undefined) {
      unreadCounts[fid] = Math.max(0, unreadCounts[fid] + countChange);
    } else if (unreadCounts[activeFeedId] !== undefined) {
      unreadCounts[activeFeedId] = Math.max(0, unreadCounts[activeFeedId] + countChange);
    } else if (countChange > 0) {
      unreadCounts[fid] = countChange;
    }
    
    await chrome.storage.local.set({ unreadCounts });

    // Update the global badge counter
    const badgeText = await chrome.action.getBadgeText({});
    const currentBadgeCount = parseInt(badgeText, 10) || 0;
    const newBadgeCount = Math.max(0, currentBadgeCount + countChange);
    
    await chrome.action.setBadgeText({ text: newBadgeCount > 0 ? newBadgeCount.toString() : '' });

    // Reload the dropdown to show the updated counter
    await populateFeedSelector();
  } catch (error) {
    console.error("Error updating counts locally:", error);
  }
}

/**
 * NEW: Central function for marking as read
 */
async function markPostAsRead(element, postLink) {
  const wasAlreadyRead = element.classList.contains('read');
  element.classList.add('read'); // Mark visually immediately

  if (wasAlreadyRead) return; // Do nothing further

  try {
    let { readLinks = [], unreadCounts = {} } = await chrome.storage.local.get(['readLinks', 'unreadCounts']);
    const { activeFeedId } = await chrome.storage.sync.get('activeFeedId'); 

    if (!readLinks.includes(postLink)) {
      readLinks.push(postLink);

      // Reduce badge counter
      const badgeText = await chrome.action.getBadgeText({});
      const currentBadgeCount = parseInt(badgeText, 10);
      if (!isNaN(currentBadgeCount) && currentBadgeCount > 0) {
        await chrome.action.setBadgeText({ text: (currentBadgeCount > 1) ? (currentBadgeCount - 1).toString() : '' });
      } else {
        await chrome.action.setBadgeText({ text: '' });
      }

      // Reduce dropdown counter
      const fid = String(activeFeedId);
      if (unreadCounts[fid] && unreadCounts[fid] > 0) {
        unreadCounts[fid]--;
      } else if (unreadCounts[activeFeedId] && unreadCounts[activeFeedId] > 0) {
        unreadCounts[activeFeedId]--;
      }

      const { readArticleUrls = {}, unreadArticleUrls = {} } = await chrome.storage.local.get(['readArticleUrls', 'unreadArticleUrls']);
      const updatedReads = { ...readArticleUrls, [postLink]: Date.now() };
      const updatedUnreads = { ...unreadArticleUrls };
      delete updatedUnreads[postLink];

      // Save changes
      await chrome.storage.local.set({ 
        readLinks: readLinks, 
        readArticleUrls: updatedReads,
        unreadCounts: unreadCounts,
        unreadArticleUrls: updatedUnreads 
      });
      
      // Sync to PureTidings Desktop
      SatelliteBridge.markRead(postLink, true, activeFeedId || null).catch(() => {});

      // Reload dropdown to show counter
      await populateFeedSelector(); 
    }
  } catch (error) {
    console.error("Error marking post as read:", error);
  }
}

/**
 * Adds the click listener for "Read" ONLY to the title link
 */
async function addTitleClickListener(element, post) {
  const titleLink = element.querySelector('.post-title');
  if (!titleLink) return;
  
  titleLink.addEventListener('click', async (event) => {
    event.preventDefault();
    await markPostAsRead(element, post.link);

    // If it's an IMAP email, always open in Desktop Reader Mode
    if (post.isEmail || (post.link && post.link.startsWith('imap:'))) {
      let st = await SatelliteBridge.checkStatus(400);
      if (!st.connected) {
        SatelliteBridge.launchDesktop();
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 250));
          st = await SatelliteBridge.checkStatus(250);
          if (st.connected) break;
        }
      }
      await SatelliteBridge.openArticle(post.link, post.title, post.feedId);
      return;
    }

    chrome.tabs.create({ url: post.link, active: false });
  });
}

/**
 * Adds the click listener for "Favorite"
 */
function addFavoriteMarkerListener(element, post) {
  const starBtn = element.querySelector('.favorite-btn');
  
  starBtn.addEventListener('click', async (e) => {
    e.stopPropagation(); 
    e.preventDefault();
    
    const isFavorited = starBtn.classList.contains('favorited');
    const { favoritedLinks = [], favoritedArticleUrls = {}, unfavoritedArticleUrls = {} } = await chrome.storage.local.get(['favoritedLinks', 'favoritedArticleUrls', 'unfavoritedArticleUrls']);
    const newFavs = { ...favoritedArticleUrls };
    const newUnfavs = { ...unfavoritedArticleUrls };
    const now = Date.now();
    
    if (isFavorited) {
      const newLinks = favoritedLinks.filter(link => link !== post.link);
      newUnfavs[post.link] = now;
      delete newFavs[post.link];
      await chrome.storage.local.set({ favoritedLinks: newLinks, favoritedArticleUrls: newFavs, unfavoritedArticleUrls: newUnfavs });
      starBtn.classList.remove('favorited');
      starBtn.innerHTML = '&#9734;'; 
      starBtn.title = 'Add to favorites';
      await SatelliteBridge.toggleFavorite(post.link, false);
    } else {
      const newLinks = [...favoritedLinks.filter(link => link !== post.link), post.link];
      newFavs[post.link] = now;
      delete newUnfavs[post.link];
      await chrome.storage.local.set({ favoritedLinks: newLinks, favoritedArticleUrls: newFavs, unfavoritedArticleUrls: newUnfavs });
      starBtn.classList.add('favorited');
      starBtn.innerHTML = '&#9733;'; 
      starBtn.title = 'Remove from favorites';
      await SatelliteBridge.toggleFavorite(post.link, true);
    }
  });
}

/**
 * Adds the click listener for "Reader Mode" (Directly routed to PureTidings Desktop Reader)
 */
function addReaderModeListener(element, post) {
  const readBtn = element.querySelector('.read-mode-btn');
  if (!readBtn) return;
  
  readBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    e.preventDefault();
    
    try {
      await markPostAsRead(element, post.link);
      
      let st = await SatelliteBridge.checkStatus(400);
      if (!st.connected) {
        SatelliteBridge.launchDesktop();
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 250));
          st = await SatelliteBridge.checkStatus(250);
          if (st.connected) break;
        }
      }
      await SatelliteBridge.openArticle(post.link, post.title, post.feedId);
    } catch (error) {
      console.error("Error in reader button listener:", error);
    }
  });
}

/**
 * Filters the displayed posts based on the search input
 */
function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // $& means the whole matched string
}

function handleSearch() {
  const searchInput = searchBox.value.trim();
  const searchTerms = searchInput.split(',').map(t => t.trim()).filter(t => t.length > 0);

  const searchConditionGroups = searchTerms.map(term => {
    const conditions = [];
    let currentMustNot = false;
    const components = term.split(/(?:^|\s)(\+|\-)/);
    
    components.forEach(comp => {
        const trimmed = comp.trim();
        if (trimmed === '+') {
            currentMustNot = false;
        } else if (trimmed === '-') {
            currentMustNot = true;
        } else if (trimmed !== '') {
            const escapedTerm = escapeRegExp(trimmed).replace(/\\\*/g, '.*');
            conditions.push({
                regex: new RegExp(escapedTerm, 'i'),
                mustNot: currentMustNot
            });
        }
    });
    return conditions;
  }).filter(group => group.length > 0);

  const posts = container.querySelectorAll('.post-item');
  let visibleCount = 0;

  posts.forEach(post => {
    // Only consider posts that are not hidden by rules
    if (post.dataset.isHidden === 'true') {
      post.style.display = 'none';
      return;
    }

    let isVisible = false;
    if (searchConditionGroups.length === 0) {
        isVisible = true;
    } else {
        const postData = post.postData || {};
        const textToSearch = `${postData.title || ''} ${postData.description || ''} ${postData.link || ''}`;

        isVisible = searchConditionGroups.some(group => {
            return group.every(cond => {
                const isMatch = cond.regex.test(textToSearch);
                return cond.mustNot ? !isMatch : isMatch;
            });
        });
    }

    post.style.display = isVisible ? 'flex' : 'none';
    if (isVisible) visibleCount++;
  });

  let isEmail = false;
  try {
    const curFeedId = selectTriggerText.dataset?.feedId;
    const activeNode = (typeof findNodeById === 'function') ? findNodeById(currentFeedTree, curFeedId) : null;
    isEmail = isEmailFeed(activeNode, curFeedId);
  } catch (_) {}

  const originalMessage = isEmail ? "Inbox is empty." : "No posts found.";
  if (posts.length > 0 && visibleCount === 0) {
    emptyMessage.textContent = isEmail ? "No emails match your search." : "No posts match your search.";
    emptyMessage.classList.remove('hidden');
  } else if (posts.length > 0 && visibleCount > 0) {
    emptyMessage.classList.add('hidden');
  } else if (posts.length === 0 && !loadingSpinner.classList.contains('hidden')) {
     emptyMessage.classList.add('hidden');
  } else if (posts.length === 0 && searchBox.value.length > 0) {
     emptyMessage.textContent = originalMessage; 
     emptyMessage.classList.remove('hidden');
  }
}

/**
 * Sends a message to the service worker to scan the page
 */
async function handleScanPage(e) {
  e.preventDefault();
  
  if (isScanning) return; // Prevent re-execution if a scan is already running
  isScanning = true;
  
  scanPageButton.disabled = true;
  scanPageButton.style.opacity = '0.5'; 
  showFooterStatus('Scanning page for feeds...');

  try {
    const response = await chrome.runtime.sendMessage({ action: "scanCurrentPage" });
    if (response.status === 'ok') {
      hideFooterStatus();
      displayScanResults(response.data);
    } else {
      throw new Error(response.message);
    }
  } catch (error) {
    showFooterStatus(`Error: ${error.message}`, true);
    scanResultsContainer.classList.add('hidden');
    scanResultsContainer.innerHTML = '';
  } finally {
    scanPageButton.disabled = false; 
    scanPageButton.style.opacity = '1'; 
    isScanning = false; // Release the lock
  }
}

/**
 * Displays a status message in the footer
 */
function showFooterStatus(message, isError = false) {
  footerStatus.textContent = message;
  footerStatus.className = isError ? 'error' : '';
  footerStatus.classList.remove('hidden');
}

/**
 * Hides the status message in the footer
 */
function hideFooterStatus() {
  footerStatus.classList.add('hidden');
}

function normalizeFeedUrlForComparison(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    let u = url.trim().toLowerCase();
    u = u.replace(/^https?:\/\//i, '');
    u = u.replace(/^www\./i, '');
    u = u.replace(/\/+$/, '');
    return u;
  } catch (_) {
    return (url || '').trim().toLowerCase().replace(/\/+$/, '');
  }
}

function extractFeedYouTubeChannelId(url) {
  if (!url || typeof url !== 'string') return null;
  const matchId = url.match(/channel_id=([a-zA-Z0-9_-]+)/i) || url.match(/\/channel\/([a-zA-Z0-9_-]+)/i);
  if (matchId) return matchId[1];
  const matchHandle = url.match(/youtube\.com\/@([a-zA-Z0-9_.-]+)/i);
  if (matchHandle) return '@' + matchHandle[1].toLowerCase();
  return null;
}

function checkIsFeedAlreadyAdded(feed, existingFeeds) {
  if (!feed || !existingFeeds || existingFeeds.length === 0) return false;
  const targetUrls = [feed.url, feed.originalUrl].filter(Boolean);
  
  for (const tUrl of targetUrls) {
    const normTarget = normalizeFeedUrlForComparison(tUrl);
    const targetYtId = extractFeedYouTubeChannelId(tUrl);

    for (const existing of existingFeeds) {
      if (!existing || !existing.url) continue;
      const normExisting = normalizeFeedUrlForComparison(existing.url);
      if (normTarget === normExisting) return true;

      if (targetYtId) {
        const existingYtId = extractFeedYouTubeChannelId(existing.url);
        if (existingYtId && existingYtId === targetYtId) return true;
      }

      // Check common feed suffixes
      const cleanTarget = normTarget.replace(/\/feed\/?$/, '').replace(/\.xml\/?$/, '').replace(/\/rss\/?$/, '');
      const cleanExisting = normExisting.replace(/\/feed\/?$/, '').replace(/\.xml\/?$/, '').replace(/\/rss\/?$/, '');
      if (cleanTarget.length > 5 && cleanTarget === cleanExisting) return true;
    }
  }
  return false;
}

/**
 * Displays the scan results in the popup
 */
async function displayScanResults(foundFeeds, errorMsg = null) {
  scanResultsContainer.innerHTML = ''; 
  scanResultsContainer.classList.remove('hidden');

  // Freshly read current feed tree from storage & desktop
  const localData = await chrome.storage.local.get('feedTree');
  if (localData.feedTree && Array.isArray(localData.feedTree) && localData.feedTree.length > 0) {
    currentFeedTree = localData.feedTree;
  }

  // Flatten currentFeedTree to get existing feeds
  const allExistingFeeds = [];
  function collectFeeds(nodes) {
    nodes.forEach(node => {
      if (!node) return;
      if (node.type === 'feed') allExistingFeeds.push(node);
      if (node.type === 'folder' && node.children) collectFeeds(node.children);
    });
  }
  collectFeeds(currentFeedTree);

  if (errorMsg) {
    const p = document.createElement('p');
    p.textContent = String(errorMsg);
    scanResultsContainer.appendChild(p);
    return;
  }

  if (!foundFeeds || foundFeeds.length === 0) {
    const p = document.createElement('p');
    p.textContent = 'No feeds found on this page.';
    scanResultsContainer.appendChild(p);
    return;
  }

  const realFeeds = foundFeeds.filter(f => !f.isCurrentPage);
  const currentPageFallback = foundFeeds.find(f => f.isCurrentPage);

  if (realFeeds.length === 0 && currentPageFallback) {
    const hint = document.createElement('p');
    hint.style.fontSize = '12px';
    hint.style.marginBottom = '8px';
    hint.style.color = '#666';
    hint.textContent = "No feed links found in page head. Add current URL?";
    scanResultsContainer.appendChild(hint);
  }

  foundFeeds.forEach(feed => {
    const item = document.createElement('div');
    item.className = 'found-feed-item';

    let title = String(feed.title || feed.url || '');
    if (title.length > 40) title = title.substring(0, 37) + '...';

    const isAlreadyAdded = checkIsFeedAlreadyAdded(feed, allExistingFeeds);

    const span = document.createElement('span');
    span.title = String(feed.url || '');
    span.textContent = `${feed.isCurrentPage ? 'Current URL: ' : ''}${title}`;

    const btnEl = document.createElement('button');
    btnEl.dataset.url = String(feed.url || '');
    btnEl.dataset.title = String(feed.title || feed.url || '');
    btnEl.disabled = !!isAlreadyAdded;
    btnEl.textContent = isAlreadyAdded ? 'Added' : 'Add';

    item.appendChild(span);
    item.appendChild(btnEl);

    btnEl.addEventListener('click', async (e) => {
      const btn = e.target;
      const url = btn.dataset.url;
      let feedTitle = btn.dataset.title;

      if (!feedTitle || feedTitle === url || feedTitle === "Current Page URL") {
        try { feedTitle = new URL(url).hostname; } catch (e) { feedTitle = "New Feed"; }
      }

      btn.textContent = 'Adding...';
      btn.disabled = true;

      try {
        // 1. Add to PureTidings Desktop Application via bridge
        const addedViaDesktop = await SatelliteBridge.addFeed(url, feedTitle);

        // 2. Fallback to extension service worker only if Desktop bridge is offline
        if (!addedViaDesktop) {
          await chrome.runtime.sendMessage({
            action: "addFeed",
            feed: { name: feedTitle, url: url, type: 'feed' }
          });
        }

        // 3. Immediately pull latest state from Desktop
        const freshData = await SatelliteBridge.fetchData();
        if (freshData && freshData.feedTree) {
          currentFeedTree = freshData.feedTree;
          await chrome.storage.local.set({ 
            feedTree: freshData.feedTree, 
            allPosts: freshData.allPosts || {},
            unreadCounts: freshData.unreadCounts || {}
          });
        } else {
          const lData = await chrome.storage.local.get('feedTree');
          currentFeedTree = lData.feedTree || [];
        }

        btn.textContent = 'Added';
        btn.disabled = true;
        await populateFeedSelector();
      } catch (err) {
        console.error("Error adding feed:", err);
        btn.textContent = 'Error';
        btn.style.backgroundColor = '#d93025';
        showFooterStatus(err.message || "Could not add feed.", true);
        setTimeout(() => {
          btn.textContent = 'Add';
          btn.style.backgroundColor = '';
          btn.disabled = false;
        }, 3000);
      }
    });

    scanResultsContainer.appendChild(item);
  });
}

async function handleAiAnalyzePage(e) {
  e.preventDefault();
  aiAnalyzePageButton.disabled = true;
  aiAnalyzePageButton.style.opacity = '0.5';

  try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.url) throw new Error("No active tab found.");

      showFooterStatus('Sending to PureTidings Desktop for AI summary...');
      
      let st = await SatelliteBridge.checkStatus(400);
      if (!st.connected) {
        SatelliteBridge.launchDesktop();
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 250));
          st = await SatelliteBridge.checkStatus(250);
          if (st.connected) break;
        }
      }

      const sent = await SatelliteBridge.summarizeUrl(tab.url);
      if (sent) {
          showFooterStatus('Opened in PureTidings Desktop!');
          setTimeout(() => {
              window.close();
          }, 600);
      } else {
          showFooterStatus('PureTidings Desktop launched. Please retry in a moment.');
      }
  } catch (error) {
      showFooterStatus(`Error: ${error.message}`, true);
  } finally {
      aiAnalyzePageButton.disabled = false;
      aiAnalyzePageButton.style.opacity = '1';
  }
}

/**
 * NEW: Checks for sync storage quota warnings and displays a banner
 */
async function checkSyncWarnings() {
    const keys = ['feedTree', 'favoritedLinks', 'summaryLinks'];
    const banner = document.getElementById('sync-warning-banner');
    if (!banner) return;

    const warnings = await chrome.storage.local.get(keys.map(k => `quotaWarning_${k}`));
    
    let highestLevel = null;
    let message = '';
    
    for (const key of keys) {
        const quota = warnings[`quotaWarning_${key}`];
        if (quota && quota.level !== 'green') {
            const label = key === 'feedTree' ? 'Feeds' : (key === 'favoritedLinks' ? 'Favorites' : 'Summary');
            if (quota.level === 'red') {
                highestLevel = 'red';
                message = `Sync FULL for ${label}! Please cleanup.`;
                break;
            } else if (!highestLevel) {
                highestLevel = 'yellow';
                message = `Sync for ${label} is 80% full.`;
            }
        }
    }
    
    if (highestLevel) {
        banner.textContent = message;
        banner.className = highestLevel;
        banner.classList.remove('hidden');

        // Add click listener to open settings
        banner.onclick = async () => {
            let st = await SatelliteBridge.checkStatus(400);
            if (!st.connected) SatelliteBridge.launchDesktop();
            await SatelliteBridge.openSettings();
            window.close();
        };
    } else {
        banner.classList.add('hidden');
    }
}

