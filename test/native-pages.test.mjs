import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {build,ROOT} from '../ops/build.mjs';
import {freshPglite,useAdapter,many,q,one} from '../netlify/lib/db.mjs';
import {useContent} from '../netlify/lib/content.mjs';
import {setSwitch,currentForm,submit} from '../netlify/lib/intake.mjs';
import {emptyFormSettings,saveFormSettings,readFormSettings,formInstant} from '../netlify/lib/form-settings.mjs';
import {formsFor} from '../netlify/lib/answers.mjs';
import {programElsewhere,programTopic,formTopicFromAddress} from '../src/shared/program-topic.mjs';
import {allQuestions} from '../src/shared/forms.mjs';
import {useConnect} from '../netlify/lib/connect.mjs';
import {handlePage,useDist} from '../netlify/lib/pages.mjs';
import {handle} from '../netlify/lib/router.mjs';
import {useStore,memoryStore} from '../netlify/lib/published.mjs';
import {forgetShared} from '../netlify/lib/live-content.mjs';
import {post,workshopAnswers} from './helpers.mjs';
const OUT=path.join(ROOT,'local/test-native-pages'),DAY='2026-11-05';
const resources=JSON.parse(fs.readFileSync(path.join(ROOT,'content/fixtures/resources.json'))).resources;
const cfg={url:'https://connect.example.org',keyId:'native-page-fixture',secret:'fictional-native-page-fixture-key-00000001',fetch:async(_url,init)=>{const action=JSON.parse(init.body).action;return{json:async()=>action==='publicEvents'?{ok:true,schema:1,events:[],weekly:[]}:action==='publicResourceExport'?{ok:true,schema:1,resources}:action==='publicTeam'?{ok:true,schema:'bss.team/1',people:[]}:{ok:true,schema:'bss.wall/1',notes:[]}};}};
const missing=['program-request','resource-request','referral-card-survey','staff-application','volunteer-application'];
let SERVER;
test.before(async()=>{await build({production:true,connectConfig:cfg,out:OUT,serverDir:path.join(OUT,'_server'),media:false,today:DAY});SERVER=JSON.parse(fs.readFileSync(path.join(OUT,'_server/server.json')));});
async function fresh(){process.env.LOCAL_DB='pglite';useAdapter(await freshPglite());useContent(SERVER);useConnect(cfg);useDist(OUT);const store=memoryStore();useStore(store);forgetShared();return store;}
const get=p=>handlePage(new Request('http://site.test'+p),{today:DAY,now:Date.parse('2026-11-05T12:00:00-06:00')});
test.after(()=>useConnect(null));
test('every definition has a production form page and reply metadata, with no production preview route',async()=>{
 /* The two applications share the one application route now, and the retired letter
    form has no form page at all: 13 of the 14 definitions carry reply metadata. */
 assert.equal(Object.keys(SERVER.formPages).length,13);
 assert.equal(SERVER.formPages['recommendation-letter'],undefined);
 for(const key of Object.keys(SERVER.forms)){
  if(key==='recommendation-letter'){ assert.ok(fs.existsSync(path.join(OUT,'forms',key,'index.html')),key); continue; }
  const pagePath=(key==='volunteer-application'||key==='staff-application')?'/forms/apply/':['resource-suggestion','resource-update','resource-problem','referral-card-survey'].includes(key)?'/forms/resource-feedback/':`/forms/${key}/`;
  assert.equal(SERVER.formPages[key].path,pagePath,key);
  assert.ok(fs.existsSync(path.join(OUT,...pagePath.split('/').filter(Boolean),'index.html')),key);
  assert.equal(fs.existsSync(path.join(OUT,'forms',key,'preview','index.html')),false,key);
 }
});
test('without a revision, all five added pages are served open, close and open again from the switch, and closed replies retain current introductions',async()=>{
 const store=await fresh();assert.equal(await store.get('current'),null);
 assert.deepEqual(SERVER.render.builtEdits,JSON.parse(fs.readFileSync(path.join(ROOT,'content/edits.json'))).edits);
 for(const key of missing){
  const p=SERVER.formPages[key],version=SERVER.forms[key].version;
  /* The two applications are reached through the one route, at their own track,
     and the four resource forms through the consolidated route, at their own
     pathway: each keeps its own key, switch and closed introduction there. */
  const PATHWAY={'resource-suggestion':'suggest','resource-update':'update','resource-problem':'problem','referral-card-survey':'card'};
  const at=key==='volunteer-application'?'/forms/apply/?track=volunteer':key==='staff-application'?'/forms/apply/?track=paid':PATHWAY[key]?`/forms/resource-feedback/?path=${PATHWAY[key]}`:p.path;
  const shipped=await(await get(at)).text();assert.match(shipped,new RegExp(`data-form="${key}"`),key);assert.match(shipped,/<form[^>]*novalidate/,key);
  await setSwitch(key,'closed','fictional');
  const closed=await(await get(at)).text();assert.ok(closed.includes(p.closedIntro),key);assert.doesNotMatch(closed,/<form[\s>]/,key);
  await setSwitch(key,'open','fictional');
  const open=await(await get(at)).text();assert.match(open,new RegExp(`data-form="${key}"`),key);assert.match(open,/<form[^>]*novalidate/,key);
  await setSwitch(key,'closed','fictional');
  const again=await(await get(at)).text();assert.doesNotMatch(again,/<form[\s>]/,key);assert.doesNotMatch(again,/on Google Forms for now|April 26|April 3/);
  const posted=await handle(post(`/api/forms/${key}/submit`,{_form:key,_version:String(version),name:'Fictional Example'},{json:false}),{ip:'192.0.2.40'});
  assert.equal(posted.status,409,key);const text=await posted.text();assert.ok(text.includes(p.closedIntro),key);assert.doesNotMatch(text,/April 26|April 3/,key);
 }
 assert.equal(await store.get('current'),null,'form switches work independently of a published wording revision');
 assert.equal((await many('SELECT count(*)::int AS n FROM submissions'))[0].n,0);
});
test('published closed introduction changes apply to both GET and stale closed POST',async()=>{
 const store=await fresh(),key='staff-application',p=SERVER.formPages[key];
 await setSwitch(key,'closed','fixture');
 await store.set('current',{schema:'bss.revision/1',n:2,stamp:2,at:'2026-11-05T12:00:00Z',edits:{[`page:${p.id}:${p.blockId}/staffClosedIntro`]:'Fictional published closed introduction.'}});
 assert.match(await(await get('/forms/apply/?track=paid')).text(),/Fictional published closed introduction/);
 const res=await handle(post(`/api/forms/${key}/submit`,{_form:key,_version:String(SERVER.forms[key].version)},{json:false}),{ip:'192.0.2.41'});
 assert.equal(res.status,409);assert.match(await res.text(),/Fictional published closed introduction/);
});
test('native recruitment pages retain protected source questions and policy words, and ship open',()=>{
 const staff=JSON.parse(fs.readFileSync(path.join(ROOT,'content/forms/staff-application.json')));
 assert.equal(staff.sections.flatMap(s=>s.questions||[]).find(q=>q.id==='resume').required,true);
 assert.ok(JSON.stringify(staff.sections).includes('/forms/apply/?track=volunteer'));
 assert.match(JSON.stringify(staff.intro),/Equal Opportunity Employer/);
 for(const key of missing)assert.equal(SERVER.forms[key].state,'open');
 assert.equal(SERVER.forms['recommendation-letter'].state,'closed');
 assert.equal(SERVER.forms['recommendation-letter'].retired,true);
});

test('native program links preserve the offered request type and its original Google fallback without broadening overrides',async()=>{
 await fresh();const key='program-request';
 for(const type of ['peer_support_group','volunteer_training']){
  await fresh();useContent({...SERVER,forms:{...SERVER.forms,[key]:{...SERVER.forms[key],state:'closed'}}}); // shipped closed, no switch row: its Google fallback shows
  const closed=await(await get(`/forms/program-request/?topic=${type}`)).text();
  const topic=programTopic(SERVER.forms[key],type),alternate=new URL(programElsewhere(SERVER.forms[key],topic));
  assert.equal(alternate.searchParams.get('entry.70593572'),topic.label);assert.ok(closed.includes(alternate.href.replaceAll('&','&amp;')));
  await setSwitch(key,'open','fixture');
  assert.match(await(await get(`/forms/program-request/?topic=${type}`)).text(),new RegExp(`name="request_type"[^>]*value="${type}"[^>]*checked`));
  await setSwitch(key,'closed','fixture');
 }
 assert.equal(formTopicFromAddress(new URLSearchParams('topic=peer_support_group&topic=volunteer_training')),null);
 assert.equal(formTopicFromAddress(new URLSearchParams('topic=unoffered')),null);
 const override={...SERVER.forms[key],elsewhere:'https://example.org/alternate'};
 assert.equal(programElsewhere(override,programTopic(override,'peer_support_group')),override.elsewhere);
});

test('intake settings enforce exact Chicago boundaries while priority deadlines keep rolling intake open',async()=>{
 await fresh();await setSwitch('workshop-request','open','fixture');
 assert.equal((await currentForm('workshop-request',{now:Date.parse('2026-11-05T12:00:00-06:00')})).state,'open');
 const settings={...emptyFormSettings(),version:0,opensAt:'2027-03-14T01:30',closesAt:'2027-03-14T03:30',deadline:'2027-03-14T01:45'};
 await saveFormSettings('workshop-request',settings,'fixture');
 for(const [time,state] of [['2027-03-14T01:29:59-06:00','closed'],['2027-03-14T01:30:00-06:00','open'],['2027-03-14T03:00:00-05:00','open'],['2027-03-14T03:30:00-05:00','closed']])assert.equal((await currentForm('workshop-request',{now:Date.parse(time)})).state,state,time);
 assert.equal((await submit('workshop-request',workshopAnswers(),{now:new Date('2027-03-14T03:00:00-05:00')})).ok,true);
 // A new submission at the closing instant is refused; a re-send of the accepted one
 // above is answered as that submission instead (Q-3237), so this submit differs.
 assert.equal((await submit('workshop-request',workshopAnswers({email:'new-person@example.org'}),{now:new Date('2027-03-14T03:30:00-05:00')})).error,'form.closed');
 await setSwitch('workshop-request','closed','fixture');assert.equal((await currentForm('workshop-request',{now:Date.parse('2027-03-14T03:00:00-05:00')})).state,'closed');
 assert.throws(()=>formInstant('2027-03-14T02:30'),{code:'settings.date'});
 assert.throws(()=>formInstant('2027-02-30T12:00'),{code:'settings.date'});
 assert.equal(formInstant('2027-11-07T01:30'),Date.parse('2027-11-07T01:30:00-05:00'));
 await assert.rejects(saveFormSettings('workshop-request',{...settings,version:1,closesAt:'2027-03-14T01:00'},'fixture'),{code:'settings.order'});
 assert.equal((await readFormSettings('workshop-request')).version,1);
});

test('dated GETs and state replies cannot cache across opening, and scheduled uploads refuse intake',async()=>{
 await fresh();await setSwitch('staff-application','open','fixture');
 await saveFormSettings('staff-application',{...emptyFormSettings(),version:0,opensAt:'2027-01-01T12:00',closesAt:'2027-02-01T12:00'},'fixture');
 const before=await handlePage(new Request('http://site.test/forms/apply/?track=paid'),{today:DAY,now:Date.parse('2027-01-01T11:59-06:00')});assert.equal(before.headers.get('netlify-cdn-cache-control'),'no-store');assert.doesNotMatch(await before.text(),/<form[\s>]/);
 const after=await handlePage(new Request('http://site.test/forms/apply/?track=paid'),{today:DAY,now:Date.parse('2027-01-01T12:00-06:00')});assert.match(await after.text(),/<form[\s>]/);
 const state=await handle(new Request('http://site.test/api/forms/staff-application/state'));assert.equal(state.headers.get('netlify-cdn-cache-control'),'no-store');
 const realNow=Date.now;Date.now=()=>Date.parse('2026-11-05T12:00:00-06:00');let upload;try{upload=await handle(new Request('http://site.test/api/forms/staff-application/files?q=resume',{method:'POST',headers:{origin:'http://site.test','content-type':'application/pdf',accept:'application/json'},body:Buffer.from('%PDF-1.4\n')}),{ip:'192.0.2.44'});}finally{Date.now=realNow;}assert.equal(upload.status,409);assert.equal((await one('SELECT count(*)::int AS n FROM uploads')).n,0);
});

async function session(scopes){const id=crypto.randomBytes(32).toString('base64url');await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,'fictional-editor','Fictional Example',$2::jsonb,now()+interval '1 hour')",[crypto.createHash('sha256').update(id).digest('hex'),JSON.stringify(scopes)]);return `bss_staff=${id}`;}
test('settings save preserves grants, detects stale versions, and records only successful changes',async()=>{
 await fresh();const key='staff-application',base={...emptyFormSettings(),version:0,closesAt:'2026-12-18T23:59'}; // the shipped window is the unsaved starting point
 await setSwitch(key,'closed','fixture');
 const reader=await session(['forms.read:*']),editor=await session(['site.edit']),switcher=await session([`forms.switch:${key}`]),both=await session(['site.edit',`forms.switch:${key}`]);
 const save=(body,cookie)=>handle(post(`/api/staff/forms/${key}/settings`,body,{headers:{cookie}}),{ip:'192.0.2.45'});
 assert.equal((await save({...base,opensAt:'2026-12-01T12:00'},reader)).status,403);
 assert.equal((await save({...base,opensAt:'2026-12-01T12:00'},editor)).status,403,'the wording permission alone cannot save settings');
 assert.equal((await save({...base,title:'Fictional Title'},switcher)).status,502,'word fields save through to Connect, and this fixture Connect cannot take them');
 assert.equal((await save({...base,title:'Fictional Title',introduction:'Fictional introduction.',closedMessage:'Fictional closed message.'},editor)).status,403);
 assert.equal((await readFormSettings(key)).version,0);
 assert.equal((await save({...base,opensAt:'2026-12-01T12:00'},switcher)).status,200);
 assert.equal((await save({...base,opensAt:'2026-12-01T12:00'},both)).status,409);
 const current=await readFormSettings(key);assert.equal(current.version,1);
 assert.equal((await save({...current,deadline:'2026-12-08T12:00'},switcher)).status,200);
 assert.equal((await save({...await readFormSettings(key),unexpected:true},both)).status,400);
 assert.equal((await many('SELECT * FROM form_settings_history')).length,2);
 assert.equal((await currentForm(key)).manualState,'closed');
 const html=await(await get('/forms/apply/?track=paid')).text();assert.match(html,/<h1[^>]*>Badger Supports Staff Application<\/h1>/);assert.match(html,/<title>Join Badger Supports/);assert.match(html,/Priority Deadline/);assert.doesNotMatch(html,/Fictional Title|Fictional introduction|Fictional closed message/);assert.doesNotMatch(html,/April 3|April 26/);
 const posted=await handle(post(`/api/forms/${key}/submit`,{_version:'3'},{json:false}),{ip:'192.0.2.46'});assert.match(await posted.text(),/<h1[^>]*>Badger Supports Staff Application/);
 const cards=(await formsFor({scopes:['site.edit']})).forms;assert.equal(cards.length,14);assert.ok(cards.every(f=>!f.canRead&&f.total===0&&f.latest===null));
});

test('a form with a Google Form link sends people straight there, refuses its own intake, and comes back when the link is cleared',async()=>{
 await fresh();const key='volunteer-application',url='https://docs.google.com/forms/d/e/fictional-example/viewform';
 await setSwitch(key,'open','fixture');
 const base=await currentForm(key,{now:Date.parse('2026-11-05T12:00:00-06:00')});assert.equal(base.state,'open');
 await saveFormSettings(key,{...base.settings,googleFormUrl:`  ${url}  `},'fixture');
 const switched=await currentForm(key);
 assert.equal(switched.state,'closed');assert.equal(switched.stateReason,'elsewhere');
 assert.equal(switched.def.googleForm,url);assert.equal(switched.def.elsewhere,url);
 assert.deepEqual(switched.def.intakeWindow,{opensAt:'',closesAt:'',deadline:''});
 assert.equal(switched.settings.googleFormUrl,url,'the saved link is trimmed');
 assert.deepEqual(allQuestions(switched.def).map(({q})=>q.id),allQuestions(base.def).map(({q})=>q.id),'the questions are untouched');
 const visit=await get('/forms/apply/?track=volunteer');assert.equal(visit.status,302);assert.equal(visit.headers.get('location'),url);
 assert.match(visit.headers.get('netlify-cache-tag')||'',new RegExp(`form:${key}`));
 const doors=await(await get('/join/get-involved/')).text();
 /* The redesigned Get Involved page carries no per-form doors: its one Apply
    action names the application route, which is what sends people straight to
    the Google Form (the 302 asserted above). What the page must not do is send
    them to the retired standalone form page or call the form closed. */
 assert.ok(doors.includes('href="/forms/apply/"'),'the Get Involved Apply action names the application route');
 assert.ok(!doors.includes('href="/forms/volunteer-application/"'),'no link on the page still names the form page');
 assert.doesNotMatch(doors,/chip--closed/,'no closed chip on the Get Involved page for a form that lives elsewhere');
 await saveFormSettings('wall-note',{...(await currentForm('wall-note')).settings,googleFormUrl:url},'fixture');
 const home=await(await get('/')).text();
 assert.ok(home.includes(`href="${url}"`),'a link on a page that only links to the form goes straight there too');
 assert.ok(!home.includes('href="/forms/wall-note/"'));
 const state=await handle(new Request(`http://site.test/api/forms/${key}/state`));assert.equal((await state.json()).state,'closed');
 assert.equal((await submit(key,{name:'Fictional Example'})).error,'form.closed');
 assert.equal((await many('SELECT count(*)::int AS n FROM submissions'))[0].n,0);
 const card=(await formsFor({scopes:['forms.switch:*']})).forms.find(f=>f.key===key);assert.equal(card.state,'elsewhere');
 await saveFormSettings(key,{...(await readFormSettings(key)),googleFormUrl:''},'fixture');
 const restored=await currentForm(key,{now:Date.parse('2026-11-05T12:00:00-06:00')});assert.equal(restored.state,'open');assert.equal(restored.def.googleForm,undefined);
 const page=await get('/forms/apply/?track=volunteer');assert.equal(page.status,200);assert.match(await page.text(),new RegExp(`data-form="${key}"`));
 const doorsBack=await(await get('/join/get-involved/')).text();
 /* Both applications open again: the one Apply action names the route itself,
    which offers the two tracks (the volunteer track's own address is
    /forms/apply/?track=volunteer when it is the only one open). */
 assert.ok(doorsBack.includes('href="/forms/apply/"'));assert.ok(!doorsBack.includes(`href="${url}"`));
});

test('the settings route treats the Google Form link as the switch’s field',async()=>{
 await fresh();const key='staff-application';
 const editor=await session(['site.edit']),switcher=await session([`forms.switch:${key}`]);
 const save=(body,cookie)=>handle(post(`/api/staff/forms/${key}/settings`,body,{headers:{cookie}}),{ip:'192.0.2.47'});
 const base=await readFormSettings(key),linked={...base,googleFormUrl:'https://docs.google.com/forms/d/e/fictional/viewform'};
 assert.equal((await save(linked,editor)).status,403);
 assert.equal((await readFormSettings(key)).version,base.version);
 assert.equal((await save(linked,switcher)).status,200);
 assert.equal((await currentForm(key)).def.googleForm,'https://docs.google.com/forms/d/e/fictional/viewform');
});
