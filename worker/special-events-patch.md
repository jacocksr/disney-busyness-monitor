# Special ticketed events: worker v3.10 patch

The deployed queue Worker source is not otherwise stored in this repo. This file is the exact change set from v3.9 to v3.10.
Syntax-checked with `node --check` and the event parser was run against sample schedule rows (Early Entry and Extended Evening are skipped).
No D1 migration: everything is stored as `api_cache` rows.

Status (2026-12-01): deployed. The backfill ran against ThemeParks.wiki and wrote October event rows, and the badges show on the History calendar.

Stored rows:
- `events:v1:YYYY-MM-DD` body `{ "<park_key>": { "name", "icon", "open", "close" } }`, merged with `json_patch`, so a partial hours fetch never drops a park.
- `events:v1:backfill` cursor `{ next, tries, gaps[], done }` for the one-time lookback.

Calendar month payload gains `special_events: { "<park_key>": { "YYYY-MM-DD": { name, icon, open, close } } }`.

Rule: ThemeParks.wiki `TICKETED_EVENT` rows, excluding Early Entry (same type) and Extended Evening / Extra Magic. Applies to all four parks.
Icon by date (the feed only says "Special Ticketed Event"): Aug-Oct pumpkin, Nov-Dec tree, otherwise sparkles. A Halloween or Christmas name wins.

## Edit 1: add after the `etClock` function

```js
const EVENTS_PREFIX='events:v1:',EVENTS_BACKFILL=EVENTS_PREFIX+'backfill';
function isTicketedSpecial(s){return !!s&&s.type==='TICKETED_EVENT'&&!isEarlyEntrySchedule(s)&&!/extended\s*evening|extra\s*magic/i.test(String(s.description||s.name||''));}
function eventIcon(day,desc){const d=String(desc||'');if(/halloween|boo\s*bash|spooky/i.test(d))return '🎃';if(/christmas|holiday|jolly|merry/i.test(d))return '🎄';const m=Number(String(day).slice(5,7));return m>=8&&m<=10?'🎃':m>=11?'🎄':'✨';}
function eventsFromSchedule(schedule){const out={};for(const s of schedule||[]){if(!isTicketedSpecial(s)||typeof s.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!Number.isFinite(Date.parse(s.openingTime))||!Number.isFinite(Date.parse(s.closingTime)))continue;const name=String(s.description||s.name||'Special Ticketed Event');out[s.date]={name,icon:eventIcon(s.date,name),open:etHHMM(s.openingTime,s.date),close:etHHMM(s.closingTime,s.date)};}return out;}
function eventDayStmt(env,day,byPark,nowIso){return env.DB.prepare(`INSERT INTO api_cache (key,body,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET body=json_patch(api_cache.body,excluded.body),updated_at=excluded.updated_at`).bind(EVENTS_PREFIX+day,JSON.stringify(byPark),nowIso);}
function specialEventStmts(env,hours,nowIso){const byPark={};for(const[key,h]of Object.entries(hours?.parks||{})){const e=h?.specialEvent;if(e?.isTicketed)byPark[key]={name:e.name,icon:eventIcon(hours.day,e.name),open:e.open,close:e.close};}return Object.keys(byPark).length?[eventDayStmt(env,hours.day,byPark,nowIso),calDirtyStmt(env,hours.day,nowIso)]:[];}
async function calSpecialEvents(env,month){const result=await env.DB.prepare('SELECT key,body FROM api_cache WHERE key>=? AND key<?').bind(EVENTS_PREFIX+month+'-',EVENTS_PREFIX+month+'-~').all();calUsage('special_events',result);const out={};for(const row of result.results){const day=row.key.slice(EVENTS_PREFIX.length);let body;try{body=JSON.parse(row.body);}catch{continue;}for(const[park,ev]of Object.entries(body||{})){if(PARKS[park])(out[park]||={})[day]=ev;}}return out;}
async function backfillSpecialEvents(env,manifest){
 const raw=await calRead(env,EVENTS_BACKFILL),st=raw?JSON.parse(raw):{next:manifest.earliest_month,tries:0,gaps:[]};
 if(st.done)return;
 const nowIso=new Date().toISOString(),today=etParts(new Date()).day,current=today.slice(0,7);
 if(!st.next||st.next>current){st.done=true;await putBlobStmt(env,EVENTS_BACKFILL,JSON.stringify(st),nowIso).run();return;}
 const month=st.next,[y,m]=month.split('-').map(Number);
 const results=await Promise.all(Object.entries(HOURS_ENTITY_IDS).map(async([park,id])=>{try{const r=await fetch(`https://api.themeparks.wiki/v1/entity/${id}/schedule/${y}/${String(m).padStart(2,'0')}`,{signal:AbortSignal.timeout(HOURS_FETCH_TIMEOUT_MS)});if(!r.ok)return{park,error:'HTTP '+r.status};return{park,events:eventsFromSchedule((await r.json()).schedule)};}catch(e){return{park,error:String(e)};}}));
 const failed=results.filter(x=>x.error);
 if(failed.length&&st.tries<3){st.tries++;st.last_error=failed.map(x=>x.park+': '+x.error);console.error('Event backfill retry',month,st.last_error);await putBlobStmt(env,EVENTS_BACKFILL,JSON.stringify(st),nowIso).run();return;}
 for(const x of failed)(st.gaps||=[]).push(month+':'+x.park);
 const byDay={};for(const x of results)for(const[day,ev]of Object.entries(x.events||{})){if(day<=today)(byDay[day]||={})[x.park]=ev;}
 const stmts=Object.entries(byDay).map(([day,p])=>eventDayStmt(env,day,p,nowIso));
 if(stmts.length)stmts.push(calDirtyStmt(env,month+'-01',nowIso));
 st.next=calNextMonth(month);st.tries=0;delete st.last_error;
 stmts.push(putBlobStmt(env,EVENTS_BACKFILL,JSON.stringify(st),nowIso));
 calUsage('events_backfill',await env.DB.batch(stmts));
}
```

The schedule URL uses a zero-padded month (`2026/09`, not `2026/9`). The first deployed version used the unpadded month and ThemeParks.wiki returned HTTP 400 for single-digit months. Two-digit months (October onward) were unaffected.

## Edit 2: `parseParkHours`

Replace
`const ticketed=rows.find(s=>s.type==='TICKETED_EVENT'&&!isEarlyEntrySchedule(s)&&!/extended\s*evening|extra\s*magic/i.test(s.description||s.name||''));`
with
`const ticketed=rows.find(isTicketedSpecial);`

In the same function replace
`icon:/halloween/i.test(desc)?'🎃':/christmas|holiday/i.test(desc)?'🎄':'✨'`
with
`icon:eventIcon(day,desc)`

## Edit 3: `collectAndStore`

After the line `log('hours_ready');` add:
```js
let eventStmts=[];try{if(hours&&hours!==prevHours&&hours.day)eventStmts=specialEventStmts(env,hours,nowIso);}catch(e){console.error('special event capture failed',e);}
```
Before the line `log('batch_start',{stmts:stmts.length},true);` add:
```js
stmts.push(...eventStmts);
```

## Edit 4: `calBuildMonth`

Replace `const snapshot={schema_version:CAL_VERSION,month,timezone:'America/New_York',generated_at:started,` with:
```js
const special_events=await calSpecialEvents(env,month);
const snapshot={schema_version:CAL_VERSION,month,timezone:'America/New_York',special_events,generated_at:started,
```

## Edit 5: `calendarMaintenance`

After `const result=await env.DB.batch(statements);calUsage('maintenance_commit',result);` add:
```js
try{await backfillSpecialEvents(env,manifest);}catch(e){console.error('Special event backfill failed (retry next cycle)',e);}
```

## Behaviour notes

- Forward capture runs only when the daily hours state changes, so it adds no per-run cost. Today's event, if the hours state was already cached before deploy, is picked up by the backfill (it includes today).
- The backfill handles one month per calendar slot (calendar task runs at about :29 and :59 past each hour) with four schedule requests, from the earliest recorded month to the current month, then marks itself done. A failed park/month is retried three times, then recorded in `gaps` and skipped.
- Each recorded day marks its month dirty. The calendar task rebuilds the earliest dirty month on its next slot, so a month's icons appear about one slot after its backfill step.
- Known gap: September 2026 was skipped by setting the cursor manually (`gaps: ["2026-09"]`) after the unpadded-month 400 errors. It has no event icons. To retry it, delete the `events:v1:backfill` row; reruns are harmless because day rows merge with `json_patch`.
- The feed names every ticketed night "Special Ticketed Event", so after-hours nights at EPCOT and Hollywood Studios are marked too. October included EPCOT nights on the 15th and 25th and Hollywood Studios on the 20th.
- Verify: read `events:v1:backfill` (expect `done: true`) and open `/api/history-calendar?month=2026-11` (expect `special_events`).
