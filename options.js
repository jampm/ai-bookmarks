import { getSettings } from "./shared.js";

if (!globalThis.chrome?.storage && /^https?:$/.test(location.protocol)) {
  const sync = { provider:"deepseek", endpoint:"https://api.deepseek.com/chat/completions", model:"deepseek-v4-flash", autoOrganize:true, contentAnalysis:true, maxItems:30, pendingConfidence:0.6, highConfidence:0.85, pendingFolder:"AI 待整理", excludedDomains:"", theme:"system", bookmarkOpenMode:"background", hoverEnter:"off", startupLocation:"bookmarksBar", startupFolderId:"", startupFolderTitle:"", scrollDirection:"vertical", columns:5, itemsPerColumn:10 };
  const local = { apiKey:"" };
  const area = data => ({
    async get(defaults) { return Object.fromEntries(Object.entries(defaults || {}).map(([key, value]) => [key, data[key] ?? value])); },
    async set(value) { Object.assign(data, value); }
  });
  let previewJob=null;
  globalThis.chrome = { storage:{ sync:area(sync), local:area(local) },runtime:{async sendMessage(message){if(message.type==="taxonomy-status")return{ok:true,taxonomy:{},metrics:{categoryCount:12,total:128,assigned:124,pending:4},needsRebuild:false,reason:"分类体系目前稳定"};if(message.type==="start-rebuild-taxonomy"){previewJob={jobId:`preview-${Date.now()}`,state:"running",message:"正在重新生成用户专属分类体系…",processed:0,total:128};setTimeout(()=>previewJob={...previewJob,state:"success",message:"分类体系重建完成：重新分析 128 个唯一网址。",result:{analyzed:128,taxonomyRebuilt:true}},600);return{ok:true,accepted:true,jobId:previewJob.jobId};}if(message.type==="analysis-status")return{ok:true,status:previewJob};return{ok:true};}} };
}

const presets = {
  deepseek:{ endpoint:"https://api.deepseek.com/chat/completions", models:["deepseek-v4-flash", "deepseek-v4-pro"] },
  openai:{ endpoint:"https://api.openai.com/v1/chat/completions", models:["gpt-4.1-mini", "gpt-4.1"] },
  custom:{ endpoint:"", models:[] }
};
const textFields = ["endpoint", "model", "apiKey", "maxItems", "pendingConfidence", "highConfidence", "pendingFolder", "excludedDomains", "itemsPerColumn"];
const choiceFields = ["theme", "bookmarkOpenMode", "hoverEnter", "startupLocation", "scrollDirection", "columns"];
const settings = await getSettings();
const themeMedia = matchMedia("(prefers-color-scheme: dark)");

const customStartup = document.getElementById("customStartup");
if (settings.startupFolderId) {
  customStartup.disabled = false;
  customStartup.textContent = settings.startupFolderTitle || "指定目录";
  customStartup.title = "已由文件夹右键菜单设置";
}

document.getElementById("provider").value = settings.provider || "deepseek";
textFields.forEach(id => document.getElementById(id).value = settings[id]);
["autoOrganize", "contentAnalysis"].forEach(id => document.getElementById(id).checked = settings[id]);
choiceFields.forEach(id => selectChoice(id, String(settings[id])));
renderModels(settings.provider || "deepseek", settings.model);
previewTheme(settings.theme || "system");
restoreTaxonomyTask();

document.querySelectorAll(".choices button[data-value]").forEach(button => {
  button.onclick = () => {
    const setting = button.parentElement.dataset.setting;
    selectChoice(setting, button.dataset.value);
    if (setting === "theme") previewTheme(button.dataset.value);
  };
});

document.getElementById("provider").onchange = event => {
  const provider = event.target.value;
  document.getElementById("endpoint").value = presets[provider].endpoint;
  renderModels(provider, presets[provider].models[0] || "");
  setTestHint("");
};
document.getElementById("modelPreset").onchange = event => {
  if (event.target.value) document.getElementById("model").value = event.target.value;
};
document.getElementById("toggleApiKey").onclick = event => {
  const input = document.getElementById("apiKey");
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  event.currentTarget.textContent = showing ? "显示" : "隐藏";
  event.currentTarget.setAttribute("aria-pressed", String(!showing));
  input.focus();
};
document.getElementById("test").onclick = testConnection;
document.getElementById("rebuildTaxonomy").onclick = rebuildTaxonomy;
document.getElementById("closeOptions").onclick = () => window.close();
document.querySelector("form").onsubmit = saveSettings;
themeMedia.addEventListener?.("change", () => {
  const selected = document.querySelector('[data-setting="theme"] .selected')?.dataset.value;
  if (selected === "system") previewTheme("system");
});

async function testConnection() {
  const button = document.getElementById("test");
  const provider = document.getElementById("provider").value;
  const apiKey = document.getElementById("apiKey").value.trim();
  const endpoint = document.getElementById("endpoint").value.trim();
  const model = selectedModel();
  if (!endpoint) return setTestHint("请输入 API 地址。", "error");
  if (!model) return setTestHint("请选择或输入模型名称。", "error");
  if (provider !== "custom" && !apiKey) return setTestHint("请输入 API Key 后再测试连接。", "error");
  button.disabled = true;
  setTestHint("正在连接 AI 服务…");
  try {
    const response = await fetch(endpoint, {
      method:"POST",
      headers:{ "Content-Type":"application/json", ...(apiKey ? { Authorization:`Bearer ${apiKey}` } : {}) },
      body:JSON.stringify({ model, max_tokens:8, messages:[{ role:"user", content:"只回答 OK" }] })
    });
    if (!response.ok) throw new Error(connectionError(response.status));
    setTestHint("连接成功，可以保存并开始使用。", "success");
  } catch (error) {
    setTestHint(error.message || "连接失败，请检查网络和接口配置。", "error");
  } finally {
    button.disabled = false;
  }
}

async function rebuildTaxonomy(){
  if(!confirm("重新生成分类体系会调用 AI 分析全部书签，并替换现有 AI 虚拟分类。Chrome 原书签及文件夹不会移动。是否继续？"))return;
  const button=document.getElementById("rebuildTaxonomy");const hint=document.getElementById("taxonomyHint");
  button.disabled=true;button.textContent="正在重新生成…";hint.className="";hint.textContent="正在建立新的分类体系并分批重新归类，请保持扩展运行。";
  try{
    const result=await chrome.runtime.sendMessage({type:"start-rebuild-taxonomy"});
    if(!result?.ok)throw new Error(result?.error||"重新生成失败");
    await monitorTaxonomyTask(result.jobId);
  }catch(error){showTaxonomyError(error);button.disabled=false;button.textContent="重新生成分类体系";}
}

async function restoreTaxonomyTask(){
  try{
    const result=await chrome.runtime.sendMessage({type:"analysis-status"});
    if(result?.status?.state==="running"&&String(result.status.jobId||"").startsWith("rebuild-"))return monitorTaxonomyTask(result.status.jobId,result.status);
    if(result?.status?.state==="success"&&result.status.result?.taxonomyRebuilt)return renderTaxonomyTaskStatus(result.status);
  }catch{}
  return loadTaxonomyStatus();
}

async function monitorTaxonomyTask(jobId,initial=null){
  let status=initial;
  for(;;){
    if(!status){
      const response=await chrome.runtime.sendMessage({type:"analysis-status"});
      status=response?.status;
    }
    if(!status||String(status.jobId)!==String(jobId))throw new Error("无法读取分类任务状态，请重新打开设置页查看最新结果。");
    renderTaxonomyTaskStatus(status);
    if(status.state!=="running")return status;
    await delay(1000);
    status=null;
  }
}

function renderTaxonomyTaskStatus(status){
  const button=document.getElementById("rebuildTaxonomy");const hint=document.getElementById("taxonomyHint");
  if(status.state==="running"){
    const progress=Number(status.total||0)?`（${Number(status.processed||0)}/${Number(status.total)}）`:"";
    button.disabled=true;button.textContent="正在重新生成…";hint.className="";hint.textContent=`${status.message||"正在重新生成分类体系…"}${progress}`;return;
  }
  button.disabled=false;button.textContent="重新生成分类体系";
  if(status.state==="success"){
    hint.className="";hint.textContent=`分类体系已重新生成，共分析 ${status.result?.analyzed||0} 个唯一网址。Chrome 原书签未移动。`;return;
  }
  hint.className="error";hint.textContent=status.message||"重新生成失败，请检查 AI 服务设置。";
}

function showTaxonomyError(error){
  const raw=String(error?.message||"");
  const disconnected=/message channel closed|receiving end does not exist|extension context invalidated/i.test(raw);
  const hint=document.getElementById("taxonomyHint");hint.className="error";
  hint.textContent=disconnected?"扩展后台已重新加载。请重新打开设置页，任务状态会自动恢复。":raw||"重新生成失败，请检查 AI 服务设置。";
}

const delay=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));

async function loadTaxonomyStatus(){
  const hint=document.getElementById("taxonomyHint");
  try{
    const result=await chrome.runtime.sendMessage({type:"taxonomy-status"});
    if(!result?.ok||!result.taxonomy){hint.textContent="尚未建立 AI 分类体系，首次 AI 整理时会根据全部书签自动生成。";return;}
    const metrics=result.metrics||{};
    hint.className=result.needsRebuild?"error":"";
    const oversized=Array.isArray(metrics.oversizedCategories)?metrics.oversizedCategories:[];
    hint.textContent=`当前 ${metrics.categoryCount||0} 个分类节点，已覆盖 ${metrics.assigned||0}/${metrics.total||0} 条书签；${result.reason||"分类体系目前稳定"}${oversized.length>1?`，另有 ${oversized.length-1} 个大型分类待细分`:""}。`;
  }catch{hint.textContent="";}
}

async function saveSettings(event) {
  event.preventDefault();
  const value = Object.fromEntries(textFields.map(id => [id, document.getElementById(id).value]));
  value.provider = document.getElementById("provider").value;
  value.model = selectedModel();
  value.autoOrganize = document.getElementById("autoOrganize").checked;
  value.contentAnalysis = document.getElementById("contentAnalysis").checked;
  choiceFields.forEach(id => value[id] = document.querySelector(`[data-setting="${id}"] .selected`)?.dataset.value);
  value.columns = Math.max(1, Math.min(8, Number(value.columns) || 5));
  value.itemsPerColumn = Math.max(4, Math.min(30, Number(value.itemsPerColumn) || 10));
  value.maxItems = Math.max(5, Math.min(100, Number(value.maxItems) || 30));
  value.pendingConfidence = Number(value.pendingConfidence) || 0.6;
  value.highConfidence = Math.max(value.pendingConfidence, Number(value.highConfidence) || 0.85);
  const apiKey = value.apiKey;
  delete value.apiKey;
  await Promise.all([
    chrome.storage.sync.set({ ...value, apiKey:"" }),
    chrome.storage.local.set({ apiKey })
  ]);
  const status = document.getElementById("saved");
  status.textContent = "设置已保存";
  setTimeout(() => status.textContent = "", 3000);
}

function selectedModel() {
  const provider = document.getElementById("provider").value;
  return provider === "custom" ? document.getElementById("model").value.trim() : document.getElementById("modelPreset").value;
}

function selectChoice(setting, value) {
  const group = document.querySelector(`[data-setting="${setting}"]`);
  group?.querySelectorAll("button[data-value]").forEach(button => {
    const active = button.dataset.value === value;
    button.classList.toggle("selected", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function renderModels(provider, selected) {
  const select = document.getElementById("modelPreset");
  const presetField = document.getElementById("modelPresetField");
  const customField = document.getElementById("customModelField");
  const custom = provider === "custom";
  presetField.hidden = custom;
  customField.hidden = !custom;
  select.innerHTML = presets[provider].models.map(model => `<option value="${model}">${model}</option>`).join("");
  if (presets[provider].models.includes(selected)) select.value = selected;
  if (!custom) document.getElementById("model").value = select.value || presets[provider].models[0] || "";
  else document.getElementById("model").value = selected || "";
}

function previewTheme(theme) {
  document.documentElement.dataset.theme = theme === "system" ? (themeMedia.matches ? "dark" : "light") : theme;
}

function setTestHint(message, type = "") {
  const hint = document.getElementById("testHint");
  hint.textContent = message;
  hint.className = `wide field-hint${type ? ` ${type}` : ""}`;
}

function connectionError(status) {
  if (status === 401 || status === 403) return "鉴权失败，请检查 API Key。";
  if (status === 429) return "请求过于频繁或额度不足，请稍后重试。";
  if (status >= 500) return "AI 服务暂时不可用，请稍后重试。";
  return `连接失败（HTTP ${status}），请检查接口配置。`;
}
