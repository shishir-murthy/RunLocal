# RunLocal tkinter shim: widgets live in Python, the overlay (tk-overlay.js) draws them.
import sys, json, asyncio, traceback, types, js

_W = {}; _roots = []; _T = {}; _D = set(); _X = []
_S = {'n': 0, 't': 0, 'fut': None, 'hold': False, 'sched': False, 'skip': None}
for _k, _v in dict(N='n', S='s', E='e', W='w', NE='ne', NW='nw', SE='se', SW='sw', NS='ns', EW='ew', NSEW='nsew',
        LEFT='left', RIGHT='right', TOP='top', BOTTOM='bottom', X='x', Y='y', BOTH='both', NONE='none', CENTER='center',
        END='end', INSERT='insert', WORD='word', CHAR='char', HORIZONTAL='horizontal', VERTICAL='vertical',
        NORMAL='normal', DISABLED='disabled', ACTIVE='active', FLAT='flat', RAISED='raised', SUNKEN='sunken',
        GROOVE='groove', RIDGE='ridge', SOLID='solid', SINGLE='single', BROWSE='browse', MULTIPLE='multiple',
        EXTENDED='extended', ALL='all', ANCHOR='anchor').items():
    globals()[_k] = _v
YES = TRUE = 1; NO = FALSE = 0
class _Hold(BaseException): pass

def _post(m): js.postMessage(js.JSON.parse(json.dumps(m, default=str)))
def _flush():
    _S['sched'] = False
    ops = [_W[i]._snap() for i in sorted(_D, key=lambda i: int(i[1:])) if i in _W]
    _D.clear(); dl = list(_X); _X.clear()
    if ops or dl: _post({'type': 'tk', 'ops': ops, 'del': dl})
def _mark(w):
    if w._id == _S['skip']: return
    _D.add(w._id)
    if not _S['sched']:
        _S['sched'] = True
        try: asyncio.get_event_loop().call_soon(_flush)
        except Exception: pass
def _run(fn, *a):
    try: return fn(*a)
    except Exception: traceback.print_exc()
    finally: _flush()
def _toast(t): _post({'type': 'tk', 'toast': t})
def _end():
    f = _S['fut']
    if f and not f.done(): f.set_result(None)
    elif _S['hold']: _S['hold'] = False; _post({'type': 'tkdone'})
def _root(): return _roots[0] if _roots else Tk()

class Variable:
    _t = ''; _c = str
    def __init__(self, master=None, value=None, name=None):
        self._v = self._t if value is None else self._c(value); self._ws = []; self._tr = []
    def get(self): return self._v
    def set(self, v):
        self._v = self._c(v)
        for w in self._ws: _mark(w)
        for f in self._tr: _run(f, '', '', 'write')
    def trace_add(self, mode, cb): self._tr.append(cb); return 'tr%d' % len(self._tr)
    trace = trace_variable = lambda self, mode, cb: self.trace_add(mode, cb)
class StringVar(Variable): pass
class IntVar(Variable): _t = 0; _c = int
class DoubleVar(Variable): _t = 0.0; _c = float
class BooleanVar(Variable): _t = False; _c = bool
class Event:
    def __init__(self, **k): self.__dict__.update(k)

_OPT = {'foreground': 'fg', 'background': 'bg', 'borderwidth': 'bd', 'from_': 'from'}
_NOOP = set('focus_set focus focus_force focus_get grab_set grab_release lift lower tkraise iconbitmap iconphoto minsize maxsize attributes wm_attributes overrideredirect option_add pack_propagate grid_propagate propagate state withdraw deiconify iconify tk_setPalette see icursor flash selection_range select_range'.split())

class Misc:
    _kind = 'frame'
    def __init__(self, master=None, cnf=None, **kw):
        _S['n'] += 1; self._id = 'w%d' % _S['n']
        self._dead = False; self.children = {}; self._o = {}; self._m = None; self._mo = {}
        self._b = {}; self._po = []; self._gr = {}; self._gc = {}
        if master is None and not isinstance(self, Tk): master = _root()
        self.master = master
        if master is not None: master.children[self._id] = self
        _W[self._id] = self
        self._init(); self.configure(cnf, **kw)
    def _init(self): pass
    def _val(self): return None
    def configure(self, cnf=None, **kw):
        kw = {**(cnf or {}), **kw}
        if not kw: return dict(self._o)
        for k, v in kw.items():
            k = _OPT.get(k, k)
            if isinstance(v, Variable) and self not in v._ws: v._ws.append(self)
            self._o[k] = v
        _mark(self)
    config = configure
    def cget(self, k): return self._o.get(_OPT.get(k, k))
    def __setitem__(self, k, v): self.configure(**{k: v})
    __getitem__ = cget
    def keys(self): return list(self._o)
    def __getattr__(self, n):
        if n in _NOOP: return lambda *a, **k: None
        raise AttributeError(n)
    def _snap(self):
        o = {k: v for k, v in self._o.items() if not callable(v) and not isinstance(v, Variable)}
        tv = self._o.get('textvariable')
        if tv is not None: o['text'] = str(tv.get())
        v = self._val()
        if v is not None: o['value'] = v
        return {'id': self._id, 'k': self._kind, 'p': self.master._id if self.master else None, 'o': o,
                'm': self._m, 'mo': self._mo, 'ch': self._po, 'gr': self._gr, 'gc': self._gc, 'b': list(self._b)}
    # geometry managers
    def _setm(self, m, kw):
        p = self.master
        if p and self._id in p._po: p._po.remove(self._id)
        self._m, self._mo = m, kw
        if m == 'pack' and p: p._po.append(self._id)
        _mark(self)
        if p: _mark(p)
    def pack(self, cnf=None, **kw): self._setm('pack', {**(cnf or {}), **kw})
    def grid(self, cnf=None, **kw): self._setm('grid', {**(cnf or {}), **kw})
    def place(self, cnf=None, **kw): self._setm('place', {**(cnf or {}), **kw})
    pack_configure, grid_configure, place_configure = pack, grid, place
    def pack_forget(self): self._setm(None, {})
    grid_forget = place_forget = grid_remove = pack_forget
    def grid_rowconfigure(self, i, cnf=None, **kw): self._gr[i] = {**(cnf or {}), **kw}.get('weight', 0); _mark(self)
    def grid_columnconfigure(self, i, cnf=None, **kw): self._gc[i] = {**(cnf or {}), **kw}.get('weight', 0); _mark(self)
    rowconfigure, columnconfigure = grid_rowconfigure, grid_columnconfigure
    # events and timers
    def bind(self, seq, fn=None, add=None): self._b[seq] = fn; _mark(self); return seq
    def unbind(self, seq, fid=None): self._b.pop(seq, None); _mark(self)
    def bind_all(self, seq, fn=None, add=None): return self._top().bind(seq, fn)
    def _top(self):
        w = self
        while w.master is not None: w = w.master
        return w
    def _ev(self, m):
        fn = self._b.get(m['s'])
        if fn: fn(Event(widget=self, x=m.get('x'), y=m.get('y'), x_root=m.get('xr'), y_root=m.get('yr'),
                        char=m.get('ch', ''), keysym=m.get('ks', ''), keycode=m.get('kc'), num=m.get('n'), delta=-(m.get('dl') or 0)))
    def after(self, ms, fn=None, *a):
        _S['t'] += 1; k = 'after#%d' % _S['t']
        def go(): _T.pop(k, None); fn and _run(fn, *a)
        _T[k] = asyncio.get_event_loop().call_later((ms or 0) / 1000, go); return k
    def after_idle(self, fn, *a): return self.after(0, fn, *a)
    def after_cancel(self, k):
        h = _T.pop(k, None)
        if h: h.cancel()
    def update(self): _flush()
    update_idletasks = update
    def winfo_exists(self): return int(not self._dead)
    def winfo_screenwidth(self): return 1280
    def winfo_screenheight(self): return 800
    def winfo_width(self): return int(self._o.get('width') or 200)
    def winfo_height(self): return int(self._o.get('height') or 100)
    def winfo_children(self): return list(self.children.values())
    def wait_window(self, w=None): pass
    def destroy(self):
        if self._dead: return
        for c in list(self.children.values()): c.destroy()
        self._dead = True; _X.append(self._id); _W.pop(self._id, None)
        if self.master: self.master.children.pop(self._id, None); _mark(self.master)
        if self in _roots: _roots.remove(self)
        if isinstance(self, Tk): _end()
        _flush()
    def quit(self): _end()
    def mainloop(self, n=0):
        _flush()
        if _roots: _S['hold'] = True; raise _Hold()

class Frame(Misc): _kind = 'frame'
class LabelFrame(Misc): _kind = 'labelframe'
class Label(Misc): _kind = 'label'
class Button(Misc):
    _kind = 'button'
    def _cmd(self):
        c = self._o.get('command')
        if c and self._o.get('state') != 'disabled': c()
    invoke = _cmd
class Separator(Misc): _kind = 'sep'

class _Win(Misc):
    def _init(self): self._pr = {}
    def title(self, s=None):
        if s is None: return self._o.get('title', '')
        self.configure(title=str(s))
    def geometry(self, s=None):
        if s is None: return self._o.get('geometry', '')
        self.configure(geometry=str(s))
    def resizable(self, w=True, h=True): self.configure(resizable=[bool(w), bool(h)])
    def protocol(self, n, fn=None): self._pr[n] = fn
    def _close(self):
        fn = self._pr.get('WM_DELETE_WINDOW')
        fn() if fn else self.destroy()
    wm_title, wm_geometry, wm_protocol = title, geometry, protocol
class Tk(_Win):
    _kind = 'tk'
    def __init__(self, screenName=None, baseName=None, className='Tk', useTk=1):
        _roots.append(self); Misc.__init__(self, None); self._o['title'] = 'tk'
class Toplevel(_Win):
    _kind = 'toplevel'

class Entry(Misc):
    _kind = 'entry'
    def _init(self): self._s = ''
    def _val(self):
        tv = self._o.get('textvariable'); return str(tv.get()) if tv is not None else self._s
    def get(self): return self._val()
    def _put(self, s):
        tv = self._o.get('textvariable')
        if tv is not None: tv.set(s)
        else: self._s = s
        _mark(self)
    def _ix(self, i, t):
        i = str(i); return len(t) if i in ('end', 'insert') else max(0, min(len(t), int(i)))
    def insert(self, i, s): t = self._val(); i = self._ix(i, t); self._put(t[:i] + str(s) + t[i:])
    def delete(self, a, b=None):
        t = self._val(); a = self._ix(a, t); b = a + 1 if b is None else self._ix(b, t); self._put(t[:a] + t[b:])
    def _set(self, v): _S['skip'] = self._id; self._put(v); _S['skip'] = None
class Text(Entry):
    _kind = 'text'
    def _ix(self, i, t):
        i = str(i); u = t + '\n'
        if i == 'end': return len(u)
        if i in ('end-1c', 'insert'): return len(t)
        l, c = i.split('.'); L = u.split('\n'); l = max(1, min(len(L), int(l)))
        return sum(len(x) + 1 for x in L[:l - 1]) + min(int(c) if c != 'end' else 10**9, len(L[l - 1]))
    def get(self, a, b=None):
        u = self._val() + '\n'; i = self._ix(a, u[:-1]); return u[i:self._ix(b, u[:-1])] if b is not None else u[i:i + 1]
    def insert(self, i, s, *tags): t = self._val(); i = min(self._ix(i, t), len(t)); self._put(t[:i] + str(s) + t[i:])
    def delete(self, a, b=None):
        t = self._val(); a = min(self._ix(a, t), len(t)); b = a + 1 if b is None else min(self._ix(b, t), len(t)); self._put(t[:a] + t[b:])

class Checkbutton(Misc):
    _kind = 'check'
    def _init(self): self._c = False
    def _on(self): return self._o.get('onvalue', 1)
    def _val(self):
        v = self._o.get('variable'); return (v.get() == self._on()) if v is not None else self._c
    def _put(self, on):
        v = self._o.get('variable')
        if v is not None: v.set(self._on() if on else self._o.get('offvalue', 0))
        else: self._c = on
        _mark(self)
    def _set(self, on): self._put(bool(on)); self._cmd2()
    def _cmd2(self):
        c = self._o.get('command'); c and c()
    def select(self): self._put(True)
    def deselect(self): self._put(False)
    def toggle(self): self._put(not self._val())
    def invoke(self): self.toggle(); self._cmd2()
class Radiobutton(Checkbutton):
    _kind = 'radio'
    def _val(self):
        v = self._o.get('variable'); return v is not None and v.get() == self._o.get('value')
    def _put(self, on):
        v = self._o.get('variable')
        if v is not None and on: v.set(self._o.get('value'))
    def invoke(self): self._put(True); self._cmd2()

class Scale(Misc):
    _kind = 'scale'
    def _init(self): self._v = 0
    def _val(self):
        v = self._o.get('variable'); return v.get() if v is not None else self._v
    def get(self): return self._val()
    def set(self, x):
        v = self._o.get('variable')
        if v is not None: v.set(x)
        else: self._v = x
        _mark(self)
    def _set(self, x):
        _S['skip'] = self._id; self.set(x); _S['skip'] = None
        c = self._o.get('command'); c and c(str(x))
class Progressbar(Misc):
    _kind = 'progress'
    def step(self, a=1): self.configure(value=self._o.get('value', 0) + a)
    def start(self, n=None): pass
    def stop(self): pass

class Listbox(Misc):
    _kind = 'list'
    def _init(self): self._it = []; self._sel = []
    def _val(self): return {'items': self._it, 'sel': self._sel}
    def _ix(self, i): return len(self._it) if i == 'end' else int(i)
    def insert(self, i, *items):
        i = self._ix(i); self._it[i:i] = [str(x) for x in items]; _mark(self)
    def delete(self, a, b=None):
        a = self._ix(a); b = a if b is None else self._ix(b); del self._it[a:b + 1]; self._sel = []; _mark(self)
    def get(self, a, b=None):
        a = self._ix(a)
        return self._it[a] if b is None else tuple(self._it[a:self._ix(b) + 1])
    def size(self): return len(self._it)
    def curselection(self): return tuple(self._sel)
    def selection_set(self, a, b=None):
        a = self._ix(a); self._sel = list(range(a, (a if b is None else self._ix(b)) + 1)); _mark(self)
    def selection_clear(self, a=0, b=None): self._sel = []; _mark(self)
    def _set(self, v):
        self._sel = list(v); fn = self._b.get('<<ListboxSelect>>')
        if fn: fn(Event(widget=self))
class Combobox(Misc):
    _kind = 'combo'
    def _init(self): self._s = ''
    def _val(self):
        tv = self._o.get('textvariable'); return str(tv.get()) if tv is not None else self._s
    def get(self): return self._val()
    def set(self, v):
        tv = self._o.get('textvariable')
        if tv is not None: tv.set(v)
        else: self._s = v
        _mark(self)
    def current(self, i=None):
        vals = list(self._o.get('values', ()))
        if i is None: v = self._val(); return vals.index(v) if v in vals else -1
        self.set(vals[i])
    def _set(self, v):
        _S['skip'] = self._id; self.set(v); _S['skip'] = None
        fn = self._b.get('<<ComboboxSelected>>')
        if fn: fn(Event(widget=self))
class OptionMenu(Combobox):
    def __init__(self, master, variable, value, *values, command=None):
        Combobox.__init__(self, master, textvariable=variable, values=[value, *values], command=command)
        if variable.get() == '' : variable.set(value)
    def _set(self, v):
        Combobox._set(self, v); c = self._o.get('command'); c and c(v)

class Style:
    def __init__(self, *a): pass
    def theme_use(self, *a): pass
    def configure(self, *a, **k): pass
    map = configure

def _dispatch(s):
    m = json.loads(s); w = _W.get(m.get('id')); t = m['t']
    if w is None: return
    if t == 'val': _S['skip'] = None; _run(w._set, m['v'])
    elif t == 'cmd': _run(w._cmd)
    elif t == 'ev': _run(w._ev, m)
    elif t == 'close': _run(w._close)
def _reset():
    for h in _T.values(): h.cancel()
    _T.clear(); _W.clear(); _roots.clear(); _D.clear(); _X.clear()
    _S.update(fut=None, hold=False, sched=False, skip=None)
def _held(): return bool(_S['hold'] and _roots)
async def _aml(obj=None):
    if obj is not None and not isinstance(obj, Misc): return obj.mainloop()
    _flush()
    if not _roots: return
    _S['fut'] = asyncio.get_event_loop().create_future(); await _S['fut']
def _prep(src):
    # top-level `x.mainloop()` becomes `await _aml(x)` (same line, so tracebacks keep their line numbers)
    if 'tkinter' not in src and 'Tkinter' not in src: return src
    import ast
    try: tree = ast.parse(src)
    except SyntaxError: return src
    ed = []
    def walk(n):
        for c in ast.iter_child_nodes(n):
            if isinstance(c, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)): continue
            if isinstance(c, ast.Expr) and isinstance(c.value, ast.Call) and not c.value.args and c.lineno == c.end_lineno:
                f = c.value.func; nm = f.attr if isinstance(f, ast.Attribute) else getattr(f, 'id', None)
                if nm == 'mainloop': ed.append((c.lineno - 1, c.col_offset, c.end_col_offset, ast.get_source_segment(src, f.value) if isinstance(f, ast.Attribute) else 'None'))
            walk(c)
    walk(tree); L = src.split('\n')
    for i, a, b, obj in sorted(ed, reverse=True):
        x = L[i].encode(); L[i] = (x[:a] + ("await __import__('tkinter')._aml(%s)" % obj).encode() + x[b:]).decode()
    return '\n'.join(L)

def _msg(kind, ret):
    def f(title=None, message=None, **k):
        if kind: _post({'type': 'tk', 'dlg': {'title': title or '', 'msg': message or ''}})
        else: _toast('A blocking dialog was auto-answered (not supported yet): ' + str(title or message or ''))
        return ret
    return f
def _mk(name, ns):
    m = types.ModuleType(name); m.__dict__.update(ns); sys.modules[name] = m; return m
_skip = {'sys', 'json', 'asyncio', 'traceback', 'types', 'js'}
_pub = {k: v for k, v in globals().items() if not k.startswith('_') and k not in _skip}
_ttk = _mk('tkinter.ttk', {**{n: type(n, (c,), {}) for n, c in [('Button', Button), ('Label', Label), ('Entry', Entry), ('Frame', Frame), ('Checkbutton', Checkbutton), ('Radiobutton', Radiobutton), ('Scale', Scale), ('LabelFrame', LabelFrame), ('Labelframe', LabelFrame)]}, 'Combobox': Combobox, 'Progressbar': Progressbar, 'Separator': Separator, 'Style': Style})
_mb = _mk('tkinter.messagebox', {**{n: _msg(1, 'ok') for n in ('showinfo', 'showwarning', 'showerror')}, 'askyesno': _msg(0, True), 'askokcancel': _msg(0, True), 'askretrycancel': _msg(0, True), 'askyesnocancel': _msg(0, True), 'askquestion': _msg(0, 'yes')})
_sd = _mk('tkinter.simpledialog', {'askstring': _msg(0, None), 'askinteger': _msg(0, None), 'askfloat': _msg(0, None)})
_tk = _mk('tkinter', {**_pub, 'ttk': _ttk, 'messagebox': _mb, 'simpledialog': _sd, 'TclError': type('TclError', (Exception,), {}),
                      '_dispatch': _dispatch, '_reset': _reset, '_held': _held, '_aml': _aml, '_prep': _prep})
