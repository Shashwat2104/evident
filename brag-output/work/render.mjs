// node render.mjs stills <outdir> t1 t2 ...   |   node render.mjs video <silent.mp4>
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const ffmpeg = require("ffmpeg-static");
const HTML = pathToFileURL("c:/Users/atul7/OneDrive/Desktop/my-work/evident/brag-output/work/compose.html").href;
const FPS = 30, DUR = 22;
const [mode, out, ...rest] = process.argv.slice(2);

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--force-color-profile=srgb"],
  defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
await page.goto(HTML);
await page.evaluate(() => window.ready);
const frame = async (t, type = "png") => { await page.evaluate((t) => window.render(t), t); return page.screenshot({ type }); };

if (mode === "stills") {
  const { writeFileSync } = await import("node:fs");
  for (const t of rest) writeFileSync(`${out}/t${t}.png`, await frame(Number(t)));
} else {
  const ff = spawn(ffmpeg, ["-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "medium", out], { stdio: ["pipe", "ignore", "inherit"] });
  for (let i = 0; i < FPS * DUR; i++) {
    if (!ff.stdin.write(await frame(i === 0 ? 9.5 : i / FPS))) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on("close", r));
}
await browser.close();
