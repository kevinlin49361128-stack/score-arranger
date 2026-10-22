import type { MidiExportOptions } from "../shared/midi";
/**
 * Renderer 端 window.scoreArranger API 型別聲明
 *
 * 對應 src/main/preload.ts 透過 contextBridge 暴露的 API。
 */

import type {
  AnalysisReport,
  ApplySuggestionResult,
  ArrangementResult,
  EditEventResult,
  ExportFileResult,
  HarmonyAnalysis,
  IpcResponse,
  LoadProjectResult,
  MeasureEventsResult,
  MidiResult,
  PreviewSuggestionResult,
  ReassignResult,
  SaveProjectResult,
  UndoRedoResult,
} from "@shared/types";

declare global {
  interface Window {
    scoreArranger: {
      openScoreDialog: () => Promise<string | null>;
      /** B5 拖放匯入 — 從 drop 的 File 取本地路徑 */
      getDroppedPath: (file: File) => string;
      saveProjectDialog: () => Promise<string | null>;
      openProjectDialog: () => Promise<string | null>;
      exportFileDialog: (
        kind: "musicxml" | "midi",
      ) => Promise<string | null>;
      openInExternalEditor: (
        musicxml: string,
        baseName?: string,
      ) => Promise<IpcResponse<{ path: string }>>;
      onExternalEditorChanged: (
        cb: (data: { path: string; musicxml: string }) => void,
      ) => () => void;
      llmIsAvailable: () => Promise<boolean>;
      llmInfo: () => Promise<
        | { available: false }
        | {
          available: true;
          provider: "anthropic" | "openai_compat" | "ollama";
          model: string;
          baseUrl: string;
        }
      >;
      llmSuggest: (ctx: {
        context: string;
        userQuery: string;
        ensemble?: string;
        styleAddendum?: string;
      }) => Promise<IpcResponse<{ text: string }>>;
      llmGetConfig: () => Promise<LLMConfigUI>;
      llmSetConfig: (partial: {
        provider?: "anthropic" | "openai_compat" | "ollama";
        baseUrl?: string;
        model?: string;
        apiKey?: string;
      }) => Promise<LLMConfigUI>;
      llmEditPlan: (ctx: {
        userRequest: string;
        parts: { part_id: string; name: string }[];
        sourceParts?: { part_id: string; name: string }[];
        history?: { request: string; summary: string }[];
        measureCount: number;
        ensemble?: string;
        styleAddendum?: string;
      }) => Promise<IpcResponse<LLMEditPlan>>;
      llmExplainIssue: (ctx: {
        issueDescription: string;
        instrument?: string;
        measure: number;
        ensemble?: string;
        suggestions: { code: string; label: string }[];
      }) => Promise<IpcResponse<LLMIssueExplanation>>;
      engine: {
        parse: (path: string) => Promise<IpcResponse<unknown>>;
        validate: (path: string) => Promise<IpcResponse<unknown>>;
        phrases: (path: string) => Promise<IpcResponse<unknown>>;
        analyzeHarmony: (
          path: string,
        ) => Promise<IpcResponse<HarmonyAnalysis>>;
        tagFunctions: (path: string) => Promise<IpcResponse<unknown>>;
        analyze: (path: string) => Promise<IpcResponse<AnalysisReport>>;
        arrange: (
          path: string,
          target?: string,
          repair?: boolean,
          skillLevel?: "amateur" | "intermediate" | "professional",
          stylePreset?: string,
          strategyOrder?: string[],
        ) => Promise<IpcResponse<ArrangementResult>>;
        /** 0.1.60 漸進式: 對已 arrange 的 arrangement 跑背景精修, 回傳更新欄位 */
        refine: (
          skillLevel?: "amateur" | "intermediate" | "professional",
          strategyOrder?: string[],
        ) => Promise<IpcResponse<Partial<ArrangementResult>>>;
        listStylePresets: () => Promise<IpcResponse<
          { id: string; display_name: string; description: string;
            llm_addendum: string }[]
        >>;
        listAvailableInstruments: () => Promise<IpcResponse<Array<{
          instrument_id: string;
          display_name: string;
          family: string;
          range_comfortable_low: number;
          range_comfortable_high: number;
          default_staves: number;
        }>>>;
        arrangeCustom: (
          path: string,
          players: Array<{
            player_id?: string;
            display_name?: string;
            instrument_id: string;
            staves?: number;
            skill_level?: "amateur" | "intermediate" | "professional";
          }>,
          repair?: boolean,
          skillLevel?: "amateur" | "intermediate" | "professional",
          stylePreset?: string,
          melodyRouting?: Array<{
            span: [number, number];
            targets: string[];
            register?: "natural" | "octave_down" | "key_down";
            double_8va?: boolean;
          }>,
        ) => Promise<IpcResponse<ArrangementResult>>;
        toMusicXML: (
          path: string, maxMeasures?: number, startMeasure?: number,
        ) => Promise<IpcResponse<string>>;
        scoreInfo: (path: string) => Promise<IpcResponse<
          import("./generated/rpc-types").ScoreInfoRes
        >>;
        omrStatus: () => Promise<IpcResponse<{
          available: boolean;
          java_ok: boolean;
          audiveris_path: string | null;
          version: string | null;
          missing: string[];
          install_hints: Record<string, string>;
        }>>;
        omrWorkflow: <K extends keyof import("@shared/omr").OmrOperations>(
          operation: K,
          args: import("@shared/omr").OmrOperations[K]["args"],
        ) => Promise<IpcResponse<import("@shared/omr").OmrOperations[K]["result"]>>;
        omrOpenEditor: (args: { document_id: string; page: number; candidate_id: string }) =>
          Promise<IpcResponse<{ path: string }>>;
        /** 隨 app 散布的核心取樣根 URL (sa-samples://local/), 無本地取樣時 null */
        samplesLocalRoot: () => Promise<string | null>;
        omrReview: (path: string) => Promise<IpcResponse<{
          count: number;
          suspicious: {
            part_id: string;
            measure: number;
            voice: number;
            event_index: number;
            midi: number;
            note: string;
            local_key: string;
            roman: string;
            suggested_midi: number | null;
            suggested_note: string | null;
            confidence: number;
            reason: string;
          }[];
        }>>;
        homrStatus: () => Promise<IpcResponse<{
          available: boolean;
          homr_path: string | null;
          version: string | null;
          missing: string[];
          install_hints: Record<string, string>;
        }>>;
        homrImageToMusicXML: (path: string) => Promise<IpcResponse<{
          musicxml_path: string;
          engine: string;
        }>>;
        readPdfBase64: (path: string) => Promise<IpcResponse<string>>;
        writeTempImage: (base64: string) => Promise<IpcResponse<string>>;
        pdfToMusicXML: (path: string) => Promise<IpcResponse<{
          musicxml_path: string;
          audiveris_version: string | null;
        }>>;
        amtStatus: (engine?: string) => Promise<IpcResponse<{
          available: boolean;
          version: string | null;
          missing: string[];
          install_hints: Record<string, string>;
        }>>;
        audioToMusicXML: (path: string, engine?: string) => Promise<IpcResponse<{
          musicxml_path: string;
          basic_pitch_version: string | null;
        }>>;
        setMeasureArticulation: (
          partId: string,
          measure: number,
          voiceId: number,
          articulation: string,
          mode?: "set" | "add" | "clear",
        ) => Promise<IpcResponse<{
          changed: number;
          target_musicxml: string | null;
          issues: ArrangementIssue[];
          can_undo: boolean;
          can_redo: boolean;
        }>>;
        setActiveSession: (id: string | null) => Promise<{ ok: boolean }>;
        closeSession: (id: string) =>
          Promise<IpcResponse<{ closed: boolean; session_id?: string }>>;
        applySuggestion: (
          partId: string,
          measure: number,
          voiceId: number,
          eventIndex: number,
          suggestionCode: string,
        ) => Promise<IpcResponse<ApplySuggestionResult>>;
        previewSuggestion: (
          partId: string,
          measure: number,
          voiceId: number,
          eventIndex: number,
          suggestionCode: string,
        ) => Promise<IpcResponse<PreviewSuggestionResult>>;
        reassign: (
          sourcePartId: string,
          targetPlayerId: string,
          targetStaff: string,
        ) => Promise<IpcResponse<ReassignResult>>;
        listMeasureEvents: (
          measure: number,
          partId?: string,
        ) => Promise<IpcResponse<MeasureEventsResult>>;
        editEvent: (
          partId: string,
          measure: number,
          voiceId: number,
          eventIndex: number,
          action: string,
          extra?: Record<string, unknown>,
        ) => Promise<IpcResponse<EditEventResult>>;
        applyEditOps: (
          ops: LLMEditOp[],
        ) => Promise<IpcResponse<ApplyEditOpsResult>>;
        // 0.1.47 B1: enrich / simplify / level first-class
        enrich: (
          partId: string,
          measureStart: number,
          measureEnd: number,
          density: "light" | "medium" | "full",
          texture: "block" | "arpeggio" | "strum" | "octave",
        ) => Promise<IpcResponse<ApplyEditOpsResult>>;
        simplify: (
          partId: string,
          measureStart: number,
          measureEnd: number,
          level: "light" | "medium" | "full",
        ) => Promise<IpcResponse<ApplyEditOpsResult>>;
        level: (
          partId: string,
          measureStart: number,
          measureEnd: number,
          targetDifficulty: number,
        ) => Promise<IpcResponse<ApplyEditOpsResult>>;
        // 0.1.48 B3: 巴洛克 continuo 狀態
        getContinuoStatus: () =>
          Promise<IpcResponse<ContinuoStatus>>;
        undo: () => Promise<IpcResponse<UndoRedoResult>>;
        redo: () => Promise<IpcResponse<UndoRedoResult>>;
        historyStatus: () => Promise<IpcResponse<
          import("./generated/rpc-types").HistoryStatusRes
        >>;
        toMidi: () => Promise<IpcResponse<MidiResult>>;
        scoreClock: (
          path?: string,
        ) => Promise<IpcResponse<
          import("./generated/rpc-types").ScoreClockRes
        >>;
        saveProject: (
          path: string,
          sourcePath: string,
          practice?: Record<string, unknown>,
          rehearsalNotes?: unknown[],
          variants?: unknown[],
        ) => Promise<IpcResponse<SaveProjectResult>>;
        loadProject: (
          path: string,
        ) => Promise<IpcResponse<LoadProjectResult>>;
        exportTargetMusicXML: (
          path: string,
        ) => Promise<IpcResponse<ExportFileResult>>;
        midiExportOptionsVersion: number;
        exportTargetMidi: (
          path: string,
          options?: MidiExportOptions,
        ) => Promise<IpcResponse<ExportFileResult>>;
        targetPartMusicXML: (
          playerId: string,
        ) => Promise<
          IpcResponse<{
            musicxml: string;
            player_id: string;
            display_name: string;
          }>
        >;
        computeDifficulty: () => Promise<
          IpcResponse<Record<string, DifficultyEntry>>
        >;
        computeQuality: () => Promise<IpcResponse<QualityReport>>;
        auditPlayability: () => Promise<
          IpcResponse<{
            issues: ArrangementIssue[];
            count: number;
            tempo_bpm: number;
          }>
        >;
        tessitura: () => Promise<
          IpcResponse<import("./generated/rpc-types").TessituraRes>
        >;
        timelineLanes: () => Promise<
          IpcResponse<import("./generated/rpc-types").TimelineLanesRes>
        >;
        setTitle: (
          title: string,
        ) => Promise<
          IpcResponse<{ title: string; target_musicxml: string | null }>
        >;
        applyBowing: () => Promise<
          IpcResponse<{
            target_musicxml: string | null;
            changes: number;
            can_undo: boolean;
            can_redo: boolean;
          }>
        >;
        applyFiguration: () => Promise<
          IpcResponse<{
            target_musicxml: string | null;
            changes: number;
            can_undo: boolean;
            can_redo: boolean;
          }>
        >;
        listNavigation: () => Promise<IpcResponse<NavigationResult>>;
        getMeasureFingering: (measure: number) => Promise<
          IpcResponse<MeasureFingeringResult>
        >;
        /** 0.1.32: 單一和弦指法 — 給 FingerboardSimulator 對齊 engine 用 */
        getChordFingering: (
          instrument: string,
          pitches: number[],
        ) => Promise<IpcResponse<ChordFingeringResult>>;
        listSourceParts: (
          path: string,
        ) => Promise<IpcResponse<SourcePartInfo[]>>;
        suggestTransposition: (
          source: string,
          target: string,
        ) => Promise<IpcResponse<{ semitones: number }>>;
        transcribe: (
          path: string,
          mapping: Record<string, TranscribeMappingValue>,
        ) => Promise<IpcResponse<TranscribeResult>>;
        toSourceMidi: (
          path?: string,
        ) => Promise<IpcResponse<MidiResult>>;
      };
      // B1 線上曲庫層 — 雲端曲目隨需下載
      corpus: {
        listRemote: (force?: boolean) => Promise<IpcResponse<Array<{
          corpus_path: string;
          title: string;
          composer: string;
          composer_dates: string;
          era: string;
          form: string;
          ensemble: string;
          instruments: string[];
          year: number;
          measures?: number;
          grade?: number;
          henle_level?: number;
          tags: string[];
          popular_tags?: string[];
        }>>>;
        resolve: (corpusPath: string) => Promise<IpcResponse<string>>;
        clearCache: () => Promise<IpcResponse<number>>;
      };
    };
  }

  interface LLMConfigUI {
    provider: "anthropic" | "openai_compat" | "ollama";
    baseUrl: string;
    model: string;
    available: boolean;
  }

  interface LLMEditOp {
    op: "transpose" | "articulation" | "dynamic" | "rest" | "reassign"
      | "enrich" | "simplify" | "level";
    part_id: string;
    measure_start: number;
    measure_end: number;
    semitones?: number;
    articulation?: string;
    mode?: "set" | "add" | "clear";
    dynamic?: string;
    source_part_id?: string;
    target_part_id?: string;
    density?: "light" | "medium" | "full";
    texture?: "block" | "arpeggio" | "strum" | "octave";
    level?: "light" | "medium" | "full";
    target_difficulty?: number;
    reason: string;
  }

  interface LLMEditPlan {
    summary: string;
    operations: LLMEditOp[];
    notes?: string;
  }

  interface LLMIssueExplanation {
    explanation: string;
    recommended: string | null;
    reasoning: string;
  }

  interface ApplyEditOpsResult {
    applied: boolean;
    results: {
      op: string;
      part_id: string;
      measure_start: number;
      measure_end: number;
      changed: number;
      /** transpose op only — 跳過超出樂器音域的事件數 (0.1.30+) */
      skipped_out_of_range?: number;
    }[];
    target_musicxml: string | null;
    issues: ArrangementIssue[];
    can_undo: boolean;
    can_redo: boolean;
  }

  interface SourcePartInfo {
    part_id: string;
    instrument_id: string;
    display_name: string;
  }

  interface TranscribeMappingValue {
    instrument: string;
    semitones?: number | null;
    fit_to_range?: boolean;
    preserve_octave?: boolean;
  }

  interface TranscribeResult extends ArrangementResult {
    semitones_used: Record<string, number>;
    adjustments_count: number;
    adjustments: {
      part_id: string;
      measure: number;
      voice_id: number;
      event_index: number;
      original_midi: number;
      final_midi: number;
      reason: string;
    }[];
    warnings: string[];
  }

  interface NavigationMovement {
    movement_id: number;
    title: string;
    measure_count: number;
    sections: {
      section_id: number;
      name: string;
      start: number;
      end: number;
    }[];
  }
  interface NavigationResult {
    movements: NavigationMovement[];
    rehearsal_marks: { measure: number; mark: string }[];
    total_measures: number;
    /** 不完全小節 (起拍) 的長度 (四分音符); 0 = 沒起拍。
     * 給播放游標算對 measure 2 起點 — 避免游標延遲 (整個起拍長度的差)。 */
    pickup_offset_quarters: number;
  }

  interface FingeringEvent {
    pitch: string;
    midi: number;
    string_name: string;
    fret: number;
  }

  interface MeasureFingeringPart {
    part_id: string;
    instrument_id: string;
    display_name: string;
    events: FingeringEvent[];
  }

  interface MeasureFingeringResult {
    measure: number;
    parts: MeasureFingeringPart[];
  }

  /** 0.1.48 B3: 巴洛克 continuo 自動實現狀態 */
  interface ContinuoStatus {
    has_continuo: boolean;
    realized_chord_count: number;
    target_part_id?: string | null;
  }

  /** 0.1.32: 單一和弦指法 — get_chord_fingering RPC 回傳 */
  interface ChordFingeringResult {
    feasible: boolean;
    assignments: {
      midi: number;
      string_idx: number;
      string_name: string;
      fret: number;
    }[];
    score?: number;
  }

  interface QualityReport {
    melody_preservation: number;
    harmony_completeness: number;
    playability: number;
    overall: number;
    details: {
      melody_matched: number;
      melody_total: number;
      measures_compared: number;
      issue_count_error: number;
      issue_count_warning: number;
    };
  }

  interface DifficultyEntry {
    part_id: string;
    instrument_id: string;
    score: number;
    label: string;
    factors: {
      range: number;
      density: number;
      chord: number;
      rhythm: number;
      technique: number;
    };
    raw_score: number;
    note_count: number;
    chord_count: number;
    measures: MeasureDifficultyEntry[];
  }

  interface MeasureDifficultyEntry {
    measure: number;
    score: number;
    range: number;
    density: number;
    chord: number;
    rhythm: number;
    technique: number;
    note_count: number;
  }
}
