import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {prepareWorkflowDaily,recordWorkflowDaily,pruneWorkflowDaily,workflowDailySnapshot} from '../src/workflow-daily.js';

function fixture(){
 const db=new DatabaseSync(':memory:');
 const sql={exec(statement,...params){
  const prepared=db.prepare(statement);
  if (/RETURNING|^SELECT/i.test(statement)) return {toArray:()=>prepared.all(...params).map(row=>({...row}))};
  prepared.run(...params);return {toArray:()=>[]};
 }};
 prepareWorkflowDaily(sql);
 return {db,sql};
}
const day=Date.UTC(2026,11,18);
const event=(n,code,at=day)=>({id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),kind:'activity',source:'wonplace',code,at,userName:'Private fixture'});

test('daily aggregate persists independently of the raw feed, with idempotent retries and no identity',()=>{
 const {db,sql}=fixture();
 try {
  const first=event(1,'outcome.attendance.write.ok.lt250');
  assert.equal(recordWorkflowDaily(sql,first),true);
  assert.equal(recordWorkflowDaily(sql,first),false);
  assert.equal(recordWorkflowDaily(sql,event(2,'outcome.attendance.write.error.gte3000')),true);
  assert.equal(recordWorkflowDaily(sql,event(3,'outcome.schedule.read.ok.lt1000',day+86400000)),true);
  assert.equal(recordWorkflowDaily(sql,{...event(4,'outcome.schedule.read.ok.lt250'),source:'tideline'}),false);
  assert.equal(recordWorkflowDaily(sql,event(5,'outcome.private-name.read.ok.lt250')),false);
  const short=workflowDailySnapshot(sql,false,day+86400000);
  assert.deepEqual(short.rows,[{day,total:2,errors:1,slow:1},{day:day+86400000,total:1,errors:0,slow:0}]);
  const history=workflowDailySnapshot(sql,true,day+86400000);
  assert.equal(history.rows.length,3);
  assert(!JSON.stringify(history).includes('Private fixture'));
  assert(!JSON.stringify(history).includes(first.id));
  db.exec('DELETE FROM workflow_daily_receipts');
  assert.equal(workflowDailySnapshot(sql,false,day+86400000).rows[0].total,2);
 } finally {db.close();}
});
test('retention prunes old receipts and daily counts independently',()=>{
 const {db,sql}=fixture();
 try{
  recordWorkflowDaily(sql,event(1,'outcome.attendance.read.ok.lt250',day-90*86400000));
  recordWorkflowDaily(sql,event(2,'outcome.attendance.read.ok.lt250',day-8*86400000));
  recordWorkflowDaily(sql,event(3,'outcome.attendance.read.ok.lt250'));
  pruneWorkflowDaily(sql,day);
  assert.equal(workflowDailySnapshot(sql,true,day).rows.length,2);
  assert.equal(db.prepare('SELECT count(*) n FROM workflow_daily_receipts').get().n,1);
 }finally{db.close();}
});
