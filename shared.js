export const DEFAULTS = {
  provider: "deepseek",
  endpoint: "https://api.deepseek.com/chat/completions",
  model: "deepseek-v4-flash",
  apiKey: "",
  autoOrganize: true,
  maxItems: 30,
  highConfidence: 0.85,
  pendingConfidence: 0.6,
  pendingFolder: "AI 待整理",
  contentAnalysis: true,
  excludedDomains: "",
  theme: "system",
  bookmarkOpenMode: "background",
  hoverEnter: "off",
  startupLocation: "bookmarksBar",
  startupFolderId: "",
  startupFolderTitle: "",
  scrollDirection: "vertical",
  columns: 5,
  itemsPerColumn: 10
};

export async function getSettings() {
  const [synced, local] = await Promise.all([
    chrome.storage.sync.get(DEFAULTS),
    chrome.storage.local.get({ apiKey:"" })
  ]);
  return { ...DEFAULTS, ...synced, apiKey:local.apiKey || synced.apiKey || "" };
}

export function flattenTree(nodes, parentPath = "") {
  const bookmarks = [];
  const folders = [];
  for (const node of nodes) {
    const path = parentPath ? `${parentPath} / ${node.title || "未命名"}` : (node.title || "根目录");
    if (node.url) bookmarks.push({ id: node.id, title: node.title, url: node.url, parentId: node.parentId, path: parentPath, dateAdded: node.dateAdded || 0 });
    else {
      if (node.parentId) folders.push({ id: node.id, title: node.title || "未命名", path });
      const child = flattenTree(node.children || [], path);
      bookmarks.push(...child.bookmarks);
      folders.push(...child.folders);
    }
  }
  return { bookmarks, folders };
}

export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

export async function addLog(entry) {
  const { activityLog = [] } = await chrome.storage.local.get("activityLog");
  await chrome.storage.local.set({ activityLog: [{ ...entry, time: Date.now() }, ...activityLog].slice(0, 500) });
}
