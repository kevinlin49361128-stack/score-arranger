/* Render an existing public-domain score to one clean PDF; no synthesized audio. */
const { app, BrowserWindow }=require('electron');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const data=path.resolve(__dirname,'../../test-data/real-classical-20261023');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-real-pdf-')));
app.whenReady().then(async()=>{
 try{
  const {default:factory}=await import('verovio/wasm');const {VerovioToolkit}=await import('verovio/esm');
  const toolkit=new VerovioToolkit(await factory());toolkit.setOptions({pageWidth:2100,pageHeight:2970,scale:40,breaks:'auto',footer:'none'});
  toolkit.loadData(fs.readFileSync(path.join(data,'violin-first4-reference.musicxml'),'utf8'));
  if(toolkit.getPageCount()!==1)throw Error('Expected one fixture page');
  const svg=toolkit.renderToSVG(1),html=path.join(data,'violin-first4.html');
  fs.writeFileSync(html,'<!doctype html><meta charset="utf-8"><style>@page{size:A4;margin:0}body{margin:0}svg{width:210mm;height:297mm}</style>'+svg);
  const win=new BrowserWindow({show:false,width:1000,height:1414,webPreferences:{sandbox:true,contextIsolation:true}});
  // Restrict to the single music-bearing page; Chromium may append a blank
  // page because of mm-to-pixel rounding at the A4 boundary.
  await win.loadFile(html);const pdf=await win.webContents.printToPDF({printBackground:true,preferCSSPageSize:true,pageRanges:'1'});
  fs.writeFileSync(path.join(data,'violin-first4.pdf'),pdf);
  fs.writeFileSync(path.join(data,'violin-first4.png'),(await win.webContents.capturePage()).toPNG());
  console.log('Rendered first 4 measures, 1 clean digital page');win.destroy();app.exit(0);
 }catch(error){console.error(error);app.exit(1);}
});
