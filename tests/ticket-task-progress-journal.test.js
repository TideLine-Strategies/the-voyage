import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {coordinatorEventBatch,syncTaskProgress} from '../scripts/ticket-task-progress.mjs';

const dbInit = `import json, sqlite3, sys
db=sqlite3.connect(sys.argv[1])
db.execute('CREATE TABLE events(id INTEGER PRIMARY KEY, task_id TEXT, at REAL, kind TEXT, detail TEXT)')
db.executemany('INSERT INTO events VALUES (?,?,?,?,?)', json.load(sys.stdin))
db.commit()
db.close()`;

test('journal queries retain ordered non-maintenance milestones and each task cursor', (t) => {
 const temp = mkdtempSync(path.join(os.tmpdir(),'ticket-journal-test-'));
 t.after(()=>rmSync(temp,{recursive:true,force:true}));
 const db = path.join(temp,'coordinator.sqlite3');
 const events = [];
 const append = (task, kind) => {
  const id = events.length + 1;
  events.push([id,task,id + .125,kind,'private detail']);
  return id;
 };
 const cutoff = append('active-a','queued');
 const neighbor = append('active-b','apfs_clone');
 append('active-b','apfs_clone_complete');
 append('active-b','integration_cleanup_complete');
 append('active-b','updated');
 append('active-b','Updated');
 for(let i=0;i<56;i++) {
  append('unrelated','complete');
  append('active-a','apfs_clone_intent');
  append('active-a','test');
 }
 append('active-b','releasing');
 execFileSync('/usr/bin/python3',['-c',dbInit,db],{input:JSON.stringify(events),timeout:5000});
 const wanted = [{taskId:'active-a',after:cutoff},{taskId:'active-b',after:neighbor},{taskId:'missing',after:0}];
 const compare = ({taskId,after}) => events.filter(([id,key,,kind])=>key===taskId&&id>after&&kind!=='updated'&&!kind.startsWith('apfs_clone_')&&!kind.startsWith('integration_cleanup_')).slice(0,50).map(([id,,at,kind])=>({id,at:Math.trunc(at*1000),kind}));
 const expected = Object.fromEntries(wanted.map(cursor=>[cursor.taskId,compare(cursor)]));
 const first = coordinatorEventBatch(wanted,db);
 assert.deepEqual(first,expected);
 assert.equal(first['active-a'].length,50);
 assert.deepEqual(first['active-b'].map(event=>event.kind),['Updated','releasing']);
 const after = first['active-a'].at(-1).id;
 assert.deepEqual(coordinatorEventBatch([{taskId:'active-a',after}],db)['active-a'],compare({taskId:'active-a',after}));
 assert.deepEqual(coordinatorEventBatch([],db),{});
});

test('a journal timeout for old cursors preserves prior receipts and still syncs newer milestones',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'ticket-journal-sync-test-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'task-progress');
 mkdirSync(dir);
 writeFileSync(path.join(root,'worker-id'),'fictional-owner-runtime');
 const older='111111111111',recent='222222222222';
 const taskFile=id=>path.join(dir,id+'.json');
 const record=id=>JSON.parse(readFileSync(taskFile(id),'utf8'));
 const tasks=[older,recent].map(id=>({id,agent:'codex',identity:'github.com/quanbuilds/premieros',state:'working',stage:'fetch'}));
 for(const {id,agent,identity} of tasks){
  writeFileSync(taskFile(id),JSON.stringify({company:'wonplace',link:{taskId:id,agent,identity},linkReceipt:{accepted:true},eventCursor:id===older?17:200_000}));
 }
 const calls=[],sent=[],milestone={id:200_001,at:1234000,kind:'working'};
 const outcome=await syncTaskProgress({root,tasks,config:{secrets:{wonplace:'fictional local signing fixture only'}},
  eventsBatchReader(cursors){
   const ids=cursors.map(cursor=>cursor.taskId);
   calls.push(ids);
   if(ids.includes(older))throw Error('Coordinator journal unavailable: ETIMEDOUT');
   return {[recent]:[milestone]};
  },
  async transport(_url,{body}){
   const message=JSON.parse(body);
   sent.push(message);
   return Response.json({accepted:true,sequence:message.sequence});
  }
 });
 assert.deepEqual(calls,[[recent],[older]]);
 assert.deepEqual(sent.map(({taskId,snapshot})=>[taskId,snapshot.milestones]),[[recent,[milestone]]]);
 assert.deepEqual(outcome.errors.map(error=>error.taskId),[older]);
 assert.equal(record(older).eventCursor,17);
 assert.match(record(older).error.message,/ETIMEDOUT/);
 assert.equal(record(recent).eventCursor,milestone.id);
 assert.equal(record(recent).receipt.accepted,true);
 assert.equal(record(recent).error,undefined);
});

test('scoped sync uses the canonical lock and leaves other tasks and the global summary intact',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'ticket-scoped-journal-test-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'task-progress');
 mkdirSync(dir);
 writeFileSync(path.join(root,'worker-id'),'fictional-owner-runtime');
 const globalStatus=path.join(root,'task-progress-status.json'),room=path.join(root,'task-room.json');
 const statusText='{"status":"reporting_failed","errors":2}\n',roomText='{"tasks":[]}\n';
 writeFileSync(globalStatus,statusText);
 writeFileSync(room,roomText);
 const actual='333333333333',other='444444444444';
 const tasks=[actual,other].map(id=>({id,agent:'codex',identity:'github.com/quanbuilds/premieros',state:'working',stage:'fetch'}));
 const file=id=>path.join(dir,id+'.json');
 for(const task of tasks)writeFileSync(file(task.id),JSON.stringify({company:'wonplace',link:{taskId:task.id,agent:task.agent,identity:task.identity},linkReceipt:{accepted:true},eventCursor:120,sequence:2,error:{message:'Coordinator journal unavailable: ETIMEDOUT'}}));
 const untouched=readFileSync(file(other),'utf8');
 const sent=[];
 const request={root,tasks,taskIds:[actual],config:{secrets:{wonplace:'fictional local signing fixture only'}},
  eventsBatchReader(cursors){assert.deepEqual(cursors,[{taskId:actual,after:120}]);return {[actual]:[{id:121,at:2500000,kind:'working'}]};},
  async transport(_url,{body}){
   const message=JSON.parse(body);
   sent.push(message);
   return Response.json({accepted:true,sequence:message.sequence});
  }
 };
 const lock=path.join(dir,'sync.lock');
 writeFileSync(lock,String(process.pid));
 assert.deepEqual(await syncTaskProgress(request),{busy:true});
 assert.equal(sent.length,0);
 unlinkSync(lock);
 await assert.rejects(syncTaskProgress({...request,taskIds:[actual,'555555555555']}),/existing ticket link/);
 assert.equal(sent.length,0);
 const outcome=await syncTaskProgress(request);
 assert.deepEqual(outcome.taskIds,[actual]);
 assert.deepEqual(sent.map(message=>[message.taskId,message.sequence]),[[actual,3]]);
 const updated=JSON.parse(readFileSync(file(actual),'utf8'));
 assert.equal(updated.eventCursor,121);
 assert.equal(updated.receipt.accepted,true);
 assert.equal(updated.error,undefined);
 assert.equal(readFileSync(file(other),'utf8'),untouched);
 assert.equal(readFileSync(globalStatus,'utf8'),statusText);
 assert.equal(readFileSync(room,'utf8'),roomText);
});
