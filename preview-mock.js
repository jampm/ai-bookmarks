const sample = [
  { id:"10", title:"Wikipedia", url:"https://wikipedia.org" },
  { id:"11", title:"Google", children:[{ id:"110", title:"Google 搜索", url:"https://google.com" }] },
  { id:"12", title:"AI", children:[{ id:"120", title:"ChatGPT", url:"https://chatgpt.com" }] },
  { id:"13", title:"RSS", children:[] },
  { id:"14", title:"家音顺达", children:[] },
  { id:"15", title:"JAM", children:[] },
  { id:"16", title:"W3", url:"https://w3.org" },
  { id:"17", title:"知乎", url:"https://zhihu.com" },
  { id:"18", title:"哔哩哔哩", url:"https://bilibili.com" },
  { id:"19", title:"Ask Reddit…", url:"https://reddit.com" },
  { id:"20", title:"导航", url:"https://hao.360.com" },
  { id:"21", title:"奈斯搜索 - 资源导航", url:"https://www.niceso.fun" },
  { id:"22", title:"电子书", children:[] },
  { id:"23", title:"维基", url:"https://wikipedia.org" },
  { id:"24", title:"ChatGPT", url:"https://chatgpt.com" },
  { id:"25", title:"Z-Library", url:"https://z-library.sk" },
  { id:"26", title:"Adobe Acrobat", url:"https://acrobat.adobe.com" },
  { id:"27", title:"iconfont - 阿里巴巴", url:"https://iconfont.cn" },
  { id:"28", title:"DataFountain - 数据科学", url:"https://datafountain.cn" },
  { id:"29", title:"梯度云 API", url:"https://www.gpueater.com" },
  { id:"30", title:"市场", children:[] },
  { id:"31", title:"游戏", children:[] }
  ,{ id:"32", title:"易书 电子书聚合", url:"https://example.com/books" }
  ,{ id:"33", title:"图表工具", url:"https://echarts.apache.org" }
  ,{ id:"34", title:"设计资源", children:[] }
  ,{ id:"35", title:"掘金", url:"https://juejin.cn" }
  ,{ id:"36", title:"豆瓣", url:"https://douban.com" }
  ,{ id:"37", title:"爱词霸在线词典", url:"https://iciba.com" }
  ,{ id:"38", title:"", url:"https://docs.qq.com" }
  ,{ id:"39", title:"", url:"https://example.com/chat" }
  ,{ id:"40", title:"编程制作", url:"https://developer.mozilla.org" }
  ,{ id:"41", title:"Connect me", url:"https://example.com/connect" }
  ,{ id:"42", title:"企业工具", children:[] }
  ,{ id:"43", title:"稍后阅读", children:[] }
];
globalThis.__PREVIEW__ = true;
const mockMeta={"18":{category:"影音娱乐",tags:["视频","社区"],reason:"视频内容平台",summary:"视频创作、学习与社区内容平台",confidence:.94},"24":{category:"人工智能",tags:["AI","对话助手"],reason:"大模型对话工具",summary:"提供生成式 AI 对话和内容创作能力",confidence:.97},"27":{category:"设计灵感",tags:["设计","图标"],reason:"设计资源网站",summary:"阿里巴巴矢量图标与设计素材平台",confidence:.91},"25":{category:"阅读学习",tags:["电子书","阅读"],reason:"电子书资源",summary:"在线电子书检索与阅读服务",confidence:.88},"16":{category:"开发工具",tags:["Web","标准"],reason:"Web 技术标准",summary:"万维网技术标准与开发参考",confidence:.95},"39":{category:"人工智能",tags:["AI","对话助手"],reason:"大模型对话工具",summary:"原分类仍为人工智能，同时记录访问异常",confidence:.9,health:"invalid",healthCode:404,healthReason:"连续 2 次确认 HTTP 404",healthFailureCount:2,healthDefinitiveFailures:2,healthCheckedAt:Date.now()}};
const previewParams=new URLSearchParams(location.search);
const previewState=previewParams.get("state")||"normal";
let previewItems=previewState==="empty"?[]:sample;
let previewDuplicatesCleared=false;
let previewInvalidCleared=false;
let previewOrganized=false;
let previewAnalysisStatus=previewParams.get("status")==="running"
  ? {jobId:"preview-running",state:"running",stage:"classifying",message:"正在请求 AI 分析 22 个新增网址…",startedAt:Date.now(),updatedAt:Date.now(),total:22,processed:0}
  : previewParams.get("status")==="success"
    ? {jobId:"preview-success",state:"success",stage:"completed",message:"分析完成：处理 22 个新网址，确认 1 个失效网址。",startedAt:Date.now()-5000,updatedAt:Date.now(),completedAt:Date.now(),result:{ok:true,batchId:"demo",analyzed:22,classified:22,reused:0,invalid:1}}
    : null;
let previewInvalidCleanupStatus=null;
for(const item of previewItems)item.parentId||="1";
const syncData={provider:"deepseek",endpoint:"https://api.deepseek.com/chat/completions",model:"deepseek-v4-flash",autoOrganize:true,contentAnalysis:true,maxItems:30,pendingConfidence:.6,highConfidence:.85,pendingFolder:"AI 待整理",excludedDomains:"",theme:"system",bookmarkOpenMode:"background",hoverEnter:"off",startupLocation:"bookmarksBar",startupFolderId:"",startupFolderTitle:"",scrollDirection:previewParams.get("direction")||"vertical",columns:Number(previewParams.get("columns"))||5,itemsPerColumn:Number(previewParams.get("items"))||10};
const localData={apiKey:"preview-demo-key"};
const storageArea=data=>({async get(query){if(typeof query==="string")return{[query]:data[query]};return Object.fromEntries(Object.entries(query||{}).map(([key,fallback])=>[key,data[key]??fallback]));},async set(value){Object.assign(data,value);}});
globalThis.chrome = { storage:{sync:storageArea(syncData),local:storageArea(localData)}, runtime:{ id:"preview", openOptionsPage(){location.href="options.html";}, async sendMessage(message){ if(message.type === "tree") return { ok:true, root:{ id:"1", title:"书签栏", children:previewItems },roots:[{id:"1",title:"书签栏",children:previewItems},{id:"2",title:"其他书签",children:[]}] }; if(message.type === "views") return { ok:true, recent:previewItems.filter(x=>x.url).slice(0,12), pending:previewItems.filter(x=>x.url).slice(0,3), duplicates:previewItems.length&&!previewDuplicatesCleared?[sample[0],sample[13]]:[],duplicateGroups:previewItems.length&&!previewDuplicatesCleared?1:0,bookmarkMeta:previewItems.length?mockMeta:{} }; if(message.type === "ai-library") return previewItems.length?{ok:true,categories:{"人工智能":[sample.find(x=>x.id==="24"),...(!previewInvalidCleared?[sample.find(x=>x.id==="39")]:[])],"开发工具":[sample.find(x=>x.id==="16"),sample.find(x=>x.id==="40")],"影音娱乐":[sample.find(x=>x.id==="18")],"阅读学习":[sample.find(x=>x.id==="25")],"设计灵感":[sample.find(x=>x.id==="27")]},invalid:previewInvalidCleared?[]:[sample.find(x=>x.id==="39")],uncategorized:sample.filter(x=>x.url).slice(8,11),bookmarkMeta:mockMeta}:{ok:true,categories:{},invalid:[],uncategorized:[],bookmarkMeta:{}}; if(message.type==="analysis-status")return{ok:true,status:previewAnalysisStatus};if(message.type==="ack-analysis-status"){if(String(previewAnalysisStatus?.jobId)===String(message.jobId))previewAnalysisStatus=null;return{ok:true};}if(message.type === "organize-all") {const jobId=`preview-${Date.now()}`;previewAnalysisStatus={jobId,state:"running",stage:"classifying",message:"正在请求 AI 分析新增网址…",startedAt:Date.now(),updatedAt:Date.now(),total:22,processed:0};await new Promise(resolve => setTimeout(resolve,400)); if(previewState==="error"){previewAnalysisStatus={...previewAnalysisStatus,state:"error",message:"AI 服务暂时不可用，请检查设置",completedAt:Date.now()};return {ok:false,error:"AI 服务暂时不可用，请检查设置"};} if(previewOrganized){const result={ok:true,batchId:"",analyzed:0,classified:0,reused:0,remaining:0,invalid:0,moved:0,pending:0};previewAnalysisStatus={...previewAnalysisStatus,state:"success",message:"整理完成：所有网址均已分析，无需重复处理。",result,completedAt:Date.now()};return result;}previewOrganized=true;const result=previewItems.length?{ ok:true,batchId:"demo",analyzed:22,classified:22,reused:0,remaining:0,invalid:1,moved:0,pending:2 }:{ok:true,batchId:"",analyzed:0,classified:0,reused:0,remaining:0,invalid:0,moved:0,pending:0};previewAnalysisStatus={...previewAnalysisStatus,state:"success",message:`分析完成：处理 ${result.analyzed} 个新网址。`,result,completedAt:Date.now()};return result; } if(message.type === "undo-batch") return {ok:true,undone:22}; if(message.type==="clear-duplicates"){previewDuplicatesCleared=true;return{ok:true,deleted:1,groups:1};}if(message.type==="start-clear-invalid"){const jobId="preview-invalid-"+Date.now();previewInvalidCleanupStatus={jobId,state:"running",stage:"checking",message:"正在后台复检 1 个候选网址…",processed:0,total:1};setTimeout(()=>{previewInvalidCleared=true;previewItems=previewItems.filter(item=>item.id!=="39");previewInvalidCleanupStatus={...previewInvalidCleanupStatus,state:"success",stage:"completed",message:"已重新检测 1 个网址，删除 1 个确认失效书签。",result:{checked:1,deleted:1,recovered:0,deferred:0}};},600);return{ok:true,accepted:true,jobId};}if(message.type==="invalid-cleanup-status")return{ok:true,status:previewInvalidCleanupStatus};if(message.type==="ack-invalid-cleanup-status"){previewInvalidCleanupStatus=null;return{ok:true};}if(message.type==="create-native-bookmark"){if(!/^https?:\/\//i.test(message.url||""))return{ok:false,error:"网址需以 http:// 或 https:// 开头"};previewItems.push({id:`demo-${Date.now()}`,parentId:message.parentId,title:message.title,url:message.url});return{ok:true};}if(message.type==="create-native-folder"){previewItems.push({id:`demo-${Date.now()}`,parentId:message.parentId,title:message.title,children:[]});return{ok:true};}if(message.type==="update-native-item"){if(message.url&&!/^https?:\/\//i.test(message.url))return{ok:false,error:"网址需以 http:// 或 https:// 开头"};const item=findPreviewItem(message.id);if(item)Object.assign(item,{title:message.title,...(message.url?{url:message.url}:{})});return{ok:true};}if(message.type==="update-current-url")return{ok:true};if(message.type==="remove-native-item"){previewItems=previewItems.filter(item=>item.id!==message.item.id);return{ok:true};}if(message.type==="open-native-item")return{ok:true,opened:countPreviewUrls(message.item)}; return {ok:true}; } }, tabs:{ create(){},update(){} } };
if(previewState==="dense"){
  const denseNames=["JAM / 产品","JAM / DF","JAM / 学习","JAM / MZQ","JAM / 飞机","JAM / Web3","JAM / 创意","工具","保险","影音","中转","PPT","建筑","竞赛","网站设计","设计","象聚-工作","社区","AI","图书","开发","搜索","银行","游戏","壁纸","导航","技术","教育","下载","研究","百科","财务","餐饮","活动","开发导航","历史","社交","学术导航","邮箱","稍后阅读","效率工具","旅行","购物","健康","摄影","课程"];
  const denseCategories=Object.fromEntries(denseNames.map((name,index)=>[name,Array.from({length:index===0?355:Math.max(1,40-index)},(_,itemIndex)=>({...sample[(index+itemIndex)%sample.length],id:`dense-${index}-${itemIndex}`}))]));
  const sendPreviewMessage=chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage=message=>message.type==="ai-library"
    ? Promise.resolve({ok:true,categories:denseCategories,invalid:[],uncategorized:[],bookmarkMeta:{}})
    : sendPreviewMessage(message);
}
function findPreviewItem(id){const walk=items=>{for(const item of items){if(item.id===id)return item;const found=walk(item.children||[]);if(found)return found;}return null;};return walk(previewItems);}
function countPreviewUrls(item){return item?.url?1:(item?.children||[]).reduce((sum,child)=>sum+countPreviewUrls(child),0);}
