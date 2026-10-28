"""Summarize preserved experiment results; never changes product data."""
from pathlib import Path
import json,hashlib
ROOT=Path(__file__).resolve().parents[2]
D=ROOT/'docs/crepe-comparison-20261025'
E=Path(__file__).parent
rows=json.loads((D/'replay-seeded/summary.json').read_text())
lines=['# CREPE 隔離比較 — 2026-10-25','', '結論：本輪安裝與有界比較完成；**不建議直接接入或取代正式跟奏器**。full 在一段 Bach 改善，但獨立片段、G3 聲道與處理成本未達穩健替換條件。未改產品，未開麥克風、未上傳音訊。', '', '## 環境與來源', '', 'MBP 專用環境：`experiments/pitch-model-20261025/.venv`，Python 3.12.13。固定 torchcrepe 0.0.24、torch/torchaudio 2.11.0、librosa 0.11.0、numpy 1.26.4、scipy 1.13.1。40 個 wheel 共 266,788,283 bytes；venv 實佔 1,044,668 KiB，含 wheel/測試資料的 artifacts 331,500 KiB。此為落地檔案大小，未量測網路傳輸總量（含 pip 快取與 dry-run）。', '', '官方來源：https://pypi.org/project/torchcrepe/0.0.24/ 。完整來源 URL、SHA256 在 install-plan-pinned.json；requirements.lock 鎖定版本及 hash，wheels.json 記錄實際安裝檔。由官方 PyPI 下載後以 --no-index --require-hashes 安裝。最初無約束 resolver 結果未安裝；改固定相容 torch/torchaudio 版本。未更動系統 Python、舊 App/Matchmaker 環境或網路設定。', '', 'torchcrepe MIT、torch BSD-3-Clause、torchaudio BSD-2-Clause、librosa ISC；完整相依授權 metadata 與 wheel 內授權文字在 licenses-metadata.json 和 licenses/。tiny/full 權重來自套件內含資產，model-assets.json 保存 hash，無額外模型下載。pip check 通過。', '', '素材沿用 ../timbre-interpretation-20261023/sources.json（VSCO 小提琴 CC0：G3/A4/E5）和 ../real-classical-20261023/sources.json（John Garner Bach 錄音 CC BY 3.0，譜面獨立公版標示）。本輪未重新下載素材。sources.json 複製既有來源記錄，source-integrity.json 核對三份原始 WAV 的 hash。', '', '## 方法與分母', '', '18 個輸入 × 3 方法 = 54 次 replay：8 個真實持續音聲道/切段、6 個 16 小節 64 譜音的重建音訊情境、2 段自然 Bach（60 秒/20 秒）、靜音與雜訊各 2 秒。輸入合計 322.447 秒（重複聲道不代表獨立演奏）；真錄音為三個獨立持續音檔和兩段 Bach，持續音使用 G3 2–12 秒及 A4/E5 7–12 秒。重建音訊從 CC0 A4 樣本變調並加固定反射，不是自然演奏驗收。', '', '16 小節六情境為固定速、逐音減速、逐音加速、2 秒停頓、漏一音、停頓加漏音。沿用既有音訊生成公式和參考，不針對 holdout 調門檻。數值輸出保存所有失敗。Vitest 18/18 僅表示測試流程完成與計時有效，**不等於 18 個音樂能力驗收通過**。', '', '44.1k WAV 以僅使用過去樣本的 sample-and-hold 轉 48k；48k→16k 使用 63 tap 因果 FIR，延遲 0.646ms。CREPE 使用 1024 樣本 64ms 窗、20ms hop，weighted_argmax，不用 Viterbi/全曲平滑/置中補零。音高時間戳在窗中心，取得結果需等後半窗 32ms 加濾波延遲。Bach 沿用既有解碼 48k PCM，本次因果契約從該 PCM 輸入邊界開始，不包含 MP3 解碼延遲。', '', '固定 gate periodicity≥0.5、RMS≥0.003；periodicity 不當作校準機率。神經模型以二元有效證據餵給既有 follower，保留原始 periodicity。Pitchy 用既有 2048/48k 窗、clarity≥0.85；同一資料可用時刻比較，沒有刻意強迫不同估計器採相同窗長。自然錄音使用已知起點音的因果啟動，非自動任意位置定位。', '', 'numpy/torch 種子 20261025，避免套件 cents 解碼的隨機微擾。最初未固定種子資料保留 replay-initial；最終採 replay-seeded。批次推論只作離線效率，smoke 證明改變其他未來 batch 列不改當前列；實際逐幀成本另用 realtime.py 測量，不以批次吞吐冒充延遲。', '', '## 真持續音音高', '', '每格為 ±60 cents 正確幀 / 有效幀 / 總目標幀；檔名標示音高為名義參考，沒有精細實測 cents 真值。', '', '|輸入|Pitchy|tiny|full|','|---|---|---|---|']
for f in dict.fromkeys(r['fixture'] for r in rows if r['kind']=='real_isolated_note'):
 vals=[]
 for m in ['pitchy','tiny','full']:
  p=next(r['pitch'] for r in rows if r['fixture']==f and r['method']==m)
  vals.append(f"{p['within60Cents']}/{p['acceptedTargetFrames']}/{p['totalTargetFrames']}（八度錯 {p['octaveErrors']}）")
 lines.append('|'+f+'|'+'|'.join(vals)+'|')
lines+=['', 'G3 2–7 秒左聲道 tiny 多數落在第三泛音（約 MIDI 74，非僅八度錯），full 右聲道卻出現八度誤判。這表示更大型模型並非可靠修復。保留原聲道，不能以挑右聲道或混平均掩蓋失敗。', '', '## 已知時序：位置與起音', '', '位置 P95 僅計 tracking 狀態，quarter 為四分音符拍；起音誤差僅計已確認且實際發聲的音，分母列出漏確認，不能解讀為全音符平均。', '', '|情境/方法|最後狀態|位置 P95 拍|確認起音/發聲音|起音平均/最大 ms|','|---|---|---|---|---|']
for r in rows:
 if not r['knownTiming']:continue
 k=r['knownTiming'];lines.append(f"|{r['fixture']}/{r['method']}|{r['final']}|{k['p95QuarterError']:.4f}|{k['confirmedPerformedOnsets']}/{k['performedNotes']}|{k['meanAbsoluteOnsetSeconds']*1000:.2f}/{k['maxAbsoluteOnsetSeconds']*1000:.2f}|")
lines+=['', '三方法六情境均到達 ended，無 hold；不代表所有音都確認成功。停頓/漏音仍有未確認起音。recovery.json 列出停頓後第一個 tracking 時刻、音高涵蓋及追蹤狀態分布；本次停頓後第一個 tracking：Pitchy 564ms、tiny/full 584ms（兩個停頓情境相同）；這是重建資料的恢復測試，非真琴失鎖重入。', '', '## 自然 Bach：保留失敗', '', '|片段/方法|首次 hold 秒|原因|估計小節差均值/比較點|','|---|---|---|---|']
for r in rows:
 if r['kind']!='natural_performance':continue
 h=r['firstHold'];d=r['estimatedNaturalDiagnostic'];lines.append(f"|{r['fixture']}/{r['method']}|{h['time']:.3f}|{h['reason']}|{d['meanAbsoluteMeasureDifference']:.3f}/{d['points']}|")
lines+=['', '上述小節標註是既有自動估計，**不是人工逐音真值，不報自然音高/起音準確率**；反覆小節號亦非唯一 occurrence 距離。mov2 full 的較低估計差只支持繼續研究，不能抵銷 mov6 holdout 退步。自然片段均未從 hold 自動恢復，不能宣稱可靠重新接回。64ms 窗跨起音與裝飾音、雙音、參考版本及跟奏器單候選假設仍會影響結果，本輪不把它們武斷歸因為模型單一問題。', '', '## 逐幀實時計時', '', '5 秒檔案，以牆鐘按 20ms 到達節奏逐幀處理，每組 247 幀，非麥克風、非閉迴路伴奏。下表完成落後從 PCM 窗已可取得算起，**另加約 32.646ms 窗中心到可取得延遲**；未含音訊驅動、IPC、合成器/輸出延遲。MPS 只作這段效能探針，未完整重跑所有素材音高驗收。', '', '|裝置/模型|計算 P50/P95 ms|完成落後 P95/最大 ms|','|---|---|---|']
for r in json.loads((D/'realtime.json').read_text()):
 s=r['summary'];c=s['computeMs'];l=s['completeLagMs'];lines.append(f"|{s['device']}/{s['model']}|{c['p50']:.2f}/{c['p95']:.2f}|{l['p95']:.2f}/{l['max']:.2f}|")
lines+=['', 'tiny CPU 可負擔本次短探針；full CPU 產生佇列累積，MPS 降低成本但仍有尖峰。短探針不等於長時間穩定或 App 同時渲染譜面時的效能保證。smoke.json 的兩模型 import/有限輸出/未來 batch 獨立/官方 predict API 等價均通過；已知 440Hz 頻率估計亦保留。', '', '## 決策與剩餘驗收', '', '不接入產品預設，也不以提高 timeout 換取存活秒數。可保留 full 作離線診斷候選；若後續產品實驗獲授權，優先研究保留多個音高候選的因果時序定位、譜面約束與安全重入，而非用單一 CREPE top pitch 替換。需獨立單音連奏資料及核對過的音符/起音，才能區分起音、泛音與譜本責任；目前可證明的是此直接 adapter 不足以完成第 6 項。', '', '本輪無外部阻擋。1–5 功能未修改/未重跑；不能把先前產品測試算成本輪通過。第 6 項仍實驗關閉，未完成自然演奏可靠性驗收。實體麥克風、使用者琴、喇叭回灌與閉迴路 MIDI 延遲均未測。未來最小真琴驗收：使用者明確啟動收音、戴耳機、已校對 16 小節單音分譜，依固定速/漸慢/加速/停2秒/漏1音/重新進入逐項演奏，保存經同意的標註與輸入輸出時間戳；不能由本輪網路錄音取代。', '', '## 重現', '', '在專案根目錄執行（不要覆寫既有結果；輸出名稱換成新名稱）：', '', '```sh', 'experiments/pitch-model-20261025/.venv/bin/python -m pip check', 'SCORE_CREPE_RUN=replicate SCORE_CREPE_THREADS=4 experiments/pitch-model-20261025/.venv/bin/python experiments/pitch-model-20261025/infer.py', 'SCORE_CREPE_PREDICTIONS=predictions-replicate SCORE_CREPE_REPLAY_OUTPUT=docs/crepe-comparison-20261025/replay-replicate node_modules/.bin/vitest run --config experiments/pitch-model-20261025/vitest.config.ts', '```', '', '全新環境用 Python 3.12 建 venv，從官方 PyPI 依 requirements.lock 執行 pip download --only-binary=:all: --require-hashes，再由 wheelhouse 執行 pip install --no-index --find-links=<wheelhouse> --require-hashes -r requirements.lock。prepare.py 只可在不存在的 fixtures 目錄生成；infer.py/replay runner 拒絕已存在的指定輸出。smoke.py/realtime.py 固定輸出檔名，若重跑應先改為新檔名以保留基準。', '', '修改範圍只有 experiments/pitch-model-20261025/ 與 docs/crepe-comparison-20261025/；未更動 App 功能、使用者歷史、來源錄音、其他專案。']
(D/'README.md').write_text('\n'.join(lines)+'\n')
recovery=[]
manifest=json.loads((E/'artifacts/fixtures/manifest.json').read_text())
for r in rows:
 if r['kind']!='rendered_known_score':continue
 fixture=next(f for f in manifest if f['name']==r['fixture']);trace=json.loads((D/'replay-seeded'/f"{r['method']}-{r['fixture']}.json").read_text())['trace']
 resume=fixture['notes'][16]['onset'] if 'pause' in r['fixture'] else None
 first=next((t for t in trace if resume is not None and t['time']>=resume and t['status']=='tracking'),None)
 recovery.append({'fixture':r['fixture'],'method':r['method'],'resumeTruthSeconds':resume,'firstTrackingAfterResumeSeconds':first['time'] if first else None,'trackingDelaySeconds':first['time']-resume if first else None,'pitch':r['pitch'],'counts':r['counts'],'firstHold':r['firstHold']})
(D/'recovery.json').write_text(json.dumps(recovery,indent=2))
source=json.loads((ROOT/'docs/timbre-interpretation-20261023/sources.json').read_text());checks=[]
for s in source:
 p=ROOT/'src/renderer/timbre/reference-audio'/s['file'];actual=hashlib.sha256(p.read_bytes()).hexdigest();checks.append({'file':str(p.relative_to(ROOT)),'sha256':actual,'matchesRecordedSource':actual==s['sha256']});assert actual==s['sha256']
(D/'source-integrity.json').write_text(json.dumps(checks,indent=2))
(D/'sources.json').write_text(json.dumps({'vsco':source,'bachPriorProvenance':json.loads((ROOT/'docs/real-classical-20261023/sources.json').read_text()),'newDownloads':False},indent=2))
(D/'acceptance.json').write_text(json.dumps({'installation':'pass','smoke':'pass, 2 models','replayHarness':'18/18 executed, 54 method-fixture combinations; not accuracy acceptance','known16BarScenarios':'6/6 ended for each method, onset misses retained','naturalPerformance':'fail for reliable following/reentry','isolatedPitchReplacement':'fail, independent G3 regressions','cpuTinyTiming':'bounded short probe passed budget','cpuFullTiming':'queue backlog','mpsFullTiming':'short probe only, spikes; full accuracy not repeated','productIntegration':'no-go','physicalMicrophone':'not tested','productFilesModified':False},indent=2))
print('report generated')
