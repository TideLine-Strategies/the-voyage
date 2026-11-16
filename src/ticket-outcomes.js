// Read-only delivery evidence. Never writes status or signs a human's review.
const day=86400000;
export function ticketOutcome(ticket,tasks=[],now=Date.now()){
 const required=tasks.filter(t=>t.snapshot?.state!=='cancelled');
 const reviewed=(ticket.humanReviews||[]).some(r=>r.reviewVersion===(ticket.reviewVersion||0));
 const unresolved=required.filter(t=>t.snapshot?.state!=='complete');
 const reports=ticket.workReports||[];
 const evidence=required.map(t=>{const s=t.snapshot||{},proof=t.completionProof,completedAt=proof&&proof.commit===s.commit&&Number.isSafeInteger(proof.at)&&proof.at>0&&proof.at<=now&&['coordinator-milestone','signed-complete-snapshot'].includes(proof.source)?proof.at:(t.milestones||[]).filter(m=>m.kind==='complete').at(-1)?.at;
  const publication=s.liveAcceptance&&s.liveAcceptance.commit&&s.liveAcceptance.deploymentId?s.liveAcceptance:null;
  const needsPublication=s.delivery==='deploy'||['bug','feature'].includes(ticket.type);
  const delivered=s.state==='complete'&&completedAt&&s.commit&&(!needsPublication||publication);
  const after=Math.max(completedAt||0,needsPublication?publication?.at||0:0);
  const finalReport=delivered&&reports.some(r=>r.at>=after&&r.content?.via==='coordinator-task'&&r.content.taskId===t.taskId&&r.content.commit===s.commit&&r.content.checks?.trim());
  return {taskId:t.taskId,state:s.state||'linked',commit:s.commit||null,publication,finalReport:Boolean(finalReport)};
 });
 const deliveryVerified=required.length>0&&!unresolved.length&&evidence.every(t=>t.finalReport);
 const stale=unresolved.some(t=>now-(t.receivedAt||0)>90000);
 const blocked=ticket.status==='blocked'||unresolved.some(t=>t.snapshot?.blocker||['repair_required','owner_lost','recovery_review','legacy_hold'].includes(t.snapshot?.state));
 let stage,nextAction;
 if(ticket.status==='resolved'&&reviewed){stage='accepted';nextAction='Accepted. Monitor for a recurrence.';}
 else if(ticket.status==='resolved'){stage='awaiting_acceptance';nextAction='Have the intended reviewer verify the workflow and sign their own review.';}
 else if(blocked){stage='blocked';nextAction='Read the reported blocker, assign the next action and resume the existing task.';}
 else if(stale){stage='reporting_gap';nextAction='Reconcile the existing task and restore its progress receipt before starting duplicate work.';}
 else if(deliveryVerified){stage='ready_for_review';nextAction='Run the ticket acceptance steps on the exact delivered version and record the result.';}
 else if(required.length&&!unresolved.length){stage='evidence_needed';nextAction='Record the exact delivery receipt and final task report. Completed work alone does not verify the fix.';}
 else if(required.length){stage='in_delivery';nextAction='Continue the linked task and record its next meaningful checkpoint.';}
 else{stage=ticket.status==='backlog'?'backlog':'needs_triage';nextAction='Confirm expected versus actual behavior, acceptance steps and an accountable owner, then link one task.';}
 const awaitingAt=ticket.status==='resolved'?(ticket.history||[]).filter(h=>/Updated .*status/.test(h.action||'')).at(-1)?.at:Math.max(0,...reports.map(r=>r.at||0));
 return {stage,nextAction,owner:ticket.assignee||null,deliveryVerified,humanAccepted:reviewed&&ticket.status==='resolved',ageDays:Math.max(0,Math.floor((now-(ticket.createdAt||now))/day)),waitingDays:['awaiting_acceptance','ready_for_review'].includes(stage)&&awaitingAt?Math.max(0,Math.floor((now-awaitingAt)/day)):null,stale,blocked,evidence};
}
export async function withTicketOutcomes(db,company,tickets){
 if(!tickets.length)return tickets;
 const ids=tickets.map(t=>t.id),results=[];
 // Keep every page below D1's bind-variable limit, including fixed parameters.
 for(let offset=0;offset<ids.length;offset+=80){const chunk=ids.slice(offset,offset+80),placeholders=chunk.map(()=>'?').join(',');
  const page=await db.prepare("SELECT data_json FROM documents WHERE collection=? AND id LIKE ? AND json_extract(data_json,'$.ticket') IN ("+placeholders+")").bind('company_ticket_tasks',company+':%',...chunk).all();results.push(...page.results);
 }
 const tasks=results.map(r=>JSON.parse(r.data_json));
 return tickets.map(t=>({...t,outcome:ticketOutcome(t,tasks.filter(task=>task.ticket===t.id))}));
}
