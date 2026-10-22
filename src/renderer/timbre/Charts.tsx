import { useEffect, useRef } from "react";
import type { Measurement } from "./storage";
import { formatLevel, groupStats } from "./comparison";
const colors = ["#47d5e5", "#f0bd55"];
function Plot({
	label,
	height,
	draw,
}: {
	label: string;
	height: number;
	draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}) {
	const ref = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const render = () => {
			const w = canvas.clientWidth;
			if (!w) return;
			const dpr = window.devicePixelRatio || 1;
			canvas.width = w * dpr;
			canvas.height = height * dpr;
			const ctx = canvas.getContext("2d");
			if (!ctx) return;
			ctx.scale(dpr, dpr);
			ctx.font = "12px system-ui";
			draw(ctx, w, height);
		};
		const observer = new ResizeObserver(render);
		observer.observe(canvas);
		render();
		return () => observer.disconnect();
	}, [draw, height]);
	return (
		<canvas
			ref={ref}
			role="img"
			aria-label={label}
			style={{ width: "100%", height }}
		/>
	);
}
function line(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	x2: number,
	y2: number,
	color = "#303c46",
) {
	ctx.strokeStyle = color;
	ctx.beginPath();
	ctx.moveTo(x, y);
	ctx.lineTo(x2, y2);
	ctx.stroke();
}
export function Spectrum({
	records,
}: {
	records: (Measurement | undefined)[];
}) {
	return (
		<Plot
			label="A 與 B 頻譜比較，對數頻率 100 至 12000 Hz，各自峰值歸零，相對功率 0 至 −80 dB"
			height={240}
			draw={(ctx, w, h) => {
				const l = 48,
					r = w - 18,
					t = 14,
					b = h - 36,
					x = (hz: number) =>
						l + (Math.log(hz / 100) / Math.log(120)) * (r - l);
				ctx.fillStyle = "#aebbc6";
				for (const hz of [100, 200, 500, 1000, 2000, 5000, 10000]) {
					line(ctx, x(hz), t, x(hz), b);
					ctx.textAlign = "center";
					ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, x(hz), b + 19);
				}
				for (const db of [0, -20, -40, -60, -80]) {
					const y = t - (db / 80) * (b - t);
					line(ctx, l, y, r, y);
					ctx.textAlign = "right";
					ctx.fillText(String(db), l - 10, y + 4);
				}
				ctx.textAlign = "left";
				ctx.fillText("dB", 8, 16);
				ctx.textAlign = "right";
				ctx.fillText("Hz", r, b + 33);
				records.forEach((record, index) => {
					if (!record) return;
					const max = Math.max(...record.metrics.spectrum.map((b) => b.power));
					if (max <= 0) return;
					ctx.strokeStyle = colors[index];
					ctx.lineWidth = 1.7;
					ctx.setLineDash(index ? [5, 4] : []);
					ctx.beginPath();
					let first = true;
					for (const bin of record.metrics.spectrum) {
						if (bin.hz < 100 || bin.hz > 12000) continue;
						const db = Math.max(
							-80,
							10 * Math.log10(Math.max(bin.power / max, 1e-8)),
						);
						const y = t - (db / 80) * (b - t);
						if (first) {
							ctx.moveTo(x(bin.hz), y);
							first = false;
						} else ctx.lineTo(x(bin.hz), y);
					}
					ctx.stroke();
					ctx.setLineDash([]);
				});
				if (!records.some(Boolean)) {
					ctx.textAlign = "center";
					ctx.fillText("選擇 A 與 B 測量，開始比較頻譜", w / 2, h / 2);
				}
			}}
		/>
	);
}
export function Harmonics({
	records,
}: {
	records: (Measurement | undefined)[];
}) {
	return (
		<Plot
			label="前 12 泛音頻帶功率占比，A 青色、B 金色，百分比以各自前 12 泛音總功率為分母"
			height={165}
			draw={(ctx, w, h) => {
				const l = 38,
					r = w - 12,
					b = h - 26,
					t = 18,
					max = Math.max(
						0.1,
						...records.flatMap((r) => r?.metrics.harmonics ?? []),
					),
					ceiling = Math.ceil(max * 10) / 10,
					step = (r - l) / 12;
				ctx.fillStyle = "#aebbc6";
				for (let i = 0; i <= 4; i++) {
					const y = b - (i / 4) * (b - t);
					line(ctx, l, y, r, y);
					ctx.textAlign = "right";
					ctx.fillText(
						`${Math.round(((ceiling * i) / 4) * 100)}%`,
						l - 5,
						y + 4,
					);
				}
				for (let i = 0; i < 12; i++) {
					ctx.fillStyle = "#aebbc6";
					ctx.textAlign = "center";
					ctx.fillText(String(i + 1), l + (i + 0.5) * step, b + 18);
					records.forEach((record, index) => {
						if (!record) return;
						const value = record.metrics.harmonics[i] ?? 0;
						ctx.fillStyle = colors[index];
						const height = (value / ceiling) * (b - t);
						ctx.fillRect(
							l + i * step + step * 0.12 + index * step * 0.38,
							b - height,
							step * 0.3,
							height,
						);
					});
				}
			}}
		/>
	);
}
export function Ranges({ groups }: { groups: Measurement[][] }) {
	const stats = groups.map((rows) =>
		rows.length ? groupStats(rows) : undefined,
	);
	return (
		<div className="tone-ranges">
			{(["rms", "centroid"] as const).map((metric) => {
				const values = stats.flatMap((s) =>
						s ? [s[metric].min, s[metric].max].filter(Number.isFinite) : [],
					),
					min = values.length ? Math.min(...values) : 0,
					max = values.length ? Math.max(...values) : 1,
					pad = Math.max((max - min) * 0.15, metric === "rms" ? 1 : 100),
					lo = min - pad,
					hi = max + pad;
				return (
					<div key={metric}>
						<h4>{metric === "rms" ? "RMS（dBFS）" : "頻譜重心（Hz）"}</h4>
						<Plot
							label={`${metric === "rms" ? "RMS dBFS" : "重心 Hz"}，同組重測的中位數與最小最大值`}
							height={60}
							draw={(ctx, w) => {
								const l = 45,
									r = w - 15,
									x = (v: number) => l + ((v - lo) / (hi - lo)) * (r - l);
								ctx.fillStyle = "#aebbc6";
								ctx.textAlign = "left";
								ctx.fillText(lo.toFixed(0), l, 56);
								ctx.textAlign = "right";
								ctx.fillText(hi.toFixed(0), r, 56);
								line(ctx, l, 47, r, 47);
								stats.forEach((s, i) => {
									if (!s) return;
									const v = s[metric],
										y = 14 + i * 19;
									ctx.fillStyle = colors[i];
									ctx.textAlign = "left";
									ctx.fillText(i ? "B" : "A", 8, y + 4);
									if (!Number.isFinite(v.min) || !Number.isFinite(v.max)) {
										ctx.fillText("含靜音，請見數值範圍", l, y + 4);
										return;
									}
									line(ctx, x(v.min), y, x(v.max), y, colors[i]);
									line(ctx, x(v.min), y - 4, x(v.min), y + 4, colors[i]);
									line(ctx, x(v.max), y - 4, x(v.max), y + 4, colors[i]);
									ctx.beginPath();
									ctx.arc(x(v.median), y, 4, 0, Math.PI * 2);
									ctx.fill();
								});
							}}
						/>
						<p>
							{stats
								.map((s, i) =>
									s
										? `${i ? "B" : "A"}：${formatLevel(s[metric].median)}（${formatLevel(s[metric].min)}–${formatLevel(s[metric].max)}），${s.count} 次`
										: `${i ? "B" : "A"}：未選擇`,
								)
								.join(" ／ ")}
						</p>
					</div>
				);
			})}
		</div>
	);
}
