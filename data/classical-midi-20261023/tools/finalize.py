from pathlib import Path
import json,re,html,hashlib,collections,csv,zipfile
from inspect_midi import inspect
ROOT=Path(__file__).resolve().parents[1];p=ROOT/'manifest.json';m=json.loads(p.read_text());files=m['files']
composer_names={'BachJS':'J. S. Bach','MozartWA':'W. A. Mozart','HaydnFJ':'F. J. Haydn','HandelGF':'G. F. Handel'}
for f in files:
 ident=re.search(r'id=(\d+)',f['source_url'])[1];page=(ROOT/'evidence'/f'piece-{ident}.html').read_text();ly=ROOT/'evidence'/f'piece-{ident}.ly';source=ly.read_text() if ly.exists() else ''
 def field(name):
  x=re.search(r'<b>'+re.escape(name)+r':</b>\s*(.*?)</td>',page,re.S);return html.unescape(re.sub('<[^>]+>','',x[1])).strip() if x else None
 f['composer_name']=composer_names[f['composer']];f['midi_editor_or_typesetter']=field('Maintainer');f['source_edition']=field('Source');f['catalogue']=f['catalogue'] or None
 f['movement']=None
 mt=re.search(r'\bpiece\s*=\s*"([^"]+)"',source)
 if mt:f['movement']=mt[1].strip()
 if ident=='2218':f['movement']='IV. Menuetto';f['content_note']='來源標題為全四重奏，但 score.ly 只啟用第四樂章 MIDI；不得當完整五樂章。'
 if ident=='900':f['movement']='I. Allegro'
 if f['composer']=='HaydnFJ' and 'XVI:27' in (f['catalogue'] or ''):f['movement']=f['title'].split(' - ')[-1]
 if 'fragment' in f['title']:f['content_note']='來源明示片段，非完整作品。'
 if '1087' in (f['catalogue'] or ''):f['movement']=f['title'].replace('14 Canons - ','Canon ')
 if ident=='149':f['content_note']='Aylesford Pieces 中的 Ouvertüre；來源未提供 HWV 目錄號，未自行猜測。';f['movement']='Ouvertüre'
 if not f['movement']:f['movement']=f['title']
 lic=f['license'];version=re.search(r'(\d\.\d)',lic)
 f['license_url']='https://www.mutopiaproject.org/legal.html#publicdomain' if lic=='Public Domain' else 'https://creativecommons.org/licenses/'+('by-sa/' if 'ShareAlike' in lic else 'by/')+version[1]+'/'
 f['attribution']=f"{f['composer_name']} — {f['title']}; MIDI/typesetting: {f['midi_editor_or_typesetter']}; Mutopia: {f['source_url']}; {lic}: {f['license_url']}; 原始檔未修改。"
 f['validation']=inspect(ROOT/f['relative_path']);f['musical_unit_type']='卡農' if '1087' in (f['catalogue'] or '') else '片段' if 'fragment' in f['title'] else '序曲' if ident=='149' else '樂章'
 f['work_key']=f['composer']+':'+(f['catalogue'] or 'Aylesford-Ouverture-unidentified-HWV')
 f['quality_notes']=['未經完整聆聽或逐音校勘；時長依原始 MIDI tempo 計算，速度不代表建議演奏速度。']
 if f['instrumentation_source']=='for Violine':f['ensemble_category']='小提琴獨奏'
 elif f['instrumentation_source']=='for Cello':f['ensemble_category']='大提琴獨奏'
 elif 'String Quartet' in f['instrumentation_source'] or 'Violins, Viola and Cello' in f['instrumentation_source']:f['ensemble_category']='弦樂四重奏（來源標示）'
 elif 'Piano' in f['instrumentation_source']:f['ensemble_category']='鍵盤（鋼琴／大鍵琴）'
 else:f['ensemble_category']='弦樂二重奏（來源標示）'
 if ident=='1453':
  f['instrumentation_verified']='抽樣核對來源 .ly 兩個 Staff 與各聲部前八音：小提琴 D4 E4 F#4 G4 B4 A4 G4 D5；中提琴 G4 F#4 E4 D4 B3 C4 D4 G3。未完整逐音校勘。'
  f['part_separation_verified']='抽樣確認：track 1/channel 2 小提琴、track 2/channel 3 中提琴；起音 offset 分別 5、1 四分音符，與 .ly 休止一致。'
 if ident in ['900','2218']:f['quality_notes'].append('music21 高階譜面轉換抽樣出現同種樂器聲部疑似混合的表徵；原 MIDI 軌道／通道分開，App 匯入後需核對，尚未定位原因。')
existing=json.loads((ROOT/'existing-inventory.json').read_text())
summary={'files':len(files),'work_groups':len(set(f['work_key'] for f in files)),'work_groups_note':'按目錄號／來源身份合併；含兩個 Mozart 片段、Handel 未知 HWV 的來源作品組，不代表 13 首完整作品。','musical_units':dict(collections.Counter(f['musical_unit_type'] for f in files)),'composers':dict(collections.Counter(f['composer_name'] for f in files)),'ensembles':dict(collections.Counter(f['ensemble_category'] for f in files)),'licenses':dict(collections.Counter(f['license'] for f in files)),'existing_project_midis':len(existing),'existing_test_data_midis':sum(x['path'].startswith('test-data/') for x in existing),'existing_build_fixture_midis':sum(x['path'].startswith('engine/build-pyi/') for x in existing),'duplicates_existing':sum(bool(f['duplicate_existing']) for f in files),'duplicates_new':sum(bool(f['duplicate_new']) for f in files),'all_valid':all(f['validation']['valid'] for f in files)}
m['summary']=summary;m['fingerprint_method']='音高、起音與時值的多重集合，依四分音符正規化；忽略通道、分軌、速度及力度。只辨識完全一致音符集合，非模糊同曲辨識；不同演奏／改編不自動刪。';m['inventory_scope']='專案所有 .mid/.midi（含 build 夾），排除 node_modules、.venv、.git 與本批資料；未掃使用者歷史或外部個人目錄。';p.write_text(json.dumps(m,ensure_ascii=False,indent=2)+'\n')
with (ROOT/'catalog.csv').open('w',newline='') as out:
 keys=['relative_path','composer_name','title','catalogue','movement','ensemble_category','instrumentation_source','midi_editor_or_typesetter','license','license_url','source_url','midi_url'];w=csv.DictWriter(out,fieldnames=keys);w.writeheader();w.writerows({k:f[k] for k in keys} for f in files)
lines=['# 古典 MIDI 獨立曲庫（2026-10-23）','','本批只新增資料與索引；未修改程式、設定、全域曲庫或使用者測量歷史。','','## 實際數量','',f"40 個有效 MIDI／13 個來源作品組：32 個具名樂章、5 首卡農、2 個原作片段、1 首序曲。不是 40 首完整作品。既有專案 MIDI {len(existing)} 個（測試資料 4、打包工具 fixture 23）；hash 與正規化音符指紋均無既有或批內重複。依賴套件與使用者外部資料不在盤點範圍。",'', '作曲家：'+str(summary['composers']),'','編制：'+str(summary['ensembles']),'','授權：'+str(summary['licenses']),'','## 使用方式','','App「匯入」選 originals/ 中的 .mid，或拖入主視窗。現有匯入路由支援 MIDI；無須改程式。這批不會自動出現在既有「曲庫」對話框；之後可另開工作項目把此 manifest 映射到 repertoireCatalog／遠端 manifest，先保持隔離。未在執行中的 App 實際匯入，以免寫入歷史或干擾另一 session。','','想測小提琴＋中提琴，可先試 BachJS-1453-bwv-1087-03.mid（BWV 1087 Canon 3），這是短卡農，不是 K.423。原始檔仍包含兩個聲部，沒有產生僅中提琴伴奏檔；是否可在 App 分別靜音，須依目前 UI 功能操作。K.423 本批沒有收錄。','','## 品質與授權','','所有原檔通過自訂 SMF 結構、VLQ、軌道、正時序、非空、NoteOn/Off 配對檢查，並由已安裝 music21 獨立讀取且核對音符數；完整資訊在 manifest.json。所有下載原檔保留 SHA-256。tempo/time signature 未指定時不捏造，tempo 以標準預設計算並標記。','','BWV 1087 Canon 3 已比對來源 LilyPond 的兩個 Staff、休止與前八音，確認抽樣分離。BWV 1001 Adagio 已核對來源標題與開頭 G5/G3/D4/Bb4 和弦。其餘編制與分軌完整正確性標未知，GM program 與多軌不能當驗證。未完整聆聽或逐音校勘。','','海頓 Op.1 No.4 官方單一 MIDI 實際僅第四樂章 Menuetto：來源 score.ly 其餘四章皆註解，已記入各檔。莫札特 K.375g 與 K6 deest 本來即片段；Handel 序曲來自 Aylesford Pieces，HWV 未知。來源預設 tempo 有些很慢，勿當建議演奏速度。K.525／海頓四重奏的 music21 高階譜面抽樣有同種樂器聲部疑似混合表徵，原 MIDI 通道分開；App 匯入後需再核對，未改動匯入程式。','','來源是 Mutopia 直接提供、由 LilyPond 產生的 MIDI；本批沒有 MusicXML→MIDI 轉檔，也不是人類演奏錄製。逐曲頁與 Mutopia 授權頁皆已保存；作品公版與製檔授權分開核對。全部允許本地使用與商業再散布（有條件）；無僅非商用檔。CC BY 須署名／授權連結；CC BY-SA 改作須同授權，勿把整批一概標成專案 GPL。逐檔署名在 ATTRIBUTION.md 及 manifest。來源無品質保證；正式隨產品封裝時保留署名、授權與修改說明。','','## 索引','','| 檔案 | 作曲家／作品／樂章 | 秒 | 編制（來源） | 授權 |','|---|---|---:|---|---|']
for f in files:lines.append(f"| [{Path(f['relative_path']).name}]({f['relative_path']}) | {f['composer_name']} {f['catalogue'] or 'HWV 未知'} · {f['movement']} | {f['validation']['duration_seconds']} | {f['instrumentation_source']} | [{f['license']}]({f['source_url']}) |")
lines+=['','## 證據與重現','','manifest.json：完整機器索引；catalog.csv：精簡試算表索引；existing-inventory.json：既有檔案唯讀盤點；evidence/：逐曲網頁、授權頁、可取得的 LilyPond 與 music21 驗證。tools/ 為獨立蒐集／檢查腳本，不屬 App 執行路徑；acquire.py 會再下載，勿當純檢查執行。指紋忽略速度／力度／分軌，只找完全相同樂音集合，不保證識別所有同曲變體。未自動刪除不同版本。','','Vivaldi 搜尋結果目前以人聲與管弦伴奏為主，未為填數收錯編制；本批 Vivaldi 0。候選清單只供研究，不表示均已下載或驗證。無登入、付費、安裝、推送、上傳或發布。']
(ROOT/'README.md').write_text('\n'.join(lines)+'\n');(ROOT/'ATTRIBUTION.md').write_text('# 逐檔署名與製檔授權\n\n'+ '\n\n'.join('## '+Path(f['relative_path']).name+'\n\n'+f['attribution'] for f in files)+'\n')
# Hash all downloaded evidence and raw music, separately from generated indexes.
entries=[]
for d in ['originals','evidence']:
 for q in sorted((ROOT/d).iterdir()):
  if q.is_file():entries.append(hashlib.sha256(q.read_bytes()).hexdigest()+'  '+str(q.relative_to(ROOT)))
(ROOT/'SHA256SUMS').write_text('\n'.join(entries)+'\n');print(json.dumps(summary,ensure_ascii=False,indent=2))
