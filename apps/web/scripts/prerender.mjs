import { readFileSync, rmSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const { render } = await import(new URL("../dist-server/prerender.js", import.meta.url).href);
const shell = readFileSync(new URL("index.html", dist), "utf8");
// Every other page starts from the empty shell. Only the home page is filled in.
writeFileSync(new URL("app.html", dist), shell);
writeFileSync(new URL("index.html", dist), shell.replace('<div id="root"></div>', `<div id="root">${(await render("/")).replace(/<script[\s\S]*?<\/script>/g, "")}</div>`));
rmSync(new URL("../dist-server", import.meta.url), { recursive: true });
