/* Isolated product UI tests: real WebAudio, muted window, no device permissions. */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(__dirname, 'artifacts', `ui-${new Date().toISOString().replaceAll(':', '-')}`);
if (fs.existsSync(output)) throw new Error(`Refusing to overwrite prior run: ${output}`);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'score-accompaniment-qa-'));
app.setPath('userData', path.join(profile, 'profile'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');
const base = process.env.SCORE_QA_BASE_URL || 'http://127.0.0.1:5173';
const selectedCases = (process.env.SCORE_QA_CASES || '').split(',').filter(Boolean);
const codeHashes = () => Object.fromEntries([...fs.readdirSync(path.join(project, 'src/renderer/accompaniment')).filter(name => /\.(ts|tsx|js|css)$/.test(name) && !name.includes('.test.')).map(name => 'accompaniment/'+name), 'components/PlaybackControls.tsx', 'components/MeasureEditor.tsx', 'hooks/useMidiInput.ts', 'audio/useInstrumentEngine.ts', 'workbench/Workbench.tsx'].map(name => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'src/renderer', name))).digest('hex')]));
const events = { console: [], pageErrors: [], requestsBlocked: [], permissionRequests: [] };
let win;
const run = async (code) => await win.webContents.executeJavaScript(code, true);

app.whenReady().then(async () => {
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      events.permissionRequests.push(permission); callback(false);
    });
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url);
      const local = ['127.0.0.1', 'localhost'].includes(url.hostname) || ['blob:', 'data:', 'file:', 'devtools:'].includes(url.protocol);
      if (!local) events.requestsBlocked.push(details.url);
      callback({ cancel: !local });
    });
    win = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    win.webContents.on('console-message', (event, ...args) => events.console.push({ level: event.level ?? args[0], message: event.message ?? args[1] }));
    win.webContents.on('render-process-gone', (_event, details) => events.pageErrors.push(details));
    await win.loadURL(`${base}/@fs/${path.join(__dirname, 'index.html')}`);
    const started = Date.now();
    while (!(await run('Boolean(window.accompanimentQa)'))) {
      if (Date.now() - started > 30000) throw new Error('QA module did not load');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const before = codeHashes();
    const result = await run(`(async()=>{
      const qa=window.accompanimentQa, host=document.getElementById('root'), checks=[];
      const selectedCases=${JSON.stringify(selectedCases)};
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const wait=async(fn,label,timeout=12000)=>{const start=performance.now();while(!await fn()){if(performance.now()-start>timeout)throw Error('Timeout '+label+' | '+host.textContent.slice(-1600));await sleep(25);}};
      const button=text=>[...host.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
      const click=text=>{const b=button(text);if(!b||b.disabled)throw Error('Unavailable button: '+text);b.click();};
      const field=label=>host.querySelector('[aria-label="'+label+'"]')||[...host.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(label))?.querySelector('input,select');
      const set=(label,value)=>{const el=field(label);if(!el)throw Error('Missing field '+label);const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,String(value));el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));};
      const upload=async(label,file)=>{const el=field(label);if(!el)throw Error('Missing upload '+label);const transfer=new DataTransfer();transfer.items.add(file);el.files=transfer.files;el.dispatchEvent(new Event('change',{bubbles:true}));await sleep(100);};
      const clean=async()=>{qa.unmount();await wait(()=>qa.contexts.every(c=>c.state==='closed'),'audio cleanup');qa.mount();await wait(()=>button('載入示範'),'workspace');await sleep(50);qa.clearAudioEvents();};
      const demo=async()=>{await clean();click('載入示範');await wait(()=>field('主奏聲部')?.options?.length>=2,'demo score');};
      const step=async(name,fn)=>{if(selectedCases.length&&!selectedCases.includes(name))return;const start=performance.now();try{const details=await fn();checks.push({name,status:'pass',milliseconds:performance.now()-start,details});}catch(e){checks.push({name,status:'fail',milliseconds:performance.now()-start,error:String(e),diagnostic:e.diagnostic,visibleText:host.textContent});}finally{try{qa.unmount();await wait(()=>qa.contexts.every(c=>c.state==='closed'),'step cleanup',3000);}catch(e){checks.push({name:name+' cleanup',status:'fail',error:String(e)});}}};

      await step('technical_route_part_revision_workflow',async()=>{
        await demo();set('排練模式','fixed');await sleep(40);
        [...host.querySelectorAll('summary')].find(s=>s.textContent.includes('校對與室內樂')).click();
        const draft=()=>host.querySelector('textarea[aria-label="排練 MusicXML"]').value;
        const original=draft();set('逐音指法','3');set('逐音弓法','down-bow');await sleep(50);click('設定此音指法／弓法');await sleep(80);
        if(!draft().includes('<fingering>3</fingering>')||!draft().includes('<down-bow'))throw Error('Technical notation not applied');
        click('檢查副本');await wait(()=>host.textContent.includes('檢查通過'),'technical compile');click('套用副本');await sleep(80);
        click('匯出修訂譜');await wait(()=>qa.downloads.at(-1)?.text?.includes('<down-bow'),'technical export');
        click('復原副本');await sleep(80);if(draft()!==original)throw Error('Technical undo differs');
        set('互換目標聲部','Viola');await sleep(40);click('互換同時值音符／休止');await sleep(80);click('檢查副本');await wait(()=>host.textContent.includes('檢查通過'),'swap compile');
        const doc=new DOMParser().parseFromString(draft(),'application/xml');if(doc.querySelector('part[id="Violin"] note pitch octave').textContent!=='4')throw Error('Part swap absent');
        click('取消待套用修改');await sleep(60);if(draft()!==original)throw Error('Cancel differs');
        await upload('MusicXML 樂譜檔案',new File([qa.DEMO_MUSIC_XML.replace('<note id="v1">','<direction><direction-type><words>D.C. al Fine</words></direction-type><sound dacapo="yes"/></direction><note id="v1">')],'jump.musicxml'));
        set('主奏聲部','Violin');set('伴奏聲部','Viola');await sleep(50);
        await wait(()=>host.querySelector('[role=alert]'),'unsupported jump visible');
        const summary=[...host.querySelectorAll('summary')].find(s=>s.textContent.includes('校對與室內樂'));if(!summary)throw Error('Invalid score editor unavailable');if(!summary.parentElement.open)summary.click();
        set('人工演奏路線','1,2,1,4');await sleep(40);click('建立路線預覽副本');await sleep(80);click('檢查副本');await wait(()=>host.textContent.includes('檢查通過'),'route validated');click('顯示譜面對照');
        await wait(()=>host.querySelector('[aria-label="待套用副本與註記"] svg'),'unfolded score SVG',15000);
        if(draft().includes('dacapo=')||!draft().includes('原4'))throw Error('Route not unfolded');
        click('套用副本');await sleep(100);if(host.querySelector('[role=alert]'))throw Error('Applied route still invalid');
        click('開始排練');await wait(()=>!button('停止').disabled,'route playback');await sleep(300);click('停止');
        return {technicalExport:true,undo:true,cancel:true,partSwap:true,unsupportedScoreEditable:true,explicitRoute:'1,2,1,4',routePlayback:true};
      });

      await step('visual_score_edit_annotations_and_export',async()=>{
        await demo();set('排練模式','fixed');await sleep(50);[...host.querySelectorAll('summary')].find(s=>s.textContent.includes('校對與室內樂')).click();click('顯示譜面對照');
        await wait(()=>host.querySelector('[aria-label="載入時原譜"] svg')&&host.querySelector('[aria-label="待套用副本與註記"] svg'),'both scores rendered',15000);
        click('提高半音');await sleep(200);const edited=host.querySelector('textarea[aria-label="排練 MusicXML"]').value;if(!edited.includes('<alter>1</alter>'))throw Error('Semitone edit missing');
        click('檢查副本');await wait(()=>host.textContent.includes('檢查通過'),'edited score valid');
        set('註記文字','第三把位');await sleep(30);click('加入主奏註記');await wait(()=>host.querySelector('[aria-label="待套用副本與註記"]')?.textContent.includes('第三把位'),'annotation rendered',15000);
        const count=qa.downloads.length;click('匯出帶註記樂譜');await wait(()=>qa.downloads.length>count,'annotated export');
        const xml=qa.downloads.at(-1).text;if(!xml.includes('指法：第三把位'))throw Error('Missing exported words');
        set('預備拍',0);set('速度（BPM）',180);await sleep(40);const cursor=host.querySelector('[aria-label="載入時原譜"] img'),before=cursor?.style.left;if(!cursor)throw Error('No rendered cursor');click('開始排練');await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'score cursor playback');await wait(()=>cursor.style.left!==before,'cursor moves with playback');click('停止');return {renderedScores:2,visualPitchEdit:true,annotationRendered:true,annotationExport:true,cursorMoved:true};
      });
      await step('practice_loop_tempo_save_reload',async()=>{
        await demo();set('排練模式','fixed');set('預備拍',0);set('速度（BPM）',180);set('結束邊界',4);set('輪數',2);set('輪間休息（秒）',.2);set('每輪增加 BPM',10);await sleep(50);
        click('保存段落');await sleep(50);const saved=localStorage.getItem('score-arranger.accompaniment.practice.v1');if(!saved)throw Error('No saved segment');
        click('開始排練');await wait(()=>qa.audioEvents.filter(e=>e.method==='schedule').length>=4,'loop schedules');await wait(()=>button('停止').disabled,'two rounds complete',12000);
        const schedules=qa.audioEvents.filter(e=>e.method==='schedule');if(schedules.length!==8)throw Error('Expected 8 selected accompaniment events, got '+schedules.length);
        const first=schedules[0].args[2],second=schedules[4].args[2];if(second-first<1.8)throw Error('Missing round rest');
        await clean();click('載入已保存段落');await wait(()=>field('輪數')?.value==='2','saved settings restore');if(field('結束邊界').value!=='4')throw Error('Wrong saved boundary');
        return {scheduled:schedules.length,roundGap:second-first,saved:JSON.parse(saved)};
      });
      await step('preset_tempo_reaches_real_audio_scheduler',async()=>{
        await demo();set('排練模式','fixed');set('預備拍',0);set('結束邊界',4);await sleep(40);
        [...host.querySelectorAll('summary')].find(s=>s.textContent.includes('預設速度圖')).click();click('新增速度點');await sleep(30);set('速度點 1 bpm',120);set('速度點 1 quarter',0);await sleep(30);
        click('新增速度點');await sleep(30);set('速度點 2 quarter',2);set('速度點 2 bpm',60);set('速度點 2 pause',.25);await sleep(30);
        const ramp=[...host.querySelectorAll('label')].find(l=>l.textContent==='漸變').querySelector('input');ramp.click();await sleep(50);click('開始排練');await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'tempo map started');await wait(()=>button('停止').disabled,'tempo map complete',8000);
        const events=qa.audioEvents.filter(e=>e.method==='schedule');if(events.length!==4)throw Error('Wrong tempo events '+events.length);
        const times=events.map(e=>e.args[2]-events[0].args[2]),expected=[0,2*Math.log(4/3),2*Math.log(2)+.25,2*Math.log(2)+1.25];
        if(times.some((t,i)=>Math.abs(t-expected[i])>1e-6))throw Error('Tempo mapping mismatch '+JSON.stringify(times));return {times,expected};
      });
      await step('practice_revision_undo_and_annotation_export',async()=>{
        await demo();set('排練模式','fixed');await sleep(50);
        [...host.querySelectorAll('summary')].find(s=>s.textContent.includes('校對與室內樂')).click();const area=host.querySelector('textarea[aria-label="排練 MusicXML"]'),original=area.value;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,original.replace('<step>D</step>','<step>C</step>'));area.dispatchEvent(new Event('input',{bubbles:true}));await sleep(50);
        click('檢查副本');await wait(()=>host.textContent.includes('檢查通過'),'validation');click('套用副本');await sleep(50);click('匯出修訂譜');await wait(()=>qa.downloads.length>0,'revision export');if(qa.downloads.at(-1).text===original)throw Error('Revision unchanged');
        click('復原副本');await sleep(50);click('匯出修訂譜');await sleep(100);if(qa.downloads.at(-1).text!==original)throw Error('Undo lost original');
        set('註記文字','第三把位');await sleep(30);click('加入主奏註記');await sleep(30);click('匯出分層註記與譜');await sleep(100);const report=JSON.parse(qa.downloads.at(-1).text);if(report.notes[0].text!=='第三把位')throw Error('Annotation lost');
        return {undoExact:true,annotations:report.notes.length};
      });
      await step('explicit_split_recording_save_repeat_reload',async()=>{
        await demo();set('排練模式','fixed');set('預備拍',0);await sleep(50);
        const context=new AudioContext(),osc=context.createOscillator(),dest=context.createMediaStreamDestination();osc.connect(dest);osc.start();await context.resume();
        const original=navigator.mediaDevices.getUserMedia;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>dest.stream});
        try{
          field('錄製本次琴聲與伴奏（開始時開啟麥克風，停止後確認保存）').click();await sleep(50);field('已使用耳機，主奏聲部為單音').click();field('發出伴奏聲音').click();await sleep(50);click('開始排練');
          await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'recording began');await sleep(1300);click('停止');await wait(()=>button('確認保存錄音'),'recording ready');
          click('確認保存錄音');await wait(()=>field('版本 A')?.options.length===2,'take saved');click('確認保存錄音');await sleep(100);if(field('版本 A').options.length!==2)throw Error('Duplicate save');
          const savedRows=await (await import('/accompaniment/takes.ts')).takeStore('list');
          const stats=[];for(const blob of [savedRows[0].microphone,savedRows[0].accompaniment]){const buffer=await context.decodeAudioData(await blob.arrayBuffer());const pcm=buffer.getChannelData(0);const rms=Math.sqrt(pcm.reduce((sum,v)=>sum+v*v,0)/pcm.length);if(buffer.duration<.5||rms<.001)throw Error('Empty encoded recording '+JSON.stringify({rms,duration:buffer.duration}));stats.push({rms,duration:buffer.duration,bytes:blob.size});}
          const takeId=field('版本 A').options[1].value;set('版本 A',takeId);set('版本 B',takeId);await sleep(100);if(host.querySelectorAll('audio').length!==6)throw Error('Split playback unavailable');click('同時間切換琴聲 A');await wait(()=>host.textContent.includes('正在聽 A'),'A plays');await sleep(100);click('同時間切換琴聲 B');await wait(()=>host.textContent.includes('正在聽 B'),'B switches');click('停止 A／B');
          osc.stop();await context.close();await clean();await wait(()=>field('版本 A')?.options.length===2,'take reload');
          return {physicalMicrophone:false,syntheticSourceHz:440,savedTakes:1,splitTracks:2,stats,duplicateSave:'idempotent',reload:true};
        }finally{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:original});if(context.state!=='closed')await context.close();}
      });
      await step('demo_roles_and_fixed_start_stop_retry',async()=>{
        await demo();if(qa.microphone().calls!==0)throw Error('Automatic microphone call');
        set('排練模式','fixed');set('預備拍',1);field('發出伴奏聲音').click();await sleep(30);click('開始排練');
        await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'scheduled notes');await sleep(750);
        click('停止');await wait(()=>qa.contexts.every(c=>c.state==='closed'),'stop closes context');
        const count=qa.audioEvents.filter(e=>e.method==='schedule').length;await sleep(250);
        if(qa.audioEvents.filter(e=>e.method==='schedule').length!==count)throw Error('Scheduled after stop');
        click('開始排練');await wait(()=>qa.audioEvents.filter(e=>e.method==='schedule').length>count,'retry schedule');click('停止');
        return {firstRunSchedules:count,microphone:qa.microphone()};
      });
      await step('manual_start_position',async()=>{
        await demo();set('排練模式','fixed');set('開始位置（四分音符拍）',4);set('預備拍',1);await sleep(30);click('開始排練');
        await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'seek schedule');const schedules=qa.audioEvents.filter(e=>e.method==='schedule');set('重新定位拍點',8);await wait(()=>qa.contexts.every(c=>c.state==='closed'),'active seek cleanup');if(field('開始位置（四分音符拍）').value!=='8')throw Error('Seek did not change start');return {schedules};
      });
      await step('same_part_selection_is_rejected',async()=>{
        await demo();set('伴奏聲部',field('主奏聲部').value);await wait(()=>host.querySelector('[role=alert]'),'same part warning');if(!button('開始排練').disabled)throw Error('Same part can start');return {error:host.querySelector('[role=alert]').textContent};
      });
      await step('synthetic_causal_file_follow',async()=>{
        await demo();set('排練模式','demo');set('預備拍',1);await sleep(30);click('開始排練');
        await wait(()=>qa.audioEvents.some(e=>e.method==='startFile'),'causal source');await sleep(3500);click('停止');
        const schedules=qa.audioEvents.filter(e=>e.method==='schedule').length;if(!schedules)throw Error('No adaptive notes scheduled');return {schedules};
      });
      await step('mid_note_demo_start_preserves_sustain',async()=>{
        await demo();set('排練模式','demo');set('預備拍',1);set('開始位置（四分音符拍）',4.25);await sleep(30);click('開始排練');
        await wait(()=>!button('停止').disabled,'mid-note demo running');await wait(()=>button('停止').disabled,'mid-note demo completion',18000);
        const before=qa.downloads.length;click('匯出本次紀錄');await wait(()=>qa.downloads.length>before,'mid-note export');const data=JSON.parse(qa.downloads.at(-1).text);
        const expected=data.score.accompaniment.filter(n=>n.pitches.length&&n.quarter+n.duration>data.record.startQuarter).length;
        if(data.record.reason!=='complete'||data.record.played!==expected)throw Error('Mid-note demo incomplete '+JSON.stringify({record:data.record,expected}));
        return {record:data.record,expected,deliveredFrames:qa.deliveredFrames.length};
      });
      await step('invalid_numeric_settings_do_not_start_microphone',async()=>{
        await demo();qa.setMicrophoneMode('deny');set('排練模式','mic');await sleep(30);field('已使用耳機，主奏聲部為單音').click();await sleep(30);
        const contexts=qa.contexts.length,calls=qa.microphone().calls,checked=[];
        for(const [label,bad,good] of [['開始位置（四分音符拍）',-1,0],['開始位置（四分音符拍）',16,0],['預備拍',1.5,1],['速度（BPM）',0,100]]){
          set(label,bad);await sleep(30);const begin=button('啟動麥克風跟奏');if(!begin.disabled)begin.click();await sleep(50);
          if(qa.microphone().calls!==calls||qa.contexts.length!==contexts)throw Error('Invalid numeric started audio '+label);
          checked.push({label,disabled:begin.disabled,error:host.querySelector('[role=alert]')?.textContent??null});set(label,good);await sleep(30);
        }
        return {checked,microphoneCallsAdded:qa.microphone().calls-calls,contextsAdded:qa.contexts.length-contexts};
      });
      await step('complete_synthetic_demo',async()=>{
        await demo();set('排練模式','demo');set('預備拍',1);await sleep(30);click('開始排練');
        await wait(()=>!button('停止').disabled,'demo running');await wait(()=>button('停止').disabled,'demo completion',18000);
        click('匯出本次紀錄');const before=qa.downloads.length;await wait(()=>qa.downloads.length>before,'completed export');const data=JSON.parse(qa.downloads.at(-1).text);
        const expected=data.score.accompaniment.filter(n=>n.pitches.length>0).length;
        const captured=qa.capturedFrames,delivered=qa.deliveredFrames;
        if(delivered.some(f=>f.availableTime>f.receiveTime+1e-8))throw Error('Future audio delivered to follower');
        if(delivered.some((f,i)=>i&&(f.sequence!==delivered[i-1].sequence+1||f.firstSample-delivered[i-1].firstSample!==Math.max(128,Math.round(f.sampleRate/50)))))throw Error('Delivered sample contract discontinuity');
        if(data.record.reason!=='complete'||data.record.played!==expected){const error=Error('Incomplete synthetic demonstration '+JSON.stringify({record:data.record,expected,capturedTail:captured.slice(-5),deliveredTail:delivered.slice(-5)}));error.diagnostic={record:data.record,score:data.score,trace:data.trace,audioEvents:qa.audioEvents,captured,delivered};throw error;}
        const events=qa.audioEvents.map(e=>({...e})),pending=new Map(),committed=[];
        const flush=now=>{for(const [id,e]of pending)if(e.args[2]<=now){committed.push(e);pending.delete(id);}};
        for(const e of events){flush(e.audioTime);if(e.method==='schedule')pending.set(e.args[0],e);if(e.method==='cancel')pending.delete(e.args[0]);if(e.method==='cancelAll')pending.clear();}
        const inputStart=events.find(e=>e.method==='startFile').args[0].startAt;
        const onsets=committed.map(e=>{const note=data.score.accompaniment.find(n=>e.args[0].endsWith(':'+n.id));const expectedOn=inputStart+(Math.max(note.quarter,data.record.startQuarter)-data.record.startQuarter)*60/data.record.bpm;return {id:note.id,quarter:note.quarter,expectedOn,scheduledOn:e.args[2],errorMilliseconds:(e.args[2]-expectedOn)*1000};});
        if(onsets.length!==expected)throw Error('Committed onset observation incomplete '+onsets.length+'/'+expected);
        return {record:data.record,expectedAccompanimentNotes:expected,traceFrames:data.trace.length,capturedFrames:captured.length,deliveredFrames:delivered.length,maximumAvailabilityAheadOfReceive:captured.length?Math.max(...captured.map(f=>f.availableTime-f.receiveTime)):null,maximumDeliveredAvailabilityAheadOfReceive:delivered.length?Math.max(...delivered.map(f=>f.availableTime-f.receiveTime)):null,onsetDiagnostic:{reference:'Exact synthetic input start + score quarter * 60 / configured BPM; cancelled-before-onset revisions excluded; scheduling clock only, not acoustic onset or mic latency',count:onsets.length,meanAbsoluteMilliseconds:onsets.reduce((s,n)=>s+Math.abs(n.errorMilliseconds),0)/onsets.length,maximumAbsoluteMilliseconds:Math.max(...onsets.map(n=>Math.abs(n.errorMilliseconds))),onsets},audioEvents:events,captured,delivered};
      });
      await step('musicxml_invalid_then_valid_upload',async()=>{
        await clean();await upload('MusicXML 樂譜檔案',new File(['not xml'],'invalid.musicxml'));
        await wait(()=>host.querySelector('[role=alert]'),'invalid XML error');const error=host.querySelector('[role=alert]').textContent;
        await upload('MusicXML 樂譜檔案',new File([qa.DEMO_MUSIC_XML],'valid.musicxml'));
        await wait(()=>field('主奏聲部')?.options?.length>=2,'valid XML retry');return {error};
      });
      await step('file_invalid_then_valid_causal_playback',async()=>{
        await demo();set('排練模式','file');await sleep(30);await upload('錄音檔案',new File(['not audio'],'invalid.wav'));click('開始排練');
        await wait(()=>host.querySelector('[role=alert]'),'invalid audio error');const error=host.querySelector('[role=alert]').textContent;
        await upload('錄音檔案',await qa.makeWav());set('預備拍',1);await sleep(150);click('開始排練');
        await wait(()=>qa.audioEvents.some(e=>e.method==='startFile'),'file source');await sleep(1600);click('停止');return {error};
      });
      await step('microphone_denial_is_recoverable',async()=>{
        await demo();qa.setMicrophoneMode('deny');set('排練模式','mic');await sleep(30);field('已使用耳機，主奏聲部為單音').click();await sleep(30);click('啟動麥克風跟奏');
        await wait(()=>host.querySelector('[role=alert]'),'mic denial');await wait(()=>qa.contexts.every(c=>c.state==='closed'),'denial cleanup');
        const error=host.querySelector('[role=alert]').textContent;set('排練模式','fixed');await sleep(30);click('開始排練');await wait(()=>button('停止')&&!button('停止').disabled,'retry after denial');click('停止');return {error,microphone:qa.microphone()};
      });
      await step('cancel_pending_microphone_disposes_late_stream',async()=>{
        await demo();qa.setMicrophoneMode('pending');set('排練模式','mic');await sleep(30);field('已使用耳機，主奏聲部為單音').click();await sleep(30);click('啟動麥克風跟奏');await wait(()=>qa.microphone().pending,'pending mic');click('停止');qa.resolveLateMic();
        await wait(()=>qa.microphone().lateStreamStops>0,'late stream stop');await wait(()=>qa.contexts.every(c=>c.state==='closed'),'late request cleanup');qa.setMicrophoneMode('deny');return qa.microphone();
      });
      await step('full_source_and_target_do_not_mutate_score',async()=>{
        await clean();qa.useSessionStore.setState({sourcePath:'/qa/source.musicxml',sourceMusicXML:'paged sentinel',targetMusicXML:qa.DEMO_MUSIC_XML});
        await sleep(30);click('載入完整原譜');await wait(()=>field('主奏聲部')?.options?.length>=2,'full source');
        const call=qa.engineCalls.find(e=>e.method==='toMusicXML');if(!call)throw Error('No full-source engine call');
        if(qa.useSessionStore.getState().sourceMusicXML!=='paged sentinel')throw Error('Source display overwritten');click('載入改編譜');await sleep(50);
        qa.useSessionStore.setState({sourcePath:null,sourceMusicXML:null,targetMusicXML:null});return {call};
      });
      await step('source_snapshot_invalidated_on_tab_change',async()=>{
        await demo();const originalTab=qa.useSessionStore.getState().activeTabId;
        set('排練模式','fixed');set('預備拍',1);await sleep(30);click('開始排練');await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'before tab change');
        qa.useSessionStore.setState({activeTabId:'qa-other-tab'});await wait(()=>field('主奏聲部').value===''&&button('開始排練').disabled,'old score invalidated');await wait(()=>qa.contexts.every(c=>c.state==='closed'),'tab change audio cleanup');
        const stoppedCount=qa.audioEvents.filter(e=>e.method==='schedule').length;await sleep(200);if(qa.audioEvents.filter(e=>e.method==='schedule').length!==stoppedCount)throw Error('Old score scheduled after tab switch');qa.useSessionStore.setState({activeTabId:originalTab});return {oldSnapshotUnusable:true};
      });
      await step('export_and_independent_history',async()=>{
        await demo();set('排練模式','fixed');set('預備拍',1);await sleep(30);click('開始排練');await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'history run');click('停止');await sleep(50);click('保存本次結果');await sleep(50);click('匯出本次紀錄');await wait(()=>qa.downloads.length>0,'download');
        const download=qa.downloads.at(-1),data=JSON.parse(download.text);const history=localStorage.getItem('score-arranger.accompaniment.v1');if(!history)throw Error('No independent history');click('保存本次結果');await sleep(50);if(localStorage.getItem('score-arranger.accompaniment.v1')!==history)throw Error('Repeated save duplicated or changed record');return {filename:download.name,exportKeys:Object.keys(data),history:JSON.parse(history)};
      });
      await step('workbench_navigation_and_unmount_cleanup',async()=>{
        qa.useSessionStore.setState({sourcePath:null,sourceMusicXML:null,targetMusicXML:null});qa.mount('workbench');await wait(()=>button('自動伴奏'),'workbench tab');click('自動伴奏');await wait(()=>button('載入示範'),'tab contents');click('載入示範');await wait(()=>field('主奏聲部')?.options?.length>=2,'workbench demo');set('排練模式','fixed');set('預備拍',1);await sleep(30);click('開始排練');await wait(()=>qa.audioEvents.some(e=>e.method==='schedule'),'navigation active');click('樂譜工作區');await wait(()=>qa.contexts.every(c=>c.state==='closed'),'navigation cleanup');
        if(host.querySelector('[data-testid=original-score-workspace]')?.closest('[hidden]'))throw Error('Score workspace stayed hidden');click('自動伴奏');await wait(()=>button('回到樂譜'),'return button');click('回到樂譜');click('音色分析');return {scoreReturn:true,timbreNavigation:true};
      });
      await step('legacy_player_handoff_stops_transport_and_output',async()=>{
        qa.startLegacyMeter();qa.mount('legacy');await wait(()=>host.querySelector('[data-testid=legacy-player]'),'legacy player');await sleep(100);
        if(!qa.useSessionStore.getState().tabs.length)qa.useSessionStore.getState().newTab();
        qa.useSessionStore.setState({sourcePath:'/qa/source.musicxml',sourceMusicXML:qa.DEMO_MUSIC_XML,targetMusicXML:null,countInBars:0});await sleep(50);
        const play=[...host.querySelector('[data-testid=legacy-player]').querySelectorAll('button')].find(b=>b.textContent.trim()==='▶');if(!play||play.disabled)throw Error('Legacy play unavailable');play.click();
        await wait(()=>qa.legacyState().transport==='started','legacy transport start');await wait(()=>qa.legacyState().level>.00001,'legacy signal');const before=qa.legacyState();
        click('自動伴奏');await wait(()=>qa.legacyState().transport==='stopped'&&qa.legacyState().active===null,'handoff transport stopped');await sleep(250);
        const after=qa.legacyState();if(after.level>.000001)throw Error('Legacy output still rings '+JSON.stringify(after));
        qa.stopLegacyMeter();qa.useSessionStore.setState({sourcePath:null,sourceMusicXML:null,targetMusicXML:null});return {before,after,source:'Actual legacy PlaybackControls/Tone synth with test-only MIDI engine response; muted Electron output, no samples network'};
      });
      await step('midi_input_requires_explicit_action_and_cleans_up',async()=>{
        qa.setLocale('zh-TW');qa.useSessionStore.setState({arrangement:{arrangement_id:'qa',name:'QA',source_id:'qa',players:[],assignments:[],target_musicxml:null}});qa.mount('editor');await sleep(80);
        if(qa.midi().calls.length)throw Error('Closed editor requested MIDI');qa.setEditorMeasure(1);await wait(()=>button('啟用 MIDI 輸入'),'explicit MIDI control');await sleep(80);if(qa.midi().calls.length)throw Error('Visible editor implicitly requested MIDI');
        const close=()=>{const b=[...host.querySelectorAll('button')].find(b=>/^(關閉|Close|閉じる)$/.test(b.textContent.trim()));if(!b)throw Error('Missing editor close');b.click();};
        qa.setMidiMode('pending');click('啟用 MIDI 輸入');await wait(()=>qa.midi().pending,'pending MIDI');close();await sleep(30);qa.resolveLateMidi();await sleep(50);
        if(qa.midi().accesses.some(a=>a.accessListeners||a.portListeners))throw Error('Late MIDI access attached after close');
        qa.setEditorMeasure(1);await wait(()=>button('啟用 MIDI 輸入'),'MIDI reopen');qa.setMidiMode('ready');click('啟用 MIDI 輸入');await wait(()=>button('停用 MIDI 輸入'),'MIDI connected');const connected=qa.midi();
        if(!connected.accesses.at(-1).portListeners)throw Error('Explicit MIDI did not subscribe');close();await sleep(50);const closed=qa.midi();
        if(closed.accesses.some(a=>a.accessListeners||a.portListeners)||closed.accesses.at(-1).portCloses<1)throw Error('Connected MIDI was not released');
        qa.setEditorMeasure(1);await wait(()=>button('啟用 MIDI 輸入'),'MIDI denial reopen');qa.setMidiMode('deny');click('啟用 MIDI 輸入');await wait(()=>host.textContent.includes('QA MIDI refused'),'MIDI denial error');close();
        if(qa.midi().calls.some(options=>options.sysex!==false))throw Error('MIDI requested SysEx');qa.useSessionStore.setState({arrangement:null});return {connected,closed,final:qa.midi(),realDeviceRequests:false};
      });
      qa.useSessionStore.setState({sourcePath:null,sourceMusicXML:null,targetMusicXML:null});qa.mount('workbench');await wait(()=>button('自動伴奏'),'final screenshot');click('自動伴奏');await wait(()=>button('載入示範'),'screenshot contents');click('載入示範');await sleep(200);
      return {checks,microphone:qa.microphone(),allContextsClosed:qa.contexts.every(c=>c.state==='closed'),contextCount:qa.contexts.length,history:localStorage.getItem('score-arranger.accompaniment.v1')};
    })()`);
    fs.writeFileSync(path.join(output, 'workspace.png'), (await win.webContents.capturePage()).toPNG());
    await run(`(async()=>{const summary=[...document.querySelectorAll('summary')].find(s=>s.textContent.includes('校對與室內樂'));summary?.click();const show=[...document.querySelectorAll('button')].find(b=>b.textContent==='顯示譜面對照');show?.click();for(let i=0;i<100&&!document.querySelector('[aria-label="待套用副本與註記"] svg');i++)await new Promise(r=>setTimeout(r,50));document.querySelector('.acc-revision')?.scrollIntoView({block:'start',behavior:'instant'});await new Promise(r=>setTimeout(r,500));})()`);
    fs.writeFileSync(path.join(output,'visual-score.png'),(await win.webContents.capturePage()).toPNG());
    win.setSize(800, 1000);
    await new Promise(resolve => setTimeout(resolve, 150));
    result.compactLayout = await run("({width:innerWidth,documentWidth:document.documentElement.scrollWidth,stageWidth:document.querySelector('.accompaniment-workspace')?.scrollWidth,stageClientWidth:document.querySelector('.accompaniment-workspace')?.clientWidth})");
    result.compactLayout.noHorizontalOverflow = result.compactLayout.documentWidth <= result.compactLayout.width && result.compactLayout.stageWidth <= result.compactLayout.stageClientWidth;
    fs.writeFileSync(path.join(output, 'workspace-compact.png'), (await win.webContents.capturePage()).toPNG());
    await run('window.accompanimentQa.unmount()');
    await win.reload();
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    result.historyReloaded = await run("localStorage.getItem('score-arranger.accompaniment.v1')");
    result.historyReloadMatches = result.history === result.historyReloaded;
    result.codeHashes = before;
    result.codeUnchanged = JSON.stringify(before) === JSON.stringify(codeHashes());
    result.environment = { host: os.hostname(), platform: process.platform, electron: process.versions.electron, chrome: process.versions.chrome, muted: true, physicalMicrophone: false, profile, base, project };
    result.events = events;
    fs.writeFileSync(path.join(output, 'ui-results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ output, checks: result.checks.map(({name,status,error}) => ({name,status,error})), historyReloadMatches: result.historyReloadMatches, allContextsClosed: result.allContextsClosed, permissions: events.permissionRequests }, null, 2));
    win.destroy();
    const failed = result.checks.some((check) => check.status !== 'pass') || !result.historyReloadMatches || !result.allContextsClosed || !result.codeUnchanged || events.permissionRequests.length > 0;
    app.exit(failed ? 1 : 0);
  } catch (error) {
    fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), stack: error.stack, events }, null, 2) + '\n');
    console.error(error); win?.destroy(); app.exit(1);
  }
});
