/* Replay the frozen detected frames; never change the recording or timing labels. */
const {app,BrowserWindow}=require('electron');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const root=path.resolve(__dirname,'../..'),report=path.join(root,'docs/real-classical-fixes-20261023'),data=path.join(root,'test-data/real-classical-20261023');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-fixes-replay-')));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true}});
 try{
  await win.loadURL('http://127.0.0.1:5173/');
  const input=JSON.parse(fs.readFileSync(path.join(report,'comparison-initial.json')));
  for(const track of input.tracks){track.reference=JSON.parse(fs.readFileSync(path.join(data,`follow-mov${track.movement}.json`)));track.arrangement=JSON.parse(fs.readFileSync(path.join(data,`fixes/arrangement-mov${track.movement}.json`)));}
  const result=await win.webContents.executeJavaScript(`(async()=>{
   const {OnlineScoreFollower:Before}=await import('/@fs/${data}/fixes/onlineFollower.baseline.ts');
   const {OnlineScoreFollower:After}=await import('/utils/onlineFollower.ts');const {prepareFollowMelody}=await import('/utils/scoreFollower.ts');
   const tracks=${JSON.stringify(input.tracks)};
   return tracks.map(track=>{
    const run=(Follower,melody,oracle=false)=>{
     const follower=new Follower(melody),trace=[];let hint=1,lastTruth=-1;
     for(const sample of track.frames){const t=sample.t/1000,truthIndex=track.reference.notes.findIndex(n=>t>=n.start&&t<n.end),truth=track.reference.notes[truthIndex];
      const input=oracle?{...sample,midi:truth?.midi??null,clarity:truth?1:0,onset:truthIndex!==lastTruth}:sample;lastTruth=truthIndex;
      const position=follower.update([input],hint);if(position.confidence>=.5)hint=position.measure;
      if(Math.floor(t*30)%30===0)trace.push({t,measure:position.measure,confidence:position.confidence,referenceMeasure:truth?.measure??null});
     }
     const score=until=>{const rows=trace.filter(r=>r.t<until&&r.referenceMeasure!==null),errors=rows.map(r=>Math.abs(r.measure-r.referenceMeasure));return {positions:rows.length,absoluteMeasureErrorMean:errors.reduce((a,b)=>a+b,0)/rows.length,withinOneMeasure:errors.filter(v=>v<=1).length};};
     return {all60:score(60),prefix:score(track.firstRepeat),trace};
    };
    const plan=prepareFollowMelody(track.arrangement,true),raw=track.reference.unexpanded;
    const expandedEqual=plan.melody.length===track.reference.notes.length&&plan.melody.every((n,i)=>n.midi===track.reference.notes[i].midi&&n.measure===track.reference.notes[i].measure);
    return {movement:track.movement,frameCount:track.frames.length,firstRepeat:track.firstRepeat,repeatWarning:plan.warning,planNotes:plan.melody.length,planMatchesReferenceOrder:expandedEqual,
     sameSinglePass:{before:run(Before,raw),after:run(After,raw)},sameRepeatPlan:{before:run(Before,plan.melody),after:run(After,plan.melody)},
     productBefore:run(Before,raw),productAfter:run(After,plan.melody),oracleBefore:run(Before,raw,true),oracleAfter:run(After,plan.melody,true)};
   });
  })()`);
  fs.writeFileSync(path.join(report,'follower-comparison.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result.map(r=>({...r,sameSinglePass:{before:r.sameSinglePass.before.all60,after:r.sameSinglePass.after.all60},sameRepeatPlan:{before:r.sameRepeatPlan.before.all60,after:r.sameRepeatPlan.after.all60},productBefore:r.productBefore.all60,productAfter:r.productAfter.all60,oracleBefore:r.oracleBefore.prefix,oracleAfter:r.oracleAfter.prefix})),null,2));
  win.destroy();app.exit(0);
 }catch(error){console.error(error);win.destroy();app.exit(1);}
});
