/** Bibliographic reference only. No article assets, numerical dataset or audio embedded. */
export const pnasReference = {
 title: 'Acoustic evolution of old Italian violins from Amati to Stradivari',
 authors: 'Hwan-Ching Tai、Yen-Ping Shen、Jer-Horng Lin、Dai-Ting Chung',
 year: 2018,
 doi: '10.1073/pnas.1800666115',
 url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6003308/',
 articleLicense: 'CC BY-NC-ND 4.0',
 audioAvailable: false,
 comparableWithOpenStrings: false,
} as const;
export function ResearchReference() {
 return <details className="tone-research-reference">
  <summary>PNAS 2018 古義大利名琴研究 · 僅文獻參考</summary>
  <p><a href={pnasReference.url} target="_blank" rel="noreferrer">{pnasReference.title}</a><br/>{pnasReference.authors}，{pnasReference.year} · DOI <a href={`https://doi.org/${pnasReference.doi}`} target="_blank" rel="noreferrer">{pnasReference.doi}</a></p>
  <p>研究比較 15 把古義大利琴，採最低指按八度 G♯3–G4 的 12 個半音，以 LPC 分析頻譜包絡的 F1–F4 共振峰，探討與歌聲的相似性；不是古琴與現代琴優劣評鑑。</p>
  <p><strong>現有四弦前後比較可用；名琴數值比較尚不支援。</strong></p>
  <p>本 App 的四條空弦測試採樣方式不同；頻譜重心不等於共振峰。本版尚未計算研究的 LPC 指標，不能產生名琴相似度、品質分數或直接排名。</p>
  <p>目前僅提供來源與方法說明，沒有可試聽的研究音檔或可比數據。主文標示 {pnasReference.articleLicense}；個別音訊與補充資料的再利用權利仍待核實，未隨 App 打包。</p>
 </details>;
}
