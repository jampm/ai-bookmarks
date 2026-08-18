import assert from "node:assert/strict";

function event() {
  const listeners = [];
  return { listeners, addListener(listener) { listeners.push(listener); } };
}

const bookmarkTree = [{ id:"0", title:"root", children:[{ id:"1", parentId:"0", title:"书签栏", children:[
  { id:"9", parentId:"1", title:"工作", children:[{ id:"10", parentId:"9", title:"开发", children:[{ id:"4", parentId:"10", title:"DeepSeek API", url:"https://api.deepseek.com", dateAdded:3 }] }] },
  { id:"2", parentId:"1", title:"Example A", url:"https://example.com/a?utm_source=test", dateAdded:1 },
  { id:"3", parentId:"1", title:"Example B", url:"https://example.com/a", dateAdded:2 }
]}]}];
const originalTree = structuredClone(bookmarkTree);
const localData = {};
const syncData = { contentAnalysis:true, maxItems:30, excludedDomains:"" };
const runtimeMessage = event();
const created = event();
const nativeCalls = [];

function storageArea(data) {
  return {
    async get(query) {
      if (typeof query === "string") return { [query]:data[query] };
      if (Array.isArray(query)) return Object.fromEntries(query.map(key => [key,data[key]]));
      return Object.fromEntries(Object.entries(query || {}).map(([key,fallback]) => [key,data[key] ?? fallback]));
    },
    async set(value) { Object.assign(data,value); }
  };
}

globalThis.chrome = {
  runtime:{ onInstalled:event(), onMessage:runtimeMessage },
  action:{ async setBadgeBackgroundColor(){}, async setBadgeText(){} },
  bookmarks:{
    onImportBegan:event(), onImportEnded:event(), onCreated:created, onRemoved:event(), onChanged:event(),
    async getTree(){ return structuredClone(bookmarkTree); },
    async create(node){ nativeCalls.push(["create",node]);return { id:"new", ...node }; },
    async update(id,changes){nativeCalls.push(["update",id,changes]);return{id,...changes};},
    async remove(id){nativeCalls.push(["remove",id]);},
    async removeTree(id){nativeCalls.push(["removeTree",id]);}
  },
  storage:{ local:storageArea(localData), sync:storageArea(syncData) },
  tabs:{ async query(query){ return query?.active?[{id:99,title:"Current page",url:"https://current.example"}]:[]; },async create(options){nativeCalls.push(["tab",options]);} },
  windows:{async create(options){nativeCalls.push(["window",options]);}},
  scripting:{ async executeScript(){ return [{result:""}]; } }
};

let aiRequestCount=0;
let lastAiPrompt="";
let taxonomyPrompt="";
globalThis.fetch = async (url,options={}) => {
  if (options.method === "HEAD") {
    const status = String(url).startsWith("https://example.com/a") || String(url) === "https://api.deepseek.com" ? 404 : 200;
    return { ok:status<400, status, body:{ async cancel(){} } };
  }
  if (options.method === "GET") {
    const status = String(url).startsWith("https://example.com/a") ? 404 : 200;
    return { ok:status<400, status, headers:{get(){return "text/html; charset=utf-8";}},async text(){return `<html><head><title>测试网站</title><meta name="description" content="真实网页介绍"></head><body><main>真实网页正文内容</main></body></html>`;},body:{async cancel(){}} };
  }
  if (options.method === "POST") {
    aiRequestCount++;
    await new Promise(resolve=>setTimeout(resolve,30));
    const request=JSON.parse(options.body);
    lastAiPrompt=request.messages.at(-1).content;
    if(lastAiPrompt.includes("本次只建立体系")){
      taxonomyPrompt=lastAiPrompt;
      return {ok:true,async json(){return{choices:[{message:{content:JSON.stringify({categories:[{id:"work",name:"工作",parentId:null,description:"工作相关"},{id:"development",name:"开发",parentId:"work",description:"软件与 API 开发"},{id:"reference",name:"资料",parentId:null,description:"通用资料"}]})}}]};}};
    }
    const ids=[...lastAiPrompt.matchAll(/"id":"(\d+)"/g)].map(match=>match[1]);
    return {ok:true,async json(){return{choices:[{message:{content:JSON.stringify({items:ids.map(id=>({id,categoryId:id==="4"?"development":"reference",confidence:id==="4"&&!lastAiPrompt.includes("真实网页介绍") ? .5 : .9,reason:"目录与网页内容",tags:["测试"],summary:"真实网站用途"}))})}}]};}};
  }
  throw new Error("unexpected request");
};

await import("../background.js");

async function message(payload) {
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(() => reject(new Error(`message timeout: ${payload.type}`)),2000);
    runtimeMessage.listeners[0](payload,{},result => { clearTimeout(timeout); resolve(result); });
  });
}

const noApi = await message({ type:"organize-all" });
assert.equal(noApi.ok,false,"organize should require a configured AI API");
assert.match(noApi.error,/配置 AI API/);
assert.equal(localData.bookmarkMeta,undefined,"missing API must not create local-rule classifications");
const noApiStatus=await message({type:"analysis-status"});
assert.equal(noApiStatus.status.state,"error","failed analysis state should persist for the next popup session");
await created.listeners[0]("no-api",{id:"no-api",parentId:"1",title:"No API",url:"https://no-api.example"});
assert.equal(localData.bookmarkMeta?.["no-api"],undefined,"automatic classification must also remain disabled without an API");
localData.apiKey="test-key";
const firstPromise=message({ type:"organize-all" });
await new Promise(resolve=>setTimeout(resolve,0));
const runningStatus=await message({type:"analysis-status"});
assert.equal(runningStatus.status.state,"running","analysis progress should remain readable while the popup is closed");
assert.ok(runningStatus.status.message);
const first = await firstPromise;
assert.equal(first.ok,true);
assert.equal(first.moved,0,"AI classification must never move native bookmarks");
assert.equal(first.classified,3);
assert.equal(first.analyzed,2,"one AI analysis should be made per unique normalized URL");
assert.equal(localData.bookmarkMeta["4"].category,"工作 / 开发","hierarchical AI categories should preserve segment order with a normalized separator");
assert.equal(localData.bookmarkMeta["4"].categoryId,"development","bookmarks should reference a stable category id");
assert.equal(localData.bookmarkMeta["4"].health,"reachable","a failed HEAD probe must fall back to a successful GET probe");
assert.equal(localData.bookmarkMeta["2"].health,"suspect","the first definitive 404 must wait for a later confirmation");
assert.equal(aiRequestCount,3,"first use should build one taxonomy, classify once, and only retry low-confidence pages");
assert.match(taxonomyPrompt,/原生文件夹分布/);
assert.match(lastAiPrompt,/"path":"工作 \/ 开发"/,"the complete native folder hierarchy should be sent without dropping parent folders");
assert.match(lastAiPrompt,/真实网页介绍/,"real fetched page description should be included in AI context");
assert.equal(localData.aiTaxonomy.categories.length,3,"the generated taxonomy should persist independently from bookmark assignments");
const taxonomyStatus=await message({type:"taxonomy-status"});
assert.equal(taxonomyStatus.metrics.total,3);
assert.equal(taxonomyStatus.metrics.assigned,3,"taxonomy health should count stable-id assignments");
const completedStatus=await message({type:"analysis-status"});
assert.equal(completedStatus.status.state,"success","completed result should persist until the popup acknowledges it");
assert.equal(completedStatus.status.result.batchId,first.batchId);
await message({type:"ack-analysis-status",jobId:completedStatus.status.jobId});
assert.equal((await message({type:"analysis-status"})).status,null,"viewed results should be clearable by the popup");
const detachedStart=await message({type:"start-rebuild-taxonomy"});
assert.equal(detachedStart.ok,true);
assert.equal(detachedStart.accepted,true,"long taxonomy rebuild should acknowledge immediately instead of holding the message channel open");
assert.ok(detachedStart.jobId,"detached taxonomy rebuild should return a persistent job id");
const detachedRunning=await message({type:"analysis-status"});
assert.equal(detachedRunning.status.jobId,detachedStart.jobId);
assert.equal(detachedRunning.status.state,"running","detached taxonomy rebuild should expose progress through persistent status");
while((await message({type:"analysis-status"})).status?.state==="running")await new Promise(resolve=>setTimeout(resolve,20));
assert.equal((await message({type:"analysis-status"})).status.state,"success","detached taxonomy rebuild should finish independently from the initiating message channel");
await message({type:"ack-analysis-status",jobId:detachedStart.jobId});
const aiRequestCountAfterDetached=aiRequestCount;
assert.deepEqual(bookmarkTree,originalTree,"native bookmark tree must remain unchanged");
const metadataAfterFirst=structuredClone(localData.bookmarkMeta);
const incrementalNoop=await message({type:"organize-all"});
assert.equal(incrementalNoop.analyzed,0,"incremental organize must skip already analyzed bookmarks");
assert.equal(incrementalNoop.classified,0,"already analyzed bookmarks must not be classified again");
assert.equal(incrementalNoop.healthRechecked,1,"incremental organize should recheck abnormal URLs without calling AI");
assert.equal(localData.bookmarkMeta["2"].health,"invalid","a second definitive 404 should confirm the URL as invalid");
assert.equal(localData.bookmarkMeta["2"].category,metadataAfterFirst["2"].category,"health refresh must preserve the existing AI category");
assert.equal(aiRequestCount,aiRequestCountAfterDetached,"health-only refresh must not call the AI API again");
bookmarkTree[0].children[0].children.push({id:"7",parentId:"1",title:"Example duplicate",url:"https://example.com/a#section",dateAdded:4});
const reusedUrl=await message({type:"organize-all"});
assert.equal(reusedUrl.analyzed,0,"a newly added duplicate URL should reuse existing analysis without another AI call");
assert.equal(reusedUrl.reused,1);
assert.equal(localData.bookmarkMeta["7"].category,localData.bookmarkMeta["3"].category,"same URL bookmarks should share the existing analysis result");
bookmarkTree[0].children[0].children.pop();
await chrome.bookmarks.onRemoved.listeners[0]("7",{});

const library = await message({ type:"ai-library" });
assert.equal(library.ok,true);
assert.ok(Object.keys(library.categories).length > 0);
assert.equal(library.invalid.length,2,"all bookmarks sharing an unreachable URL should appear in the invalid group");
assert.ok(Object.values(library.categories).flat().some(item=>item.id===library.invalid[0].id),"invalid bookmarks must remain in their original AI category");
const views = await message({ type:"views" });
assert.equal(views.duplicateGroups,1,"tracking parameters should not prevent duplicate detection");

const undone = await message({ type:"undo-batch", batchId:first.batchId });
assert.equal(undone.undone,3);
const afterUndo = await message({ type:"ai-library" });
assert.equal(Object.keys(afterUndo.categories).length,0);
assert.deepEqual(bookmarkTree,originalTree);

bookmarkTree[0].children[0].children.push(
  { id:"5", parentId:"1", title:"GitHub", url:"https://github.com", dateAdded:4 },
  { id:"6", parentId:"1", title:"Figma", url:"https://figma.com", dateAdded:5 }
);
await Promise.all([
  created.listeners[0]("5",bookmarkTree[0].children[0].children.at(-2)),
  created.listeners[0]("6",bookmarkTree[0].children[0].children.at(-1))
]);
assert.ok(localData.bookmarkMeta["5"]);
assert.ok(localData.bookmarkMeta["6"],"concurrent bookmark events must not overwrite each other");

const treeBeforeAiResponse = structuredClone(bookmarkTree);
globalThis.fetch = async (_url,options={}) => {
  if (options.method === "HEAD" || options.method === "GET") return { status:200, body:{ async cancel(){} } };
  const request = JSON.parse(options.body);
  const userPrompt = request.messages.at(-1).content;
  const ids = [...userPrompt.matchAll(/"id":"(\d+)"/g)].map(match => match[1]);
  return { ok:true, async json(){ return { choices:[{ message:{ content:JSON.stringify({ items:ids.map(id => ({ id,category:"测试分类",confidence:0.9,tags:"invalid",summary:42 })) }) } }] }; } };
};
const malformed = await message({ type:"organize-all" });
assert.equal(malformed.ok,true,"malformed optional AI fields should be sanitized");
assert.ok(Object.values(localData.bookmarkMeta).every(meta => Array.isArray(meta.tags)));
assert.deepEqual(bookmarkTree,treeBeforeAiResponse,"AI responses must never mutate the native bookmark tree");

globalThis.fetch = async (_url,options={}) => {
  if (options.method === "HEAD" || options.method === "GET") return { ok:true,status:200,headers:{get(){return "text/html";}},async text(){return "<title>页面</title>";},body:{ async cancel(){} } };
  const prompt=JSON.parse(options.body).messages.at(-1).content;
  if(prompt.includes("本次只建立体系"))return{ok:true,async json(){return{choices:[{message:{content:JSON.stringify({categories:[{id:"work-v2",name:"工作",parentId:null,description:"工作内容"},{id:"tools-v2",name:"工具",parentId:"work-v2",description:"工作工具"},{id:"other-v2",name:"其他",parentId:null,description:"其他内容"}]})}}]};}};
  const ids=[...prompt.matchAll(/"id":"(\d+)"/g)].map(match=>match[1]);
  return{ok:true,async json(){return{choices:[{message:{content:JSON.stringify({items:ids.map(id=>({id,categoryId:id==="4"?"tools-v2":"other-v2",confidence:.9,tags:[],summary:"重建结果"}))})}}]};}};
};
const taxonomyVersionBefore=localData.aiTaxonomy.versionId;
const rebuilt=await message({type:"rebuild-taxonomy"});
assert.equal(rebuilt.ok,true);
assert.equal(rebuilt.taxonomyRebuilt,true,"explicit rebuild should regenerate the global category system");
assert.notEqual(localData.aiTaxonomy.versionId,taxonomyVersionBefore,"rebuild should persist a new taxonomy version");
assert.ok(Object.values(localData.bookmarkMeta).every(meta=>meta.taxonomyVersion===localData.aiTaxonomy.versionId),"full rebuild should update every assignment to the new taxonomy version");
assert.deepEqual(bookmarkTree,treeBeforeAiResponse,"taxonomy rebuild must not move native bookmarks");

await chrome.bookmarks.onRemoved.listeners[0]("5",{});
assert.equal(localData.bookmarkMeta["5"],undefined,"deleted bookmarks must not leave stale AI metadata");

const refinementTaxonomy={schemaVersion:1,versionId:"taxonomy-refinement",categories:[{id:"ai",name:"人工智能",parentId:null,description:"AI 相关"}],bookmarkCount:42,source:"test"};
localData.aiTaxonomy=refinementTaxonomy;
const markExistingAnalyzed=nodes=>nodes.forEach(node=>{if(node.url){const normalized=new URL(node.url);normalized.hash="";["utm_source","utm_medium","utm_campaign"].forEach(key=>normalized.searchParams.delete(key));localData.bookmarkMeta[node.id]={...(localData.bookmarkMeta[node.id]||{}),analyzedUrl:normalized.toString().replace(/\/$/,"")};}if(node.children)markExistingAnalyzed(node.children);});
markExistingAnalyzed(bookmarkTree);
for(let index=0;index<42;index++){
  const id=`large-${index}`;
  bookmarkTree[0].children[0].children.push({id,parentId:"1",title:index<21?`AI 对话 ${index}`:`AI 编程 ${index}`,url:`https://large-${index}.example`,dateAdded:100+index});
  localData.bookmarkMeta[id]={categoryId:"ai",category:"人工智能",taxonomyVersion:refinementTaxonomy.versionId,status:"classified",confidence:.9,tags:[],analyzedUrl:`https://large-${index}.example`};
}
globalThis.fetch=async (_url,options={})=>{
  if(options.method==="HEAD"||options.method==="GET")return{ok:true,status:200,body:{async cancel(){}}};
  const prompt=JSON.parse(options.body).messages.at(-1).content;
  if(prompt.includes("本步骤只设计子分类"))return{ok:true,async json(){return{choices:[{message:{content:JSON.stringify({children:[{id:"chat",name:"AI 对话",description:"对话助手"},{id:"coding",name:"AI 编程",description:"编程工具"}]})}}]};}};
  if(prompt.includes("固定子分类")){
    const ids=[...prompt.matchAll(/"id":"(large-\d+)"/g)].map(match=>match[1]);
    return{ok:true,async json(){return{choices:[{message:{content:JSON.stringify({items:ids.map(id=>({id,categoryId:Number(id.split("-")[1])<21?"ai-chat":"ai-coding",reason:"用途细分"}))})}}]};}};
  }
  throw new Error("unexpected refinement request");
};
const refined=await message({type:"organize-all"});
assert.equal(refined.ok,true,refined.error||"local refinement should complete");
assert.equal(refined.analyzed,0,"local refinement should not reclassify already analyzed URLs as new bookmarks");
assert.equal(refined.refinedCategories,1,"an oversized leaf category should be refined locally");
assert.equal(refined.refinedBookmarks,42);
assert.equal(localData.aiTaxonomy.categories.filter(item=>item.parentId==="ai").length,2,"refinement should add direct children without rebuilding unrelated categories");
assert.ok(Object.values(localData.bookmarkMeta).filter(meta=>meta.category?.startsWith("人工智能 / ")).length>=42,"all oversized-category members should move into validated child categories");
bookmarkTree[0].children[0].children=bookmarkTree[0].children[0].children.filter(item=>!String(item.id).startsWith("large-"));
for(const id of Object.keys(localData.bookmarkMeta))if(id.startsWith("large-"))delete localData.bookmarkMeta[id];

nativeCalls.length=0;
const openFolder=await message({type:"open-native-item",mode:"background",item:{id:"folder",children:[{url:"https://one.example"},{children:[{url:"https://two.example"}]}]}});
assert.equal(openFolder.opened,2,"opening a folder should include nested bookmarks");
assert.deepEqual(nativeCalls.filter(call=>call[0]==="tab").map(call=>call[1].active),[false,false]);
nativeCalls.length=0;
await message({type:"open-native-item",mode:"tab",item:{id:"folder",children:[{url:"https://one.example"},{url:"https://two.example"}]}});
assert.deepEqual(nativeCalls.filter(call=>call[0]==="tab").map(call=>call[1].active),[true,false],"opening all should activate only the first tab");
await message({type:"open-native-item",mode:"incognito",item:{url:"https://secret.example"}});
assert.equal(nativeCalls.find(call=>call[0]==="window")[1].incognito,true);
await message({type:"create-native-bookmark",parentId:"10",title:"New",url:"https://new.example"});
await message({type:"create-native-folder",parentId:"10",title:"Folder"});
await message({type:"update-native-item",id:"2",title:"Renamed",url:"https://renamed.example"});
await message({type:"update-current-url",id:"2"});
await message({type:"remove-native-item",item:{id:"2",url:"https://example.com"}});
await message({type:"remove-native-item",item:{id:"10",children:[]}});
assert.ok(nativeCalls.some(call=>call[0]==="create"&&call[1].url),"context menu should create native bookmarks");
assert.ok(nativeCalls.some(call=>call[0]==="create"&&!call[1].url),"context menu should create native folders");
assert.ok(nativeCalls.some(call=>call[0]==="update"&&call[2].url==="https://current.example"),"current page should update a bookmark URL");
assert.ok(nativeCalls.some(call=>call[0]==="remove"));
assert.ok(nativeCalls.some(call=>call[0]==="removeTree"));

nativeCalls.length=0;
const clearedDuplicates=await message({type:"clear-duplicates"});
assert.equal(clearedDuplicates.deleted,1,"duplicate cleanup should keep one bookmark per normalized URL");
assert.ok(nativeCalls.some(call=>call[0]==="remove"&&call[1]==="3"),"duplicate cleanup should remove the later native bookmark");
localData.bookmarkMeta["4"]={health:"invalid",category:"开发工具",tags:[]};
globalThis.fetch=async (_url,options={})=>({ok:false,status:options.method==="HEAD"?404:503,body:{async cancel(){}}});
const deferredInvalid=await message({type:"clear-invalid"});
assert.equal(deferredInvalid.deleted,0,"temporary server errors found during deletion recheck must not delete bookmarks");
assert.equal(deferredInvalid.deferred,1);
assert.equal(localData.bookmarkMeta["4"].health,"suspect");
localData.bookmarkMeta["4"]={...localData.bookmarkMeta["4"],health:"invalid",healthDefinitiveFailures:2};
globalThis.fetch=async (_url,options={})=>({ok:false,status:404,body:{async cancel(){}}});
const detachedInvalid=await message({type:"start-clear-invalid"});
assert.equal(detachedInvalid.ok,true);
assert.equal(detachedInvalid.accepted,true,"invalid cleanup must acknowledge immediately instead of blocking the popup message channel");
const invalidRunning=await message({type:"invalid-cleanup-status"});
assert.equal(invalidRunning.status.jobId,detachedInvalid.jobId);
assert.equal(invalidRunning.status.state,"running");
while((await message({type:"invalid-cleanup-status"})).status?.state==="running")await new Promise(resolve=>setTimeout(resolve,20));
const clearedInvalid=(await message({type:"invalid-cleanup-status"})).status.result;
assert.equal(clearedInvalid.deleted,1,"invalid cleanup should delete every bookmark still confirmed invalid");
assert.ok(nativeCalls.some(call=>call[0]==="remove"&&call[1]==="4"),"invalid cleanup should remove the native Chrome bookmark");
assert.equal(localData.bookmarkMeta["4"],undefined,"invalid cleanup should remove stale AI metadata");
await message({type:"ack-invalid-cleanup-status",jobId:detachedInvalid.jobId});
assert.equal((await message({type:"invalid-cleanup-status"})).status,null,"completed cleanup status should be dismissible after the user views it");

bookmarkTree[0].children[0].children.length = 0;
let emptyFetchCalls = 0;
globalThis.fetch = async () => { emptyFetchCalls++; throw new Error("should not fetch"); };
const emptyResult = await message({ type:"organize-all" });
assert.equal(emptyResult.classified,0);
assert.equal(emptyFetchCalls,0,"empty bookmark libraries must not call the AI API");

console.log("background regression tests passed");
