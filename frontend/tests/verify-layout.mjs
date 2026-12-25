// From frontend/: node tests/verify-layout.mjs
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
const api=spawn('python',['-m','uvicorn','app.main:app','--port','18092'],{cwd:'../backend',windowsHide:true,stdio:'ignore'})
const server=await createServer({server:{port:15292,proxy:{'/api':'http://127.0.0.1:18092'}}})
let browser
try {
 for(let n=0;n<65;n++){if(await fetch('http://127.0.0.1:18092/').then(r=>r.ok).catch(()=>false))break;await new Promise(r=>setTimeout(r,300))}
 await server.listen()
 browser=await chromium.launch({channel:'chrome'})
 const page=await browser.newPage()
 await page.goto(server.resolvedUrls.local[0])
 const ask=page.locator('.global-nav .database-assistant-trigger')
 const skip=page.getByText('跳过',{exact:true})
 if(await skip.isVisible())await skip.click()
 for(const width of [1440,1024,768,569,390,320]){
   await page.setViewportSize({width,height:840})
   const box=await ask.boundingBox()
   const lang=await page.locator('.global-nav-lang').boundingBox()
   console.log(width,box,lang.x+lang.width)
   assert.ok(box && box.y>=0 && box.y+box.height<=70 && lang.x+lang.width<=width+1)
   await ask.click({trial:true})
 }
 await ask.click()
 await page.locator('.database-assistant-panel').waitFor()
 await page.locator('.database-assistant-header').getByRole('button',{name:'关闭助手'}).click()
 const guide=page.getByRole('button',{name:'图例与操作'})
 await guide.click()
 assert.equal(await page.locator('.atlas-guide').getByText('反应方向',{exact:true}).count(),1)
 assert.equal(await page.locator('.flow-legend').count(),0)
 console.log('responsive launcher and guide passed')
 await browser.close();browser=null
 const child=spawn('node',['--test','--test-name-pattern','map controls clear the sidebar|assistant dock preserves','tests/search-review.mjs'],{env:{...process.env,REVIEW_URL:server.resolvedUrls.local[0],REVIEW_BROWSER:'chrome'},stdio:'inherit'})
 process.exitCode=await new Promise(r=>child.once('exit',r))
} finally {await browser?.close();await server.close();api.kill()}
