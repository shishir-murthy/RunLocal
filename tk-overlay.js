/* RunLocal Tkinter DOM renderer. Receives snapshots from tkinter-shim.py via the Python worker. */
(() => {
  'use strict';
  const esc = s => String(s == null ? '' : s);
  class TkOverlay {
    constructor() {
      this.windows = new Map(); this.nodes = new Map(); this.dispatch = null; this.z = 1000;
      this.host = document.createElement('div'); this.host.id = 'tk-overlay-host';
      document.body.appendChild(this.host);
    }
    send(payload) { if (this.dispatch) this.dispatch(payload); }
    apply(m, dispatch) {
      this.dispatch = dispatch || this.dispatch;
      if (m.toast) this.toast(m.toast);
      if (m.dlg) this.dialog(m.dlg);
      for (const id of (m.del || [])) this.remove(id);
      for (const op of (m.ops || [])) this.upsert(op);
    }
    toast(message) {
      let el = this.host.querySelector('.tk-toast');
      if (!el) { el = document.createElement('div'); el.className = 'tk-toast'; this.host.appendChild(el); }
      el.textContent = message; el.hidden = false;
      clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
    }
    dialog(d) { this.toast((d.title ? d.title + ': ' : '') + d.msg); }
    windowFor(op) {
      let p = op;
      while (p && p.p) { p = this.nodes.get(p.p)?.op; }
      return p && (p.k === 'tk' || p.k === 'toplevel') ? p.id : null;
    }
    ensureWindow(id, op) {
      let w = this.windows.get(id); if (w) return w;
      const win = document.createElement('section'); win.className = 'tk-window'; win.dataset.tkWindow = id;
      win.style.zIndex = ++this.z;
      const bar = document.createElement('header'); bar.className = 'tk-titlebar';
      const title = document.createElement('strong'); title.className = 'tk-title';
      const controls = document.createElement('div'); controls.className = 'tk-controls';
      const close = this.control('', 'Close', () => this.send({id, t:'close'}));
      const min = this.control('', 'Minimize', () => this.minimize(id));
      const max = this.control('', 'Maximize', () => this.toggleMaximize(id));
      controls.append(close, min, max); bar.append(title, controls);
      const body = document.createElement('div'); body.className = 'tk-window-body';
      win.append(bar, body); this.host.appendChild(win);
      this.drag(bar, win);
      win.addEventListener('pointerdown', () => { win.style.zIndex = ++this.z; });
      w = { el:win, bar, title, body, minimized:false, maximized:false, restore:null };
      this.windows.set(id, w); return w;
    }
    control(label, title, fn) {
      const b = document.createElement('button'); b.type='button'; b.textContent=label;
      b.title=title; b.setAttribute('aria-label', title); b.className='tk-control tk-'+title.toLowerCase();
      b.addEventListener('click', e => { e.stopPropagation(); fn(); }); return b;
    }
    minimize(id) {
      const w=this.windows.get(id); if(!w || w.minimized) return;
      w.minimized=true; w.el.classList.add('tk-minimized'); this.renderDock();
    }
    restore(id) {
      const w=this.windows.get(id); if(!w) return;
      w.minimized=false; w.el.classList.remove('tk-minimized');
      w.el.style.zIndex=++this.z; this.renderDock();
    }
    toggleMaximize(id) {
      const w=this.windows.get(id); if(!w) return;
      if(!w.maximized) {
        w.restore={left:w.el.style.left,top:w.el.style.top,width:w.el.style.width,height:w.el.style.height,transform:w.el.style.transform};
        w.maximized=true; w.el.classList.add('tk-maximized');
      } else {
        w.maximized=false; w.el.classList.remove('tk-maximized');
        const r=w.restore||{}; for(const k of ['left','top','width','height','transform']) w.el.style[k]=r[k]||'';
      }
    }
    renderDock() {
      let dock=this.host.querySelector('.tk-dock');
      if(!dock){dock=document.createElement('div');dock.className='tk-dock';this.host.appendChild(dock);}
      dock.replaceChildren();
      for(const [id,w] of this.windows) if(w.minimized) {
        const b=document.createElement('button'); b.type='button'; b.className='tk-dock-item';
        b.textContent=w.title.textContent||'Tkinter window'; b.title='Restore '+b.textContent;
        b.addEventListener('click',()=>this.restore(id)); dock.appendChild(b);
      }
      dock.hidden=!dock.children.length;
    }
    drag(bar, win) {
      let active = false, pointerId = null, startX = 0, startY = 0, originX = 0, originY = 0;
      const move = e => {
        if (!active || e.pointerId !== pointerId) return;
        e.preventDefault();
        const rect = win.getBoundingClientRect();
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);
        const x = Math.min(maxX, Math.max(0, originX + e.clientX - startX));
        const y = Math.min(maxY, Math.max(0, originY + e.clientY - startY));
        win.style.left = `${x}px`;
        win.style.top = `${y}px`;
      };
      const end = e => {
        if (!active || (e.pointerId != null && e.pointerId !== pointerId)) return;
        active = false; pointerId = null;
        document.removeEventListener('pointermove', move, true);
        document.removeEventListener('pointerup', end, true);
        document.removeEventListener('pointercancel', end, true);
      };
      bar.addEventListener('pointerdown', e => {
        if (e.target.closest('.tk-controls') || win.classList.contains('tk-maximized') || e.button !== 0) return;
        const rect = win.getBoundingClientRect();
        // Freeze the current visual position before moving; never mix centered transforms with drag deltas.
        win.style.transform = 'none';
        win.style.left = `${rect.left}px`;
        win.style.top = `${rect.top}px`;
        startX = e.clientX; startY = e.clientY;
        originX = rect.left; originY = rect.top;
        pointerId = e.pointerId; active = true;
        document.addEventListener('pointermove', move, {capture:true, passive:false});
        document.addEventListener('pointerup', end, true);
        document.addEventListener('pointercancel', end, true);
        e.preventDefault();
      });
    }
    upsert(op) {
      this.nodes.set(op.id, {op, el:this.nodes.get(op.id)?.el});
      const rootId = op.k === 'tk' || op.k === 'toplevel' ? op.id : this.windowFor(op);
      if (!rootId) return;
      const w = this.ensureWindow(rootId, op.k === 'tk' || op.k === 'toplevel' ? op : this.nodes.get(rootId)?.op || op);
      const rootOp = this.nodes.get(rootId)?.op || op;
      w.title.textContent = esc(rootOp.o?.title || 'Tkinter window');
      if (w.minimized) this.renderDock();
      if (op.k === 'tk' || op.k === 'toplevel') {
        const geo = /^([0-9]+)x([0-9]+)(?:([+-][0-9]+)([+-][0-9]+))?$/.exec(esc(op.o?.geometry));
        if (geo) {
          w.el.style.width=Math.min(Math.max(220,+geo[1]),window.innerWidth-24)+'px';
          w.el.style.minHeight=Math.max(120,+geo[2])+'px';
          if(geo[3] || geo[4]) { w.el.style.transform='none'; if(geo[3])w.el.style.left=Math.max(0,+geo[3])+'px'; if(geo[4])w.el.style.top=Math.max(0,+geo[4])+'px'; }
        }
        return;
      }
      let node=this.nodes.get(op.id); let el=node.el;
      const tag = ({frame:'div',labelframe:'fieldset',label:'div',button:'button',sep:'hr',entry:'input',text:'textarea',check:'label',radio:'label',scale:'input',progress:'progress',list:'select',combo:'select'})[op.k] || 'div';
      if (!el || el.tagName.toLowerCase() !== tag) { const fresh=document.createElement(tag); if(el)el.replaceWith(fresh); el=fresh; node.el=el; }
      el.className='tk-widget tk-'+op.k; el.dataset.tkId=op.id;
      const o=op.o||{}; const text=esc(o.text ?? o.title ?? '');
      if(op.k==='label') el.textContent=text;
      else if(op.k==='button'){el.textContent=text; el.disabled=o.state==='disabled'; el.onclick=()=>this.send({id:op.id,t:'cmd'});}
      else if(op.k==='entry'){el.type='text';el.value=esc(op.value);el.placeholder=text;el.disabled=o.state==='disabled';el.onchange=()=>this.send({id:op.id,t:'val',v:el.value});}
      else if(op.k==='text'){el.value=esc(op.value);el.onchange=()=>this.send({id:op.id,t:'val',v:el.value});}
      else if(op.k==='check'||op.k==='radio'){
        const input=el.querySelector('input')||document.createElement('input');input.type=op.k==='check'?'checkbox':'radio';input.checked=!!op.value;input.onchange=()=>this.send({id:op.id,t:'val',v:input.checked});
        if(!input.parentNode)el.appendChild(input); let span=el.querySelector('span');if(!span){span=document.createElement('span');el.appendChild(span);}span.textContent=text;
      } else if(op.k==='scale'){el.type='range';el.min=o.from??0;el.max=o.to??100;el.value=op.value??0;el.oninput=()=>this.send({id:op.id,t:'val',v:Number(el.value)});}
      else if(op.k==='progress'){el.max=o.maximum??100;el.value=o.value??0;}
      else if(op.k==='list'||op.k==='combo'){el.replaceChildren();const items=op.value?.items||o.values||[];items.forEach((v,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=String(v);el.appendChild(option);});el.onchange=()=>this.send({id:op.id,t:'val',v:op.k==='list'?[Number(el.value)]:String(items[Number(el.value)]??'')});}
      else if(op.k==='labelframe'){el.dataset.label=text;}
      this.styleWidget(el,o);
      this.placeWidget(op,el,w);
    }
    styleWidget(el,o){
      if(o.fg)el.style.color=o.fg;if(o.bg)el.style.background=o.bg;
      if(o.width)el.style.width=Math.max(24,Number(o.width)*8)+'px';if(o.height)el.style.minHeight=Math.max(20,Number(o.height)*20)+'px';
      if(o.font)el.style.font=Array.isArray(o.font)?o.font.join(' '):String(o.font);
      if(o.state==='disabled')el.setAttribute('aria-disabled','true');else el.removeAttribute('aria-disabled');
    }
    placeWidget(op,el,w){
      const parent=op.p===null?w.body:(this.nodes.get(op.p)?.el || w.body);
      if(el.parentElement!==parent)parent.appendChild(el);
      const m=op.m, mo=op.mo||{};
      if(m==='pack'){
        el.style.display=mo.side==='left'||mo.side==='right'?'inline-flex':'flex';el.style.flexDirection='row';
        el.style.margin=(Number(mo.pady||mo.ipady||0)*2)+'px '+(Number(mo.padx||mo.ipadx||0)*2)+'px';
        if(mo.fill==='x'||mo.fill==='both')el.style.width='100%';
        if(mo.fill==='y'||mo.fill==='both')el.style.minHeight='48px';
      }else if(m==='grid'){
        parent.style.display='grid';parent.style.gridTemplateColumns='repeat(12, minmax(0,1fr))';
        el.style.gridColumn=(Number(mo.column||0)+1)+' / span '+Math.max(1,Number(mo.columnspan||1));
        el.style.gridRow=(Number(mo.row||0)+1)+' / span '+Math.max(1,Number(mo.rowspan||1));el.style.margin='4px';
      }else if(m==='place'){el.style.position='absolute';if(mo.x!=null)el.style.left=mo.x+'px';if(mo.y!=null)el.style.top=mo.y+'px';}
      el.style.boxSizing='border-box';
    }
    remove(id){const n=this.nodes.get(id);if(n?.el)n.el.remove();this.nodes.delete(id);const w=this.windows.get(id);if(w){w.el.remove();this.windows.delete(id);this.renderDock();}}
    clearAll(){for(const w of this.windows.values())w.el.remove();this.windows.clear();this.nodes.clear();this.renderDock();}
  }
  window.runLocalTkOverlay = new TkOverlay();
})();
