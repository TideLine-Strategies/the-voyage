import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {receiveWonPlaceWebhook,flushWonPlaceCallbacks,queueTaskStaffUpdate} from '../src/wonplace-webhooks.js';import {handleCompanyTickets} from '../src/company-tickets.js';import {signedHeaders} from '../src/company-signing.js';
const id='11111111-1111-4111-8111-111111111111',eventId='22222222-2222-4222-8222-222222222222',origin='https://premieros-preview.signallabs.workers.dev',secret='fictional-test-secret-only-not-a-real-key';
function database(){const sql=new DatabaseSync(':memory:');sql.exec('CREATE TABLE documents(collection TEXT,id TEXT,data_json TEXT,revision INTEGER DEFAULT 1,updated_at INTEGER,PRIMARY KEY(collection,id))');return {prepare(query){return {async first(){return sql.prepare(query).get()||null;},bind(...values){return {async first(){return sql.prepare(query).get(...values)||null;},async all(){return {results:sql.prepare(query).all(...values)};},async run(){return {meta:{changes:Number(sql.prepare(query).run(...values).changes)}};}};}};},async batch(statements){sql.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}}};}
const environment=()=>({DB:database(),WONPLACE_SUPPORT_WEBHOOKS:'true',WONPLACE_TICKETS_SECRET:secret,WONPLACE_TICKETS_ORIGIN:origin});
async function request(ticketId=id,event=eventId){const url=new URL('https://voyage.tidelinestrats.com/api/wonplace-support-webhook'),body=JSON.stringify({eventId:event,ticketId});return new Request(url,{method:'POST',headers:await signedHeaders(secret,'POST',url,'Fixture',body),body});}
const read=async(env,collection)=> (await env.DB.prepare('SELECT id,data_json,revision FROM documents WHERE collection=?').bind(collection).all()).results;
const report=async()=>Response.json({issue:{id,title:'Undo is disabled',description:'Original staff description',attachments:[{name:'sample.png',type:'image/png'}]}});
test('signed intake creates one correlated staff ticket and preserves later triage on replay',async()=>{const env=environment();assert.equal((await receiveWonPlaceWebhook(await request(),{...env,WONPLACE_TICKETS_SECRET:'wrong'},report)).status,401);const first=await receiveWonPlaceWebhook(await request(),env,report);assert.equal(first.status,200);assert.equal((await first.json()).companyTicketId,id);assert.equal((await(await receiveWonPlaceWebhook(await request(),env,()=>{throw Error('No second fetch');})).json()).replayed,true);const rows=await read(env,'company_tickets');assert.equal(rows.length,1);const t=JSON.parse(rows[0].data_json);assert.equal(t.sourceId,id);assert.equal(t.sourceOrigin,'spring');assert.equal(t.staffVisible,true);assert.equal(t.description,'Original staff description');assert.equal((await read(env,'wonplace_callback_outbox')).length,1);assert.equal((await receiveWonPlaceWebhook(await request(crypto.randomUUID()),env,report)).status,409);});
test('same-millisecond edits get monotonic durable versions and only public fields leave Company',async()=>{const env=environment();await receiveWonPlaceWebhook(await request(),env,report);const sent=[];const deliver=async(url,options)=>{const p=JSON.parse(options.body);sent.push(p);return Response.json({ok:true,eventId:p.eventId,ticketId:p.ticketId});};await flushWonPlaceCallbacks(env,deliver);const originalNow=Date.now;Date.now=()=>1794220000000;try{for(const revision of [1,2]){const r=await handleCompanyTickets(new Request('https://voyage.example/api/company-tickets/'+id+'?company=wonplace',{method:'PATCH',body:JSON.stringify({status:'in_progress',publicUpdate:'Testing the undo fix',note:'PRIVATE internal investigation',expectedRevision:revision})}),env,{id:'QS',name:'Quan',role:'edit'},['api','company-tickets',id]);assert.equal(r.status,200);}await flushWonPlaceCallbacks(env,deliver);}finally{Date.now=originalNow;}assert.equal(sent.length,3);assert.ok(sent[1].revision>sent[0].revision);assert.ok(sent[2].revision>sent[1].revision);assert.equal(JSON.stringify(sent).includes('PRIVATE'),false);assert.equal(sent[2].summary,'Testing the undo fix');assert.equal((await read(env,'wonplace_callback_outbox')).length,0);});
test('task replay after acknowledged delivery cannot requeue or announce production completion',async()=>{const env=environment(),ticket={id,company:'wonplace',sourceId:id,title:'Undo',assignee:'Quan'};await queueTaskStaffUpdate(env,ticket,{state:'complete'},'abcdef123456',7,Date.now());const first=await read(env,'wonplace_callback_outbox');assert.equal(first.length,1);assert.equal(JSON.parse(first[0].data_json).status,'in_review');await flushWonPlaceCallbacks(env,async(url,opts)=>{const p=JSON.parse(opts.body);return Response.json({ok:true,eventId:p.eventId,ticketId:p.ticketId});});await queueTaskStaffUpdate(env,ticket,{state:'complete'},'abcdef123456',7,Date.now());assert.equal((await read(env,'wonplace_callback_outbox')).length,0);});
test('failed or mismatched receipts retain the durable callback',async()=>{const env=environment();await receiveWonPlaceWebhook(await request(),env,report);await assert.rejects(flushWonPlaceCallbacks(env,async()=>Response.json({ok:true,eventId:'wrong',ticketId:id})),/receipt mismatch/);assert.equal((await read(env,'wonplace_callback_outbox')).length,1);});
test('a callback failure rolls back task progress, and a later heartbeat cannot erase its intent',async()=>{const {sourceTaskProgress}=await import('../src/ticket-task-progress.js'),env=environment();env.WONPLACE_OPERATIONS_SECRET=secret;await env.DB.prepare('CREATE TABLE members(id TEXT PRIMARY KEY,role TEXT,active INTEGER,email TEXT)').bind().run();await env.DB.prepare('INSERT INTO members VALUES(?,?,?,?)').bind('QS','edit',1,'q.stewart@tidelinestrats.com').run();await receiveWonPlaceWebhook(await request(),env,report);const deliver=async(url,opts)=>{const p=JSON.parse(opts.body);return Response.json({ok:true,eventId:p.eventId,ticketId:p.ticketId});};await flushWonPlaceCallbacks(env,deliver);const taskId='abcdef123456',runtimeId=crypto.randomUUID(),url='https://voyage.tidelinestrats.com/api/company-ticket-task-progress/wonplace';const call=async value=>{const body=JSON.stringify(value);return sourceTaskProgress(new Request(url,{method:'POST',headers:await signedHeaders(secret,'POST',url,'Fixture task',body),body}),env,r=>r.json());};assert.equal((await call({action:'link',taskId,runtimeId,ticket:id,identity:'github.com/quanbuilds/premieros',agent:'codex',requestedBy:'QS',lead:false})).status,201);const snapshot={state:'working',stage:'test',heartbeatAt:Date.now()},value={action:'progress',taskId,runtimeId,sequence:1,snapshot},batch=env.DB.batch.bind(env.DB);env.DB.batch=stmts=>batch(stmts.map((s,i)=>i===1?{run:async()=>{throw Error('Injected callback write failure');}}:s));await assert.rejects(call(value),/Injected/);assert.equal(JSON.parse((await read(env,'company_ticket_tasks'))[0].data_json).sequence,0);assert.equal((await read(env,'wonplace_callback_outbox')).length,0);env.DB.batch=batch;assert.equal((await call(value)).status,200);assert.equal((await read(env,'wonplace_callback_outbox')).length,1);assert.equal((await call({...value,sequence:2,snapshot:{...snapshot,heartbeatAt:Date.now()+1}})).status,200);assert.equal((await read(env,'wonplace_callback_outbox')).length,1);await flushWonPlaceCallbacks(env,deliver);assert.equal((await read(env,'wonplace_callback_outbox')).length,0);});
test('followup wakeups retain current triage instead of returning a working ticket to open',async()=>{const env=environment();await receiveWonPlaceWebhook(await request(),env,report);await handleCompanyTickets(new Request('https://voyage.example/api/company-tickets/'+id+'?company=wonplace',{method:'PATCH',body:JSON.stringify({expectedRevision:1,status:'in_progress',assignee:'Cody'})}),env,{id:'QS',name:'Quan',role:'edit'},['api','company-tickets',id]);await receiveWonPlaceWebhook(await request(id,crypto.randomUUID()),env,report);const queued=(await read(env,'wonplace_callback_outbox')).map(r=>JSON.parse(r.data_json)).sort((a,b)=>a.revision-b.revision);assert.equal(queued.at(-1).status,'in_progress');assert.equal(queued.at(-1).assignee,'Cody');});
test('automatic intake respects an existing managed task even when no queued job exists',async()=>{const {drainSupportIntake}=await import('../src/wonplace-support.js'),env=environment();env.WONPLACE_SUPPORT_AUTOMATION='true';await env.DB.prepare('CREATE TABLE members(id TEXT,name TEXT,email TEXT,role TEXT,active INTEGER)').bind().run();await env.DB.prepare('INSERT INTO members VALUES(?,?,?,?,?)').bind('QS','Quan','q.stewart@tidelinestrats.com','edit',1).run();await env.DB.prepare('INSERT INTO documents(collection,id,data_json,updated_at) VALUES(?,?,?,?)').bind('company_ticket_tasks','wonplace:abcdef123456',JSON.stringify({company:'wonplace',ticket:id,snapshot:{state:'working'}}),Date.now()).run();let claims=0;const transport=async(url,opts)=>{const p=JSON.parse(opts.body);if(p.operation==='poll')return Response.json({items:[{id:eventId,ticketId:id,kind:'investigate'}]});claims++;throw Error('Existing task must keep ownership');};assert.equal((await drainSupportIntake(env,crypto.randomUUID(),transport)).queued,0);assert.equal(claims,0);});

test('verified urgent source creates and promotes the exact Company ticket without resetting triage or downgrading on follow-up',async()=>{
 const env=environment();
 const source=urgency=>async()=>Response.json({issue:{id,title:'Fictional roster',description:'Wrong day',urgency}});
 await receiveWonPlaceWebhook(await request(),env,source(25));
 const patch=await handleCompanyTickets(new Request('https://voyage.example/api/company-tickets/'+id+'?company=wonplace',{method:'PATCH',body:JSON.stringify({expectedRevision:1,status:'in_progress',assignee:'Cody'})}),env,{id:'QS',name:'Quan',role:'edit'},['api','company-tickets',id]);
 assert.equal(patch.status,200);
 const promotion=crypto.randomUUID();
 await receiveWonPlaceWebhook(await request(id,promotion),env,source(90));
 let row=(await read(env,'company_tickets'))[0],ticket=JSON.parse(row.data_json);
 assert.equal(ticket.priority,'urgent');assert.equal(ticket.status,'in_progress');assert.equal(ticket.assignee,'Cody');
 assert.equal(ticket.history.filter(event=>event.action==='Staff marked the original report urgent').length,1);
 const revision=row.revision;
 await receiveWonPlaceWebhook(await request(id,promotion),env,()=>{throw Error('No replay fetch');});
 await receiveWonPlaceWebhook(await request(id,crypto.randomUUID()),env,source(25));
 row=(await read(env,'company_tickets'))[0];ticket=JSON.parse(row.data_json);
 assert.equal(row.revision,revision);assert.equal(ticket.priority,'urgent');assert.equal(ticket.status,'in_progress');
 const fresh=environment();await receiveWonPlaceWebhook(await request(),fresh,source(90));
 assert.equal(JSON.parse((await read(fresh,'company_tickets'))[0].data_json).priority,'urgent');
});

test('durable intake uses the claimed source urgency when the immediate webhook did not arrive',async()=>{
 const {drainSupportIntake}=await import('../src/wonplace-support.js');
 const env=environment();env.WONPLACE_SUPPORT_AUTOMATION='true';
 await env.DB.prepare('CREATE TABLE members(id TEXT,name TEXT,email TEXT,role TEXT,active INTEGER)').bind().run();
 await env.DB.prepare('INSERT INTO members VALUES(?,?,?,?,?)').bind('QS','Quan','q.stewart@tidelinestrats.com','edit',1).run();
 const runtime=crypto.randomUUID(),outboxId=crypto.randomUUID(),claimToken=crypto.randomUUID();
 const calls=[];
 const transport=async(url,options)=>{
  const args=JSON.parse(options.body);calls.push(args.operation);
  if(args.operation==='poll')return Response.json({items:[{id:outboxId,ticketId:id,kind:'investigate'}]});
  if(args.operation==='claim')return Response.json({ticketId:id,claimToken,urgency:90,report:{id,title:'Fictional urgent schedule',body:'Wrong day',images:[]}});
  if(args.operation==='ack'){assert.equal(args.id,outboxId);assert.equal(args.claimToken,claimToken);return Response.json({ok:true});}
  throw Error('Unexpected source request');
 };
 assert.equal((await drainSupportIntake(env,runtime,transport)).queued,1);
 assert.deepEqual(calls,['poll','claim','ack']);
 assert.equal(JSON.parse((await read(env,'company_tickets'))[0].data_json).priority,'urgent');
 assert.equal((await read(env,'company_ticket_jobs')).length,1);
 const callbacks=await read(env,'wonplace_callback_outbox');
 assert.equal(callbacks.length,1);const callback=JSON.parse(callbacks[0].data_json);
 assert.equal(callback.ticketId,id);assert.equal(callback.companyTicketId,id);assert.equal(callback.origin,'spring');
 assert.equal((await drainSupportIntake(env,runtime,transport)).queued,0);
 assert.equal((await read(env,'company_ticket_jobs')).length,1);
 assert.equal((await read(env,'wonplace_callback_outbox')).length,1);
 const seen=[];
 await assert.rejects(flushWonPlaceCallbacks(env,async()=>Response.json({ok:false})),/receipt mismatch/);
 assert.equal((await read(env,'wonplace_callback_outbox')).length,1);
 await flushWonPlaceCallbacks(env,async(url,options)=>{const body=JSON.parse(options.body);seen.push(body);return Response.json({ok:true,eventId:body.eventId,ticketId:body.ticketId});});
 assert.equal(seen.length,1);assert.equal(seen[0].ticketId,id);
 assert.equal((await read(env,'wonplace_callback_outbox')).length,0);
 assert.equal((await drainSupportIntake(env,runtime,transport)).queued,0);
 assert.equal((await read(env,'wonplace_callback_outbox')).length,0);
});
