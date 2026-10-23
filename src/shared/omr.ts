export type OmrEngineId = "audiveris" | "homr" | "smt" | "legato";
export interface OmrEngineInfo {
  id: OmrEngineId;
  name: string;
  available: boolean;
  version: string | null;
  description: string;
  hint: string;
  experimental: boolean;
  model?: string | null;
  revision?: string | null;
}
export interface OmrIssue {
  code: string;
  message: string;
  severity?: "warning" | "error";
  part_id?: string | null;
  measures?: string[];
  related_part_ids?: string[];
  evidence?: Record<string, unknown>;
}
export interface OmrPart {
  id: string;
  name: string;
  measures: string[];
  note_count: number;
}
export interface OmrCandidate {
  id: string;
  page: number;
  engine: OmrEngineId | "manual";
  state: "ready" | "partial" | "failed" | "cancelled";
  musicxml_paths: string[];
  native_paths: string[];
  issues: OmrIssue[];
  elapsed_sec: number;
  created_at: number;
  quality: { state: string; parts: OmrPart[]; note_count: number; issues: OmrIssue[] }[];
}
export interface OmrPage {
  number: number;
  width: number;
  height: number;
  candidates: OmrCandidate[];
  selected_id: string | null;
  selected_output_index?: number;
  excluded_reason: string | null;
}
export interface OmrDocument {
  document_id: string;
  source_name: string;
  source_path: string;
  page_count: number;
  pages: OmrPage[];
}
export interface OmrJobStatus {
  job_id: string;
  state: "running" | "done" | "error" | "cancelled";
  phase: string;
  chunks_done: number;
  chunks_total: number;
  current_page: number | null;
  document_id: string | null;
  message: string;
  error: string | null;
  result: OmrDocument | null;
}
export interface OmrComparison {
  aligned: boolean;
  message: string;
  differences: { part: string; measure: string; left_notes: number; right_notes: number }[];
}
type DocumentRef = { document_id: string };
type PageRef = DocumentRef & { page: number };
export interface OmrOperations {
  engines: { args: Record<string, never>; result: OmrEngineInfo[] };
  prepare: { args: { path: string }; result: OmrDocument };
  start: { args: Partial<DocumentRef> & { path?: string; engine: OmrEngineId; pages?: number[]; force?: boolean }; result: { job_id: string } };
  status: { args: { job_id: string }; result: OmrJobStatus };
  cancel: { args: { job_id: string }; result: { cancelled: boolean } };
  document: { args: DocumentRef; result: OmrDocument };
  preview: { args: PageRef; result: string };
  candidate: { args: PageRef & { candidate_id: string; output_index?: number }; result: string };
  compare: { args: PageRef & { left: string; right: string }; result: OmrComparison };
  select: { args: PageRef & { candidate_id: string | null; excluded_reason?: string | null; output_index?: number }; result: OmrDocument };
  finalize: { args: DocumentRef & { acknowledge_issues: boolean; mappings?: Record<string, string> }; result: { musicxml_path: string; provenance_path: string; issues: OmrIssue[] } };
  edit: { args: PageRef & { path: string }; result: OmrDocument };
  editable: { args: PageRef & { candidate_id: string }; result: { path: string } };
  assembly: { args: DocumentRef; result: {
    targets: { id: string; name: string }[];
    segments: { page: number; parts: { key: string; id: string; name: string; suggested: string | null }[] }[];
  } };
}
