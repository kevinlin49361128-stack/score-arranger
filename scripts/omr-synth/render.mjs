/**
 * 把公有領域 MusicXML 渲染成乾淨印刷 PDF — 合成 OMR 評估輸入。
 * 答案 = 原 MusicXML (印出來的就是它), 因此不是人工核對集, 只量「乾淨印刷」上限。
 *
 * node scripts/omr-synth/render.mjs <in.musicxml> <out.pdf>
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import createVerovioModule from "verovio/wasm";
import { VerovioToolkit } from "verovio/esm";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: render.mjs <in.musicxml> <out.pdf>");
  process.exit(2);
}
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const tk = new VerovioToolkit(await createVerovioModule());
tk.setOptions({ pageWidth: 2100, pageHeight: 2970, scale: 40, breaks: "auto", footer: "none" });
tk.loadData(readFileSync(input, "utf8"));
const pages = [];
for (let i = 1; i <= tk.getPageCount(); i++) pages.push(tk.renderToSVG(i));

const dir = mkdtempSync(join(tmpdir(), "omr-synth-"));
const html = join(dir, "score.html");
writeFileSync(
  html,
  `<!doctype html><meta charset="utf-8"><style>@page{size:210mm 297mm;margin:0}
body{margin:0}.p{width:210mm;height:297mm;page-break-after:always;overflow:hidden}
.p svg{width:100%;height:100%}</style>${pages.map((s) => `<div class="p">${s}</div>`).join("")}`,
);
execFileSync(CHROME, [
  "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
  `--print-to-pdf=${output}`, `file://${html}`,
], { stdio: "ignore" });
console.log(`${output}: ${pages.length} page(s)`);
