import { experimentalCursorVisible, experimentalStatus, experimentalRecoveryHint, experimentalPosition, type ExperimentalPosition } from "./experimentalPosition";
import {scorePositionVisible} from '../utils/scoreCursor';
import { midiToName } from "../utils/pitchMonitor";
import { SoundStartGate, soundStartTarget, soundStartJoin, waitForSoundStart, type StartStatus } from "./soundStart";
import { getPlaybackPrefs, usePlaybackPrefs } from "../stores/playbackPrefsStore";
import { useTuningGuard } from "../stores/tuningGuard";
import { TuningControl } from "../components/TuningControl";
import { PagedRehearsalScore } from "./PagedRehearsalScore";
import { rehearsalPosition } from "./rehearsalPosition";
import { SequenceMicPanel } from "./SequenceMicPanel";
import { SequenceShadowPanel } from "./SequenceShadowPanel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionStore } from "../stores/sessionStore";
import { AccompanimentAudio } from "./audio";
import { AccompanimentSession, type SessionSnapshot } from "./session";
import { compileAccompaniment, listScoreParts, type CompiledAccompaniment } from "./score";
import { DEMO_MUSIC_XML, renderDemo } from "./demo";
import { openingExcerpt } from "./excerpt";
import K423_OPENING_XML from "./fixtures/k423-m1-opening-3bars.musicxml?raw";
import { readRehearsals, saveRehearsal, type RehearsalRecord } from "./storage";
import "./accompaniment.css";
import { TakesPanel } from "./TakesPanel";
import type { RehearsalTake } from "./takes";
import { RevisionsPanel } from "./RevisionsPanel";
import { PracticePanel } from "./PracticePanel";
import { DEFAULT_PRACTICE, PresetClock, validatePractice, type PracticeSettings } from "./practice";

type Mode = "fixed" | "demo" | "file" | "mic";
const MODE_NAMES: Record<Mode, string> = { fixed: "固定速度排練", demo: "合成示範跟奏", file: "錄音跟奏測試", mic: "麥克風跟奏測試" };
const STATUS_NAMES: Record<string, string> = { countin: "預備拍", tracking: "進行中", coast: "短暫等待證據", recovering: "靜音重新定位", hold: "已暫停", ended: "已完成" };
const REASONS: Record<string, string> = {
  pause_reentry_conflict: "穩定音高與附近樂譜不符，已安全暫停；請指定小節重啟。",
    pause_reentry_waiting: "伴奏已靜音，最多等待8秒；請從目前附近小節奏出連續不同音高，或手動重新指定起點。",
  pause_reentry_expired: "重新定位等待逾時，請手動指定小節。",
  confirmed_pause_reentry: "後續兩音及時序已確認，伴奏從未來拍點重新加入。",
  silent_recovery_pending: "已靜音，等待後續不同音高確認位置；不把八度曖昧當作正確音。",
  silent_recovery_expired: "靜音重新定位逾時，請手動指定小節。",
  recording_limit: "已達十分鐘錄音上限，請確認保存後再錄下一段。",
  stopped: "你已停止排練。", complete: "本次排練段落已完成。", source_ended: "錄音已結束。",
  capture_late: "音訊處理延遲，已停止伴奏。", scheduler_gap: "排程中斷，請重新開始。",
  missed_attack: "已錯過伴奏起音，請選擇新起點重試。", audio_schedule_failed: "音源排程失敗。",
  hidden: "離開工作區，已停止並釋放音訊。", source_changed: "樂譜已變更，請重新載入。",
  clock_invalid: "音訊時鐘無效。", audio_error: "音訊中斷，請重新開始。",
  fixed_tempo: "依指定速度排練。", countin: "請依預備拍準備。",
  confirmed_attack: "起音已確認，伴奏依主奏速度調整。", sustained_pitch: "長音持續，依已確認速度前進。",
  notated_rest: "主奏休止，依已確認速度前進。", awaiting_start_evidence: "等待指定起點的主奏音。",
  unexpected_pitch: "音高與目前位置不符，短暫等待。", uncertain_pitch: "音高不清楚，短暫等待。",
  partial_chord_evidence: "目前只辨識到和弦中的部分音高。", score_ended: "已到樂譜結尾。",
  capture_timeout: "音訊擷取逾時，請重新開始。", pitch_evidence_expired: "缺乏可靠音高證據，請重新定位。",
  capture_delayed: "音訊證據稍有延遲，短暫等待。",
  start_not_confirmed: "起點音未確認，請檢查錄音起點、速度或主奏聲部。", fermata_manual_restart: "遇到延長記號，請手動選擇後續起點。",
  audio_sequence_gap: "音訊有缺段，已停止伴奏。", attack_outside_prediction_window: "起音與預期拍點差距過大，請重新定位。",
  implausible_attack_tempo: "速度變化超出可追蹤範圍，請重新設定起點與速度。",
  spectral_pitch_support: "頻譜支持目前音高，持續確認位置。",
  single_note_recovery_pending: "可能漏過一音，等待後續兩音確認位置。",
  confirmed_single_note_recovery: "後續音高與時序已確認，從漏音後的位置繼續。",
};
function reasonText(reason: string) { return REASONS[reason] ?? "跟奏證據不足或位置不確定，請確認起點與速度後重新開始。"; }

export function AccompanimentWorkspace({ active, onReturnToScore, createAudio = () => new AccompanimentAudio() }: { active: boolean; onReturnToScore: () => void; /** Isolated UI harness supplies a device-free implementation. */ createAudio?: () => AccompanimentAudio }) {
  const { tuningHz } = usePlaybackPrefs();
  const [scoreFocus,setScoreFocus]=useState(false);
  const sourcePath = useSessionStore(s => s.sourcePath), targetXML = useSessionStore(s => s.targetMusicXML), tab = useSessionStore(s => s.activeTabId);
  const [revisionId,setRevisionId]=useState(0);
  const [sequenceMicBusy,setSequenceMicBusy]=useState(false),[sequenceFileBusy,setSequenceFileBusy]=useState(false);
  const [experiment,setExperiment]=useState<ExperimentalPosition|null>(null);
  const fileStop=useRef<()=>void>(()=>{}),micStop=useRef<()=>void>(()=>{});
  const registerFileStop=useCallback((stop:()=>void)=>{fileStop.current=stop;},[]);
  const registerMicStop=useCallback((stop:()=>void)=>{micStop.current=stop;},[]);

  const filePosition=useCallback((snapshot:SessionSnapshot|null,busy:boolean)=>setExperiment(old=>experimentalPosition(old,"file",snapshot,busy)),[]);
  const micPosition=useCallback((snapshot:SessionSnapshot|null,busy:boolean)=>setExperiment(old=>experimentalPosition(old,"mic",snapshot,busy)),[]);

  const [xml, setXML] = useState(""), [name, setName] = useState("尚未選擇樂譜");
  const [fullSource, setFullSource] = useState<{ xml: string; title: string; measures: number } | null>(null);
  const [excerptInfo, setExcerptInfo] = useState<string[]>([]);
  const [solo, setSolo] = useState(""), [accompaniment, setAccompaniment] = useState("");
  const [mode, setMode] = useState<Mode>("fixed"), [bpm, setBpm] = useState(100), [start, setStart] = useState(0), [countIn, setCountIn] = useState(4);
  const [file, setFile] = useState<File | null>(null), [offset, setOffset] = useState(0), [sound, setSound] = useState(false), [headphones, setHeadphones] = useState(false);
  const [mainNotesOnly, setMainNotesOnly] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [running, setRunning] = useState(false);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null), [countdown, setCountdown] = useState(0);
  const [audibleCountIn,setAudibleCountIn]=useState(false);
  const [soundStart,setSoundStart]=useState(false);
  const [arming,setArming]=useState<StartStatus | "opening" | null>(null);
  const armAbort=useRef<AbortController | null>(null);
  const beginLock=useRef(false);
  const [silentRecovery,setSilentRecovery]=useState(false);
  const [recordTake, setRecordTake] = useState(false), [takeDraft, setTakeDraft] = useState<RehearsalTake | null>(null);
  const takeMetadata = useRef<Omit<RehearsalTake,"microphone"|"accompaniment"> | null>(null);
  const [practice, setPractice] = useState<PracticeSettings>({ ...DEFAULT_PRACTICE });
  const [round, setRound] = useState(1);
  const [history, setHistory] = useState(() => readRehearsals(localStorage));
  const audioRef = useRef<AccompanimentAudio | null>(null), sessionRef = useRef<AccompanimentSession | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null), generation = useRef(0), importGeneration = useRef(0);
  const result = useRef<{ record: RehearsalRecord; trace: AccompanimentSession["trace"]; score: CompiledAccompaniment; options: AccompanimentSession["options"] } | null>(null);
  const runRecord = useRef<RehearsalRecord | null>(null);
  const hasGraceNotes = useMemo(() => xml && Array.from(new DOMParser().parseFromString(xml, "application/xml").getElementsByTagName("*")).some(element => element.localName === "grace"), [xml]);
  const plan = useMemo(() => {
    if (!xml) return { parts: [], score: null, error: "" };
    try {
      const parts = listScoreParts(xml);
      return { parts, score: solo && accompaniment ? compileAccompaniment(xml, solo, accompaniment, {
        bpm, ...(mainNotesOnly && mode === "fixed" ? { gracePolicy: "notated-main-notes" as const } : {}),
      }) : null, error: "" };
    } catch (e) { return { parts: (() => { try { return listScoreParts(xml); } catch { return []; } })(), score: null, error: String(e instanceof Error ? e.message : e) }; }
  }, [xml, solo, accompaniment, bpm, mainNotesOnly, mode]);

  const stop = useCallback((reason = "stopped") => {
    generation.current++;
    if(armAbort.current)setNotice("起奏待命已結束，收音已關閉；未保存錄音。");
    armAbort.current?.abort(); armAbort.current=null; setArming(null); beginLock.current=false;
    importGeneration.current++;
    if (timer.current) { clearInterval(timer.current); timer.current = null; }
    const session = sessionRef.current, audio = audioRef.current;
    sessionRef.current = null; audioRef.current = null;
    if (session) {
      const final = session.stop(reason, reason === "complete");
      setSnapshot(final);
      if (runRecord.current) result.current = { record: { ...runRecord.current, endQuarter: final.quarter, frames: final.frames, played: final.played, reason: final.reason }, trace: [...session.trace], score: session.options.score, options: session.options };
    }
    const metadata = takeMetadata.current; takeMetadata.current = null;
    if (metadata && session) metadata.endQuarter = session.snapshot.quarter;
    if (audio && metadata) void audio.stopRecording().then(blobs => {
      if (blobs?.every(blob=>blob.size>0)) setTakeDraft({...metadata,microphone:blobs[0],accompaniment:blobs[1]});
    }).catch(()=>setError("排練錄音完成失敗；未寫入歷史。"));
    void audio?.dispose().catch(() => setError("音訊關閉失敗，請關閉本視窗後再試。"));
    setRunning(false); setBusy(false); setCountdown(0);
  }, []);
  useEffect(() => { if (!active) { importGeneration.current++; stop("hidden"); } }, [active, stop]);
  useEffect(() => {
    importGeneration.current++; stop("source_changed");
    setXML(""); setSolo(""); setAccompaniment(""); setName("尚未選擇樂譜");
    setFullSource(null); setExcerptInfo([]);
    setMainNotesOnly(false);
    setSnapshot(null); result.current = null;
  }, [sourcePath, targetXML, tab, stop]);
  useEffect(() => {
    const hide = () => { if (document.hidden) stop("hidden"); };
    const leave = () => stop("hidden");
    document.addEventListener("visibilitychange", hide); window.addEventListener("pagehide", leave);
    return () => { document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", leave); stop("hidden"); };
  }, [stop]);

  function loadXML(value: string, title: string, demo = false, preserveSource = false) {
    const parts = listScoreParts(value); // Reject invalid replacement before cancelling the current revision.
    stop(); result.current = null; setSnapshot(null); setError(""); setNotice("");
    setXML(value); setRevisionId(v=>v+1); setName(title); setStart(0); setPractice({ ...DEFAULT_PRACTICE }); setRound(1);
    if (!preserveSource) {
      const part = Array.from(new DOMParser().parseFromString(value, "application/xml").getElementsByTagName("*")).find(element => element.localName === "part");
      setFullSource({ xml: value, title, measures: part ? Array.from(part.childNodes).filter(node => node.nodeType === 1 && (node as Element).localName === "measure").length : 0 });
    }
    setExcerptInfo([]);
    setMainNotesOnly(false); setSoundStart(false); setMode(demo ? "demo" : "fixed");
    setSolo(demo ? parts[0]?.id ?? "" : ""); setAccompaniment(demo ? parts[1]?.id ?? "" : "");
    if (demo) setBpm(100);
  }
  async function loadSource() {
    if (!sourcePath) return;
    const id = ++importGeneration.current; setBusy(true); setError("");
    try {
      const response = await window.scoreArranger.engine.toMusicXML(sourcePath, 0, 1);
      if (id !== importGeneration.current) return;
      if (!response.ok || !response.data) throw Error(response.error ?? "無法載入完整原譜");
      loadXML(response.data, sourcePath.split("/").at(-1) ?? "完整原譜");
    } catch (e) { if (id === importGeneration.current) setError(String(e)); }
    finally { if (id === importGeneration.current) setBusy(false); }
  }
  function loadOpening() {
    if (!fullSource) return;
    try {
      const excerpt = openingExcerpt(fullSource.xml, 8);
      loadXML(excerpt.xml, `${fullSource.title} — ${excerpt.label}`, false, true);
      setSolo(solo); setAccompaniment(accompaniment);
      setExcerptInfo(excerpt.warnings);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function restoreFullSource() {
    if (!fullSource) return;
    loadXML(fullSource.xml, fullSource.title);
    setSolo(solo); setAccompaniment(accompaniment);
  }
  function loadK423() {
    loadXML(K423_OPENING_XML, "Mozart K423 第一樂章 · 第 1–3 小節");
    setSolo("K423-Vln"); setAccompaniment("K423-Vla"); setBpm(90);
    setNotice("已載入 K423 第 1–3 小節：小提琴主奏、中提琴伴奏。請勾選「裝飾音採主音練習」後開始；90 BPM 是練習設定，原譜僅標 Allegro。");
  }

  async function begin() {
    if (!plan.score || running || busy || beginLock.current || sequenceMicBusy || sequenceFileBusy || !active) return;
    setExperiment(null);
    if (!Number.isFinite(start) || start < 0 || start >= plan.score.duration ||
        !Number.isFinite(bpm) || bpm < 30 || bpm > 240 ||
        !Number.isInteger(countIn) || countIn < 0 || countIn > 8) {
      setError("請使用譜內起點、30–240 BPM，以及 0–8 的整數預備拍。"); return;
    }
    if (recordTake && !headphones) { setError("分軌錄音請先勾選已使用耳機。"); return; }
    if (recordTake && mode !== "mic" && mode !== "fixed") { setError("分軌錄音僅用於固定速度或麥克風排練。"); return; }
    if (mode === "mic" && !headphones) { setError("麥克風跟奏請先使用耳機，避免伴奏聲音進入跟譜。"); return; }
    if (mode === "file" && !file) { setError("請先選擇本機錄音檔。"); return; }
    const settings = { ...practice, end: practice.end || plan.score.duration };
    try {
      validatePractice(settings, start, plan.score.duration);
      new PresetClock(plan.score.duration, bpm, settings.tempo);
      if (mode !== "fixed" && (settings.rounds !== 1 || settings.tempo.length || settings.soloLevel))
        throw Error("跟奏模式請使用單輪、清空預設速度圖並靜音主奏示範。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    if(soundStart && (mode!=="fixed" || recordTake || settings.rounds!==1 || settings.tempo.length || settings.soloLevel)) {
      setError("起奏感應目前僅支援單輪固定速度，請關閉錄音、主奏示範並清空速度圖；其他情況請使用手動開始。"); return;
    }
    const target=soundStartTarget(plan.score,start,bpm);
    if(soundStart && target.reason){setError(target.reason);return;}
    stop(); beginLock.current=true; const id = generation.current; setBusy(true); setError(""); setNotice(""); result.current = null;
    const audio = createAudio(); audioRef.current = audio;
    audio.setMuted(!sound);
    audio.onError = () => { if (id === generation.current) { stop("audio_error"); setError("音訊裝置中斷，已停止並關閉收音；請確認裝置後重試。"); } };
    try {
      await audio.open();
      if (id !== generation.current) return;
      let buffer: AudioBuffer | null = null;
      if (mode === "file" && file) buffer = await audio.decodeFile(file);
      if (mode === "demo") buffer = renderDemo(plan.score, bpm, start, audio.sampleRate, getPlaybackPrefs().tuningHz);
      if (id !== generation.current) return;
      if (mode === "file" && (!Number.isFinite(offset) || offset < 0 || !buffer || offset >= buffer.duration)) throw Error("錄音起點必須位於錄音長度內。");
      const feed = (frame: Parameters<AccompanimentSession["feed"]>[0]) => {
        if (id !== generation.current) return;
        sessionRef.current?.feed(frame);
      };
      if (mode === "mic" || recordTake) await audio.startMic(mode === "mic" ? feed : () => {});
      if (id !== generation.current) return;
      let startTime = audio.now + 0.3 + countIn * 60 / bpm;
      let sessionStart=start;
      if(soundStart){
        const controller=new AbortController(); armAbort.current=controller; setArming("opening");
        const evidence=await waitForSoundStart(audio,new SoundStartGate(target.pitch!,getPlaybackPrefs().tuningHz),controller.signal,
          status=>{if(id===generation.current)setArming(status);});
        if(id!==generation.current)return;
        const opening=plan.score.solo.find(n=>Math.abs(n.quarter-start)<1e-8 && n.pitches.length)!;
        const join=soundStartJoin(start,evidence.onsetTime,audio.now,bpm,Math.min(settings.end,opening.quarter+opening.duration));
        startTime=join.startTime; sessionStart=join.startQuarter; armAbort.current=null; setArming(null);
        setNotice(`起奏已確認，收音已關閉；已略過約 ${Math.round((startTime-evidence.onsetTime)*1000)} ms，從剩餘拍點接入固定速度，不持續跟奏。`);
      }
      let pass = 1;
      setRound(pass);
      const sessionFor = (speed: number) => new AccompanimentSession(audio, { score: plan.score!, bpm: speed,
        startQuarter: sessionStart, startTime, adaptive: mode !== "fixed", silentRecovery, countInBeats:!soundStart&&audibleCountIn?countIn:0, endQuarter: settings.end,
        soloLevel: settings.soloLevel, accompanimentLevel: settings.accompanimentLevel, timedFermatas: settings.timedFermatas,
        tempo: settings.tempo.map(p => ({ ...p, bpm: Math.min(240, p.bpm + (pass - 1) * settings.increment) })) });
      let session = sessionFor(bpm);
      sessionRef.current = session;
      if (recordTake) {
        audio.startRecording();
        takeMetadata.current = {id:crypto.randomUUID(),createdAt:new Date().toISOString(),title:name,startQuarter:start,endQuarter:settings.end,startTime:audio.now,settings:JSON.stringify({mode,bpm,countIn,settings,tuningHz:getPlaybackPrefs().tuningHz}),scoreXML:xml,note:""};
      }
      runRecord.current = { tuningHz:getPlaybackPrefs().tuningHz, id: crypto.randomUUID(), createdAt: new Date().toISOString(), title: name, mode, bpm, startQuarter: start, endQuarter: start, frames: 0, played: 0, reason: "", emittedSound: sound };
      if (buffer) await audio.startFile(buffer, feed, { startAt: startTime, offsetSeconds: mode === "file" ? offset : 0, audible: false, onEnded: () => { if (id === generation.current) stop("source_ended"); } });
      if (id !== generation.current) return;
      beginLock.current=false; setBusy(false); setRunning(true);
      let lastPaint = -Infinity;
      let previousStatus = "";
      timer.current = setInterval(() => {
        if (id !== generation.current) return;
        if (takeMetadata.current && audio.now - takeMetadata.current.startTime > 600) { stop("recording_limit"); return; }
        const current = session.tick();
        if (audio.now - lastPaint >= 0.1 || current.status !== previousStatus) {
          setSnapshot(current); lastPaint = audio.now; previousStatus = current.status;
          setCountdown(Math.min(soundStart?0:countIn, Math.max(0, Math.ceil((startTime - audio.now) * bpm / 60))));
        }
        if (current.status === "ended" && mode === "fixed" && pass < settings.rounds) {
          pass++; setRound(pass);
          const speed = Math.min(240, bpm + (pass - 1) * settings.increment);
          startTime = audio.now + 0.3 + settings.rest + countIn * 60 / speed;
          session = sessionFor(speed); sessionRef.current = session;
        } else if (current.status === "hold" || current.status === "ended") stop(current.reason);
      }, 20);
      setSnapshot(session.tick());
    } catch (e) {
      if (id === generation.current) { stop("audio_error"); setError(e instanceof Error ? e.message : String(e)); }
    } finally { if (id !== generation.current) await audio.dispose(); }
  }
  function save() {
    if (!result.current) return;
    try { setHistory(saveRehearsal(localStorage, result.current.record)); setNotice("已保存本機排練摘要；錄音未保存。"); }
    catch { setError("本機儲存空間不足；可先匯出本次紀錄。"); }
  }
  function exportResult() {
    if (!result.current) return;
    const blob = new Blob([JSON.stringify({ schema: 1, adapter: "pitch-onset-v1", ...result.current,
      limitations: ["合成示範不代表真琴準確率", "跟奏信心是規則指標，不是正確率", "尚未驗證實體麥克風端到端延遲"] }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = `accompaniment-${result.current.record.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("已匯出本次設定、音符來源與時間軌跡。");
  }
  const score = plan.score;
  useEffect(()=>setExperiment(null),[score]);
  const displaySnapshot=experiment ? experiment.snapshot : snapshot;
  const displayRunning=experiment ? experiment.busy : running;
  const displayCountdown=experiment ? 0 : countdown;
  const quarter = displaySnapshot?.quarter ?? start;
  const cursorVisible=experiment ? experimentalCursorVisible(experiment) : !snapshot || scorePositionVisible(running,snapshot.status,countdown);
  const positionLabel=experiment ? `${experiment.source==="file"?"檔案驗證":"現場觀察"} · 估測跟奏位置 · 信心 ${Math.round((displaySnapshot?.confidence??0)*100)}%（非正確率） · ${experimentalStatus(experiment)}` : `${MODE_NAMES[mode]} · ${displaySnapshot?.reason==="stopped" ? "已停止，保留最後位置；可從設定起點重試" : displaySnapshot?.status==="ended" ? "已完成，保留最後位置" : displaySnapshot?.status==="coast"||displaySnapshot?.status==="recovering"||displaySnapshot?.status==="hold" ? "譜位未確認，保留最近位置" : (mode==="fixed" ? "播放位置（依樂譜時間，非聽音辨識）" : "跟奏估測位置（非逐音正確率）")}`;
  const playbackMeasure = rehearsalPosition(score?.measures, quarter, displaySnapshot?.status === "ended");
  const currentNote = score?.solo.find(n => n.quarter <= quarter && quarter < n.quarter + n.duration);
  const disabled = running || busy || sequenceMicBusy || sequenceFileBusy;
  useTuningGuard(()=>disabled);
  const rehearsalPanel = useRef<HTMLDivElement>(null);
  const fileExperimentPanel=useRef<HTMLDivElement>(null),micExperimentPanel=useRef<HTMLDivElement>(null);
  function showExperimentStart(){
    setScoreFocus(false);
    requestAnimationFrame(()=>{const panel=experiment?.source==='file'?fileExperimentPanel.current:micExperimentPanel.current;const control=panel?.querySelector<HTMLSelectElement>('select');control?.focus({preventScroll:true});control?.scrollIntoView({block:'nearest'});});
  }
  const armText=arming ? ({opening:"正在請求收音…",quiet:"待命：請先安靜片刻，再奏起點音",ready:"待命：請奏起點音",matching:"正在確認起點音高…",triggered:"起奏已確認"})[arming] : "";
  const startLabel=soundStart ? "開啟麥克風待命" : mode==="mic" ? "啟動麥克風跟奏" : "";
  const startTarget=soundStartTarget(score,start,bpm);
  return <section className={`accompaniment-workspace${scoreFocus && score ? " acc-score-focus" : ""}`} aria-label="自動伴奏工作區">
    <div className="acc-fixed-controls"><header className="acc-heading"><div><span className="acc-eyebrow">合奏排練室</span><h1 title={name}>{xml ? name : "選一份樂譜，開始排練"}</h1><p>排練使用獨立樂譜副本；不會覆蓋樂譜工作區。</p></div><div className="acc-row">{score && <button aria-pressed={scoreFocus} onClick={()=>setScoreFocus(v=>!v)}>{scoreFocus ? "顯示設定" : "收起設定"}</button>}<button onClick={onReturnToScore}>回到樂譜</button></div></header>
    {score && <section className="acc-transport" aria-label="隨手排練控制">
      <div className="acc-transport-position"><strong>第 {playbackMeasure?.label ?? "—"} 小節</strong><span>{experiment ? positionLabel : arming ? armText : countdown>0 ? `預備 ${countdown} 拍` : snapshot ? STATUS_NAMES[snapshot.status] : "準備開始"} · {experiment ? (experiment.source==="mic"?"不播放伴奏、不錄音":"實驗檔案驗證") : `${MODE_NAMES[mode]} · ${sound ? "伴奏發聲" : "靜音試跑"}`}</span></div>
      <div className="acc-row"><button className="acc-primary" disabled={disabled} onClick={()=>experiment?showExperimentStart():void begin()}>{experiment?"設定起點並重試":startLabel || (snapshot ? "從設定起點重試" : "開始看譜")}</button><button disabled={!running&&!busy&&!experiment?.busy} onClick={()=>experiment?.busy ? (experiment.source==="file"?fileStop.current():micStop.current()) : stop()}>{arming ? "取消待命" : "停止排練"}</button><button onClick={()=>{rehearsalPanel.current?.focus({preventScroll:true});}}>回譜架</button></div>
      {experiment&&<p className="acc-caption" role="status">{experimentalRecoveryHint(experiment)}</p>}
    </section>}
    {soundStart && error && <p className="acc-error" role="alert">{error}</p>}
    {soundStart && notice && <p role="status">{notice}</p>}
    {arming && <p role="status">{armText} · 不錄音；按「取消待命」可關閉收音。</p>}
    </div><div className="acc-columns">
      <aside className="acc-settings-pane" aria-label="獨立排練設定" tabIndex={0}>
      <div className="acc-setup">
        <fieldset disabled={disabled}><legend>01　選擇完整樂譜</legend>
          <div className="acc-row"><button onClick={() => { try { loadXML(DEMO_MUSIC_XML, "雙弦練習曲（合成示範）", true); } catch (e) { setError(String(e)); } }}>載入示範</button><button disabled={!sourcePath} onClick={() => void loadSource()}>載入完整原譜</button><button disabled={!targetXML} onClick={() => { if (targetXML) { try { loadXML(targetXML, "目前改編譜"); } catch (e) { setError(String(e)); } } }}>載入改編譜</button></div>
          <div className="acc-row"><button onClick={() => { try { loadK423(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }}>載入 K423 短段</button></div>
          <p className="acc-caption">K423 短段取自 Rochester／Sibley 公版館藏，依掃描核對第 1–3 小節；固定速度主音練習，不代表全曲或真琴跟奏已驗證。</p>
          <label>MusicXML 樂譜檔案<input type="file" accept=".musicxml,.xml" onChange={async e => {
            const input = e.currentTarget, picked = input.files?.[0]; input.value = ""; if (!picked) return;
            const id = ++importGeneration.current;
            try { if (picked.size > 5_000_000) throw Error("樂譜檔案超過 5 MB。"); const text = await picked.text(); if (id === importGeneration.current) loadXML(text, picked.name); }
            catch (err) { if (id === importGeneration.current) setError(String(err)); }
          }} /></label>
          <p className="acc-caption">{name}。壓縮 MXL／MIDI 可先從樂譜工作區匯入，再載入完整原譜。</p>
          {fullSource && fullSource.measures >= 8 && <div className="acc-row"><button disabled={excerptInfo.length > 0} onClick={loadOpening}>前 8 個譜面小節直奏</button>{excerptInfo.length > 0 && <button onClick={restoreFullSource}>還原完整排練譜</button>}</div>}
          {excerptInfo.map(message => <p className="acc-caption" key={message}>{message}</p>)}
          {name.startsWith("Mozart K423") && <p className="acc-caption">小提琴主奏、中提琴伴奏，先勾選下方「裝飾音採主音練習」。90 BPM 為可調整的練習速度；裝飾音與顫音不展開發聲。</p>}
          <label>主奏聲部<select aria-label="主奏聲部" value={solo} onChange={e => setSolo(e.target.value)}><option value="">請指定你演奏的聲部</option>{plan.parts.map(p => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}</select></label>
          <label>伴奏聲部<select aria-label="伴奏聲部" value={accompaniment} onChange={e => setAccompaniment(e.target.value)}><option value="">請指定 App 演奏的聲部</option>{plan.parts.map(p => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}</select></label>
          {hasGraceNotes && <><label className="acc-check"><input type="checkbox" disabled={mode !== "fixed"} checked={mainNotesOnly} onChange={e => { setMainNotesOnly(e.target.checked); setSnapshot(null); result.current = null; }} />裝飾音採主音練習</label><p className="acc-caption">僅適用固定速度：保留裝飾音資料，試聽只演奏有時值的主音，不另分配裝飾音時值。原譜不變。</p></>}
        </fieldset>
        <fieldset disabled={disabled}><legend>02　設定排練</legend>
          <label>排練模式<select aria-label="排練模式" value={mode} onChange={e => { setMode(e.target.value as Mode); setSoundStart(false); setMainNotesOnly(false); setSnapshot(null); result.current = null; }}>{Object.entries(MODE_NAMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>

          <div className="acc-pair"><label>速度（BPM）<input type="number" min={30} max={240} value={bpm} onChange={e => setBpm(Number(e.target.value))} /></label><label>預備拍<input type="number" disabled={soundStart} min={0} max={8} step={1} value={countIn} onChange={e => setCountIn(Math.max(0, Math.min(8, Number(e.target.value))))} /></label></div>
          {mode==="fixed" && <><label className="acc-check"><input type="checkbox" checked={soundStart} onChange={e=>setSoundStart(e.target.checked)}/>聽到起奏後開始（按待命才收音）</label>{soundStart && <p className="acc-caption">{startTarget.reason || `起點 ${midiToName(startTarget.pitch!)} · A4 ${tuningHz} Hz。先安靜約 0.2 秒，再奏至少半秒單音。`} 僅單輪固定速度、不錄音；觸發後關閉收音、不倒數、不持續跟奏。確認及接入約需 0.2–0.3 秒；同時開始的伴奏首音會較晚加入，已結束的短音不補播。說話或其他樂器若符合音高仍可能誤觸，請保持環境安靜。30 秒未觸發會自動取消。</p>}</>}
          <label className="acc-check"><input type="checkbox" disabled={soundStart} checked={audibleCountIn} onChange={e=>setAudibleCountIn(e.target.checked)}/>播放預備拍提示音（需開啟伴奏聲音）</label>
          <label>開始位置（四分音符拍）<input type="number" min={0} max={score?.duration ?? 0} step={0.25} value={start} onChange={e => { setStart(Number(e.target.value)); setSnapshot(null); }} /></label>
          {mode === "file" && <><label>錄音檔案<input type="file" accept="audio/*" onChange={e => { setFile(e.target.files?.[0] ?? null); setError(""); }} /></label><label>錄音起點（秒）<input type="number" min={0} step={0.01} value={offset} onChange={e => setOffset(Number(e.target.value))} /></label><p className="acc-caption">請把錄音起點對齊所選樂譜拍點，並設定接近演奏的初始速度。檔案在本機處理，原始檔保持不變。</p></>}
          {(mode === "mic" || recordTake) && <label className="acc-check"><input type="checkbox" checked={headphones} onChange={e => setHeadphones(e.target.checked)} />已使用耳機，主奏聲部為單音</label>}
          {mode!=="fixed" && <label className="acc-check"><input type="checkbox" checked={silentRecovery} onChange={e=>setSilentRecovery(e.target.checked)}/>實驗：漏音後先靜音，再用後續兩音確認重入</label>}
          <label className="acc-check"><input type="checkbox" checked={recordTake} onChange={e=>setRecordTake(e.target.checked)}/>錄製本次琴聲與伴奏（開始時開啟麥克風，停止後確認保存）</label>
          <label className="acc-check"><input type="checkbox" checked={sound} onChange={e => setSound(e.target.checked)} />發出伴奏聲音</label>
          <p className="acc-caption">{mode === "fixed" ? (recordTake ? "開始時將開啟麥克風，錄製琴聲與內部伴奏兩軌。" : soundStart ? "按待命才開啟麥克風；觸發或取消後關閉，不保存音訊。" : "固定速度排練不開啟麥克風；使用本機合成音源。") : mode === "demo" ? "這是程式生成的示範音訊，用於檢查流程，不是真實演奏。" : "跟奏屬測試功能：位置不確定會停止，需手動選擇起點重試。實體收音與 K423 尚待驗證。"}</p>
        </fieldset>
        {score && <div ref={fileExperimentPanel}><SequenceShadowPanel score={score} bpm={bpm} disabled={running||busy||sequenceMicBusy||!active} onBusyChange={setSequenceFileBusy} onPosition={filePosition} onStopReady={registerFileStop}/></div>}
        {score && <div ref={micExperimentPanel}><SequenceMicPanel score={score} bpm={bpm} disabled={running||busy||sequenceFileBusy||!active} onBusyChange={setSequenceMicBusy} onPosition={micPosition} onStopReady={registerMicStop}/></div>}
        {score && <fieldset disabled={disabled}><PracticePanel score={score} value={practice} onChange={setPractice} start={start} onStart={setStart}/>
          <div className="acc-row"><button onClick={() => { try {
            const saved = { xml, solo, accompaniment, bpm, start, countIn, practice, mainNotesOnly, name };
            localStorage.setItem("score-arranger.accompaniment.practice.v1", JSON.stringify(saved)); setNotice("已保存排練段落副本；原譜與既有歷史不變。");
          } catch { setError("段落保存失敗，可能儲存空間不足。"); } }}>保存段落</button></div>
        </fieldset>}
        <button disabled={disabled} onClick={() => { try {
          const raw = localStorage.getItem("score-arranger.accompaniment.practice.v1");
          if (!raw) throw Error("尚未保存段落。");
          const p = JSON.parse(raw);
          const compiled = compileAccompaniment(p.xml,p.solo,p.accompaniment,{bpm:p.bpm,...(p.mainNotesOnly?{gracePolicy:"notated-main-notes" as const}:{})});
          validatePractice({...p.practice,end:p.practice.end||compiled.duration},p.start,compiled.duration);
          new PresetClock(compiled.duration,p.bpm,p.practice.tempo);
          loadXML(p.xml,p.name); setSolo(p.solo); setAccompaniment(p.accompaniment); setBpm(p.bpm); setStart(p.start); setCountIn(Number.isInteger(p.countIn) && p.countIn>=0 && p.countIn<=8 ? p.countIn : 4); setPractice(p.practice); setMainNotesOnly(p.mainNotesOnly);
        } catch(e) { setError(e instanceof Error?e.message:String(e)); } }}>載入已保存段落</button>
      </div>
      <div className="acc-stage">
        <div className="acc-monitor"><div className="acc-ready-summary"><strong>本次排練：{name}</strong><span>{bpm} BPM · {soundStart ? "起奏感應，無預備拍" : `預備 ${countIn} 拍`} · A4 {tuningHz} Hz · {sound ? "伴奏發聲" : "靜音試跑"}</span><TuningControl/></div><span className={`acc-state acc-${snapshot?.status ?? "ready"}`}>{arming ? armText : busy ? "準備中…" : snapshot ? STATUS_NAMES[snapshot.status] : "等待排練"}</span>
          <p className="acc-caption">第 {round} / {practice.rounds} 輪 · {mode === "fixed" ? "依預設速度播放（非跟奏）" : `定位信心 ${Math.round((snapshot?.confidence ?? 0)*100)}%（規則指標）`} · {MODE_NAMES[mode]} · {sound ? "伴奏發聲" : "靜音試跑"}</p>
          <div className="acc-position">{countdown > 0 ? countdown : playbackMeasure?.label ?? currentNote?.measure ?? "—"}<span>{countdown > 0 ? "預備拍" : "小節"}</span></div>
          <div className="acc-metrics"><div><strong>{Math.round(snapshot?.bpm ?? bpm)}</strong><span>四分音符 / 分鐘</span></div><div><strong>{quarter.toFixed(2)}</strong><span>展開後拍位置</span></div><div><strong>{snapshot?.played ?? 0}</strong><span>已排練伴奏音符</span></div></div>
          {score && currentNote && !currentNote.pitches.length && <p role="status">主奏休止 · 剩餘完整休止小節 {score.measures?.filter(m=>m.quarter>=quarter && m.quarter+m.duration <= (score.solo.find(n=>n.quarter>quarter&&n.pitches.length)?.quarter ?? score.duration)).length ?? 0} · 距下次入奏 {Math.max(0,(score.solo.find(n=>n.quarter>quarter&&n.pitches.length)?.quarter ?? score.duration)-quarter).toFixed(1)} 拍（展開後）</p>}
          <progress aria-label="排練進度" max={score?.duration || 1} value={Math.max(0, quarter)} />
          <p role="status">{experiment ? positionLabel : snapshot ? reasonText(snapshot.reason) : (plan.error || (!xml ? "先載入示範、K423 短段或你的樂譜。" : !score ? "請選擇不同的主奏與伴奏聲部。" : `已就緒：從第 ${playbackMeasure?.label ?? currentNote?.measure ?? "—"} 小節開始。可先靜音試跑，再開啟伴奏聲音。`))}</p>
          <div className="acc-actions"><button className="acc-primary" disabled={!score || disabled} onClick={() => void begin()}>{startLabel || "開始排練"}</button><button disabled={!running&&!busy} onClick={() => stop()}>停止</button></div>
        </div>
        {error || plan.error ? <div className="acc-error" role="alert"><p>{error || plan.error}</p>{fullSource && fullSource.measures >= 8 && excerptInfo.length === 0 && <button disabled={disabled} onClick={loadOpening}>先測試前 8 個譜面小節</button>}</div> : null}
        {score && <div className="acc-timeline"><h2>聲部與行進位置</h2><p className="acc-caption">{experiment ? "實驗跟奏請先停止，再按「設定起點並重試」選擇開始音；下方一般排練拍點不適用此模式。" : <>點選拍點會停止目前排練並設定新起點；{soundStart ? "起奏感應重新開始需再次按待命。" : "重新開始會重新計數預備拍。"}</>}</p>
          <svg viewBox="0 0 800 180" role="img" aria-label="主奏與伴奏音符時間軸"><text x="6" y="22">主奏</text><text x="6" y="108">伴奏</text>{[score.solo, score.accompaniment].map((notes, row) => notes.filter(n => n.pitches.length).map(n => <rect key={n.id} x={60 + n.quarter / score.duration * 728} y={row * 85 + 29 - (Math.min(90, n.pitches[0]) - 60) * 0.7} width={Math.max(2, n.duration / score.duration * 728 - 1)} height={9} fill={row ? "#f0bd55" : "#6dcfc8"}><title>{n.measure} 小節 · 展開順序 {n.occurrence + 1} · {n.pitches.join("/")}</title></rect>))}<line x1={60 + quarter / score.duration * 728} x2={60 + quarter / score.duration * 728} y1={0} y2={175} stroke="currentColor" strokeWidth={2} /></svg>
          <input aria-label="重新定位拍點" disabled={!!experiment} type="range" min={0} max={Math.max(0, score.duration - 0.25)} step={0.25} value={start} onChange={e => { stop(); setStart(Number(e.target.value)); setSnapshot(null); }} />
          <p className="acc-caption">從音符中途開始時，伴奏會重新起奏該音的剩餘長度。</p>
          {score.warnings.map(w => <p className="acc-caption" key={w}>{w}</p>)}
        </div>}
        {xml && solo && accompaniment && <fieldset className="acc-revision" disabled={disabled}><RevisionsPanel cursorVisible={cursorVisible} sourceMeasureIndex={playbackMeasure?.sourceIndex} relativeQuarter={playbackMeasure?quarter-playbackMeasure.quarter:0} key={revisionId} xml={xml} solo={solo} accompaniment={accompaniment} bpm={bpm} mainNotesOnly={mainNotesOnly} apply={value=>{stop();setXML(value);setSnapshot(null);result.current=null;}}/></fieldset>}
        <TakesPanel draft={takeDraft}/>
        <div className="acc-history"><h2>排練紀錄</h2><div className="acc-row"><button disabled={running || !result.current} onClick={save}>保存本次結果</button><button disabled={running || !result.current} onClick={exportResult}>匯出本次紀錄</button></div>{notice && <p role="status">{notice}</p>}<p className="acc-caption">只保存最近 20 次摘要；錄音不寫入歷史，也不影響原有樂譜與音色紀錄。</p>{history.length ? <ul>{history.slice(0, 5).map(r => <li key={r.id}><strong>{r.title}</strong><span>{new Date(r.createdAt).toLocaleString("zh-TW")} · {MODE_NAMES[r.mode as Mode] ?? r.mode} · {r.played} 音</span></li>)}</ul> : <p className="acc-caption">尚無已保存的排練。</p>}</div>
      </div>
      </aside>
      <main className="acc-score-pane" aria-label="固定樂譜區">
        {score && <div ref={rehearsalPanel} tabIndex={-1} className="acc-live-score"><div className="acc-stand-position"><strong>第 {playbackMeasure?.label ?? "—"} 小節</strong><span>{positionLabel}</span></div><PagedRehearsalScore layoutLocked={disabled || arming!==null} xml={xml} label="目前排練副本" sourceMeasureIndex={playbackMeasure?.sourceIndex ?? 0} relativeQuarter={playbackMeasure ? Math.max(0,quarter-playbackMeasure.quarter) : 0} cursorVisible={cursorVisible} followPosition={experiment ? cursorVisible : !snapshot || (displayRunning && displayCountdown===0 && (mode==="fixed" || displaySnapshot?.status==="tracking"))}/>
        </div>}
        {!score && <div className="acc-score-empty">先在設定中載入樂譜並指定聲部；完成後在此翻頁看譜。</div>}
      </main>
    </div>
  </section>;
}
