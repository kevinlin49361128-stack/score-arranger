import { useEffect, useRef, useState } from "react";
import type { OmrCandidate, OmrComparison, OmrDocument, OmrEngineId, OmrEngineInfo, OmrJobStatus, OmrOperations } from "@shared/omr";
import { ScoreViewer } from "./ScoreViewer";
import "./omr-workspace.css";

async function request<K extends keyof OmrOperations>(operation: K, args: OmrOperations[K]["args"]): Promise<OmrOperations[K]["result"]> {
  const result = await window.scoreArranger.engine.omrWorkflow(operation, args);
  if (!result.ok || result.data === undefined) throw new Error(result.error || "讀譜操作失敗");
  return result.data;
}

const names: Record<string, string> = { audiveris: "Audiveris", homr: "homr", smt: "SMT", legato: "LEGATO", manual: "人工修正版" };
const states = { ready: "待校對", partial: "有疑點", failed: "未成功", cancelled: "已取消" };
function candidateLabel(candidate: OmrCandidate, index: number): string {
  return `${index + 1}. ${names[candidate.engine]} · ${states[candidate.state]}`;
}

export function OMRWorkspace({ pdfPath, onConfirm, onCancel }: {
  pdfPath: string; onConfirm: (path: string) => void; onCancel: () => void;
}) {
  const [document, setDocument] = useState<OmrDocument | null>(null);
  const [engines, setEngines] = useState<OmrEngineInfo[]>([]);
  const [engine, setEngine] = useState<OmrEngineId>("audiveris");
  const [number, setNumber] = useState(1);
  const [viewId, setViewId] = useState("");
  const [outputIndex, setOutputIndex] = useState(0);
  const [preview, setPreview] = useState("");
  const [xml, setXml] = useState("");
  const [previewZoom, setPreviewZoom] = useState(0.7);
  const [job, setJob] = useState<OmrJobStatus | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [comparison, setComparison] = useState<OmrComparison | null>(null);
  const [compareId, setCompareId] = useState("");
  const [assembly, setAssembly] = useState<OmrOperations["assembly"]["result"] | null>(null);
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const dialog = useRef<HTMLDivElement>(null);
  const jobRef = useRef<string | null>(null);
  const alive = useRef(true);
  const previousPage = useRef<{ number: number; count: number }>({ number: 0, count: 0 });
  const page = document?.pages[number - 1];
  const candidate = page?.candidates.find((c) => c.id === viewId);
  const activeEngine = engines.find((e) => e.id === engine);
  const running = jobId !== null;
  const locked = busy || running;
  const selectedCount = document?.pages.filter((p) => p.selected_id || p.excluded_reason).length ?? 0;
  const documentId = document?.document_id;

  async function action(work: () => Promise<void>) {
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { if (alive.current) setBusy(false); }
  }

  async function close() {
    await action(async () => {
      if (jobRef.current) await request("cancel", { job_id: jobRef.current });
      onCancel();
    });
  }
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    alive.current = true;
    const previous = window.document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); void closeRef.current(); }
      if (event.key !== "Tab") return;
      const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex='0']") ?? [])
        .filter((element) => element.getClientRects().length > 0);
      const first = elements[0]; const last = elements[elements.length - 1];
      if (event.shiftKey && (window.document.activeElement === first || window.document.activeElement === dialog.current)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (window.document.activeElement === last || window.document.activeElement === dialog.current)) {
        event.preventDefault(); first?.focus();
      }
    };
    window.document.addEventListener("keydown", keyDown);
    void Promise.all([request("prepare", { path: pdfPath }), request("engines", {})]).then(([doc, available]) => {
      if (!alive.current) return;
      setDocument(doc); setEngines(available);
      setEngine(available.find((item) => item.available)?.id ?? "audiveris");
    }).catch((e) => { if (alive.current) setError(String(e)); });
    return () => {
      alive.current = false;
      window.document.removeEventListener("keydown", keyDown);
      if (jobRef.current) void request("cancel", { job_id: jobRef.current }).catch(() => {});
      previous?.focus();
    };
  }, [pdfPath]);

  useEffect(() => {
    if (!documentId) return;
    let current = true;
    setPreview(""); setComparison(null); setCompareId(""); setReason("");
    void request("preview", { document_id: documentId, page: number }).then((value) => {
      if (current) setPreview(value);
    }).catch((e) => { if (current) setError(String(e)); });
    return () => { current = false; };
  }, [documentId, number]);

  useEffect(() => {
    if (!page) return;
    const isNew = previousPage.current.number === number && previousPage.current.count < (page?.candidates.length ?? 0);
    setViewId(isNew ? page?.candidates.at(-1)?.id ?? "" : page?.selected_id ?? page?.candidates.at(-1)?.id ?? "");
    setOutputIndex(isNew ? 0 : page?.selected_output_index ?? 0);
    previousPage.current = { number, count: page?.candidates.length ?? 0 };
  }, [number, page?.selected_id, page?.candidates.length]);

  useEffect(() => {
    let current = true;
    setXml(""); setComparison(null);
    if (documentId && candidate?.musicxml_paths.length) {
      void request("candidate", { document_id: documentId, page: number, candidate_id: candidate.id, output_index: outputIndex })
        .then((value) => { if (current) setXml(value); })
        .catch((e) => { if (current) setError(String(e)); });
    }
    return () => { current = false; };
  }, [documentId, number, candidate?.id, outputIndex]);

  useEffect(() => {
    if (!jobId || !documentId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    let previousDone = -1;
    const poll = async () => {
      try {
        const status = await request("status", { job_id: jobId });
        if (!current) return;
        setJob(status);
        if (status.chunks_done !== previousDone || status.state !== "running") {
          const updated = await request("document", { document_id: documentId });
          if (!current) return;
          setDocument(updated); previousDone = status.chunks_done;
        }
        if (status.state === "running") timer = setTimeout(poll, 600);
        else {
          jobRef.current = null; setJobId(null);
          if (status.error) setError(status.error);
        }
      } catch (e) {
        if (!current) return;
        setError(`無法讀取進度：${String(e)}。可停止作業後重新開啟 PDF。`);
        timer = setTimeout(poll, 2000);
      }
    };
    void poll();
    return () => { current = false; clearTimeout(timer); };
  }, [jobId, documentId]);

  async function start(pages?: number[], force = false) {
    if (!documentId) return;
    await action(async () => {
      setAcknowledged(false); setAssembly(null); setMappings({});
      const result = await request("start", { document_id: documentId, engine, pages, force });
      if (!alive.current) { await request("cancel", result); return; }
      jobRef.current = result.job_id;
      setJob(null); setJobId(result.job_id);
    });
  }

  async function select(candidateId: string | null, excludedReason?: string) {
    if (!documentId) return;
    await action(async () => {
      setDocument(await request("select", { document_id: documentId, page: number, candidate_id: candidateId,
        excluded_reason: excludedReason ?? null, output_index: outputIndex }));
      setAcknowledged(false); setAssembly(null); setMappings({});
    });
  }

  return <div className="omr-overlay">
    <div className="omr-workspace" role="dialog" aria-modal="true" aria-labelledby="omr-title" ref={dialog} tabIndex={-1}>
      <header className="omr-heading">
        <div><span className="omr-eyebrow">PDF 讀譜與校對</span><h2 id="omr-title">{document?.source_name ?? pdfPath.split(/[/\\]/).pop()}</h2></div>
        <div className="omr-header-actions"><span>{document ? `${document.page_count} 頁 · ${selectedCount} 頁已選取或排除` : "讀取原稿…"}</span>
          <button disabled={busy} onClick={() => void close()}>{running ? "停止並關閉" : "儲存並關閉"}</button></div>
      </header>
      <div className="omr-controls">
        <label>辨識引擎 <select value={engine} disabled={locked} onChange={(e) => setEngine(e.target.value as OmrEngineId)}>
          {engines.map((item) => <option key={item.id} value={item.id} disabled={!item.available}>{item.name}{!item.available ? "（尚未就緒）" : item.experimental ? "（實驗）" : ""}</option>)}
        </select></label>
        <button className="omr-primary" disabled={locked || !document || !activeEngine?.available} onClick={() => void start()}>辨識全部頁面</button>
        <button disabled={locked || !document || !activeEngine?.available || !!page?.excluded_reason} onClick={() => void start([number], true)}>用此引擎重讀第 {number} 頁</button>
        {running && <button onClick={() => void action(async () => { if (jobId) await request("cancel", { job_id: jobId }); })} disabled={busy}>停止辨識</button>}
        <span className="omr-description">{activeEngine?.description}</span>
        <details className="omr-engine-details"><summary>引擎狀態</summary><div>{engines.map((item) => <p key={item.id}><strong>{item.name}</strong> · {item.available ? `可用 ${item.version?.slice(0, 12) ?? ""}` : item.hint}<br />{item.description}</p>)}
          <button disabled={locked} onClick={() => void action(async () => setEngines(await request("engines", {})))}>重新偵測</button></div></details>
      </div>
      <div className="omr-progress" role="status" aria-live="polite">
        {job ? `${job.message} · ${job.chunks_done} / ${job.chunks_total} 頁` : running ? "準備辨識…" : "先辨識，再對照原稿。結果會保存，重新開啟同一 PDF 可繼續校對。"}
        {running && <progress value={job?.chunks_done ?? 0} max={job?.chunks_total || document?.page_count || 1} aria-label="辨識頁數" />}
      </div>
      {error && <div className="omr-error" role="alert">{error}</div>}
      {notice && <div className="omr-notice" role="status">{notice}</div>}
      <div className="omr-body">
        <nav className="omr-pages" aria-label="原稿頁面">
          {document?.pages.map((p) => {
            const selected = p.candidates.find((c) => c.id === p.selected_id);
            const latest = p.candidates.at(-1);
            const state = p.excluded_reason ? "已排除" : selected ? states[selected.state] : latest ? states[latest.state] : "尚未辨識";
            return <button key={p.number} aria-current={number === p.number ? "page" : undefined} className={number === p.number ? "is-active" : ""}
              onClick={() => setNumber(p.number)}><strong>第 {p.number} 頁</strong><span>{running && job?.current_page === p.number ? "辨識中…" : state}</span></button>;
          })}
        </nav>
        <section className="omr-source"><h3>原始 PDF <span>第 {number} 頁</span></h3><div className="omr-paper-scroll">
          {preview ? <img src={preview} alt={`原始樂譜第 ${number} 頁`} /> : <p className="omr-empty">載入原稿…</p>}
        </div></section>
        <section className="omr-result"><h3>辨識候選 <span>{candidate ? names[candidate.engine] : "等待辨識"}</span></h3>
          <div className="omr-candidate-controls">
            <label>檢視 <select aria-label="辨識候選" value={viewId} onChange={(e) => { setViewId(e.target.value); setOutputIndex(0); }} disabled={!page?.candidates.length}>
              {!page?.candidates.length && <option value="">尚無結果</option>}
              {page?.candidates.map((c, i) => <option key={c.id} value={c.id}>{candidateLabel(c, i)}{c.id === page.selected_id ? " ✓ 已選取" : ""}</option>)}
            </select></label>
            {!!candidate && candidate.musicxml_paths.length > 1 && <label>樂譜輸出 <select value={outputIndex} onChange={(e) => setOutputIndex(Number(e.target.value))}>{candidate.musicxml_paths.map((path, i) => <option key={path} value={i}>第 {i + 1} 份 / 共 {candidate.musicxml_paths.length} 份</option>)}</select></label>}
            <button disabled={locked || !candidate || !["ready", "partial"].includes(candidate.state)} onClick={() => void select(viewId)}>選用此結果{candidate && candidate.musicxml_paths.length > 1 ? `第 ${outputIndex + 1} 份` : ""}</button>
            <button aria-label="縮小辨識結果" disabled={previewZoom <= 0.3} onClick={() => setPreviewZoom(Math.max(0.3, previewZoom - 0.1))}>−</button>
            <span>{Math.round(previewZoom * 100)}%</span>
            <button aria-label="放大辨識結果" disabled={previewZoom >= 1.5} onClick={() => setPreviewZoom(Math.min(1.5, previewZoom + 0.1))}>＋</button>
          </div>
          <div className="omr-score">{xml ? <ScoreViewer musicXmlContent={xml} label="本頁辨識結果" pageView isAutoFitReference={false} previewZoom={previewZoom}
            diffMeasures={comparison?.aligned ? new Set(comparison.differences.map((d) => Number(d.measure))) : undefined} />
            : <p className="omr-empty">{candidate?.state === "cancelled" ? "本次已取消。請從上方選單切回先前候選，或重讀本頁。" : candidate?.state === "failed" ? "本次辨識未產出可用樂譜。可重讀本頁，或匯入人工修正版。" : "選擇引擎開始辨識，完成的頁面會出現在這裡。"}</p>}</div>
          <div className="omr-quality">
            {!!candidate?.quality[outputIndex] && <p>{candidate.quality[outputIndex].parts.map((p) => `${p.name || p.id}：${p.measures.length} 小節`).join(" ／ ")}</p>}
            {candidate?.issues.map((issue, i) => <p className="omr-issue" key={`${issue.code}-${i}`}>{issue.message}</p>)}
            <p className="omr-muted">未偵測到問題也不代表全部正確；請核對音高、節奏、連音及跨頁接續。</p>
            {number > 1 && <p className="omr-muted">本頁未標示的拍號等，預覽會在聲部可對齊時沿用前頁設定。</p>}
            {!!page && page.candidates.filter((c) => c.musicxml_paths.length === 1).length > 1 && <div className="omr-compare-controls">
              <label>與另一候選比較 <select value={compareId} onChange={(e) => setCompareId(e.target.value)}><option value="">選擇候選</option>{page.candidates.filter((c) => c.id !== viewId && c.musicxml_paths.length === 1).map((c) => <option key={c.id} value={c.id}>{candidateLabel(c, page.candidates.indexOf(c))}</option>)}</select></label>
              <button disabled={locked || !compareId || candidate?.musicxml_paths.length !== 1} onClick={() => void action(async () => { if (documentId) setComparison(await request("compare", { document_id: documentId, page: number, left: viewId, right: compareId })); })}>標示差異</button>
              {comparison && <p>{comparison.message}{comparison.aligned ? ` ${comparison.differences.length} 處差異${comparison.differences.length ? "：" : "。"}${comparison.differences.slice(0, 12).map((d) => `${d.part} 第 ${d.measure} 小節`).join("、")}${comparison.differences.length > 12 ? "…" : ""}` : ""}</p>}
            </div>}
          </div>
        </section>
      </div>
      <div className="omr-review-actions">
        <button disabled={locked || !candidate?.musicxml_paths.length} onClick={() => void action(async () => {
          if (!documentId || !candidate) return;
          const result = await window.scoreArranger.engine.omrOpenEditor({ document_id: documentId, page: number, candidate_id: candidate.id });
          if (!result.ok) throw new Error(result.error);
          setNotice("已開啟獨立副本。編輯後匯出 MusicXML，再用「加入本頁修正版」保存為新候選。");
        })}>開啟編輯副本</button>
        <button disabled={locked || !documentId} onClick={() => void action(async () => {
          const path = await window.scoreArranger.openScoreDialog();
          if (!path || !documentId) return;
          const updated = await request("edit", { document_id: documentId, page: number, path });
          setDocument(updated); setViewId(updated.pages[number - 1].candidates.at(-1)?.id ?? ""); setOutputIndex(0);
          setNotice("已保存人工修正版。請按「選用此結果」後再匯入。");
        })}>加入本頁修正版</button>
        <label className="omr-exclude">{page?.excluded_reason ? `本頁已排除：${page.excluded_reason}` : <input aria-label="排除本頁的原因" placeholder="封面或文字頁？請填排除原因" value={reason} onChange={(e) => setReason(e.target.value)} />}</label>
        <button disabled={locked || !documentId || (!page?.excluded_reason && !reason.trim())} onClick={() => void select(page?.excluded_reason ? page.selected_id : null, page?.excluded_reason ? undefined : reason.trim())}>{page?.excluded_reason ? "恢復此頁" : "排除此頁"}</button>
        <button aria-expanded={!!assembly} disabled={locked || !documentId || selectedCount !== document?.page_count} onClick={() => void action(async () => { if (assembly) setAssembly(null); else if (documentId) setAssembly(await request("assembly", { document_id: documentId })); })}>{assembly ? "收合聲部對應" : "檢查跨頁聲部對應"}</button>
      </div>
      {assembly && <div className="omr-mappings"><strong>跨頁接譜</strong><span>聲部名稱不同時可指定對應。缺少／新增聲部或不同樂章，請先校正或分別匯入；不會自動補休止。</span>
        {assembly.segments.slice(1).map((segment) => <div key={segment.page}>第 {segment.page} 頁 {segment.parts.map((part) => <label key={part.key}>{part.name} → <select value={mappings[part.key] ?? part.suggested ?? ""} onChange={(e) => setMappings({ ...mappings, [part.key]: e.target.value })}><option value="">請指定</option>{assembly.targets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}</div>)}
      </div>}
      <footer className="omr-footer"><label><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />我已對照原稿，接受已列出的疑點、排除頁面及選取範圍</label>
        <button className="omr-primary" disabled={locked || !documentId || selectedCount !== document?.page_count} onClick={() => void action(async () => {
          if (!documentId) return;
          const result = await request("finalize", { document_id: documentId, acknowledge_issues: acknowledged, mappings });
          onConfirm(result.musicxml_path);
        })}>匯入選取結果</button></footer>
    </div>
  </div>;
}
