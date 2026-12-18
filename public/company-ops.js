(function(){
  const $=id=>document.getElementById(id), node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  let company='tideline',opened=false,socket=null,retry=null,renew=null,failures=0,generation=0,lastSnapshot=null;
  const status=text=>{$('companyStatus').textContent=text;};
  async function request(path,options={}){const r=await fetch('/api/companies/'+company+path,{credentials:'same-origin',cache:'no-store',...options,headers:{'content-type':'application/json'}});const data=await r.json();if(!r.ok)throw Error(data.error||'Company data unavailable');return data;}
  function section(title){const box=node('section');box.className='dlsec';box.append(node('h2',title));return box;}
  function rows(host,items,render,empty){host.replaceChildren();if(!items.length)host.append(node('p',empty));for(const item of items)host.append(render(item));}
  function paintWorkflowOutcomes(data){
    const eventHost=$('companyEvents');
    if(!eventHost)return;
    let host=$('companyWorkflowOutcomes');
    if(!host){host=node('section');host.id='companyWorkflowOutcomes';host.className='dlsec';eventHost.before(host);}
    host.hidden=company!=='wonplace';
    host.replaceChildren();
    if(host.hidden)return;
    host.append(node('h2','Workflow friction'));
    const summary=data?.workflowOutcomes;
    if(!summary){host.append(node('p','Outcome analytics unavailable for this snapshot.'));return;}
    host.append(node('p',summary.coverage));
    if(!summary.observations)host.append(node('p','No measured request outcomes in the retained sample.'));
    host.append(node('p',summary.observations+' request observations'));
    const stages=summary.attendanceStages;
    if(stages&&Object.values(stages).some(Boolean)){
      host.append(node('h3','Attendance readback'),
        node('p',stages.started+' starts · '+stages.verified+' verified · '+stages.failed+' failures · '+stages.unconfirmed+' unconfirmed'));
    }
    for(const item of summary.rows){
      const row=node('div');
      row.append(node('strong',item.workflow.replaceAll('-',' ')+' · '+item.mode),
        node('p',item.total+' requests · '+item.errors+' failures · '+item.slow+' at least 3 seconds'));
      host.append(row);
    }
  }
  function paintLive(data){lastSnapshot=data;paintWorkflowOutcomes(data);window.VoyageCockpit?.update(data||{});const now=Date.now();rows($('companyUsers'),(data?.activeUsers||[]).filter(e=>now-e.at<90000),e=>node('p',`${e.userName||e.userId} · ${e.page||'Workspace'} · last seen ${new Date(e.at).toLocaleTimeString()}`),'No recently active staff reported.');rows($('companyEvents'),data?.events||[],e=>{const p=node('p',`${new Date(e.at).toLocaleTimeString()} · ${e.userName||e.source} · ${e.code||e.action||e.kind} · ${e.page||''}`);if(e.ticketId){const a=node('a',' Open original report');a.href='https://premieros-preview.signallabs.workers.dev/?page=developer';a.target='_blank';a.rel='noopener';a.title='Original report '+e.ticketId;p.append(a,node('small',' · '+e.ticketId));}return p;},'No events received yet.');$('companyCoverage').textContent=data?.coverage||'Live collection is not configured yet.';}
  function stop(){generation++;clearTimeout(retry);clearTimeout(renew);retry=renew=null;if(socket){socket.onclose=null;socket.close();socket=null;}}
  function connect(){if(!opened||document.hidden)return;const mine=generation,url=new URL('/api/companies/'+company+'/live',location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';status('Connecting live stream…');socket=new WebSocket(url);socket.onopen=()=>{failures=0;status('Live activity connected');renew=setTimeout(()=>{stop();connect();},55000);};socket.onmessage=event=>{if(mine!==generation)return;try{paintLive(JSON.parse(event.data));}catch{status('An update could not be read.');}};socket.onclose=()=>{if(mine!==generation||!opened||document.hidden)return;clearTimeout(renew);if(++failures>5){status('Live connection paused. Select Refresh to retry.');return;}status('Disconnected · retrying with backoff');retry=setTimeout(connect,Math.min(60000,2000*2**failures));};socket.onerror=()=>status('Live connection unavailable. Recent data may be stale.');}
  function paint(data){
    window.VoyageCockpit?.summary(data);paintLive(data.live);$('companyFinanceCoverage').textContent=data.financialCoverage;
    const totals=new Map();for(const row of data.brandFinancials){if(!totals.has(row.currency))totals.set(row.currency,{received:0,paid:0,due:0,expected:0});totals.get(row.currency)[row.status]+=row.amountCents;}
    $('companyTotals').replaceChildren();for(const [currency,t]of totals){const money=n=>new Intl.NumberFormat(undefined,{style:'currency',currency}).format(n/100);$('companyTotals').append(node('p',`${currency} · Revenue received ${money(t.received)} · Expenses paid ${money(t.paid)} · Bills due ${money(t.due)} · Expected revenue ${money(t.expected)}`));}
    rows($('companyFinance'),data.brandFinancials,row=>{const article=node('article'),p=node('p',`${row.product} · ${row.label} · ${row.kind} · ${row.status} · ${(row.amountCents/100).toFixed(2)} ${row.currency} · ${row.date} · ${row.recurrence}`),b=node('button','Edit');b.className='btn';b.onclick=()=>{const form=$('companyFinanceForm');for(const key of ['product','label','kind','status','currency','date','recurrence','reference'])form.elements[key].value=row[key]||'';form.elements.recordId.value=row.id;form.elements.expectedRevision.value=row.revision;form.elements.product.disabled=true;form.elements.amount.value=(row.amountCents/100).toFixed(2);form.elements.label.focus({preventScroll:true});};article.append(p,b);return article;},'No business financial records have been recorded.');
    $('companyProviders').replaceChildren();for(const provider of data.providers||[]){const box=section(provider.provider==='github'?'GitHub':provider.provider==='cloudflare'?'Cloudflare':provider.provider);const resource=node('p');if(provider.url){const link=node('a',provider.resource);link.href=provider.url;link.target='_blank';link.rel='noopener';resource.append(link);}else resource.append(node('span',provider.resource));resource.append(node('span',` · ${provider.status==='ok'?'Read successfully':'Unavailable'} · checked ${new Date(provider.checkedAt).toLocaleString()}`));box.append(resource);for(const [key,value]of Object.entries(provider.metrics||{}))box.append(node('p',`${metricLabel(key)}: ${Number(value).toLocaleString()}`));box.append(node('small',provider.coverage));$('companyProviders').append(box);}
    if(!(data.providers||[]).length)$('companyProviders').append(node('p','No synchronized provider snapshots yet.'));
    rows($('companySources'),data.connections,row=>{const p=node('p'),a=node('a',row.label);a.href=row.url;a.target='_blank';a.rel='noopener';p.append(a,node('span',` · ${row.provider} · Link saved; API sync not connected`));return p;},'No provider links have been saved for this company.');
  }
  async function refresh(){stop();const mine=generation;const identity=company;status('Loading company…');try{const data=await request('');if(!opened||company!==identity||mine!==generation)return;paint(data);void window.VoyageCockpit?.refresh(company);failures=0;connect();}catch(error){if(company===identity)status(error.message);}}
  function metricLabel(value){return ({openPullRequestsInPage:'Open pull requests',recentRuns:'Recent checks',failedRecentRuns:'Failed checks',inProgressRecentRuns:'Checks running',input_tokens:'Input tokens',output_tokens:'Output tokens',pageviews:'Page views',people:'People',sessions:'Sessions',requests:'Requests',errors:'Errors',subrequests:'Upstream requests'})[value]||value.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ');}
  function stats(host,title,data){const box=section(title);for(const [key,value]of Object.entries(data||{}))if(typeof value==='number'||typeof value==='bigint'||(typeof value==='string'&&/^\d+$/.test(value)))box.append(node('p',`${metricLabel(key)}: ${Number(value).toLocaleString()}`));host.append(box);}
  async function source(){const identity=company;$('companySourceData').textContent='Reading analytics…';try{const data=await request('/source');if(company!==identity||!opened)return;const box=$('companySourceData');box.replaceChildren();box.append(node('p',data.coverage||'Current source records'));if(data.traffic)stats(box,'Website traffic',data.traffic);if(data.audits)stats(box,'Loki audits',data.audits);if(data.operators)stats(box,'Loki sessions',data.operators);if(data.moves)stats(box,'Loki actions',data.moves);if(data.usage)stats(box,'Voyage usage',data.usage);
    if(data.diagnostics){const incidents=section('Reported incidents');for(const event of data.diagnostics.incidents||[])incidents.append(node('p',`${event.status||'Open'} · report ${event.ticket_id} · ${event.occurrences} occurrences · last seen ${new Date(event.last_seen).toLocaleString()}`));if(!(data.diagnostics.incidents||[]).length)incidents.append(node('p','No incidents are visible with this source account.'));for(const event of data.diagnostics.events||[])incidents.append(node('p',`${event.severity} · ${event.code} · ${event.message||event.path||''}`));box.append(incidents);}
    if(data.aiUsage){const ai=section('AI usage · last 30 days');for(const row of data.aiUsage)ai.append(node('p',`${row.provider} · ${row.model} · ${row.status} · ${row.requests} requests · ${row.input_tokens} input / ${row.output_tokens} output tokens`));if(!data.aiUsage.length)ai.append(node('p','No execution receipts in this period.'));box.append(ai);}
    if(data.pages?.length){const pages=section('Pages & actions');for(const row of data.pages)pages.append(node('p',`${row.page}: ${row.events} events`));box.append(pages);}
    if(data.members?.length){const people=section('Voyage members');for(const row of data.members)people.append(node('p',`${row.name}: ${row.events} events · last seen ${new Date(row.lastSeen).toLocaleString()}`));box.append(people);}
  }catch(error){if(company===identity)$('companySourceData').textContent=error.message;}}
  $('companySelect').onchange=()=>{company=$('companySelect').value;$('companySourceData').replaceChildren();$('companyFinanceForm').reset();$('companyFinanceForm').elements.product.disabled=false;void refresh();};
  $('companyRefresh').onclick=()=>void refresh();$('companyReadSource').onclick=()=>void source();
  for(const id of ['companySourceForm','companyFinanceForm'])$(id).onreset=()=>queueMicrotask(()=>{for(const input of $(id).querySelectorAll('input[type=hidden]'))input.value='';if($(id).elements.product)$(id).elements.product.disabled=false;});
  for(const [id,path]of [['companySourceForm','connections'],['companyFinanceForm','financials']])$(id).onsubmit=async event=>{event.preventDefault();const form=event.target,button=form.querySelector('button[type=submit]'),identity=company;const data=Object.fromEntries(new FormData(form));if(path==='financials')data.product=form.elements.product.value;data.id=data.recordId||crypto.randomUUID();delete data.recordId;form.elements.recordId.value=data.id;if(path==='financials'){const [whole,fraction='']=data.amount.split('.');data.amountCents=Number(whole)*100+Number(fraction.padEnd(2,'0'));delete data.amount;}button.disabled=true;try{await request('/'+path,{method:'PUT',body:JSON.stringify(data)});if(company!==identity)return;form.reset();if(form.elements.product)form.elements.product.disabled=false;await refresh();}catch(error){if(company===identity)status(error.message);}finally{button.disabled=false;}};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else if(opened)connect();});
  setInterval(()=>{if(opened&&lastSnapshot)paintLive(lastSnapshot);},30000);
  window.VoyageCompany={open(){opened=true;void refresh();},close(){opened=false;stop();window.VoyageCockpit?.close();}};
})();
