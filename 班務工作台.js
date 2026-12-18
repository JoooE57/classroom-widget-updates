// Variables used by Scriptable.
// icon-color: teal; icon-glyph: calendar-alt;
// 班務工作台 iPhone 小工具 v1.4.6 — 逾期待辦、整週課程設定與更新狀態。無時鐘；今日課表顯示開會，大型版顯示上週聯絡簿、明日課表與交件倒數，待辦 0 件時隱藏待辦區。
const SETTINGS = {
  source: 'b0e5aa2d-06d1-4c0a-9e80-e38afba94ab8',
  recordsSource: 'fdab2dd6-6d9f-4369-9869-d228a1da5ab9',
  site: 'https://chinese-weekly-scores.ppgr2q5hhs.chatgpt.site',
  key: 'classroom-widget-notion-v1',
  version: '2025-09-03',
};

// CORE-BEGIN
function localDay(value = new Date()) {
  const d = new Date(new Date(value).getTime() + 8 * 3600000);
  return d.toISOString().slice(0, 10);
}
function localTime(value) {
  return new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(11, 16);
}
function monthCells(day) {
  const [year,month]=day.split('-').map(Number);
  const offset=(new Date(Date.UTC(year,month-1,1)).getUTCDay()+6)%7;
  const count=new Date(Date.UTC(year,month,0)).getUTCDate();
  const length=Math.ceil((offset+count)/7)*7;
  return Array.from({length},(_,i)=>i>=offset&&i<offset+count?i-offset+1:0);
}
function dateDay(value) { return value.length === 10 ? value : localDay(value); }
function textProperty(p) {
  if (!p) return '';
  if (['select','status'].includes(p.type)) return p[p.type]?.name || '';
  return (Array.isArray(p[p.type]) ? p[p.type] : []).map(x => x.plain_text ?? x.text?.content ?? '').join('');
}
function normalizePage(page) {
  const p = page.properties || {};
  return {
    id: page.id, title: textProperty(p['事項']) || '未命名',
    type: p['類型']?.select?.name || '', done: p['完成']?.checkbox === true,
    date: p['日期']?.date || null,
    // 原資料庫沒有教室欄位時，不從備註臆測。
    room: textProperty(p['教室']), target: textProperty(p['學校／對象']),
  };
}
function onDay(row, day) {
  const d = row.date;
  return !!d?.start && dateDay(d.start) <= day && dateDay(d.end || d.start) >= day;
}
function timed(value) { return !!value && value.length > 10; }
function taskDue(row){return row.date?.end||row.date?.start;}
function overdue(row,now=new Date()){
  const due=taskDue(row);return !!due&&(timed(due)?Date.parse(due)<+now:due<localDay(now));
}
function weekDays(day=localDay()){
  const d=new Date(day+'T12:00:00Z'),offset=(d.getUTCDay()+6)%7;
  d.setUTCDate(d.getUTCDate()-offset);
  return Array.from({length:7},(_,i)=>new Date(+d+i*86400000).toISOString().slice(0,10));
}
function weekCourses(rows,day=localDay()){
  const seen=new Set(),result=[];
  for(const date of weekDays(day))for(const row of rows.filter(r=>r.type==='課程'&&onDay(r,date))){
    const key=overrideKey(row,date);if(seen.has(key))continue;seen.add(key);result.push({row,day:date,key});
  }
  return result;
}
function addDays(day,n){return new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);}
function retainedRows(rows,now){
  const day=localDay(now),week=weekDays(day),tomorrow=addDays(day,1),horizon=addDays(day,14);
  return rows.filter(r=>{
    if(!r.date?.start)return false;
    if(r.type==='課程')return week.some(d=>onDay(r,d))||onDay(r,tomorrow);
    if(r.type==='交件期限')return !r.done&&dateDay(r.date.start)<=horizon;
    if(r.type==='工作提醒')return !r.done&&dateDay(r.date.start)<=day;
    return onDay(r,day)||onDay(r,tomorrow);
  });
}
function sortedClasses(rows,day){
  return rows.filter(r=>['課程','開會'].includes(r.type)&&onDay(r,day)).sort((a,b)=>{
    const ta=timed(a.date.start)?Date.parse(a.date.start):Infinity;
    const tb=timed(b.date.start)?Date.parse(b.date.start):Infinity;
    return (ta-tb)||a.title.localeCompare(b.title,'zh-Hant');
  });
}
function tomorrowModel(rows,now=new Date()){
  const day=addDays(localDay(now),1);
  return {day,classes:sortedClasses(rows,day),notices:rows.filter(r=>['休假','請假／出國'].includes(r.type)&&onDay(r,day))};
}
function deadlineCountdown(rows,now=new Date(),limit=2){
  const day=localDay(now),horizon=addDays(day,14);
  return rows.filter(r=>r.type==='交件期限'&&!r.done&&r.date?.start&&dateDay(taskDue(r))<=horizon)
    .sort((a,b)=>String(taskDue(a)).localeCompare(String(taskDue(b)))||a.title.localeCompare(b.title,'zh-Hant'))
    .slice(0,limit)
    .map(row=>{
      const dueDay=dateDay(taskDue(row));
      const diff=Math.round((Date.parse(dueDay+'T12:00:00Z')-Date.parse(day+'T12:00:00Z'))/86400000);
      const label=diff<0?'逾期 '+(-diff)+' 天':diff===0?(overdue(row,now)?'今天到期（已逾期）':'今天到期'):diff===1?'明天到期':'剩 '+diff+' 天';
      return {row,dueDay,diff,label};
    });
}
function freshness(data,now=new Date()){
  const age=+now-Date.parse(data.fetchedAt);
  return !Number.isFinite(age)||age<0||age>=3600000||localDay(data.fetchedAt)!==localDay(now);
}
function classState(row, now) {
  if (!timed(row.date?.start)) return '時間待確認';
  const start = Date.parse(row.date.start), end = timed(row.date.end) ? Date.parse(row.date.end) : null;
  if (now < start) return '尚未開始';
  if (end !== null && now < end) return '上課中';
  return end !== null ? '已結束' : '已開始';
}
function timeLabel(row, day) {
  const d = row.date;
  if (!timed(d?.start)) return '時間待確認';
  const start = dateDay(d.start) < day ? '前日' : localTime(d.start);
  return start + (timed(d.end) ? '–' + (dateDay(d.end) > day ? '翌日 ' : '') + localTime(d.end) : '');
}
function dayModel(rows, now = new Date()) {
  const day = localDay(now), all = rows.filter(r => onDay(r, day));
  const classes = all.filter(r => ['課程','開會'].includes(r.type)).sort((a,b) => {
    const ta = timed(a.date.start) ? Date.parse(a.date.start) : Infinity;
    const tb = timed(b.date.start) ? Date.parse(b.date.start) : Infinity;
    return (ta - tb) || a.title.localeCompare(b.title, 'zh-Hant');
  });
  const active = classes.find(r => classState(r, +now) === '上課中');
  const next = classes.find(r => classState(r, +now) === '尚未開始');
  const tasks = rows.filter(r => !r.done && ['工作提醒','交件期限'].includes(r.type)&&r.date?.start&&dateDay(r.date.start)<=day)
    .sort((a,b) => Number(overdue(b,now))-Number(overdue(a,now))||Number(b.type === '交件期限') - Number(a.type === '交件期限') || String(taskDue(a)).localeCompare(String(taskDue(b)))||a.title.localeCompare(b.title,'zh-Hant'));
  const notices = all.filter(r => ['休假','請假／出國'].includes(r.type));
  return {day, classes, tasks, notices, focusId: (active || next)?.id || null};
}
function visibleClasses(model, max) {
  let start = 0;
  const focus = model.classes.findIndex(r => r.id === model.focusId);
  if (focus >= max) start = Math.min(focus, model.classes.length - max);
  return {rows: model.classes.slice(start, start + max), hidden: Math.max(0, model.classes.length - max)};
}
function queryFilter(day) {
  // 日期區間由手機明確比對起訖，避免漏掉跨日、跨月安排。
  return {and: [
    {property:'日期',date:{is_not_empty:true}},
    {or: ['課程','開會','工作提醒','交件期限','休假','請假／出國'].map(name => ({property:'類型',select:{equals:name}}))},
  ]};
}
function overrideKey(row,day) {return new Date(day+'T12:00:00+08:00').getUTCDay()+'|'+row.title;}
function parseTimeInput(input){
  const parts=String(input||'').normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]/g,'').replace(/[∶﹕]/g,':').replace(/[\u2010-\u2015−～~至]/g,'-').split('-');
  if(parts.length>2||!parts[0])return null;
  const one=value=>{
    const m=/^(\d{1,2}):?(\d{2})$/.exec(value.trim());
    if(!m||Number(m[1])>23||Number(m[2])>59)return null;
    return m[1].padStart(2,'0')+':'+m[2];
  };
  const start=one(parts[0]),end=parts.length===2?one(parts[1]):null;
  if(!start||(parts.length===2&&(!end||end<=start)))return null;
  return {start,end,value:start+(end?'-'+end:'')};
}
function applyTimes(rows,overrides,day) {
  overrides=validTimes(overrides);
  return rows.map(row=>{
    const value=overrides[overrideKey(row,day)];
    if(row.type!=='課程'||timed(row.date?.start)||!onDay(row,day)||!value)return row;
    const time=parseTimeInput(value);
    if(!time)return row;
    return {...row,date:{start:day+'T'+time.start+':00+08:00',end:time.end?day+'T'+time.end+':00+08:00':null}};
  });
}
function validTimes(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return {};
  return Object.fromEntries(Object.entries(value).filter(([,v])=>typeof v==='string'));
}

function weatherIcon(code,isDay=1){
  if(code===0)return isDay?'☀️':'🌙';
  if(code===1||code===2)return isDay?'🌤️':'☁️';
  if(code===3)return '☁️';
  if(code===45||code===48)return '🌫️';
  if([71,73,75,77,85,86].includes(code))return '🌨️';
  if([95,96,99].includes(code))return '⛈️';
  if([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code))return '🌧️';
  return '🌡️';
}
function validWeather(x){
  return !!x&&typeof x.place==='string'&&Number.isFinite(x.temperature)&&
    Number.isInteger(x.code)&&[0,1].includes(x.isDay)&&Number.isFinite(Date.parse(x.fetchedAt));
}
function weatherStale(x,now=Date.now()){
  const age=now-Date.parse(x.fetchedAt);return !Number.isFinite(age)||age<0||age>=3600000;
}
function weatherPlace(p){
  return [...new Set([p?.locality||p?.administrativeArea,p?.subLocality].filter(v=>typeof v==='string'&&v.trim()))].join('')||'目前位置';
}


// v1.4.4：上週聯絡簿。課程標題對照聯絡簿「班級」選項；國三數理輔週五是考試日，不顯示。
function recordClassName(title) {
  const name = String(title || '').split('｜')[0].trim();
  const map = {'國三英文-V':'國三英文 V','國二英文-V':'國二英文 V','國三國文-奇':'國三國文','國三社會-安':'國三社會'};
  if (name === '國三數理輔-郁' || name === '國三數理輔') return null;
  return map[name] || name;
}
function normalizeRecord(page) {
  const p = page.properties || {};
  return {
    className: p['班級']?.select?.name || '',
    date: p['日期']?.date?.start ? dateDay(p['日期'].date.start) : '',
    progress: textProperty(p['進度']), homework: textProperty(p['作業']), exam: textProperty(p['下週考試']),
  };
}
function latestRecords(records, classes, day) {
  const out = [];
  for (const row of classes) {
    if (row.type !== '課程') continue;
    const name = recordClassName(row.title);
    if (!name) continue;
    const rec = (records || []).filter(r => r.className === name && r.date && r.date < day)
      .sort((a,b) => b.date.localeCompare(a.date))[0] || null;
    out.push({title: row.title, className: name, record: rec});
  }
  return out;
}

// CORE-END

async function fetchRows(token, now = new Date()) {
  const rows = []; let cursor;
  const started = Date.now();
  for (let i = 0; i < 30; i++) {
    if (Date.now() - started > 18000) throw new Error('讀取逾時，請在 App 內重新整理');
    const req = new Request('https://api.notion.com/v1/data_sources/' + SETTINGS.source + '/query');
    req.method = 'POST'; req.timeoutInterval = 8;
    req.headers = {'Authorization':'Bearer '+token, 'Notion-Version':SETTINGS.version, 'Content-Type':'application/json'};
    req.onRedirect = () => null;
    req.body = JSON.stringify({page_size:100, filter:queryFilter(localDay(now)), sorts:[{property:'日期',direction:'descending'}], ...(cursor ? {start_cursor:cursor} : {})});
    let data;
    try { data = await req.loadJSON(); } catch { throw new Error('無法連線 Notion，請稍後重試'); }
    const status = req.response?.statusCode;
    if (status !== 200 || data.object === 'error') {
      const message = status === 401 ? 'Notion 憑證無效，請重新設定' : [403,404].includes(status) ? '請將「工作管理」資料庫連線到此 Notion 整合' : status === 429 ? 'Notion 忙碌中，請稍後重試' : 'Notion 讀取失敗，請稍後重試';
      const error = new Error(message); error.auth = [401,403,404].includes(status); throw error;
    }
    if (!Array.isArray(data.results)) throw new Error('Notion 回傳格式不符');
    rows.push(...data.results.map(normalizePage));
    if (!data.has_more) return retainedRows(rows,now);
    if (!data.next_cursor) throw new Error('課表未讀取完整，請稍後重試');
    cursor = data.next_cursor;
  }
  throw new Error('資料量超過讀取上限，未顯示不完整課表');
}


async function fetchRecords(token, now = new Date()) {
  // 聯絡簿讀不到不影響課表；舊啟動器沒有 recordsSource 時直接略過。
  if (!SETTINGS.recordsSource) return [];
  const req = new Request('https://api.notion.com/v1/data_sources/' + SETTINGS.recordsSource + '/query');
  req.method = 'POST'; req.timeoutInterval = 8;
  req.headers = {'Authorization':'Bearer '+token, 'Notion-Version':SETTINGS.version, 'Content-Type':'application/json'};
  req.onRedirect = () => null;
  req.body = JSON.stringify({page_size:50,
    filter:{property:'日期',date:{before:localDay(now)}},
    sorts:[{property:'日期',direction:'descending'}]});
  const data = await req.loadJSON();
  if (req.response?.statusCode !== 200 || !Array.isArray(data.results)) throw new Error('聯絡簿讀取失敗');
  return data.results.map(normalizeRecord).filter(r => r.className && r.date);
}

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.cacheDirectory(), 'classroom-widget-v1.json');
const timesPath = fm.joinPath(fm.documentsDirectory(),'classroom-widget-times-v1.json');
function readTimes(){try{return validTimes(JSON.parse(fm.readString(timesPath)));}catch{return {};}}
function clearCache() { if (fm.fileExists(cachePath)) fm.remove(cachePath); }
function readCache() {
  try { const x = JSON.parse(fm.readString(cachePath)); return x.source === SETTINGS.source && Array.isArray(x.rows) && Number.isFinite(Date.parse(x.fetchedAt)) ? {...x, records: Array.isArray(x.records) ? x.records : []} : null; } catch { return null; }
}
function writeCache(rows, records) { const x = {source:SETTINGS.source, fetchedAt:new Date().toISOString(), rows, records: records || []}; try {fm.writeString(cachePath, JSON.stringify(x));} catch {} return x; }


const weatherPath=fm.joinPath(fm.cacheDirectory(),'classroom-widget-weather-v1.json');
function readWeather(){try{const x=JSON.parse(fm.readString(weatherPath));return validWeather(x)?x:null;}catch{return null;}}
async function bounded(promise,seconds){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=Timer.schedule(seconds*1000,false,()=>reject(new Error('天氣讀取逾時')));})]);}
  finally{if(timer)timer.invalidate();}
}
async function fetchWeather(){
  const cached=readWeather();
  try{
    Location.setAccuracyToKilometer();
    const loc=await bounded(Location.current(),4);
    if(!Number.isFinite(loc.latitude)||!Number.isFinite(loc.longitude)||Math.abs(loc.latitude)>90||Math.abs(loc.longitude)>180)throw new Error('無法定位');
    // 約公里精度即可查天氣；不儲存座標，也不傳送 Notion 憑證。
    const lat=Number(loc.latitude.toFixed(2)),lon=Number(loc.longitude.toFixed(2));
    const req=new Request('https://api.open-meteo.com/v1/forecast?latitude='+lat+'&longitude='+lon+'&current=temperature_2m,weather_code,is_day&temperature_unit=celsius&timezone=GMT');
    req.timeoutInterval=4;req.onRedirect=()=>null;
    const json=await req.loadJSON(),current=json.current;
    if(req.response?.statusCode!==200||!current||!Number.isFinite(current.temperature_2m)||!Number.isInteger(current.weather_code)||![0,1].includes(current.is_day))throw new Error('天氣資料無效');
    let place='目前位置';
    try{place=weatherPlace((await bounded(Location.reverseGeocode(lat,lon,'zh_TW'),2))[0]);}catch{}
    const data={place,temperature:current.temperature_2m,code:current.weather_code,isDay:current.is_day,fetchedAt:new Date().toISOString()};
    try{fm.writeString(weatherPath,JSON.stringify(data));}catch{}
    return {data,cached:false};
  }catch{return {data:cached,cached:!!cached};}
}
function weatherLine(stack,weather,prominent=false){
  const x=weather?.data;
  if(!x){label(stack,'天氣暫無資料 · 請在 App 允許定位',8,C.muted);return;}
  if(prominent){
    label(stack,x.place,14,C.accent,true);stack.addSpacer(2);
    label(stack,weatherIcon(x.code,x.isDay)+' '+Math.round(x.temperature)+'°C',26,C.accent,true);
  }else label(stack,weatherIcon(x.code,x.isDay)+' '+x.place+'  '+Math.round(x.temperature)+'°C',10,C.accent,true);
  if(weather.cached||weatherStale(x))label(stack,'上次天氣 '+localDay(x.fetchedAt).slice(5)+' '+localTime(x.fetchedAt),8,C.muted);
}

async function setup() {
  const a = new Alert(); a.title = '連接班務課表';
  a.message = '貼上 Notion 整合 Token。只會傳到 Notion 官方 API，並存入手機鑰匙圈。建議建立僅能讀取「工作管理」的小工具專用整合。請勿把 Token 貼到聊天。';
  a.addSecureTextField('Notion Token', ''); a.addAction('驗證並儲存'); a.addCancelAction('取消');
  if (await a.presentAlert() < 0) return false;
  const token = a.textFieldValue(0).trim();
  if (token.length < 20 || token.length > 512 || /\s/.test(token)) {await message('憑證格式不符', '請貼上完整的 Notion 整合 Token。'); return false;}
  try {
    const rows = await fetchRows(token);
    Keychain.set(SETTINGS.key, token); clearCache(); writeCache(rows); return true;
  } catch(e) {await message('尚未連接', e.message); return false;}
}
async function message(title, body) {const a = new Alert(); a.title=title; a.message=body; a.addAction('好'); await a.presentAlert();}
async function configureTimes(){
  let rows;
  try{rows=await fetchRows(Keychain.get(SETTINGS.key));writeCache(rows);}catch(e){await message('尚未讀取',e.message);return;}
  const classes=weekCourses(rows), values=readTimes();
  if(!classes.length){await message('本週沒有課程','Notion 本週沒有課程紀錄；請先在工作管理建立課程。');return;}
  while(true){
  const picker=new Alert();picker.title='設定整週上課時間';picker.message='本週一至週日的課程；已設定的時間會保留。Notion 自帶時間優先。';
  classes.forEach(({row,day,key})=>picker.addAction('週'+'日一二三四五六'[new Date(day+'T12:00:00Z').getUTCDay()]+' '+row.title+(values[key]?' · '+values[key]:'')));picker.addCancelAction('完成');
  const index=await picker.presentSheet();if(index<0)return;
  const {row,day}=classes[index],a=new Alert();a.title=row.title;a.message='可填 1800-2130 或 18:00-21:30；只填 1800 代表開始時間。留空移除手機設定。Notion 自帶的時間優先使用。';
  a.addTextField('1800-2130 或 1800',values[overrideKey(row,day)]||'');a.addAction('儲存');a.addCancelAction('取消');if(await a.presentAlert()<0)return;
  const value=a.textFieldValue(0).trim(),time=parseTimeInput(value);
  if(value&&!time){await message('時間格式不符','可填 1800-2130、18:00-21:30 或只填 1800。時間須在 00:00～23:59，結束須晚於開始。');return;}
  if(value)values[overrideKey(row,day)]=time.value;else delete values[overrideKey(row,day)];
  fm.writeString(timesPath,JSON.stringify(values));
  const again=new Alert();again.title='已儲存';again.message=row.title+'：'+(time?.value||'已移除手機時間');again.addAction('繼續設定其他課程');again.addAction('完成');if(await again.presentAlert()!==0)return;
  }
}

const C = {bg:'F4F5EF', ink:'183D35', muted:'6B7A70', accent:'257B63', card:'E5EDE4', line:'D9E3D8', warn:'9B5B25'};
function label(stack, value, size=12, color=C.ink, bold=false, lines=1) {
  const t = stack.addText(value); t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = new Color(color); t.lineLimit=lines; t.minimumScaleFactor=0.8; return t;
}
function baseWidget() {
  const w = new ListWidget(); w.backgroundColor=new Color(C.bg); w.setPadding(14,16,12,16);
  w.url=SETTINGS.site+'/#home'; w.refreshAfterDate=new Date(Date.now()+15*60000); return w;
}
function infoWidget(title, body) {
  const w=baseWidget(); label(w,'班務工作台',12,C.accent,true); w.addSpacer(10); label(w,title,17,C.ink,true,2); w.addSpacer(7); label(w,body,12,C.muted,false,4);
  w.url=URLScheme.forRunningScript(); return w;
}
function calendarHeader(w,day,now,weather) {
  const top=w.addStack();top.centerAlignContent();top.spacing=10;
  const clock=top.addStack();clock.layoutVertically();
  // v1.4.3：不顯示時鐘，避免跨夜錨點失效誤導；時間請看 iPhone 狀態列。
  const weekday=new Date(day+'T12:00:00+08:00').getUTCDay();
  label(clock,day.slice(5).replace('-',' / ')+'  週'+'日一二三四五六'[weekday],18,C.ink,true);
  clock.addSpacer(6);weatherLine(clock,weather,true);
  top.addSpacer();
  const cal=top.addStack();cal.layoutVertically();
  label(cal,day.slice(0,4)+' 年 '+Number(day.slice(5,7))+' 月',10,C.ink,true);cal.addSpacer(3);
  const week=cal.addStack();
  for(const [i,name] of Array.from('一二三四五六日').entries()) {
    const cell=week.addStack();cell.size=new Size(22,15);cell.setPadding(0,3,0,0);label(cell,name,8,i>4?C.accent:C.muted);
  }
  const cells=monthCells(day),today=Number(day.slice(8));
  for(let i=0;i<cells.length;i+=7){
    const line=cal.addStack();
    for(const n of cells.slice(i,i+7)){
      const cell=line.addStack();cell.size=new Size(22,15);cell.setPadding(0,3,0,0);cell.centerAlignContent();
      const selected=n===today;
      if(selected){cell.backgroundColor=new Color(C.accent);cell.cornerRadius=5;}
      label(cell,n?String(n):' ',9,selected?'FFFFFF':C.ink,selected).minimumScaleFactor=1;
    }
  }
  w.addSpacer(8);
}
function render(data, error, family,weather) {
  const now = new Date(), model = dayModel(applyTimes(data.rows,readTimes(),localDay(now)),now), large=family==='large', small=family==='small';
  const w=baseWidget();
  if(large)calendarHeader(w,model.day,now,weather);
  const h=large?null:w.addStack(); if(h)h.centerAlignContent();
  const d = new Date(model.day+'T12:00:00+08:00');
  if(h){label(h,model.day.slice(5).replace('-',' / ')+'  週'+'日一二三四五六'[d.getUTCDay()],small?12:14,C.ink,true); h.addSpacer();
    if(!small) label(h,'班務工作台',10,C.muted);w.addSpacer(7);}
  if(!large){weatherLine(w,weather);w.addSpacer(5);}
  const title=w.addStack(); label(title,'今日課表',large?15:small?18:20,C.ink,true); title.addSpacer(); const nC=model.classes.filter(r=>r.type==='課程').length,nM=model.classes.length-nC; if(!small)label(title,nC+' 堂'+(nM?' · '+nM+' 開會':''),11,C.accent,true);
  w.addSpacer(large?5:8);
  const max=small?1:large?(model.tasks.length?3:4):3, shown=visibleClasses(model,max);
  if(!shown.rows.length)label(w,'今日無課',15,C.muted,false);
  for(const row of shown.rows){
    const focus=row.id===model.focusId, line=w.addStack(); line.centerAlignContent(); line.spacing=8;
    const col=line.addStack(); col.layoutVertically();
    if (small) {
      label(col,timeLabel(row,model.day),11,C.accent,true); label(col,row.title,14,C.ink,true,2);
    } else {
      const time=line.addStack(); time.layoutVertically(); time.size=new Size(89,0);
      label(col,row.title,13,focus?C.accent:C.ink,focus);
      label(time,timeLabel(row,model.day),10,C.muted);
    }
    if (row.room) label(col,row.room,10,C.muted);
    if(focus && !small) {const state=classState(row,+now); label(col,state==='尚未開始'?'下一堂':state,9,C.accent,true);}
    w.addSpacer(5);
  }
  if(shown.hidden)label(w,'另有 '+shown.hidden+' 項 · 點開看完整課表',9,C.muted);
  if(large){
    if(model.tasks.length){
      w.addSpacer(5); const rule=w.addStack();rule.backgroundColor=new Color(C.line);rule.size=new Size(0,1);w.addSpacer(5);
      const late=model.tasks.filter(r=>overdue(r,now)).length;
      const th=w.addStack();label(th,'今日待辦',14,C.ink,true);th.addSpacer();label(th,late?'逾期 '+late+' · 共 '+model.tasks.length:model.tasks.length+' 件',10,late?C.warn:C.muted);w.addSpacer(6);
      for(const row of model.tasks.slice(0,2)) {const late=overdue(row,now);label(w,'○  '+(late?'[逾期 '+dateDay(taskDue(row)).slice(5)+'] ':row.type==='交件期限'?'[期限] ':'')+row.title,11,late?C.warn:C.ink,false,1);w.addSpacer(3);}
      if(model.tasks.length>2)label(w,'另有 '+(model.tasks.length-2)+' 件 · 點開查看',9,C.muted);
    }
    const recs = SETTINGS.recordsSource ? latestRecords(data.records || [], model.classes, model.day) : [];
    if (recs.length) {
      w.addSpacer(5); const rule2=w.addStack();rule2.backgroundColor=new Color(C.line);rule2.size=new Size(0,1);w.addSpacer(5);
      label(w,'上週聯絡簿',14,C.ink,true);w.addSpacer(4);
      for (const item of recs.slice(0,3)) {
        if (!item.record) { label(w,item.className+' · 上次紀錄缺失',10,C.warn,false,1); w.addSpacer(3); continue; }
        const r = item.record;
        label(w,item.className+' · 上次 '+r.date.slice(5).replace('-','/'),11,C.accent,true,1);
        if (r.progress) label(w,'進：'+r.progress,10,C.ink,false,2);
        if (r.homework) label(w,'作：'+r.homework,10,C.ink,false,2);
        if (r.exam) label(w,'試：'+r.exam,10,C.ink,false,2);
        w.addSpacer(4);
      }
      if (recs.length > 3) label(w,'另有 '+(recs.length-3)+' 班聯絡簿 · 點開查看',9,C.muted);
    }
    const tm=tomorrowModel(applyTimes(data.rows,readTimes(),addDays(model.day,1)),now);
    w.addSpacer(5); const rule3=w.addStack();rule3.backgroundColor=new Color(C.line);rule3.size=new Size(0,1);w.addSpacer(5);
    const tmWeekday=new Date(tm.day+'T12:00:00+08:00').getUTCDay();
    const tmh=w.addStack();label(tmh,'明日課表',14,C.ink,true);tmh.addSpacer();label(tmh,tm.day.slice(5).replace('-','/')+' 週'+'日一二三四五六'[tmWeekday],10,C.muted);w.addSpacer(4);
    if(tm.classes.length)label(w,tm.classes.map(r=>(timed(r.date.start)?localTime(r.date.start)+' ':'')+r.title).join(' · '),11,C.ink,false,2);
    else label(w,tm.notices.length?tm.notices.map(r=>r.title).join('、'):'明日無課',11,C.muted,false,1);
    const deadlines=deadlineCountdown(data.rows,now,2);
    if(deadlines.length){
      w.addSpacer(5); const rule4=w.addStack();rule4.backgroundColor=new Color(C.line);rule4.size=new Size(0,1);w.addSpacer(5);
      label(w,'交件倒數',14,C.ink,true);w.addSpacer(4);
      for(const item of deadlines){
        const urgent=item.diff<=1;
        label(w,item.dueDay.slice(5).replace('-','/')+'  '+item.row.title+' · '+item.label,11,urgent?C.warn:C.ink,urgent,1);w.addSpacer(3);
      }
    }
  }
  if(model.notices.length && !small) {w.addSpacer(3);label(w,'提醒：'+model.notices.map(r=>r.title).join('、'),9,C.warn,false,1);}
  w.addSpacer();
  const old=freshness(data,now);
  label(w,(old?'資料可能過期 · ':error?'離線快取 · ':'更新 ')+localTime(data.fetchedAt)+' · v'+(SETTINGS.widgetVersion||'1.4.6'),9,old||error?C.warn:C.muted);
  return w;
}

async function main() {
  let preview='large';
  if(!config.runsInWidget){
    if(!Keychain.contains(SETTINGS.key)){if(!await setup())return;}
    else {
      const a=new Alert();a.title='班務工作台 v'+(SETTINGS.widgetVersion||'1.4.6');const cached=readCache();a.message='資料更新：約每 15 分鐘向 iOS 請求；系統可能延後。'+(cached?'\n最後成功讀取：'+localDay(cached.fetchedAt)+' '+localTime(cached.fetchedAt)+(freshness(cached)?'（資料可能過期）':''):'\n尚無成功讀取紀錄。');
      a.addAction('大型：時鐘＋月曆＋課表＋待辦');a.addAction('中型：今日課表');a.addAction('重新設定連線');a.addDestructiveAction('移除連線與快取');a.addAction('設定每週上課時間');a.addAction('啟用定位天氣／重新整理');a.addCancelAction('取消');
      const choice=await a.presentSheet();if(choice<0)return;
      if(choice===3){Keychain.remove(SETTINGS.key);clearCache();await message('已移除','主畫面小工具下次更新時會提示重新設定。');return;}
      if(choice===2 && !await setup())return;
      if(choice===4)await configureTimes();
      if(choice===1)preview='medium';
    }
  }
  const family=config.runsInWidget?config.widgetFamily:preview;
  let w;
  if(!Keychain.contains(SETTINGS.key))w=infoWidget('首次設定', '點此開啟 Scriptable，連接 Notion 課表。');
  else {
    const weatherPromise=fetchWeather();
    let data,error;
    try { const token=Keychain.get(SETTINGS.key); const rows=await fetchRows(token); let records=[]; try{records=await fetchRecords(token);}catch{} data=writeCache(rows,records); }
    catch(e) {error=e; if(e.auth) clearCache();else data=readCache();}
    const weather=await weatherPromise;
    // 舊日資料不冒充今日課表；同日網路失敗可顯示離線快取。
    if(data && localDay(data.fetchedAt)!==localDay())w=infoWidget('今日課表尚未更新','上次更新 '+localDay(data.fetchedAt)+' '+localTime(data.fetchedAt)+'。請連網後點此重新整理。');
    else if(data)w=render(data,error,family,weather);
    else w=infoWidget('暫時無法讀取',error?.message||'請先設定 Notion 連線。');
  }
  Script.setWidget(w);
  if(!config.runsInWidget){if(family==='medium')await w.presentMedium();else await w.presentLarge();}
  Script.complete();
}
await main();
