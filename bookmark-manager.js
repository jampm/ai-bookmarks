import { getSettings, domainOf } from "./shared.js";

for (const href of ["bookmark-tooltip.css", "bookmark-context-menu.css"]) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
}

const $ = selector => document.querySelector(selector);
const list = $("#bookmarks");
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
let root;
let treeRoot = { children:[] };
let current;
let viewData = {};
let aiData = { categories:{}, invalid:[] };
let activeView = "all";
let classificationMode = "ai";
let lastBatchId = "";
let settings = {};
let contextItem = null;
let contextAnchor = null;
let hoverTimer = 0;
let noticeTimer = 0;
let scrollFrame = 0;
let analysisPollTimer = 0;
let analysisPollBusy = false;
let activeAnalysisStatus = null;
let invalidCleanupPollTimer = 0;
let invalidCleanupPollBusy = false;
let activeInvalidCleanupStatus = null;

const tooltip = document.createElement("div");
tooltip.id = "bookmarkTooltip";
tooltip.setAttribute("role", "tooltip");
tooltip.hidden = true;
document.body.append(tooltip);

const contextMenu = document.createElement("div");
contextMenu.id = "bookmarkContextMenu";
contextMenu.setAttribute("role", "menu");
contextMenu.hidden = true;
document.body.append(contextMenu);

const editorDialog = document.createElement("dialog");
editorDialog.id = "bookmarkEditor";
document.body.append(editorDialog);

$("#search").setAttribute("aria-label", "搜索书签");
document.querySelector(".search kbd").textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";

$("#settings").onclick = openSettings;
$("#rootNav").onclick = () => {
  activeView = "all";
  current = classificationMode === "browser" ? browserRootFor(current) || browserRoot("bar") || root : root;
  $("#search").value = "";
  showActiveView();
};
$("#undoBatch").onclick = undoLastBatch;
$("#search").oninput = event => search(event.target.value);
$("#views").querySelectorAll("button[data-view]").forEach(button => button.onclick = () => switchView(button.dataset.view));
$("#views").querySelectorAll("button[data-browser-root]").forEach(button => button.onclick = () => switchBrowserRoot(button.dataset.browserRoot));
$("#classificationModes").querySelectorAll("button").forEach(button => button.onclick = () => switchMode(button.dataset.mode));
$("#aiOrganize").onclick = organizeAll;

list.addEventListener("scroll", () => {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    localStorage.setItem("lastScrollLeft", String(list.scrollLeft));
    localStorage.setItem("lastScrollTop", String(list.scrollTop));
  });
});

document.addEventListener("click", event => {
  if (!contextMenu.hidden && !contextMenu.contains(event.target)) hideContextMenu(false);
});
document.addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#search").focus();
    return;
  }
  if (event.key === "Escape" && !editorDialog.open) {
    if (!contextMenu.hidden) {
      event.preventDefault();
      hideContextMenu(true);
      return;
    }
    if ($("#search").value) {
      $("#search").value = "";
      showActiveView();
    }
  }
});
window.addEventListener("blur", () => hideContextMenu(false));
document.addEventListener("scroll", () => hideContextMenu(false), true);
systemTheme.addEventListener?.("change", () => {
  if (settings.theme === "system") applyAppearance();
});

async function load(options = {}) {
  const previousId = options.preserveCurrent ? current?.id : "";
  const previousVirtualPath = options.preserveCurrent && current?.virtual ? current.categoryPath || current.title : "";
  const [treeResult, viewsResult, aiResult, statusResult, invalidCleanupResult, nextSettings] = await Promise.all([
    chrome.runtime.sendMessage({ type:"tree" }),
    chrome.runtime.sendMessage({ type:"views" }),
    chrome.runtime.sendMessage({ type:"ai-library" }),
    chrome.runtime.sendMessage({ type:"analysis-status" }),
    chrome.runtime.sendMessage({ type:"invalid-cleanup-status" }),
    getSettings()
  ]);
  if (!treeResult.ok) return showNotice(treeResult.error, true, 0, settingsActions());

  settings = nextSettings;
  applyAppearance();
  treeRoot = { children:treeResult.roots || [treeResult.root] };
  root = selectStartupRoot(treeResult);
  viewData = viewsResult.ok ? viewsResult : {};
  aiData = aiResult.ok ? aiResult : { categories:{} };
  current = options.preserveCurrent ? findNode({ children:treeResult.roots || [treeResult.root] }, previousId) || root : root;
  if (previousVirtualPath && classificationMode === "ai") current = aiCategoryNode(previousVirtualPath) || root;

  const pendingCount = (viewData.pending || []).length;
  const duplicateCount = Number(viewData.duplicateGroups || 0);
  const invalidCount = (aiData.invalid || []).length;
  $("#pendingCount").textContent = pendingCount;
  $("#duplicateCount").textContent = duplicateCount;
  $("#duplicateCount").hidden = duplicateCount === 0;
  $("#invalidCount").textContent = invalidCount;
  $("#invalidCount").hidden = invalidCount === 0;
  const bookmarkCount = flatten(treeRoot).filter(item => item.url).length;
  $("#aiOrganize").disabled = bookmarkCount === 0;
  $("#aiOrganize").title = bookmarkCount ? "仅分析新增或尚未分析的网址，不重复处理已有结果" : "书签栏为空，暂无可整理内容";

  showActiveView();
  if (options.scrollPosition) restoreScroll(options.scrollPosition);
  else restoreStartupState();
  if (!options.skipAnalysisStatus) renderAnalysisStatus(statusResult.ok ? statusResult.status : null);
  if (!options.skipInvalidCleanupStatus) renderInvalidCleanupStatus(invalidCleanupResult.ok ? invalidCleanupResult.status : null);
}

async function undoLastBatch() {
  const result = await chrome.runtime.sendMessage({ type:"undo-batch", batchId:lastBatchId });
  if (!result.ok) return showNotice(result.error || "撤销失败", true, 0, settingsActions());
  showNotice(`已恢复 ${result.undone} 条 AI 分类，浏览器目录没有变化。`, false, 5000);
  $("#undoBatch").hidden = true;
  await load({ preserveCurrent:true, scrollPosition:currentScroll() });
}

async function organizeAll() {
  const button = $("#aiOrganize");
  if (button.disabled) return showNotice("书签栏为空，请先添加书签。", false, 4000);
  button.disabled = true;
  setAiButtonLabel("分析中…");
  showNotice("AI 正在分析新增或尚未处理的网址，已有结果会自动跳过…");
  try {
    const result = await chrome.runtime.sendMessage({ type:"organize-all" });
    if (!result.ok) {
      if (result.running) {
        await refreshAnalysisStatus();
        return;
      }
      await refreshAnalysisStatus();
      if (activeAnalysisStatus?.state === "error") return;
      showNotice(result.error || "AI 整理失败", true, 0, [
        { label:"打开设置", handler:openSettings },
        { label:"重试", handler:organizeAll }
      ]);
      return;
    }
    lastBatchId = result.batchId;
    $("#undoBatch").hidden = !lastBatchId;
    classificationMode = "ai";
    activeView = "all";
    $("#search").value = "";
    await load();
  } catch (error) {
    showNotice(error.message || "扩展连接已中断", true, 0, [
      { label:"打开设置", handler:openSettings },
      { label:"重试", handler:organizeAll }
    ]);
  } finally {
    if (activeAnalysisStatus?.state !== "running") {
      button.disabled = flatten(treeRoot).filter(item => item.url).length === 0;
      setAiButtonLabel("AI 整理");
    }
  }
}

function renderAnalysisStatus(status) {
  activeAnalysisStatus = status || null;
  const button = $("#aiOrganize");
  if (!status) return;
  if (status.state === "running") {
    button.disabled = true;
    setAiButtonLabel("分析中…");
    const progress = Number(status.total || 0) && Number(status.processed || 0) ? `（${status.processed}/${status.total}）` : "";
    showNotice(`${status.message || "AI 正在分析…"}${progress}`, false, 0);
    startAnalysisPolling();
    return;
  }
  stopAnalysisPolling();
  button.disabled = flatten(treeRoot).filter(item => item.url).length === 0;
  setAiButtonLabel("AI 整理");
  if (status.state === "success") {
    if (status.result?.batchId) {
      lastBatchId = status.result.batchId;
      $("#undoBatch").hidden = false;
    }
    showNotice(status.message || "AI 整理已完成。", false, 0, [
      { label:"关闭", handler:() => dismissAnalysisStatus(status.jobId) }
    ]);
    return;
  }
  showNotice(status.message || "AI 整理失败。", true, 0, [
    { label:"打开设置", handler:openSettings },
    { label:"重试", handler:organizeAll },
    { label:"关闭", handler:() => dismissAnalysisStatus(status.jobId) }
  ]);
}

function startAnalysisPolling() {
  if (analysisPollTimer) return;
  analysisPollTimer = setInterval(refreshAnalysisStatus, 1200);
}

function stopAnalysisPolling() {
  clearInterval(analysisPollTimer);
  analysisPollTimer = 0;
}

async function refreshAnalysisStatus() {
  if (analysisPollBusy) return;
  analysisPollBusy = true;
  try {
    const previousState = activeAnalysisStatus?.state;
    const result = await chrome.runtime.sendMessage({ type:"analysis-status" });
    const status = result.ok ? result.status : null;
    if (previousState === "running" && status?.state === "success") await load({ preserveCurrent:true, skipAnalysisStatus:true });
    renderAnalysisStatus(status);
  } finally {
    analysisPollBusy = false;
  }
}

async function dismissAnalysisStatus(jobId) {
  await chrome.runtime.sendMessage({ type:"ack-analysis-status", jobId });
  if (String(activeAnalysisStatus?.jobId) !== String(jobId)) return;
  activeAnalysisStatus = null;
  const notice = $("#notice");
  notice.className = "";
  notice.replaceChildren();
}

function setAiButtonLabel(label) {
  const button = $("#aiOrganize");
  const textNode = [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
  if (textNode) textNode.textContent = label;
  else button.append(document.createTextNode(label));
}

function switchMode(mode) {
  classificationMode = mode;
  activeView = "all";
  current = mode === "browser" ? browserRoot("bar") || root : root;
  $("#search").value = "";
  showActiveView();
}

function switchBrowserRoot(kind) {
  classificationMode = "browser";
  activeView = "all";
  current = browserRoot(kind) || browserRoot("bar") || root;
  $("#search").value = "";
  showActiveView();
}

function switchView(view) {
  activeView = view;
  current = root;
  $("#search").value = "";
  showActiveView();
}

function selectControls() {
  $("#classificationModes").querySelectorAll("button").forEach(button => {
    const active = button.dataset.mode === classificationMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  $("#views").querySelectorAll("button[data-view]").forEach(button => {
    button.hidden = classificationMode !== "ai";
    const active = button.dataset.view === activeView;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $("#views").querySelectorAll("button[data-browser-root]").forEach(button => {
    button.hidden = classificationMode !== "browser";
    const section = browserRootFor(current);
    const active = section && section === browserRoot(button.dataset.browserRoot);
    button.classList.toggle("active", Boolean(active));
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function showActiveView() {
  selectControls();
  if (classificationMode === "ai") {
    if (activeView === "recent") return render(viewData.recent || [], "最近添加", "", { rowFirst:true, emptyKind:"recent" });
    if (activeView === "pending") return render(viewData.pending || [], "AI 待整理", "pending", { rowFirst:true, emptyKind:"pending" });
    if (activeView === "duplicates") {
      render(viewData.duplicates || [], `重复书签 · ${viewData.duplicateGroups || 0} 组`, "duplicate", { rowFirst:true, emptyKind:"duplicates" });
      renderDuplicateCleanup();
      return;
    }
    if (activeView === "invalid") {
      render(aiData.invalid || [], `已失效书签 · ${(aiData.invalid || []).length} 条`, "", { rowFirst:true, wideItems:true, emptyKind:"invalid" });
      renderInvalidCleanup();
      return;
    }
    if (current?.virtual) {
      const children = current.children || [];
      const hasSubcategories = children.some(item => item.virtual);
      return render(children, `AI 分类 · ${current.categoryPath || current.title}`, "", { categoryGrid:hasSubcategories, rowFirst:!hasSubcategories, wideItems:current.invalid, emptyKind:"ai-items" });
    }
    return renderAiCategories();
  }
  return render(current?.children || [], current === root ? `浏览器分类 · ${root?.title || "全部书签栏"}` : current?.title, "", { emptyKind:"browser" });
}

function renderAiCategories() {
  const categories = buildAiCategoryTree(aiData.categories || {});
  if ((aiData.uncategorized || []).length) {
    categories.push({ id:"ai-uncategorized", title:"尚未 AI 分类", children:aiData.uncategorized, virtual:true, count:aiData.uncategorized.length, uncategorized:true });
  }
  render(categories, "AI书签", "ai-category", { categoryGrid:true, emptyKind:"ai-categories" });
}

function renderDuplicateCleanup() {
  const groups = Number(viewData.duplicateGroups || 0);
  if (!groups) return;
  const duplicateCopies = Math.max(0, (viewData.duplicates || []).length - groups);
  const banner = document.createElement("div");
  banner.className = "duplicate-cleanup";
  banner.innerHTML = `<span><strong>发现 ${groups} 组重复网址</strong><small>可删除 ${duplicateCopies} 个副本，每组保留最早收藏的一条，并同步更新浏览器分类。</small></span><button type="button">一键清除重复网站</button>`;
  banner.querySelector("button").onclick = () => confirmClearDuplicates(duplicateCopies, groups);
  list.prepend(banner);
}

function renderInvalidCleanup() {
  const count = (aiData.invalid || []).length;
  if (!count) return;
  const banner = document.createElement("div");
  banner.className = "invalid-cleanup";
  banner.innerHTML = `<span><strong>发现 ${count} 个确认失效网址</strong><small>删除前会再次检测；恢复正常或暂时无法确认的网址不会删除。</small></span><button type="button">复检并删除失效网址</button>`;
  banner.querySelector("button").onclick = () => confirmClearInvalid(count);
  list.prepend(banner);
}

function aiCategoryNode(title) {
  if (title === "已失效") {
    const children = aiData.invalid || [];
    return children.length ? { id:"ai-invalid", title, children, virtual:true, count:children.length, invalid:true } : null;
  }
  if (title === "尚未 AI 分类") {
    const children = aiData.uncategorized || [];
    return children.length ? { id:"ai-uncategorized", title, children, virtual:true, count:children.length, uncategorized:true } : null;
  }
  return findAiCategory(buildAiCategoryTree(aiData.categories || {}), title);
}

function buildAiCategoryTree(categories) {
  const roots = [];
  const byPath = new Map();
  for (const [rawPath, bookmarks] of Object.entries(categories)) {
    const segments = categorySegments(rawPath);
    if (!segments.length) continue;
    let siblings = roots;
    let parentPath = "";
    for (const segment of segments) {
      const categoryPath = parentPath ? `${parentPath} / ${segment}` : segment;
      let node = byPath.get(categoryPath);
      if (!node) {
        node = { id:`ai-${categoryPath}`, title:segment, categoryPath, children:[], directBookmarks:[], virtual:true, count:0 };
        byPath.set(categoryPath, node);
        siblings.push(node);
      }
      siblings = node.children;
      parentPath = categoryPath;
    }
    byPath.get(parentPath).directBookmarks.push(...bookmarks);
  }
  const finalize = nodes => nodes.map(node => {
    node.children = finalize(node.children);
    node.count = node.directBookmarks.length + node.children.reduce((total, child) => total + child.count, 0);
    node.children.push(...node.directBookmarks);
    delete node.directBookmarks;
    return node;
  }).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, "zh-CN"));
  return finalize(roots);
}

function categorySegments(value) {
  return String(value || "").split(/\s*\/\s*/).map(segment => segment.trim()).filter(Boolean);
}

function findAiCategory(nodes, pathOrTitle) {
  for (const node of nodes) {
    if (node.categoryPath === pathOrTitle || node.title === pathOrTitle) return node;
    const found = findAiCategory(node.children.filter(child => child.virtual), pathOrTitle);
    if (found) return found;
  }
  return null;
}

function search(value) {
  const keyword = value.trim().toLowerCase();
  if (!keyword) return showActiveView();
  const meta = viewData.bookmarkMeta || {};
  const results = flatten(treeRoot).filter(item => {
    const data = meta[item.id] || {};
    return item.url && `${displayTitle(item)} ${item.url} ${data.category || ""} ${(data.tags || []).join(" ")} ${data.summary || ""}`.toLowerCase().includes(keyword);
  });
  render(results, `搜索 · ${results.length} 条`, "", { rowFirst:true, emptyKind:"search" });
}

function render(items, label, state = "", options = {}) {
  $("#location").textContent = label || "全部书签栏";
  hideTooltip();
  hideContextMenu(false);
  list.className = [options.categoryGrid ? "category-grid" : "", options.wideItems ? "wide-items" : ""].filter(Boolean).join(" ");
  list.style.removeProperty("grid-template-rows");
  list.style.removeProperty("grid-auto-flow");
  if (!items.length) {
    renderEmpty(options.emptyKind || "generic");
    saveCurrentFolder();
    return;
  }

  const meta = viewData.bookmarkMeta || {};
  const showAiMeta = classificationMode === "ai" || activeView !== "all";
  const arrangedItems = arrangeItems(items);
  list.innerHTML = arrangedItems.map(item => {
    if (item.virtual) {
      const icon = item.uncategorized || item.invalid ? "icons/bookmark.svg" : "icons/sparkles.svg";
      const description = item.invalid ? "访问异常 · 保留原分类" : item.uncategorized ? "等待生成分类" : item.children?.some(child => child.virtual) ? "AI 分类目录" : "AI 虚拟分类";
      return `<button class="item category-card ${item.invalid ? "invalid-category" : ""}" data-id="${escapeHtml(item.id)}" aria-describedby="bookmarkTooltip"><span class="category-icon"><img src="${icon}" alt=""></span><span class="category-copy"><strong>${escapeHtml(displayTitle(item))}</strong><small>${description}</small></span><b class="category-count">${Number(item.count || 0)} 条</b></button>`;
    }
    const itemMeta = meta[item.id] || item.aiMeta || {};
    const tag = itemMeta.health === "invalid" ? "已失效" : showAiMeta ? itemMeta.tags?.[0] : "";
    return `<button class="item ${state} ${itemMeta.health === "invalid" ? "invalid-link" : ""}" data-id="${escapeHtml(item.id)}" aria-describedby="bookmarkTooltip"><img src="${iconFor(item)}" alt=""><span class="item-title">${escapeHtml(displayTitle(item))}</span>${tag ? `<small class="tag">${escapeHtml(tag)}</small>` : ""}</button>`;
  }).join("");

  list.querySelectorAll(".item").forEach((button, index) => {
    const item = arrangedItems[index];
    const icon = button.querySelector("img");
    if (icon && item.url) icon.onerror = () => { icon.onerror = null; icon.src = "icons/bookmark.svg"; };
    button.onclick = () => open(item);
    button.oncontextmenu = event => {
      event.preventDefault();
      showContextMenu(item, event.clientX, event.clientY, button);
    };
    button.onkeydown = event => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        const rect = button.getBoundingClientRect();
        showContextMenu(item, rect.left + 20, rect.top + 20, button);
      }
    };
    button.onmouseenter = event => {
      showTooltip(item, event.clientX, event.clientY);
      scheduleFolderOpen(item);
    };
    button.onmousemove = event => positionTooltip(event.clientX, event.clientY);
    button.onmouseleave = () => {
      clearTimeout(hoverTimer);
      hideTooltip();
    };
    button.onfocus = () => {
      const rect = button.getBoundingClientRect();
      showTooltip(item, rect.right, rect.top + rect.height / 2);
    };
    button.onblur = hideTooltip;
  });
  saveCurrentFolder();
}

function arrangeItems(items) {
  if (settings.scrollDirection !== "vertical" || items.length < 2) return items;
  const columns = Math.max(1, Math.min(8, Number(settings.columns) || 5));
  const perColumn = Math.max(4, Math.min(30, Number(settings.itemsPerColumn) || 10));
  const capacity = columns * perColumn;
  const arranged = [];
  for (let start = 0; start < items.length; start += capacity) {
    const block = items.slice(start, start + capacity);
    const activeColumns = Math.min(columns, block.length);
    const baseLength = Math.floor(block.length / activeColumns);
    const extra = block.length % activeColumns;
    const lengths = Array.from({ length:activeColumns }, (_, column) => baseLength + (column < extra ? 1 : 0));
    const offsets = [];
    lengths.reduce((offset, length, column) => (offsets[column] = offset, offset + length), 0);
    const rows = Math.max(...lengths);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < activeColumns; column++) {
        if (row < lengths[column]) arranged.push(block[offsets[column] + row]);
      }
    }
  }
  return arranged;
}

function renderEmpty(kind) {
  const states = {
    search:{ icon:"icons/search.svg", title:"没有匹配结果", description:"试试更短的关键词，或清除当前搜索条件。", action:"clear-search", actionLabel:"清除搜索" },
    pending:{ icon:"icons/sparkles.svg", title:"所有书签都已整理", description:"当前没有低置信度或等待处理的书签。" },
    duplicates:{ icon:"icons/bookmark.svg", title:"没有发现重复书签", description:"规范化网址后，没有找到重复收藏。" },
    invalid:{ icon:"icons/bookmark.svg", title:"没有已失效书签", description:"AI 检测到的链接当前均可正常访问。" },
    recent:{ icon:"icons/bookmark.svg", title:"还没有最近收藏", description:"新添加的书签会显示在这里。", action:"new-bookmark", actionLabel:"新建书签" },
    "ai-categories":{ icon:"icons/sparkles.svg", title:"还没有 AI 分类", description:"先添加书签，再使用 AI 整理生成独立分类。", action:"switch-browser", actionLabel:"查看浏览器分类" },
    "ai-items":{ icon:"icons/sparkles.svg", title:"这个分类暂时为空", description:"重新执行 AI 整理后，分类内容会自动更新。", action:"ai-organize", actionLabel:"重新整理" },
    browser:{ icon:"icons/bookmark.svg", title:`${displayTitle(current || root)}还没有内容`, description:"可以新建书签，或通过 Chrome 原生收藏功能添加网页。", action:"new-bookmark", actionLabel:"新建书签" },
    generic:{ icon:"icons/bookmark.svg", title:"这里暂时没有内容", description:"切换视图或添加书签后再试。" }
  };
  const state = states[kind] || states.generic;
  list.innerHTML = `<div class="empty"><img src="${state.icon}" alt=""><strong>${escapeHtml(state.title)}</strong><p>${escapeHtml(state.description)}</p>${state.action ? `<button data-empty-action="${state.action}">${state.actionLabel}</button>` : ""}</div>`;
  const action = list.querySelector("[data-empty-action]");
  if (action) action.onclick = () => runEmptyAction(action.dataset.emptyAction);
}

function runEmptyAction(action) {
  if (action === "clear-search") {
    $("#search").value = "";
    showActiveView();
  } else if (action === "new-bookmark") {
    editDialog({ mode:"new-bookmark", parentId:current?.id || root?.id || "1", title:"新建书签", url:"https://" });
  } else if (action === "switch-browser") {
    switchMode("browser");
  } else if (action === "ai-organize") {
    organizeAll();
  }
}

function open(item) {
  if (item.url) return openBookmark(item);
  current = item;
  $("#search").value = "";
  showActiveView();
}

function openBookmark(item) {
  if (settings.bookmarkOpenMode === "current") return chrome.tabs.update?.({ url:item.url }) || chrome.tabs.create({ url:item.url });
  if (settings.bookmarkOpenMode === "background") return chrome.tabs.create({ url:item.url, active:false });
  return chrome.tabs.create({ url:item.url, active:true });
}

function flatten(node) {
  return (node?.children || []).flatMap(child => [child, ...flatten(child)]);
}

function displayTitle(item) {
  const title = typeof item?.title === "string" ? item.title.trim() : "";
  if (title) return title;
  if (item?.url) return domainOf(item.url) || safeHostname(item.url) || "无标题书签";
  return "未命名文件夹";
}

function safeHostname(url) {
  try { return new URL(url).hostname || url; } catch { return ""; }
}

function iconFor(item) {
  if (!item.url) return "icons/folder.svg";
  return globalThis.__PREVIEW__
    ? `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(item.url)}&sz=32`
    : `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(item.url)}&size=32`;
}

function showTooltip(item, x, y) {
  const meta = viewData.bookmarkMeta?.[item.id] || item.aiMeta || {};
  const tags = item.virtual ? ["AI 虚拟分类"] : (meta.tags || []);
  let analysis;
  if (item.virtual) analysis = `主题：${item.categoryPath || displayTitle(item)}\n共 ${item.count ?? item.children?.length ?? 0} 条书签`;
  else if (item.url && meta.category) analysis = [
    `分类：${meta.category}`,
    meta.health === "invalid" && `访问状态：已确认失效${meta.healthReason ? `（${meta.healthReason}）` : ""}`,
    meta.health === "suspect" && `访问状态：待复检${meta.healthReason ? `（${meta.healthReason}）` : ""}`,
    meta.health === "restricted" && `访问状态：访问受限${meta.healthReason ? `（${meta.healthReason}）` : ""}`,
    meta.reason && `理由：${meta.reason}`,
    meta.summary && `摘要：${meta.summary}`,
    Number.isFinite(meta.confidence) && `置信度：${Math.round(meta.confidence * 100)}%`
  ].filter(Boolean).join("\n");
  else if (item.url) analysis = "尚未生成 AI 分析结果";
  else analysis = "Chrome 浏览器原生文件夹，AI 分类不会修改此目录";
  tooltip.replaceChildren(
    tooltipRow("标题", displayTitle(item)),
    tooltipRow("URL", item.url || "—"),
    tooltipRow("AI 标签", tags.length ? tags.join("、") : "—"),
    tooltipRow("AI 分析结果", analysis)
  );
  tooltip.hidden = false;
  positionTooltip(x, y);
}

function tooltipRow(label, value) {
  const row = document.createElement("div");
  if (label === "URL") row.className = "tooltip-url";
  const name = document.createElement("b");
  const content = document.createElement("span");
  name.textContent = label;
  content.textContent = value;
  if (label === "URL" && value !== "—") content.title = value;
  row.append(name, content);
  return row;
}

function positionTooltip(x, y) {
  if (tooltip.hidden) return;
  const gap = 12;
  const width = tooltip.offsetWidth;
  const height = tooltip.offsetHeight;
  const preferredLeft = x > innerWidth / 2 ? x - width - gap : x + gap;
  const left = Math.max(8, Math.min(preferredLeft, innerWidth - width - 8));
  const below = y + gap;
  const top = below + height <= innerHeight - 8 ? below : Math.max(8, y - height - gap);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideTooltip() {
  tooltip.hidden = true;
}

function applyAppearance() {
  const preferred = settings.theme === "system" ? (systemTheme.matches ? "dark" : "light") : settings.theme;
  const columns = Math.max(1, Math.min(8, Number(settings.columns) || 5));
  const itemsPerColumn = Math.max(4, Math.min(30, Number(settings.itemsPerColumn) || 10));
  const popupWidth = Math.min(800, Math.max(560, columns * 145 + 40));
  document.documentElement.dataset.theme = preferred;
  document.documentElement.dataset.columns = String(columns);
  document.documentElement.dataset.dense = String(columns >= 4);
  document.documentElement.style.setProperty("--layout-columns", String(columns));
  document.documentElement.style.setProperty("--items-per-column", String(itemsPerColumn));
  document.documentElement.style.setProperty("--popup-width", `${popupWidth}px`);
}

function selectStartupRoot(treeResult) {
  const roots = treeResult.roots || [];
  if (settings.startupLocation === "otherBookmarks") return roots.find(node => node.id === "2") || treeResult.root;
  if (settings.startupLocation === "custom") return findNode({ children:roots || [treeResult.root] }, settings.startupFolderId) || treeResult.root;
  if (settings.startupLocation?.startsWith("last")) {
    const id = localStorage.getItem("lastFolderId");
    return findNode({ children:roots || [treeResult.root] }, id) || treeResult.root;
  }
  return treeResult.root;
}

function restoreStartupState() {
  if (settings.startupLocation !== "lastScroll") return;
  restoreScroll({ left:Number(localStorage.getItem("lastScrollLeft") || 0), top:Number(localStorage.getItem("lastScrollTop") || 0) });
}

function restoreScroll(position) {
  requestAnimationFrame(() => {
    list.scrollLeft = Number(position.left || 0);
    list.scrollTop = Number(position.top || 0);
  });
}

function currentScroll() {
  return { left:list.scrollLeft, top:list.scrollTop };
}

function saveCurrentFolder() {
  if (current?.id) localStorage.setItem("lastFolderId", current.id);
}

function findNode(node, id) {
  if (!id) return null;
  if (String(node?.id) === String(id)) return node;
  for (const child of node?.children || []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function browserRoot(kind) {
  const roots = treeRoot.children || [];
  if (kind === "other") {
    return roots.find(node => String(node.id) === "2")
      || roots.find(node => /其他书签|other bookmarks/i.test(node.title || ""))
      || roots[1]
      || null;
  }
  return roots.find(node => String(node.id) === "1")
    || roots.find(node => /书签栏|bookmarks bar/i.test(node.title || ""))
    || roots[0]
    || null;
}

function browserRootFor(node) {
  if (!node) return null;
  return [browserRoot("bar"), browserRoot("other")].find(section => section && findNode(section, node.id)) || null;
}

function scheduleFolderOpen(item) {
  clearTimeout(hoverTimer);
  if (item.url || item.virtual || settings.hoverEnter === "off") return;
  const delays = { slow:900, medium:550, fast:280 };
  hoverTimer = setTimeout(() => open(item), delays[settings.hoverEnter] || 550);
}

function showContextMenu(item, x, y, anchor) {
  hideTooltip();
  contextItem = item;
  contextAnchor = anchor;
  document.querySelectorAll(".context-selected").forEach(element => element.classList.remove("context-selected"));
  anchor.classList.add("context-selected");
  const folder = !item.url;
  const virtual = Boolean(item.virtual);
  const actions = folder ? [
    { label:`打开全部（${countUrls(item)}）`, action:"open-all", disabled:countUrls(item) === 0 },
    { separator:true },
    { label:"新建书签", action:"new-bookmark", disabled:virtual },
    { label:"新建文件夹", action:"new-folder", disabled:virtual },
    { separator:true },
    { label:"设为启动目录", action:"set-startup", disabled:virtual },
    { label:"重命名…", action:"edit", disabled:virtual },
    { label:"删除", action:"delete", danger:true, disabled:virtual }
  ] : [
    { label:"在新标签中打开", action:"open-tab" },
    { label:"在后台打开", action:"open-background" },
    { label:"在隐身窗口中打开", action:"open-incognito" },
    { separator:true },
    { label:"新建书签", action:"new-bookmark" },
    { label:"新建文件夹", action:"new-folder" },
    { separator:true },
    { label:"更新为当前网址", action:"update-current" },
    { label:"编辑…", action:"edit" },
    { label:"删除", action:"delete", danger:true }
  ];
  contextMenu.innerHTML = actions.map(action => action.separator
    ? '<div class="menu-separator" role="separator"></div>'
    : `<button role="menuitem" data-action="${action.action}" ${action.disabled ? "disabled" : ""} class="${action.danger ? "danger" : ""}">${action.label}</button>`
  ).join("");
  contextMenu.querySelectorAll("button").forEach(button => button.onclick = () => runContextAction(button.dataset.action));
  contextMenu.onkeydown = handleContextMenuKeys;
  contextMenu.hidden = false;
  const width = contextMenu.offsetWidth;
  const height = contextMenu.offsetHeight;
  contextMenu.style.left = `${Math.max(6, Math.min(x, innerWidth - width - 6))}px`;
  contextMenu.style.top = `${Math.max(6, Math.min(y, innerHeight - height - 6))}px`;
  contextMenu.querySelector("button:not(:disabled)")?.focus();
}

function handleContextMenuKeys(event) {
  const items = [...contextMenu.querySelectorAll("button:not(:disabled)")];
  const index = items.indexOf(document.activeElement);
  let target;
  if (event.key === "ArrowDown") target = items[(index + 1 + items.length) % items.length];
  else if (event.key === "ArrowUp") target = items[(index - 1 + items.length) % items.length];
  else if (event.key === "Home") target = items[0];
  else if (event.key === "End") target = items.at(-1);
  else if (event.key === "Tab") target = items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length];
  else if (event.key === "Escape") {
    event.preventDefault();
    hideContextMenu(true);
    return;
  }
  if (target) {
    event.preventDefault();
    target.focus();
  }
}

function hideContextMenu(restoreFocus = false) {
  if (contextMenu.hidden) return;
  contextMenu.hidden = true;
  contextAnchor?.classList.remove("context-selected");
  if (restoreFocus) contextAnchor?.focus();
  contextAnchor = null;
}

async function runContextAction(action) {
  const item = contextItem;
  hideContextMenu(false);
  try {
    if (action === "open-all") {
      const count = countUrls(item);
      if (count > 10) return confirmOpenAll(item, count);
      return await nativeMessage({ type:"open-native-item", item, mode:"tab" }, `已打开 ${count} 个网站`);
    }
    if (action.startsWith("open-")) {
      const mode = action === "open-background" ? "background" : action === "open-incognito" ? "incognito" : "tab";
      return await nativeMessage({ type:"open-native-item", item, mode });
    }
    if (action === "new-bookmark") return editDialog({ mode:"new-bookmark", parentId:targetParent(item), title:"新建书签", url:"https://" });
    if (action === "new-folder") return editDialog({ mode:"new-folder", parentId:targetParent(item), title:"新建文件夹" });
    if (action === "edit") return editDialog({ mode:"edit", id:item.id, title:displayTitle(item), url:item.url, folder:!item.url });
    if (action === "update-current") return await nativeMessage({ type:"update-current-url", id:item.id }, "已更新为当前网址", { reload:true });
    if (action === "set-startup") {
      await chrome.storage.sync.set({ startupLocation:"custom", startupFolderId:item.id, startupFolderTitle:displayTitle(item) });
      settings.startupLocation = "custom";
      settings.startupFolderId = item.id;
      settings.startupFolderTitle = displayTitle(item);
      return showNotice(`已将“${displayTitle(item)}”设为启动目录`, false, 3500);
    }
    if (action === "delete") return confirmDelete(item);
  } catch (error) {
    showNotice(error.message || "操作失败", true, 0, settingsActions());
  }
}

function targetParent(item) {
  return item.url ? item.parentId || current?.id || root.id : item.id || current?.id || root.id;
}

function countUrls(item) {
  return item.url ? 1 : (item.children || []).reduce((total, child) => total + countUrls(child), 0);
}

async function nativeMessage(payload, success = "操作完成", options = {}) {
  const scrollPosition = currentScroll();
  const result = await chrome.runtime.sendMessage(payload);
  if (!result.ok) throw new Error(result.error || "操作失败");
  if (success) showNotice(success, false, 3000);
  if (options.reload) await load({ preserveCurrent:true, scrollPosition });
  return result;
}

function editDialog(data) {
  const isEdit = data.mode === "edit";
  const hasUrl = data.mode !== "new-folder" && !data.folder;
  editorDialog.innerHTML = `<form><h2>${isEdit ? "编辑" : data.mode === "new-folder" ? "新建文件夹" : "新建书签"}</h2><label>名称<input name="title" value="${escapeHtml(data.title || "")}" required maxlength="200"></label>${hasUrl ? `<label>网址<input name="url" value="${escapeHtml(data.url || "")}" required inputmode="url" placeholder="https://example.com"></label>` : ""}<p class="form-error" role="alert"></p><div><button type="button" class="secondary" data-cancel>取消</button><button type="submit">保存</button></div></form>`;
  const form = editorDialog.querySelector("form");
  const error = form.querySelector(".form-error");
  const save = form.querySelector('button[type="submit"]');
  form.querySelector("[data-cancel]").onclick = () => editorDialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    error.textContent = "";
    save.disabled = true;
    const values = new FormData(form);
    try {
      if (data.mode === "new-bookmark") await nativeMessage({ type:"create-native-bookmark", parentId:data.parentId, title:values.get("title"), url:values.get("url") }, "书签已创建", { reload:true });
      else if (data.mode === "new-folder") await nativeMessage({ type:"create-native-folder", parentId:data.parentId, title:values.get("title") }, "文件夹已创建", { reload:true });
      else {
        await nativeMessage({ type:"update-native-item", id:data.id, title:values.get("title"), ...(hasUrl ? { url:values.get("url") } : {}) }, "已保存修改", { reload:true });
        if (data.folder && String(settings.startupFolderId) === String(data.id)) {
          settings.startupFolderTitle = String(values.get("title"));
          await chrome.storage.sync.set({ startupFolderTitle:settings.startupFolderTitle });
        }
      }
      editorDialog.close();
    } catch (cause) {
      error.textContent = cause.message || "保存失败，请检查输入内容。";
      save.disabled = false;
    }
  };
  editorDialog.showModal();
  form.querySelector("input")?.focus();
}

function confirmDelete(item) {
  editorDialog.innerHTML = `<form><h2>确认删除</h2><p>确定删除“${escapeHtml(displayTitle(item))}”吗？${item.url ? "" : "文件夹内的所有书签也会被删除，此操作无法撤销。"}</p><p class="form-error" role="alert"></p><div><button type="button" class="secondary" data-cancel>取消</button><button type="submit" class="danger">删除</button></div></form>`;
  const form = editorDialog.querySelector("form");
  const error = form.querySelector(".form-error");
  const remove = form.querySelector('button[type="submit"]');
  form.querySelector("[data-cancel]").onclick = () => editorDialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    remove.disabled = true;
    try {
      await nativeMessage({ type:"remove-native-item", item }, "已删除", { reload:true });
      if (!item.url && String(settings.startupFolderId) === String(item.id)) {
        await chrome.storage.sync.set({ startupLocation:"bookmarksBar", startupFolderId:"", startupFolderTitle:"" });
        settings.startupLocation = "bookmarksBar";
        settings.startupFolderId = "";
      }
      editorDialog.close();
    } catch (cause) {
      error.textContent = cause.message || "删除失败。";
      remove.disabled = false;
    }
  };
  editorDialog.showModal();
  form.querySelector("[data-cancel]")?.focus();
}

function confirmClearDuplicates(count, groups) {
  editorDialog.innerHTML = `<form><h2>清除重复网站？</h2><p>将从 Chrome 原生书签中删除 ${count} 个重复副本，涉及 ${groups} 组网址；每组保留最早收藏的一条。此操作无法撤销。</p><p class="form-error" role="alert"></p><div><button type="button" class="secondary" data-cancel>取消</button><button type="submit" class="danger">删除重复项</button></div></form>`;
  const form = editorDialog.querySelector("form");
  const error = form.querySelector(".form-error");
  const remove = form.querySelector('button[type="submit"]');
  form.querySelector("[data-cancel]").onclick = () => editorDialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    remove.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type:"clear-duplicates" });
      if (!result.ok) throw new Error(result.error || "清理失败");
      editorDialog.close();
      showNotice(`已删除 ${result.deleted} 个重复书签，浏览器分类已同步更新。`, false, 5000);
      await load({ preserveCurrent:true });
    } catch (cause) {
      error.textContent = cause.message || "清理失败。";
      remove.disabled = false;
    }
  };
  editorDialog.showModal();
  form.querySelector("[data-cancel]")?.focus();
}

function confirmClearInvalid(count) {
  editorDialog.innerHTML = `<form><h2>复检并删除失效网址？</h2><p>将先重新检测 ${count} 个候选网址，只删除仍被确认失效的网址，并同步更新浏览器分类。恢复正常、访问受限或暂时无法确认的网址不会删除。</p><p class="form-error" role="alert"></p><div><button type="button" class="secondary" data-cancel>取消</button><button type="submit" class="danger">重新检测并删除</button></div></form>`;
  const form = editorDialog.querySelector("form");
  const error = form.querySelector(".form-error");
  const remove = form.querySelector('button[type="submit"]');
  form.querySelector("[data-cancel]").onclick = () => editorDialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    remove.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type:"start-clear-invalid" });
      if (!result.ok) throw new Error(result.error || "删除失败");
      editorDialog.close();
      activeInvalidCleanupStatus={jobId:result.jobId,state:"running",stage:"preparing",message:`正在后台复检 ${count} 个候选网址…`,processed:0,total:count};
      renderInvalidCleanupStatus(activeInvalidCleanupStatus);
    } catch (cause) {
      const raw=String(cause?.message||"");
      error.textContent=/message channel closed|receiving end does not exist|extension context invalidated/i.test(raw)?"扩展后台已重新加载，请关闭后重新打开 AI书签查看任务状态。":raw||"删除失败。";
      remove.disabled = false;
    }
  };
  editorDialog.showModal();
  form.querySelector("[data-cancel]")?.focus();
}

function renderInvalidCleanupStatus(status){
  activeInvalidCleanupStatus=status||null;
  if(!status)return;
  if(status.state==="running"){
    const progress=Number(status.total||0)?`（${Number(status.processed||0)}/${Number(status.total)}）`:"";
    showNotice(`${status.message||"正在后台复检失效网址…"}${progress}`,false,0);
    startInvalidCleanupPolling();return;
  }
  stopInvalidCleanupPolling();
  if(status.state==="success"){
    showNotice(status.message||"失效网址清理完成。",false,0,[{label:"关闭",handler:()=>dismissInvalidCleanupStatus(status.jobId)}]);return;
  }
  showNotice(status.message||"失效网址清理失败。",true,0,[{label:"重试",handler:()=>confirmClearInvalid((aiData.invalid||[]).length)},{label:"关闭",handler:()=>dismissInvalidCleanupStatus(status.jobId)}]);
}

function startInvalidCleanupPolling(){if(invalidCleanupPollTimer)return;invalidCleanupPollTimer=setInterval(refreshInvalidCleanupStatus,800);}
function stopInvalidCleanupPolling(){clearInterval(invalidCleanupPollTimer);invalidCleanupPollTimer=0;}
async function refreshInvalidCleanupStatus(){
  if(invalidCleanupPollBusy)return;invalidCleanupPollBusy=true;
  try{
    const previousState=activeInvalidCleanupStatus?.state;
    const result=await chrome.runtime.sendMessage({type:"invalid-cleanup-status"});
    const status=result.ok?result.status:null;
    if(previousState==="running"&&status?.state!=="running")await load({preserveCurrent:true,skipAnalysisStatus:true,skipInvalidCleanupStatus:true});
    renderInvalidCleanupStatus(status);
  }catch(error){
    stopInvalidCleanupPolling();
    showNotice("扩展后台连接已更新，请重新打开 AI书签查看清理结果。",true,0);
  }finally{invalidCleanupPollBusy=false;}
}
async function dismissInvalidCleanupStatus(jobId){
  await chrome.runtime.sendMessage({type:"ack-invalid-cleanup-status",jobId});
  if(String(activeInvalidCleanupStatus?.jobId)!==String(jobId))return;
  activeInvalidCleanupStatus=null;const notice=$("#notice");notice.className="";notice.replaceChildren();
}

function confirmOpenAll(item, count) {
  editorDialog.innerHTML = `<form><h2>打开 ${count} 个网站？</h2><p>将打开文件夹“${escapeHtml(displayTitle(item))}”中的全部网站。第一个标签会激活，其余在后台打开。</p><p class="form-error" role="alert"></p><div><button type="button" class="secondary" data-cancel>取消</button><button type="submit">继续打开</button></div></form>`;
  const form = editorDialog.querySelector("form");
  const error = form.querySelector(".form-error");
  const submit = form.querySelector('button[type="submit"]');
  form.querySelector("[data-cancel]").onclick = () => editorDialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await nativeMessage({ type:"open-native-item", item, mode:"tab" }, `已打开 ${count} 个网站`);
      editorDialog.close();
    } catch (cause) {
      error.textContent = cause.message || "无法打开这些网站。";
      submit.disabled = false;
    }
  };
  editorDialog.showModal();
  form.querySelector("[data-cancel]")?.focus();
}

function openSettings() {
  chrome.runtime.openOptionsPage();
}

function settingsActions() {
  return [{ label:"打开设置", handler:openSettings }];
}

function showNotice(message, error = false, timeout = 0, actions = []) {
  clearTimeout(noticeTimer);
  const element = $("#notice");
  element.className = `show${error ? " error" : ""}`;
  const text = document.createElement("span");
  text.className = "notice-message";
  text.textContent = message;
  element.replaceChildren(text);
  if (actions.length) {
    const group = document.createElement("span");
    group.className = "notice-actions";
    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.onclick = action.handler;
      group.append(button);
    }
    element.append(group);
  }
  if (timeout) noticeTimer = setTimeout(() => { element.className = ""; element.replaceChildren(); }, timeout);
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]);
}

load();
