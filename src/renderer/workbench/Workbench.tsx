import {
	createContext,
	useContext,
	useEffect,
	useMemo,
	useState,
	type ReactNode,
} from "react";
import { useSessionStore } from "../stores/sessionStore";
import { TabStrip } from "../components/TabStrip";
import { VariantBar } from "../components/VariantBar";
import { SectionNavigator } from "../components/SectionNavigator";
import { PlaybackControls } from "../components/PlaybackControls";
import { ExportMenu } from "../components/ExportMenu";
import { ZoomControls } from "../components/ZoomControls";
import { TimbreWorkspace } from "../timbre/TimbreWorkspace";
import { AccompanimentWorkspace } from "../accompaniment/AccompanimentWorkspace";
import "./workbench.css";
export type ScoreView = "compare" | "target" | "source";
interface WorkspaceOptions {
	view: ScoreView;
	setView: (view: ScoreView) => void;
	syncScroll: boolean;
	setSyncScroll: (sync: boolean) => void;
	/** 下方播放列目前選的是哪一份譜 */
	playbackSide: "source" | "target";
}
const Context = createContext<WorkspaceOptions | null>(null);
export function useWorkbench() {
	const value = useContext(Context);
	if (!value) throw Error("工作區未初始化");
	return value;
}
export function Workbench({ children }: { children: ReactNode }) {
	const [workspace, setWorkspace] = useState<"score" | "timbre" | "accompaniment">("score"),
		[drawer, setDrawer] = useState(false),
		[view, setView] = useState<ScoreView>("compare"),
		[syncScroll, setSyncScroll] = useState(true),
		[practice, setPractice] = useState(false),
		[side, setSide] = useState<"source" | "target">("target"),
		[advanced, setAdvanced] = useState(false);
	useEffect(() => {
		useSessionStore.getState().setPanelLayout("horizontal");
		useSessionStore.getState().setZoom(0.5);
	}, []);

	const source = useSessionStore((s) => s.sourcePath),
		target = useSessionStore((s) => s.targetMusicXML),
		loading = useSessionStore((s) => s.isLoading),
		setMetronomeOpen = useSessionStore((s) => s.setMetronomeOpen);
	const activeTabId = useSessionStore((s) => s.activeTabId);
	const theme = useSessionStore((s) => s.theme);
	const title = source
		? source.startsWith("corpus:")
			? source.slice(7)
			: source.split("/").at(-1)
		: "新的改編專案";
	const playbackSide = target ? side : "source";
	const context = useMemo(
		() => ({ view, setView, syncScroll, setSyncScroll, playbackSide }),
		[view, syncScroll, playbackSide],
	);
	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape") setPractice(false);
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, []);
	function switchWorkspace(next: "score" | "timbre" | "accompaniment") {
		if (next !== "score") {
			window.dispatchEvent(new CustomEvent("sa:stop-score-playback"));
			setMetronomeOpen(false);
		}
		setPractice(false);
		setWorkspace(next);
	}
	return (
		<Context.Provider value={context}>
			<div className="arranger-shell" data-theme={theme}>
				<header className="workbench-header">
					<button
						className="workbench-project-toggle"
						aria-expanded={drawer}
						onClick={() => setDrawer(!drawer)}
					>
						專案清單
					</button>
					<span className="workbench-brand">Score Arranger</span>
					<nav aria-label="主要工作區">
						<button
							aria-current={workspace === "score" ? "page" : undefined}
							onClick={() => switchWorkspace("score")}
						>
							樂譜工作區
						</button>
						<button
							aria-current={workspace === "timbre" ? "page" : undefined}
							onClick={() => switchWorkspace("timbre")}
						>
							音色分析
						</button>
						<button
							aria-current={workspace === "accompaniment" ? "page" : undefined}
							onClick={() => switchWorkspace("accompaniment")}
						>
							自動伴奏
						</button>
						<div className="workbench-practice">
							<button
								aria-expanded={practice}
								onClick={() => setPractice(!practice)}
							>
								練習工具
							</button>
							{practice && (
								<div className="workbench-practice-menu">
									<button
										onClick={() => {
											switchWorkspace("score");
											window.dispatchEvent(
												new CustomEvent("sa:request-teacher-hub"),
											);
										}}
									>
										教師中心與練習紀錄
									</button>
									<button
										onClick={() => {
											setMetronomeOpen(true);
											setPractice(false);
										}}
									>
										開啟節拍器
									</button>
								</div>
							)}
						</div>
					</nav>
					{workspace === "timbre" && (
						<button
							className="workbench-primary"
							onClick={() =>
								window.dispatchEvent(
									new CustomEvent("sa:timbre-new-measurement"),
								)
							}
						>
							新增一次測量
						</button>
					)}
					<span className="workbench-project-title" title={source ?? ""}>
						{title}
					</span>
					{workspace === "score" && (
						<ExportMenu
							buttonStyle={{
								background: "#f0bd55",
								color: "#151b20",
								border: "none",
								padding: "8px 14px",
								borderRadius: 6,
							}}
							disabled={loading || (!target && !source)}
						/>
					)}
				</header>
				<div className="workbench-body">
					<aside
						className="workbench-projects"
						hidden={!drawer}
						aria-label="專案檔案"
					>
						<div className="workbench-sidebar-title">
							<h2>專案檔案</h2>
							<button onClick={() => setDrawer(false)}>收合</button>
						</div>
						<h3>樂譜專案</h3>
						<TabStrip />
						<button
							onClick={() => {
								switchWorkspace("score");
								window.dispatchEvent(new CustomEvent("sa:request-open-score"));
							}}
						>
							匯入樂譜
						</button>
						<details open>
							<summary>改編版本</summary>
							<VariantBar />
						</details>
						<details>
							<summary>段落與排練記號</summary>
							<SectionNavigator />
						</details>
						<h3>音色測量</h3>
						<button onClick={() => switchWorkspace("timbre")}>
							逐弦紀錄與換弦比較
						</button>
						<p>音色測量獨立保存；不會自動改變樂譜或套用 EQ。</p>
					</aside>
					<div className="workbench-score-stage" hidden={workspace !== "score"}>
						{children}
					</div>
					<div className="workbench-tone-stage" hidden={workspace !== "timbre"}>
						<TimbreWorkspace
							embedded
							active={workspace === "timbre"}
							onReturnToScore={() => switchWorkspace("score")}
						/>
					</div>
					<div className="workbench-tone-stage" hidden={workspace !== "accompaniment"}>
						<AccompanimentWorkspace
							active={workspace === "accompaniment"}
							onReturnToScore={() => switchWorkspace("score")}
						/>
					</div>
				</div>
				{workspace === "score" && source && (
					<footer className="workbench-transport">
						<strong>樂譜合成試聽</strong>
						<fieldset aria-label="試聽來源">
							<button
								disabled={!source}
								aria-pressed={playbackSide === "source"}
								onClick={() => setSide("source")}
							>
								原譜
							</button>
							<button
								disabled={!target && !source}
								aria-pressed={playbackSide === "target"}
								onClick={() => setSide("target")}
							>
								改編譜
							</button>
						</fieldset>
						<div className={`workbench-player ${advanced ? "expanded" : ""}`}>
							<PlaybackControls
								key={`${activeTabId}-${playbackSide}`}
								side={playbackSide}
								compact={!advanced}
								syncBoth={view === "compare"}
							/>
						</div>
						<button
							aria-expanded={advanced}
							onClick={() => setAdvanced(!advanced)}
						>
							{advanced ? "收合播放設定" : "播放設定"}
						</button>
						<ZoomControls />
					</footer>
				)}
			</div>
		</Context.Provider>
	);
}
