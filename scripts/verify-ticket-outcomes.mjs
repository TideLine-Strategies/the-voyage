// Entirely fictional local acceptance. Never signs or edits a real user's review.
import assert from 'node:assert/strict';import fs from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.TICKET_PREVIEW_ORIGIN||'http://127.0.0.1:17928';assert(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin));
const out=process.env.TICKET_SCREENSHOT_DIR||'/tmp/voyage-ticket-outcomes';await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,channel:'chrome'}),page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{const allowed=href=>/^https?:/.test(new URL(href,location.href).protocol);for(const event of ['click','auxclick'])document.addEventListener(event,e=>{const a=e.target.closest?.('a[href]');if(a&&!allowed(a.href)){e.preventDefault();e.stopImmediatePropagation();}},true);window.open=()=>null;});
try{
 await page.request.get(origin+'/test-outcomes');
 for(const [width,height]of [[1600,1000],[1024,768],[390,844]])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height});await page.goto(origin+'/?view=tickets&product=wonplace');await page.evaluate(theme=>{localStorage.setItem('voyage-theme',theme);document.documentElement.dataset.theme=theme;},theme);
  await page.getByRole('button',{name:/Fire tablet sign-in/}).click();await page.getByRole('heading',{name:'Delivery and acceptance',exact:true}).waitFor();
  const detail=page.getByRole('region',{name:'Delivery and acceptance'});assert.match(await detail.textContent(),/ready for review/);assert.match(await detail.textContent(),/not signed/);assert.doesNotMatch(await page.locator('section.ticket-task-progress').textContent(),/Reporting stale/);
  const filter=page.getByLabel('Filter delivery evidence');await filter.selectOption('awaiting_acceptance');assert.equal(await page.locator('.ticket-row').count(),1);assert.match(await page.locator('.ticket-row').textContent(),/Full family/);
  assert.match(await page.locator('.ticket-detail-heading').textContent(),/Fire tablet/,'Filtering preserves selected detail');
  await filter.selectOption('accepted');assert.equal(await page.locator('.ticket-row').count(),1);assert.match(await page.locator('.ticket-row').textContent(),/Email audience/);
  await filter.selectOption('attention');assert.equal(await page.locator('.ticket-row').count(),3);await filter.selectOption('');
  assert((await page.evaluate(()=>document.documentElement.scrollWidth))<=width,'No page overflow');
  await page.screenshot({path:out+'/outcomes-'+width+'-'+theme+'.png'});if(width<700){await detail.scrollIntoViewIfNeeded();await page.screenshot({path:out+'/detail-'+width+'-'+theme+'.png'});}
 }
 await page.setViewportSize({width:1600,height:1000});await page.reload();await page.getByRole('button',{name:/Fire tablet sign-in/}).click();await page.getByRole('heading',{name:'Delivery and acceptance',exact:true}).waitFor();assert.match(await page.getByRole('region',{name:'Delivery and acceptance'}).textContent(),/ready for review/);
 await page.getByRole('button',{name:'Table',exact:true}).click();await page.getByRole('button',{name:'Workspace',exact:true}).click();assert.match(await page.locator('.ticket-detail-heading').textContent(),/Fire tablet/);assert.deepEqual(errors,[]);
 const receipt={accepted:true,viewports:3,themes:2,filtersVerified:true,selectionPreserved:true,reloadVerified:true,terminalHeartbeatNotStale:true,noRealHumanReviewSigned:true,modelCalls:0};await fs.writeFile(out+'/receipt.json',JSON.stringify(receipt));console.log(JSON.stringify(receipt));
}catch(error){console.error((await page.locator('body').innerText()).slice(0,2500));await page.screenshot({path:out+'/failure.png'});throw error;}finally{await browser.close();}
