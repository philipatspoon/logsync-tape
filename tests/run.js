// Tester för Logsync Tape. Kör:  node tests/run.js   (kräver Playwright med Chromium)
// Öppnar index.html som lokal fil, precis som appen används, och kontrollerar hela flödet.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http'), { spawn, spawnSync } = require('child_process');
const APP = 'file://' + path.resolve(__dirname, '..', 'index.html');
const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'manus-exempel-rus-format.md'), 'utf8');
let pass = 0; const fails = [];
const ok = (cond, name, extra) => { if (cond) pass++; else { fails.push(name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); console.log('  ✗', name, extra !== undefined ? JSON.stringify(extra) : ''); } };
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, { fick: a, väntade: b });

// Lokal kopia av relätjänsten ntfy.sh: samma adresser och samma meddelandeformat, plus en strömbrytare för dagsgränsen (429)
function fakeRelay() {
  const topics = {}, subs = {}, state = { posts: 0, deny: false }; let seq = 0;
  const H = { 'access-control-allow-origin': '*' };
  const srv = http.createServer((req, res) => {
    const [, topic, tail] = req.url.split('?')[0].split('/');
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...H, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': '*' }); return res.end(); }
    if (req.method === 'POST') {
      let body = ''; req.on('data', d => body += d); req.on('end', () => {
        state.posts++;
        if (state.deny) { res.writeHead(429, { ...H, 'content-type': 'application/json' }); return res.end('{"code":42908,"http":429,"error":"limit reached: daily message quota reached"}'); }
        const m = { id: 'm' + (++seq), time: Math.floor(Date.now() / 1000), event: 'message', topic, message: body };
        (topics[topic] = topics[topic] || []).push({ m, at: Date.now() });
        (subs[topic] || []).forEach(r => r.write(`data: ${JSON.stringify(m)}\n\n`));
        res.writeHead(200, { ...H, 'content-type': 'application/json' }); res.end(JSON.stringify(m));
      }); return;
    }
    if (tail === 'sse') {
      res.writeHead(200, { ...H, 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(`event: open\ndata: ${JSON.stringify({ id: 'o' + seq, event: 'open', topic })}\n\n`);
      (topics[topic] || []).filter(x => Date.now() - x.at < 20000).forEach(x => res.write(`data: ${JSON.stringify(x.m)}\n\n`));
      (subs[topic] = subs[topic] || []).push(res); req.on('close', () => { subs[topic] = subs[topic].filter(r => r !== res); }); return;
    }
    res.writeHead(404, H); res.end();
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, state, close: () => { Object.values(subs).flat().forEach(r => r.destroy()); srv.close(); } })));
}

// Den riktiga hjälptjänsten (Python) på en ledig port. Ger null om python3 saknas.
async function startHelper() {
  if (spawnSync('python3', ['--version']).status !== 0) return null;
  const port = await new Promise(ok => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const dir = path.resolve(__dirname, '..', 'helper', 'Logsync Tape.app', 'Contents', 'Resources');
  const proc = spawn('python3', ['logsync_helper.py'], { cwd: dir, env: { ...process.env, LOGSYNC_TAPE_PORT: String(port), LOGSYNC_TAPE_ALLOW_LOCAL: '1', PYTHONDONTWRITEBYTECODE: '1' }, stdio: 'ignore' });
  process.on('exit',()=>proc.kill());
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 150)); try { const r = await fetch(url + '/status', { headers: { 'X-Logsync-Tape': '1' } }); if (r.ok) return { url, dir, close: () => proc.kill() }; } catch (e) { } }
  proc.kill(); return null;
}
// Låtsad hjälptjänst för transkriberingens gränssnitt (den riktiga kräver macOS och Whisper)
function fakeTranscriber() {
  const st = { job: { state: 'idle' }, polls: 0 };
  const srv = http.createServer((req, res) => {
    const o = req.headers.origin, H = { 'access-control-allow-origin': o || '*', 'access-control-allow-headers': 'Content-Type, X-Logsync-Tape, X-Logsync-Tape-Page', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'content-type': 'application/json' };
    if (req.method === 'OPTIONS') { res.writeHead(204, H); return res.end(); }
    if (req.headers['x-logsync-tape'] !== '1') { res.writeHead(403, H); return res.end('{"error":"forbidden"}'); }
    const send = o => { res.writeHead(200, H); res.end(JSON.stringify(o)); };
    if (req.url === '/status') return send({ ok: true, version: '2', state: st.job.state });
    if (req.url === '/pick') return send({ files: [{ path: '/Volumes/KORT/A001C001.MXF', name: 'A001C001.MXF', start_tc: '10:00:00:00', fps: 25, duration: 1500, channels: 2 }] });
    if (req.url === '/transcribe') { st.job = { id: 'jobb1', state: 'running', pct: 10, msg: 'Transkriberar', elapsed: 1 }; st.polls = 0; st.hold = st.holdNext; st.holdNext = false; return send({ id: 'jobb1' }); }
    if (req.url === '/cancel') { if (st.job.state === 'running') st.job = { id: 'jobb1', state: 'cancelled', msg: 'Avbruten' }; return send({ ok: true }); }
    if (req.url === '/job') {
      if (st.job.state === 'running' && !st.hold && ++st.polls >= 2) st.job = { id: 'jobb1', state: 'done', pct: 100, result: { fps: 25, language: 'en', speakers: ['Värd', 'Anna'], files_written: [],
        sources: [{ path: '/Volumes/KORT/A001C001.MXF', start_tc: '10:00:00:00' }], turns: [{ tc: '10:00:03:00', out_tc: '10:00:06:00', speaker: 'Värd', text: 'Welcome.' }, { tc: '10:00:07:00', out_tc: '10:00:12:00', speaker: 'Anna', text: 'Thank you for having me.' }] } };
      return send(st.job);
    }
    res.writeHead(404, H); res.end('{}');
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, st, close: () => srv.close() })));
}

(async () => {
  const relay = await fakeRelay(), helper = await startHelper(), trans = await fakeTranscriber();
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['camera', 'clipboard-read', 'clipboard-write'] });
  await ctx.route(/ntfy\.sh|jsdelivr/, r => r.abort());           // testerna ska inte gå ut på nätet
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push('operatör: ' + e.message));
  page.on('dialog', d => d.accept());
  // Nollställ testprofilen och hindra beforeunload från att återställa föregående manus.
  const fresh = async (settings = {}, helperUrl = 'http://127.0.0.1:9') => {     // port 9: ingen hjälptjänst igång
    await page.goto('about:blank'); await page.goto(APP);
    await page.evaluate(([s, r, h]) => { data=null; localStorage.clear(); localStorage.setItem('lst.settings.v1', JSON.stringify(s)); localStorage.setItem('lst.relay', r); localStorage.setItem('lst.helper', h); }, [{ syncOnRec: false, ...settings }, relay.url, helperUrl]);
    await page.goto('about:blank'); await page.goto(APP); await page.waitForTimeout(250);
    if(await page.evaluate(()=>allCards().length)!==0) throw new Error('Ny profil måste börja utan manuskort');
    await page.click('[data-a=import]');await page.fill('#impText',FIXTURE);await page.click('[data-a=imp-replace]');
  };
  const S = (fn, arg) => page.evaluate(fn, arg);
  const section = n => console.log('• ' + n);

  section('FIXTURE: parsning, typer och inspelningsordning');
  await fresh();
  if(process.argv.includes('--screenshots'))await page.screenshot({path:'/tmp/logsync-tape-live.png'});
  const parsed=await S(txt=>parseScript(textToLines(txt)),FIXTURE);
  eq(parsed.sections.map(s=>s.segment),[1,2,3,4,5,6,7,8,null],'alla åtta manussegment och extrapåorna hittas');
  eq(parsed.sections.map(s=>s.block),Array(9).fill(1),'block 1 innan någon blockplan är satt');
  eq(parsed.sections.map(s=>s.place),Array(9).fill(''),'tom plats vid import');
  eq(await S(txt=>parseScript(textToLines(txt)).sections.map(s=>s.cards.reduce((a,c)=>a+insertLines(c).length,0)),FIXTURE),[1,1,1,4,0,1,1,0,0],'alla inslag hittas i rätt segment');
  ok(parsed.sections.every(s=>s.cards.every(c=>c.kind!=='insert')),'inslag delar inte upp korten');
  const cards=parsed.sections.flatMap(s=>s.cards),units=cards.filter(c=>c.kind==='script');
  eq(parsed.sections.map(s=>s.cards.filter(c=>c.kind==='script'&&!c.alternativeOf).length),[1,1,3,1,1,1,1,1,3],'ett kort per programpunkt; inslag mitt i ett samtal ligger kvar i samma kort');
  const types=[...new Set(units.map(c=>c.type))];
  ok(['Intro','Påa','Eftersamtal','Del','Alternativ','Avrundning','Extrapåa'].every(t=>types.includes(t))&&!types.includes('Ava'),'alla korttyper används och inga avor',types);
  eq(units[0].text,'VEGA: Kugghjulet har somnat.\nNILO: Jag vrider upp fjädern.\n▶️ En animerad väderklocka','repliker och inslag i samma del hamnar på samma kort');
  const pas=await S(txt=>parseScript(textToLines(txt)).sections.map(s=>s.cards.filter(c=>!c.alternativeOf).flatMap(paLines).length),FIXTURE);
  eq(pas,[1,1,1,4,0,1,1,0,0],'repliken närmast före varje inslag är dess påa');
  eq(await S(()=>[paLines({text:'VEGA: Hej.\nVi vill inte ha någon påa här.\n▶️ Film'}).length,paLines({text:'VEGA: Titta.\n🖼️ Visa bild\n▶️ Film'})[0],paLines({text:'Påa: Nu kommer filmen.\nVEGA: Mer.'}).length]),[0,'VEGA: Titta.',1],'anteckning om att inte påa ger ingen påa; bild hoppas över; uttrycklig Påa: räknas');
  eq(await S(()=>parseScript(textToLines('4. Hörnan\n\nVEGA: Här är handledningen.\n\n▶️ Visa upp handledningen i bild.\n\nVEGA: Mer.')).sections[0].cards[0].text),'VEGA: Här är handledningen.\n🖼️ Visa upp handledningen i bild.\nVEGA: Mer.','"Visa …" är en bild under samtalet, inte ett inslag');
  ok(await S(()=>['VEGA:','Exempel på svarsområden: friktion och lutning.','NILO: *Svarar, TBA.*','VEGA: Vilken färg har [fråga]?'].every(isLooseLine)),'oskriptade svar och platshållare markeras som fria partier');
  ok(!await S(()=>isLooseLine('VEGA: Följ den blå tråden.')),'vanlig replik är inte fri');
  const s3=parsed.sections[2].cards.filter(c=>c.kind==='script');
  eq(s3.map(c=>[c.subsegment,c.type]),[['','Eftersamtal'],['5C','Påa'],['3B','Del']],'(5c) före inslag blir påa och 3B blir en egen del');
  ok(cards.some(c=>c.subsegment==='4A'),'4 a. bevaras');
  const own=await S(()=>parseScript(textToLines('2. Påa\n\nVEGA:\nFölj den blå tråden.\n\nNILO\nJag hör den.\n\nVEGA:\n\nNILO:\n\n8. Slut\n\nVEGA (springer in)\nNu!')).sections.map(s=>s.cards[0].text));
  eq(own,['VEGA: Följ den blå tråden.\nNILO: Jag hör den.\nVEGA:\nNILO:','VEGA (springer in): Nu!'],'talarnamn på egen rad, med eller utan kolon, slås ihop med repliken');
  eq(cards.filter(c=>c.type==='Extrapåa').length,3,'tre extrapåor');
  const alt=cards.find(c=>c.alternativeOf),main=cards.find(c=>c.id===alt?.alternativeOf);
  ok(alt&&main&&/lägsta tonen/.test(main.text)&&/bastonen/.test(alt.text),'alternativet hör till huvudkortet');
  eq(alt?.type,'Alternativ','alternativet är märkt som alternativ');
  const planned=await S(txt=>{const ep=parseScript(textToLines(txt));ep.blockPlan='1: 1 2 3 | 4: 8 extra 3B | 3: 7 | 2: 5 6 4';applyBlockPlan(ep);data.episodes.push(ep);const was=data.activeEpisodeId,o=settings.order;data.activeEpisodeId=ep.id;settings.order='block';
    const r=navCards().map(c=>{const f=findCard(c.id);return (f.sec.extra?'X':f.sec.segment)+(c.subsegment&&c.subsegment!=='4A'?c.subsegment:'')+'/'+blockOf(c,f.sec);});
    data.episodes.pop();data.activeEpisodeId=was;settings.order=o;return [...new Set(r)];},FIXTURE);
  eq(planned,['1/1','2/1','3/1','35C/1','8/4','X/4','33B/4','7/3','5/2','6/2','4/2'],'blockplanen styr blockens ordning (1, 4, 3, 2) och ordningen inom blocket, även för 3B och extra');
  eq(await S(()=>activeEp().sections.map(s=>s.segment)),[1,2,3,4,5,6,7,8,null],'åtta segment och extra efter import');
  await S(()=>{activeEp().sections[0].block=3;activeEp().sections[2].block=2;});
  eq(await S(()=>[...new Set(navCards().map(c=>blockOf(c,findCard(c.id).sec)))]),[1,2,3],'stegningen följer tilldelade block');
  ok(await S(()=>navCards().every(c=>c.kind!=='insert'&&!c.alternativeOf)),'markörer och alternativ är inga egna navigationssteg');
  await page.selectOption('#orderSelect','program');
  eq(await S(()=>[...new Set(navCards().map(c=>findCard(c.id).sec.segment))]),[1,2,3,4,5,6,7,8,null],'programordning kan väljas');
  await S(()=>{const a=allCards().find(c=>c.alternativeOf);go(a.id);next();});
  eq(await S(()=>findCard(live.cardId).sec.segment),8,'högerpil från alternativet går vidare efter dess huvudkort');
  await page.keyboard.press('Home');await page.keyboard.press('ArrowRight');
  eq(await S(()=>navCards().findIndex(c=>c.id===live.cardId)),1,'piltangenter stegar manuset');
  ok(await page.locator('.rd-insert').count()===9,'inslagen visas som separata markörer');
  ok(await page.locator('#conn,#cueForm,.stage').count()===0,'prompter och värdskärmskontroller är borttagna');
  await page.keyboard.press('t');ok(await S(()=>live.timer.running),'inspelningstimern finns kvar');await page.keyboard.press('t');

  section('Google Docs-import och redigering');
  // Google Docs numrerar med OL/LI i stället för att lägga siffran i texten.
  const html='<h1>Molnverkstaden</h1>'+FIXTURE.split(/(?=^## [1-8]\. )/m).slice(1).map(part=>{
    const [head,...rest]=part.split('\n'),m=head.match(/^## (\d)\. (.*)/);
    return `<ol start="${m[1]}"><li><p>${m[2]}</p></li></ol>`+rest.filter(t=>t.trim()).map(t=>`<p>${t.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</p>`).join('');
  }).join('');
  const fromHtml=await S(html=>parseScript(htmlToLines(html)),html);
  eq(fromHtml.sections.map(s=>[s.segment,s.cards.length]),parsed.sections.map(s=>[s.segment,s.cards.length]),'numrerade Docs-listor ger samma struktur som Markdown');
  const shape=ep=>ep.sections.map(s=>s.cards.map(c=>[c.type,c.text,!!c.alternativeOf,c.subsegment]));
  eq(shape(fromHtml),shape(parsed),'Docs bevarar repliker, typer och alternativ');
  await page.click('[data-view=edit]');
  await page.locator('[data-sf=block]').first().selectOption('3');
  await page.locator('[data-sf=place]').first().fill('Mätboden');
  eq(await S(()=>[activeEp().sections[0].block,activeEp().sections[0].place]),[3,'Mätboden'],'block och plats går att redigera');
  await page.locator('[data-sf=block]').first().selectOption('1');await page.locator('[data-sf=place]').first().fill('');
  await page.click('[data-a=import]');await page.fill('#impText',FIXTURE);await page.click('[data-a=imp-replace]');
  eq(await S(()=>activeEp().sections.length),9,'hela manuset kan klistras in och ersättas');
  if(process.argv.includes('--screenshots'))await page.screenshot({path:'/tmp/logsync-tape-editor.png'});
  await page.click('[data-view=live]');

  section('Tagningar, logg och export');
  await S(()=>{window._now=Date.now();Date.now=()=>window._now;window._tick=s=>window._now+=s*1000;settings.order='program';go(navCards()[0].id);applySyncFrames(Date.now(),parseTC('10:00:00:00',25),'25','manuellt',true);});
  eq(await S(()=>settings.logTags),['Bra tagning','Omtag','Alternativ tagning','Slask'],'bara fyra taggar');
  await page.keyboard.press('r');await S(()=>_tick(10));await page.keyboard.press('Shift+Digit1');
  await S(()=>_tick(5));await page.keyboard.press('Shift+Digit2');await S(()=>_tick(5));await page.keyboard.press('Shift+Digit3');await page.keyboard.press('Shift+Digit1');await page.keyboard.press('Shift+Digit4');
  await page.keyboard.press('Shift+Digit5');
  await page.keyboard.press('c');await page.keyboard.type('=SUMMA(A1) rolig | historia');await S(()=>_tick(5));await page.keyboard.press('Enter');
  await S(()=>{_tick(5);next();_tick(10);toggleRec();});
  const log=await S(()=>epLog()),firstId=log.entries[0].cardId;
  eq(log.entries.filter(e=>e.kind==='tag').map(e=>[e.tag,e.take]),[['Bra tagning',1],['Omtag',2],['Alternativ tagning',2],['Bra tagning',2],['Slask',2]],'Shift+1–4 loggar rätt; Omtag ökar numret; Shift+5 gör inget');
  eq(log.selected[firstId],2,'senaste Bra tagning väljer T2');
  ok(log.entries.every(e=>e.segment&&e.block===1&&e.cardId&&e.take),'varje loggrad stämplas med segment, block, kort och tagning');eq([...new Set(log.entries.map(e=>e.segment))],[1,2],'kortbyte går till nästa segment');
  eq(log.entries.filter(e=>e.kind==='card').map(e=>e.take),[1,1],'nästa kort har eget tagningsnummer');
  eq(log.entries.find(e=>e.kind==='note').tc,'10:00:20:00','kommentar får tiden när man började skriva');
  const ranges=await S(()=>takeRanges());
  eq(ranges.map(r=>[r.take,r.in,r.out]),[[1,'10:00:00:00','10:00:15:00'],[2,'10:00:15:00','10:00:30:00'],[1,'10:00:30:00','10:00:40:00']],'tagningsgränser följer Omtag, kortbyte och REC-stopp');
  eq(ranges[1].bin,'Slask','hela Slask-taggade tagningen går till Slask även om den har ★');
  ok(ranges[0].bin.startsWith('1 Intro vid mätbordet'),'andra tagningar får segmentbin');
  const md=await S(()=>buildMarkdown('12 minuter'));
  ok(/\| 1·T2 \(K1\) \| 10:00:15:00 \| 10:00:30:00 \| ★  \| Slask \|/.test(md),'exporttabell har tagning, IN/OUT, ★ och Slask');
  ok(md.indexOf('### 3 Eftersamtal')<md.indexOf('### 4 Ritbordet')&&md.indexOf('### 4 Ritbordet')<md.indexOf('### 5 Verktygslådan'),'exporten är i programordning');
  ok(/läggs in i efterhand/.test(md)&&/Alternativ till/.test(md)&&/Fria partier utan exakt manus/.test(md),'exporten bevarar inslag, alternativ och oskriptade följdfrågor');
  ok(!/värdens skärm|På skärm|undefined|NaN|\[object/.test(md),'exporten har inga gamla skärminstruktioner eller trasiga värden');
  const j=JSON.parse(md.split('```json\n')[1].split('\n```')[0]);eq(j.log.length,log.entries.length,'JSON-exporten har hela loggen');eq(j.ranges[1].bin,'Slask','maskinläsbar export anger Slask-bin');
  const csv=await S(()=>buildCsv());ok(csv.includes('"Segment";"Block"')&&csv.includes('"Tagning";"Vald";"Bin"')&&csv.includes('"\'=SUMMA(A1) rolig | historia"'),'CSV har nya kolumner och skyddar mot formler');
  await S(()=>{epLog().notes='Start vid bordet.';epLog().transcript={fps:25,sources:[{path:'/test/A001.MXF',start_tc:'10:00:00:00'}],turns:[{tc:'10:00:17:00',speaker:'Vega',text:'Fjädern är spänd.'}]};});
  const transcriptMd=await S(()=>buildMarkdown(''));
  ok(/## Transkript med logg/.test(transcriptMd)&&transcriptMd.indexOf('`10:00:15:00` ⟡')<transcriptMd.indexOf('`10:00:17:00` **Vega:**')&&/Synk behövs inte/.test(transcriptMd),'transkript och logg flätas in i TC-ordning');
  await page.click('[data-a=log-export]');await page.click('[data-a=ex-copy]');
  ok((await S(()=>navigator.clipboard.readText())).startsWith('# Grovklippsunderlag'),'export kan kopieras');await page.click('[data-a=modal-close]');
  // Befintliga kort och logg ska överleva ändrad text och ett infogat kort.
  const before=await S(()=>({ids:allCards().map(c=>c.id),log:JSON.stringify(epLog())}));
  await page.click('[data-view=edit]');await page.click('[data-a=import]');await page.fill('#impText',FIXTURE.replace('Kugghjulet har somnat','Kugghjulet har vaknat'));await page.click('[data-a=imp-replace]');
  eq(await S(()=>allCards().map(c=>c.id)),before.ids,'textändring behåller id via ordningsmatchning');eq(await S(()=>JSON.stringify(epLog())),before.log,'manusuppdatering lämnar loggen orörd');
  await page.click('[data-a=import]');await page.fill('#impText',FIXTURE.replace('NILO: Jag vrider upp fjädern','VEGA: En nytillkommen replik.\n\nNILO: Jag vrider upp fjädern'));await page.click('[data-a=imp-replace]');
  eq(await S(()=>allCards().map(c=>c.id)),before.ids,'en infogad replik flyttar inga kort-id:n');
  await S(()=>{const id=epLog().entries.find(e=>e.kind==='note').cardId,f=findCard(id);f.sec.cards=f.sec.cards.filter(c=>c.id!==id);});
  ok(/## Övriga anteckningar[\s\S]*=SUMMA/.test(await S(()=>buildMarkdown(''))),'logg för borttaget kort bevaras i exporten');

  await fresh();await S(()=>{settings.order='program';go(navCards()[0].id);});
  await page.keyboard.press('o');await page.keyboard.press('b');await page.keyboard.press('o');
  eq(await S(()=>[epLog().entries.filter(e=>e.kind==='tag').map(e=>e.tag+e.take),takeFor(live.cardId),epLog().selected[live.cardId]]),[['Omtag2','Bra tagning2','Omtag3'],3,2],'O loggar omtag och B bra tagning');
  eq(await page.locator('.tc-chip').allTextContents(),['T1','T2 ★','T3'],'tagningschips visar vald tagning');
  ok(await page.locator('#bFollow,#qeFollow').count()===0,'inga följdfrågeknappar kvar från prompterversionen');
  ok(/^v \d{4}-/.test(await page.locator('#appVer').textContent()),'versionen visas');
  await page.click('[data-view=edit]');

  section('Backup, omstart och synk per klipp');
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('[data-a=export]')]);
  const backup=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  ok(backup.app==='logsync-tape'&&backup.logs&&!backup.brand&&!backup.fonts,'backup har manus och logg utan branding');
  const snap=await S(()=>JSON.stringify([data,logs]));
  await fresh({phoneSession:'egen'});await page.click('[data-view=edit]');
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.click('[data-a=import-json]')]);
  await chooser.setFiles({name:'tape-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});await page.waitForTimeout(300);
  eq(await S(()=>JSON.stringify([data,logs])),snap,'backup återställer manus och logg exakt');eq(await S(()=>settings.phoneSession),'egen','backup skriver inte över datorns parning');
  await page.click('[data-view=live]');await S(()=>go(navCards()[2].id));const current=await S(()=>live.cardId);await page.reload();eq(await S(()=>live.cardId),current,'valt kort sparas över omstart');
  await fresh();await S(()=>{window._now=Date.now();Date.now=()=>window._now;window._tick=s=>window._now+=s*1000;applySyncFrames(Date.now(),parseTC('10:00:00:00',25),'25','manuellt',true);toggleRec();_tick(10);toggleRec();_tick(10);toggleRec();_tick(10);logTag(0);_tick(5);applySyncFrames(Date.now(),parseTC('01:00:15:00',25),'25','mobil',true);_tick(5);toggleRec();});
  eq(await S(()=>[epLog().clips[0].startTc,epLog().clips[1].startTc,epLog().clips[1].endTc,epLog().entries.find(e=>e.clip===2&&e.kind==='tag').tc]),['10:00:00:00','01:00:00:00','01:00:20:00','01:00:10:00'],'synk under REC räknar bara om det aktuella klippet');
  await S(()=>{const L=epLog();L.entries=[];L.clips.push({n:9,startMs:Date.now()-30*3600e3,startTc:'00:00:00:00',endMs:null,endTc:''});live.rec={on:true,clip:9,lastKey:null};saveLog();saveLive();});
  await page.reload();eq(await S(()=>[live.rec.on,!!epLog().clips.find(c=>c.n===9).endMs]),[false,true],'gammal REC avslutas efter omstart');

  section('Alternativ, loggkontext och kalibrering');
  await fresh();
  await S(()=>{const a=allCards().find(c=>c.alternativeOf);window.altId=a.id;window.mainId=a.alternativeOf;go(a.id);toggleRec();logTag(2);logTag(1);logTag(0);toggleRec();go(mainId);});
  eq(await S(()=>[takeFor(mainId),takeFor(altId),epLog().entries.find(e=>e.tag==='Alternativ tagning').alternativeOf]),[1,2,await S(()=>mainId)],'alternativ loggas under sitt paraply med eget tagningsnummer');
  await page.reload();
  eq(await S(()=>{const a=allCards().find(c=>c.alternativeOf);return [takeFor(a.id),selectedTake(a.id,2)];}),[2,true],'tagning och ★ sparas över omstart');
  await S(()=>{window._now=Date.now();Date.now=()=>window._now;window._tick=s=>window._now+=s*1000;toggleRec();});
  await page.fill('#noteInput','Kommentar på första tagningen');
  const context=await S(()=>({...noteCtx}));
  await S(()=>{_tick(5);logTag(1);toggleRec();next();});await page.locator('#noteInput').press('Enter');
  eq(await S(()=>{const e=epLog().entries.filter(e=>e.kind==='note').at(-1);return [e.cardId,e.take,e.clip,e.rec,e.ms];}),[context.cardId,context.take,context.clip,true,context.ms],'kommentar behåller kort, tagning, klipp och tid efter omtag och stopp');
  await S(()=>onPhoneMsg({from:'phone',type:'calib-start',fps:'25'}));
  await page.waitForFunction(()=>/\d{2}:\d{2}:\d{2}:\d{2}/.test(document.querySelector('#pvStage [data-cal]')?.textContent||''));
  ok(await page.locator('#pvStage [data-cal]').count()===1,'mobilkalibrering visas i operatörsvyn utan värdskärm');
  await S(()=>onPhoneMsg({from:'phone',type:'calib-end'}));
  ok(await page.locator('#pvStage .script-text').count()===1,'manuset kommer tillbaka efter kalibrering');
  await page.setViewportSize({width:1100,height:800});
  ok(await page.locator('#recBtn').isVisible()&&await page.locator('#lgTags button').count()===4,'de fyra loggknapparna finns på mindre laptopskärm');
  if(process.argv.includes('--screenshots'))await page.screenshot({path:'/tmp/logsync-tape-laptop.png'});
  await page.setViewportSize({width:1440,height:900});

  section('Separat identitet och hjälptjänst');
  eq(spawnSync('python3',[path.resolve(__dirname,'..','helper','build-zip.py'),'--check']).status,0,'zip-filen matchar hjälpappen');
  ok(helper,'den riktiga lokala hjälptjänsten startar');
  if(helper){
    const statuses=await Promise.all([
      fetch(helper.url+'/status',{headers:{'X-Logsync-Tape':'1',Origin:'http://localhost:8000'}}),
      fetch(helper.url+'/status',{headers:{'X-Logsync':'1'}}),
      fetch(helper.url+'/status',{headers:{'X-Logsync-Tape':'1',Origin:'https://annan.github.io'}}),
      fetch(helper.url+'/brand',{method:'POST',headers:{'X-Logsync-Tape':'1'},body:'{}'})]);
    eq(statuses.map(r=>r.status),[200,403,403,404],'egen header krävs, fel ursprung nekas och /brand är borttagen');
  }
  await S(()=>{localStorage.setItem('vh.data.v1','originalets manus');saveData(true);saveLog();saveSettings();});
  eq(await S(()=>localStorage.getItem('vh.data.v1')),'originalets manus','forken rör inte originalets localStorage');
  ok(await S(()=>Object.keys(localStorage).filter(k=>k!=='vh.data.v1').every(k=>k.startsWith('lst.'))),'alla forknycklar har eget prefix');
  const source=fs.readFileSync(path.resolve(__dirname,'..','index.html'),'utf8');
  ok(source.includes('127.0.0.1:47812')&&source.includes('logsync-tape://start')&&source.includes('lstape-')&&source.includes('https://philipatspoon.github.io/logsync-tape/'),'port, URL-schema, ntfy och Pages har egen identitet');
  const vm=require('vm'),deleted=[],events={};let activation;
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'..','sw.js'),'utf8'),{self:{addEventListener:(n,f)=>events[n]=f,clients:{claim:async()=>{} }},caches:{keys:async()=>['logsync-v2','logsync-tape-old','logsync-tape-v1','annan-cache'],delete:async k=>deleted.push(k)}});
  events.activate({waitUntil:p=>activation=p});await activation;eq(deleted,['logsync-tape-old'],'service workern raderar bara gamla Tape-cacher');
  // ---------------------------------------------------------------- tidskod
  section('Tidskodsmatte');
  const tc = await S(() => {
    const out = { rt: true, code: [], bad: [] };
    for (const fps of Object.keys(FPS)) {
      const [nom, real] = FPS[fps];
      for (const s of ['00:00:00:00', '09:59:59:' + String(nom - 1).padStart(2, '0'), '23:59:59:00']) if (framesToTC(parseTC(s, nom), nom) !== s) out.rt = false;
      let worst = 0;
      for (let i = 0; i < 400; i++) {
        const t = 1.7e12 + Math.random() * 4e10, F = Math.floor(Math.random() * nom * 86400), later = t + Math.random() * 3 * 3600e3;
        const r = readSyncCode(makeSyncCode(t, F, fps)); if (!r || r.fps !== fps) { out.bad.push(fps); break; }
        const D = tcDayMs(fps), got = ((later % D) + r.dms) / 1000 * real, exp = F + (later - t) / 1000 * real, day = nom * 86400;
        let d = ((got - exp) % day + day) % day; if (d > day / 2) d -= day; worst = Math.max(worst, Math.abs(d));
      }
      out.code.push([fps, +worst.toFixed(2)]);
    }
    out.typo = readSyncCode('ABC-DEFG') === null && readSyncCode('') === null;
    out.parse = [parseTC('10:32:18:12', 25), parseTC('10321812', 25), parseTC('10:32:18:25', 25), parseTC('25:00:00:00', 25)];
    return out;
  });
  ok(tc.rt, 'tidskod ↔ rutor går jämnt upp för alla bildfrekvenser');
  ok(tc.bad.length === 0 && tc.code.every(([, w]) => w < 0.1), 'synkkoden från mobilen ger rätt tidskod för alla bildfrekvenser (även 23.976/29.97/59.94)', tc.code);
  ok(tc.typo, 'felskriven synkkod avvisas');
  eq(tc.parse, [948462, 948462, null, null], 'inmatad tidskod tolkas och orimliga värden avvisas');

  // ---------------------------------------------------------------- mobilsidan
  section('Mobilsidan');
  const ph = await ctx.newPage(); ph.on('pageerror', e => errs.push('mobil: ' + e.message));
  await ph.setViewportSize({ width: 390, height: 844 });
  await ph.goto(APP + '#phone&s=testkanal&f=25'); await ph.waitForTimeout(900);
  ok(await ph.$('#syAutoBtn') !== null && await ph.evaluate(() => document.querySelector('#syVid').videoWidth > 0), 'mobilsidan startar med kameran igång');
  await ph.close();

  // ---------------------------------------------------------------- mobilsynk via relä
  section('Mobilsynk via relätjänsten');
  await fresh({ syncOnRec: true });
  await page.click('#syncBtn'); await page.click('[data-sy=phone]'); await page.waitForTimeout(300);
  const sess = await S(() => settings.phoneSession);
  ok(/^[0-9a-z]{12}$/.test(sess), 'datorn skapar en slumpad kanal för parningen', sess);
  const mob = await ctx.newPage(); mob.on('pageerror', e => errs.push('mobil: ' + e.message));
  await mob.goto(APP + '#phone&s=' + sess + '&f=25');
  await page.waitForFunction(() => /Mobilen är parad/.test(document.querySelector('#phConnL').textContent), null, { timeout: 8000 }).catch(() => {});
  ok(/Mobilen är parad/.test(await page.textContent('#phConnL')), 'mobilen hör av sig och datorn visar att den är parad');
  eq(await mob.textContent('#phConn'), '● Ansluten', 'mobilen visar att den har kontakt');
  // Avläsningen ersätts av ett fast värde: kameran visar 05:00:00:00 just nu
  await mob.evaluate(() => { syncAuto = () => applySyncFrames(Date.now(), parseTC('05:00:00:00', 25), '25', 'automatisk avläsning'); });
  await page.click('[data-a=modal-close]');
  relay.state.posts = 0;
  await page.keyboard.press('r');                                   // REC → datorn ber mobilen synka
  await page.waitForFunction(() => document.querySelector('#modal').hidden && settings.tcSync && settings.tcSync.method === 'mobil', null, { timeout: 8000 }).catch(() => {});
  eq(await S(() => [settings.tcSync && settings.tcSync.method, tcAt(Date.now()).slice(0, 7), epLog().clips[0].sync.own, document.querySelector('#modal').hidden]), ['mobil', '05:00:0', true, true], 'REC på datorn → mobilen läser av → datorn synkas och fönstret stängs');
  await mob.waitForFunction(() => /tagit emot/.test((document.querySelector('#phAck') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
  ok(/tagit emot/.test(await mob.textContent('#phAck')), 'mobilen får kvittens från datorn');
  eq(relay.state.posts, 4, 'en synk kostar fyra meddelanden (inga pingar som äter upp dagsgränsen)');
  await mob.waitForTimeout(1200); eq(relay.state.posts, 4, 'inga meddelanden skickas mellan synkarna');
  // dagsgränsen nådd: båda sidor säger till, och koden fungerar för hand
  relay.state.deny = true;
  await page.keyboard.press('r'); await S(() => setSync(null));
  await page.click('#syncBtn'); await page.click('[data-sy=phone]'); await page.click('[data-a=ph-req]'); await page.waitForTimeout(500);
  ok(/dagsgränsen/.test(await page.textContent('#phConnL')), 'datorn säger till när relätjänsten avvisar meddelandet');
  await mob.evaluate(() => syncAuto()); await mob.waitForTimeout(500);
  ok(/Skriv in koden/.test(await mob.textContent('#phAck')), 'mobilen säger till och visar koden att skriva in');
  await page.fill('#phCode', (await mob.textContent('.ph-code')).toLowerCase()); await page.click('[data-a=ph-code]');
  eq(await S(() => [settings.tcSync && settings.tcSync.method, tcAt(Date.now()).slice(0, 6)]), ['kod från mobilen', '05:00:'], 'koden från mobilen kan skrivas in för hand');
  relay.state.deny = false; await mob.close();

  // ---------------------------------------------------------------- transkribering
  section('Transkribering via Logsync Tape-appen');
  await fresh({}, trans.url);
  await page.keyboard.press('r'); await page.keyboard.press('r');
  await page.click('[data-a=log-export]'); await page.waitForSelector('[data-a=ex-tt-pick]', { timeout: 5000 }).catch(() => {});
  ok(await page.$('[data-a=ex-tt-pick]') !== null, 'exportfönstret ser att appen är igång');
  await page.click('[data-a=ex-tt-pick]'); await page.waitForFunction(() => /A001C001/.test(document.querySelector('#ttFiles').textContent), null, { timeout: 5000 }).catch(() => {});
  ok(/A001C001\.MXF · start 10:00:00:00 · 25 min/.test(await page.textContent('#ttFiles')), 'vald kamerafil visas med starttidskod och längd');
  trans.st.holdNext = true; await page.click('[data-a=ex-tt-run]');
  await page.waitForSelector('[data-a=ex-tt-cancel]', { timeout: 5000 }).catch(() => {});
  await page.click('[data-a=ex-tt-cancel]'); await page.waitForTimeout(1600);
  ok(/avbröts/.test(await page.textContent('#ttMsg')) && await page.$('[data-a=ex-tt-cancel]') === null && !(await S(() => epLog().transcript)), 'en transkribering kan avbrytas');
  await page.click('[data-a=ex-tt-run]');
  await page.waitForFunction(() => epLog().transcript, null, { timeout: 12000 }).catch(() => {});
  eq(await S(() => epLog().transcript && epLog().transcript.turns.length), 2, 'transkriptet läses in i loggen när jobbet är klart');
  ok(/## Transkript med logg[\s\S]*`10:00:07:00` \*\*Anna:\*\* Thank you for having me\./.test(await page.textContent('#exPre')), 'exporten uppdateras med transkriptet');
  await page.click('[data-a=modal-close]');

  eq(errs, [], 'inga skriptfel i något fönster');
  await browser.close(); relay.close(); trans.close(); if (helper) helper.close();
  console.log(`\n${pass} kontroller godkända, ${fails.length} underkända`);
  if (fails.length) { console.log(fails.map(f => ' - ' + f).join('\n')); process.exit(1); }
})().catch(e => { console.error('Testkörningen avbröts:', e); process.exit(2); });
