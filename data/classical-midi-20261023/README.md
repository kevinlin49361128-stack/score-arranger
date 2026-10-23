# 古典 MIDI 獨立曲庫（2026-10-23）

本批只新增資料與索引；未修改程式、設定、全域曲庫或使用者測量歷史。

## 實際數量

40 個有效 MIDI／13 個來源作品組：32 個具名樂章、5 首卡農、2 個原作片段、1 首序曲。不是 40 首完整作品。既有專案 MIDI 27 個（測試資料 4、打包工具 fixture 23）；hash 與正規化音符指紋均無既有或批內重複。依賴套件與使用者外部資料不在盤點範圍。

作曲家：{'J. S. Bach': 32, 'W. A. Mozart': 3, 'F. J. Haydn': 4, 'G. F. Handel': 1}

編制：{'大提琴獨奏': 3, '弦樂四重奏（來源標示）': 3, '小提琴獨奏': 24, '弦樂二重奏（來源標示）': 4, '鍵盤（鋼琴／大鍵琴）': 6}

授權：{'Creative Commons Attribution-ShareAlike 3.0': 32, 'Public Domain': 7, 'Creative Commons Attribution 4.0': 1}

## 使用方式

App「匯入」選 originals/ 中的 .mid，或拖入主視窗。現有匯入路由支援 MIDI；無須改程式。這批不會自動出現在既有「曲庫」對話框；之後可另開工作項目把此 manifest 映射到 repertoireCatalog／遠端 manifest，先保持隔離。未在執行中的 App 實際匯入，以免寫入歷史或干擾另一 session。

想測小提琴＋中提琴，可先試 BachJS-1453-bwv-1087-03.mid（BWV 1087 Canon 3），這是短卡農，不是 K.423。原始檔仍包含兩個聲部，沒有產生僅中提琴伴奏檔；是否可在 App 分別靜音，須依目前 UI 功能操作。K.423 本批沒有收錄。

## 品質與授權

所有原檔通過自訂 SMF 結構、VLQ、軌道、正時序、非空、NoteOn/Off 配對檢查，並由已安裝 music21 獨立讀取且核對音符數；完整資訊在 manifest.json。所有下載原檔保留 SHA-256。tempo/time signature 未指定時不捏造，tempo 以標準預設計算並標記。

BWV 1087 Canon 3 已比對來源 LilyPond 的兩個 Staff、休止與前八音，確認抽樣分離。BWV 1001 Adagio 已核對來源標題與開頭 G5/G3/D4/Bb4 和弦。其餘編制與分軌完整正確性標未知，GM program 與多軌不能當驗證。未完整聆聽或逐音校勘。

海頓 Op.1 No.4 官方單一 MIDI 實際僅第四樂章 Menuetto：來源 score.ly 其餘四章皆註解，已記入各檔。莫札特 K.375g 與 K6 deest 本來即片段；Handel 序曲來自 Aylesford Pieces，HWV 未知。來源預設 tempo 有些很慢，勿當建議演奏速度。K.525／海頓四重奏的 music21 高階譜面抽樣有同種樂器聲部疑似混合表徵，原 MIDI 通道分開；App 匯入後需再核對，未改動匯入程式。

來源是 Mutopia 直接提供、由 LilyPond 產生的 MIDI；本批沒有 MusicXML→MIDI 轉檔，也不是人類演奏錄製。逐曲頁與 Mutopia 授權頁皆已保存；作品公版與製檔授權分開核對。全部允許本地使用與商業再散布（有條件）；無僅非商用檔。CC BY 須署名／授權連結；CC BY-SA 改作須同授權，勿把整批一概標成專案 GPL。逐檔署名在 ATTRIBUTION.md 及 manifest。來源無品質保證；正式隨產品封裝時保留署名、授權與修改說明。

## 索引

| 檔案 | 作曲家／作品／樂章 | 秒 | 編制（來源） | 授權 |
|---|---|---:|---|---|
| [BachJS-1494-bwv-1012-1.mid](originals/BachJS-1494-bwv-1012-1.mid) | J. S. Bach BWV 1012 · 1. Prélude | 623.5 | for Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1494) |
| [BachJS-1503-bwv-1012-2.mid](originals/BachJS-1503-bwv-1012-2.mid) | J. S. Bach BWV 1012 · 2. Allemande | 80.25 | for Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1503) |
| [BachJS-1504-bwv-1012-3.mid](originals/BachJS-1504-bwv-1012-3.mid) | J. S. Bach BWV 1012 · 3. Courante | 216.0 | for Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1504) |
| [MozartWA-900-eine-kleine-nachtmusik-mvt1.mid](originals/MozartWA-900-eine-kleine-nachtmusik-mvt1.mid) | W. A. Mozart KV 525 · I. Allegro | 319.583 | for String Quartet: Violins, Viola, Cello or Double Bass | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=900) |
| [HaydnFJ-2218-op1_4.mid](originals/HaydnFJ-2218-op1_4.mid) | F. J. Haydn Op. 1 No. 4 · IV. Menuetto | 74.571 | for String Quartet | [Creative Commons Attribution 4.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=2218) |
| [BachJS-1429-bwv-1001_1.mid](originals/BachJS-1429-bwv-1001_1.mid) | J. S. Bach BWV 1001 · 1. Adagio | 88.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1429) |
| [BachJS-1438-bwv-1001_2.mid](originals/BachJS-1438-bwv-1001_2.mid) | J. S. Bach BWV 1001 · 2. Fuga | 376.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1438) |
| [BachJS-1448-bwv-1001_3.mid](originals/BachJS-1448-bwv-1001_3.mid) | J. S. Bach BWV 1001 · 3. Siciliano | 115.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1448) |
| [BachJS-1439-bwv-1001_4.mid](originals/BachJS-1439-bwv-1001_4.mid) | J. S. Bach BWV 1001 · 4. Presto | 204.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1439) |
| [BachJS-1449-bwv-1003_1.mid](originals/BachJS-1449-bwv-1003_1.mid) | J. S. Bach BWV 1003 · 1. Grave | 92.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1449) |
| [BachJS-1455-bwv-1003_2.mid](originals/BachJS-1455-bwv-1003_2.mid) | J. S. Bach BWV 1003 · 2. Fuga | 578.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1455) |
| [BachJS-1456-bwv-1003_3.mid](originals/BachJS-1456-bwv-1003_3.mid) | J. S. Bach BWV 1003 · 3. Andante | 87.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1456) |
| [BachJS-1457-bwv-1003_4.mid](originals/BachJS-1457-bwv-1003_4.mid) | J. S. Bach BWV 1003 · 4. Allegro | 232.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1457) |
| [BachJS-1423-bwv-1004_1.mid](originals/BachJS-1423-bwv-1004_1.mid) | J. S. Bach BWV 1004 · 1. Allemande | 128.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1423) |
| [BachJS-1424-bwv-1004_2.mid](originals/BachJS-1424-bwv-1004_2.mid) | J. S. Bach BWV 1004 · 2. Courante | 162.25 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1424) |
| [BachJS-1427-bwv-1004_3_sarabanda.mid](originals/BachJS-1427-bwv-1004_3_sarabanda.mid) | J. S. Bach BWV 1004 · III. Sarabanda | 90.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1427) |
| [BachJS-1428-bwv-1004_4_giga.mid](originals/BachJS-1428-bwv-1004_4_giga.mid) | J. S. Bach BWV 1004 · IV. Giga | 133.333 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1428) |
| [BachJS-1426-bwv-1004_5.mid](originals/BachJS-1426-bwv-1004_5.mid) | J. S. Bach BWV 1004 · 5. Chaconne | 770.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1426) |
| [BachJS-1458-bwv-1005_1.mid](originals/BachJS-1458-bwv-1005_1.mid) | J. S. Bach BWV 1005 · 1. Adagio | 141.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1458) |
| [BachJS-1466-bwv-1005_2.mid](originals/BachJS-1466-bwv-1005_2.mid) | J. S. Bach BWV 1005 · 2. Fuga | 1418.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1466) |
| [BachJS-1467-bwv-1005_3.mid](originals/BachJS-1467-bwv-1005_3.mid) | J. S. Bach BWV 1005 · 3. Largo | 84.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1467) |
| [BachJS-1468-bwv-1005_4.mid](originals/BachJS-1468-bwv-1005_4.mid) | J. S. Bach BWV 1005 · 4. Allegro Assai | 306.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1468) |
| [BachJS-1469-bwv-1006_1.mid](originals/BachJS-1469-bwv-1006_1.mid) | J. S. Bach BWV 1006 · 1. Preludio | 413.5 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1469) |
| [BachJS-1470-bwv-1006_2.mid](originals/BachJS-1470-bwv-1006_2.mid) | J. S. Bach BWV 1006 · 2. Loure | 145.5 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1470) |
| [BachJS-1471-bwv-1006_3.mid](originals/BachJS-1471-bwv-1006_3.mid) | J. S. Bach BWV 1006 · 3. Gavotte en Rondeau | 404.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1471) |
| [BachJS-1472-bwv-1006_4.mid](originals/BachJS-1472-bwv-1006_4.mid) | J. S. Bach BWV 1006 · 4. Menuet I | 102.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1472) |
| [BachJS-1473-bwv-1006_5.mid](originals/BachJS-1473-bwv-1006_5.mid) | J. S. Bach BWV 1006 · 5. Menuet II | 96.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1473) |
| [BachJS-1474-bwv-1006_6.mid](originals/BachJS-1474-bwv-1006_6.mid) | J. S. Bach BWV 1006 · 6. Bourrée | 145.0 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1474) |
| [BachJS-1475-bwv-1006_7.mid](originals/BachJS-1475-bwv-1006_7.mid) | J. S. Bach BWV 1006 · 7. Gigue | 96.5 | for Violine | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1475) |
| [BachJS-1451-bwv-1087-01.mid](originals/BachJS-1451-bwv-1087-01.mid) | J. S. Bach BWV 1087 · Canon 1 | 34.0 | for Viola and Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1451) |
| [BachJS-1452-bwv-1087-02.mid](originals/BachJS-1452-bwv-1087-02.mid) | J. S. Bach BWV 1087 · Canon 2 | 34.0 | for Viola and Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1452) |
| [BachJS-1453-bwv-1087-03.mid](originals/BachJS-1453-bwv-1087-03.mid) | J. S. Bach BWV 1087 · Canon 3 | 26.0 | for Violin and Viola | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1453) |
| [BachJS-1454-bwv-1087-04.mid](originals/BachJS-1454-bwv-1087-04.mid) | J. S. Bach BWV 1087 · Canon 4 | 22.0 | for Violin and Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1454) |
| [BachJS-1434-bwv-1087-05.mid](originals/BachJS-1434-bwv-1087-05.mid) | J. S. Bach BWV 1087 · Canon 5 | 26.0 | for Violins, Viola and Cello | [Creative Commons Attribution-ShareAlike 3.0](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1434) |
| [HaydnFJ-185-hob-xvi-27-i-allegro-con-brio.mid](originals/HaydnFJ-185-hob-xvi-27-i-allegro-con-brio.mid) | F. J. Haydn Hob. XVI:27 · Allegro con brio | 142.75 | for Harpsichord, Piano | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=185) |
| [HaydnFJ-186-hob-xvi-27-ii-menuet-trio.mid](originals/HaydnFJ-186-hob-xvi-27-ii-menuet-trio.mid) | F. J. Haydn Hob. XVI:27 · Menuetto | 129.13 | for Harpsichord, Piano | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=186) |
| [HaydnFJ-187-hob-xvi-27-iii-presto.mid](originals/HaydnFJ-187-hob-xvi-27-iii-presto.mid) | F. J. Haydn Hob. XVI:27 · Presto | 151.75 | for Harpsichord, Piano | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=187) |
| [MozartWA-447-k375g.mid](originals/MozartWA-447-k375g.mid) | W. A. Mozart Anh. 41 (375g) · Fugue fragment Anh. 41 (375g) | 57.273 | for Piano | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=447) |
| [MozartWA-241-k6deest.mid](originals/MozartWA-241-k6deest.mid) | W. A. Mozart K6 deest · Sonata in C major (fragment) | 37.5 | for Piano | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=241) |
| [HandelGF-149-01-overture.mid](originals/HandelGF-149-01-overture.mid) | G. F. Handel HWV 未知 · Ouvertüre | 75.0 | for Harpsichord, Piano | [Public Domain](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=149) |

## 證據與重現

manifest.json：完整機器索引；catalog.csv：精簡試算表索引；existing-inventory.json：既有檔案唯讀盤點；evidence/：逐曲網頁、授權頁、可取得的 LilyPond 與 music21 驗證。tools/ 為獨立蒐集／檢查腳本，不屬 App 執行路徑；acquire.py 會再下載，勿當純檢查執行。指紋忽略速度／力度／分軌，只找完全相同樂音集合，不保證識別所有同曲變體。未自動刪除不同版本。

Vivaldi 搜尋結果目前以人聲與管弦伴奏為主，未為填數收錯編制；本批 Vivaldi 0。候選清單只供研究，不表示均已下載或驗證。無登入、付費、安裝、推送、上傳或發布。
