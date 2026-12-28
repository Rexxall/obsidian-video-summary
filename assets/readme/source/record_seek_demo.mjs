import fs from 'node:fs';
const [port, dir, only] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(
  list.find((t) => t.type === 'page' && !t.url.startsWith('devtools')).webSocketDebuggerUrl,
);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const call = (m, p = {}) =>
  new Promise((res) => {
    const i = ++id;
    const on = (e) => {
      const d = JSON.parse(e.data);
      if (d.id === i) {
        ws.removeEventListener('message', on);
        res(d.result || d);
      }
    };
    ws.addEventListener('message', on);
    ws.send(JSON.stringify({ id: i, method: m, params: p }));
  });
const ev = async (js) => {
  const r = await call('Runtime.evaluate', {
    expression: js,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) console.log('ERR', r.exceptionDetails.exception?.description);
  return r.result?.value;
};
const w = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => {
  console.log('timeout');
  process.exit(1);
}, 85000);
const NW = 520,
  RW = 380,
  H = 600,
  size = (h) =>
    call('Emulation.setDeviceMetricsOverride', {
      width: NW + RW,
      height: h,
      deviceScaleFactor: 2,
      mobile: false,
    });
const shot = async (f, c) =>
  fs.writeFileSync(
    `${dir}/${f}.png`,
    Buffer.from(
      (
        await call('Page.captureScreenshot', {
          format: 'png',
          clip: { x: c.x, y: c.y, width: c.w, height: c.h, scale: 1 },
        })
      ).data,
      'base64',
    ),
  );
await call('Emulation.setFocusEmulationEnabled', { enabled: true });
await size(H);
await ev(`(async()=>{app.vault.setConfig('propertiesInDocument','hidden');app.workspace.leftSplit.collapse();document.getElementById('recst')?.remove();document.head.appendChild(Object.assign(document.createElement('style'),{id:'recst',textContent:'.status-bar,.notice-container,.workspace-ribbon,.view-header,.workspace-tab-header-container,.workspace-leaf-resize-handle{display:none!important}::-webkit-scrollbar{width:0!important}*{scrollbar-width:none!important}.ih-circ{display:inline-block}'}));
 const f=app.vault.getMarkdownFiles()[0];await app.workspace.getLeaf(false).setViewState({type:'markdown',active:true,state:{file:f.path,mode:'preview'}});await new Promise(r=>setTimeout(r,1500));
 if(!document.querySelector('.vs-reader-iframe')){[...document.querySelectorAll('.markdown-preview-view a')].find(x=>/^\\d\\d:\\d\\d$/.test(x.textContent.trim()))?.click();await new Promise(r=>setTimeout(r,3500))}
 for(const t of ['backlink','outgoing-link','tag','outline','all-properties','file-properties','bookmarks'])app.workspace.detachLeavesOfType(t);app.workspace.iterateAllLeaves(l=>{if(l.getRoot()===app.workspace.rightSplit&&!l.view.containerEl.querySelector('.vs-reader-iframe'))setTimeout(()=>l.detach(),0)});app.workspace.rightSplit.expand();app.workspace.rightSplit.setSize?.(${RW});})()`);
const T = [
  ['01:25', '01:12'],
  ['02:08', '02:03'],
  ['03:32', '03:23'],
];
for (const [mode, k] of [
  ['moonstone', 'l'],
  ['obsidian', 'd'],
]) {
  if (only && only !== k) continue;
  await size(H);
  await ev(`app.changeTheme('${mode}')`);
  await w(1200);
  const boxes = [];
  await size(4200);
  await w(900);
  await ev(
    `(()=>{const v=app.workspace.getLeavesOfType('markdown')[0].view;v.previewMode.applyScroll(0);v.containerEl.querySelector('.markdown-preview-view').scrollTop=0})()`,
  );
  await w(700);
  for (let n = 0; n < 8; n++) {
    if (
      await ev(
        `(()=>{const l=app.workspace.getLeavesOfType('markdown')[0];const v=l.view.containerEl.querySelector('.markdown-preview-view');if(v.querySelectorAll('h2').length>=3)return true;l.onResize();l.view.previewMode.rerender(true);return false})()`,
      )
    )
      break;
    await w(600);
  }
  {
    const b = await ev(
      `(()=>{const v=app.workspace.getLeavesOfType('markdown')[0].view.containerEl.querySelector('.markdown-preview-view'),r=v.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:Math.min(r.height,3400),links:[...v.querySelectorAll('a')].filter(a=>/^\\d\\d:\\d\\d$/.test(a.textContent.trim())).map(a=>{const q=a.getBoundingClientRect();return [a.textContent.trim(),q.x-r.x,q.y-r.y,q.width,q.height]}),h2:[...v.querySelectorAll('h2')].map(e=>e.getBoundingClientRect().y-r.y)}})()`,
    );
    await shot(`note-${k}`, b);
    boxes.push(b);
  }
  await size(H);
  await w(1200);
  for (let i = 0; i < 3; i++) {
    await ev(
      `(()=>{const v=app.workspace.getLeavesOfType('markdown')[0].view;v.previewMode.applyScroll(0);const c=v.containerEl.querySelector('.markdown-preview-view');c.scrollTop=${Math.max(0, Math.round(boxes[0].h2[i] - 60))};c.dispatchEvent(new Event('scroll'))})()`,
    );
    await w(900);
    const hit = await ev(
      `(()=>{const v=app.workspace.getLeavesOfType('markdown')[0].view.containerEl.querySelector('.markdown-preview-view');for(const t of ${JSON.stringify(T[i])}){const a=[...v.querySelectorAll('a')].find(a=>a.textContent.trim()===t);if(a){a.click();return t}}})()`,
    );
    await w(k === 'l' ? 7500 : 3000);
    const r = await ev(
      `(()=>{const f=document.querySelector('.vs-reader-iframe'),l=f.closest('.workspace-leaf-content')||f.closest('.workspace-leaf');f.contentWindow.postMessage(JSON.stringify({event:'command',func:'unloadModule',args:['captions']}),'*');f.contentWindow.postMessage(JSON.stringify({event:'command',func:'setOption',args:['captions','track',{}]}),'*');const q=e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}};return {leaf:q(l),vid:q(f)}})()`,
    );
    await w(700);
    await shot(`side-${k}${i}`, r.leaf);
    if (k === 'l')
      for (let n = 0; n < 6; n++) {
        await shot(`vid-${k}${i}${n}`, r.vid);
        await w(450);
      }
    boxes.push({ hit, ...r });
  }
  fs.writeFileSync(`${dir}/boxes-${k}.json`, JSON.stringify(boxes));
  console.log(k, JSON.stringify(boxes).slice(0, 1400));
}
process.exit(0);
