'use strict';
/* RunLocal Java engine: real Java (javac + JVM) in the browser via CheerpJ (WebAssembly).
   Flow: load CheerpJ -> compile a tiny harness (RLRun) once -> for every Run: javac your files, run main().
   Input works like the Python/C engines: the program is re-run with the lines typed so far.
   The JVM runtime is downloaded from Leaning Technologies' CDN on the first visit and cached by the browser. */
(function () {
  const LOADER = 'https://cjrtnc.leaningtech.com/5.0/loader.js';
  const JAVA_VERSION = 21;            // CheerpJ supports 8, 11, 17, 21, 25
  const BOOT = '/files/rlboot_v1';    // bump the suffix whenever RL_SRC changes
  const WORK = '/files/rl';

  const RL_SRC = String.raw`import java.io.*;
import java.lang.reflect.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

/* RunLocal Java harness. Runs inside CheerpJ (or any JVM).
   Modes:
     compile <bundleFile> <workDir> <resultFile>
     run     <classesDir> <mainClass> <inputFile> <eof 0|1> <resultFile>
     clean   <dir>
   Output markers inside result files: 1 = stderr, 2 = stdout, 3 = echoed stdin. */
public class RLRun {
    static class NeedInput extends Error {
        NeedInput() { super("need input", null, false, false); }
    }

    static class Sink {
        final ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int mode = 0;
        synchronized void put(int m, byte[] b, int o, int l) {
            if (m != mode) { buf.write(m); mode = m; }
            buf.write(b, o, l);
        }
        OutputStream stream(final int m) {
            return new OutputStream() {
                public void write(int b) { put(m, new byte[] { (byte) b }, 0, 1); }
                public void write(byte[] b, int o, int l) { put(m, b, o, l); }
            };
        }
    }

    static class In extends InputStream {
        final Sink sink; final byte[] data; final boolean eof; int pos = 0; boolean needed = false;
        In(Sink s, byte[] d, boolean e) { sink = s; data = d; eof = e; }
        public int read() {
            byte[] one = new byte[1];
            int n = read(one, 0, 1);
            return n < 0 ? -1 : (one[0] & 255);
        }
        public int read(byte[] b, int off, int len) {
            if (len == 0) return 0;
            if (pos >= data.length) {
                if (eof) return -1;
                needed = true;
                throw new NeedInput();
            }
            int end = pos;
            while (end < data.length && data[end] != '\n') end++;
            if (end < data.length) end++;
            int n = Math.min(len, end - pos);
            System.arraycopy(data, pos, b, off, n);
            sink.put(3, b, off, n);
            pos += n;
            return n;
        }
    }

    static byte[] readAll(String p) throws IOException {
        try (FileInputStream f = new FileInputStream(p)) { return f.readAllBytes(); }
    }

    static void write(String p, byte[] b) throws IOException {
        File f = new File(p);
        File d = f.getParentFile();
        if (d != null) d.mkdirs();
        try (FileOutputStream o = new FileOutputStream(f)) { o.write(b); }
    }

    static void del(File f) {
        File[] k = f.listFiles();
        if (k != null) for (File c : k) del(c);
        f.delete();
    }

    static void trim(Throwable t) {
        int guard = 0;
        while (t != null && guard++ < 20) {
            List<StackTraceElement> l = new ArrayList<>();
            for (StackTraceElement e : t.getStackTrace()) {
                String c = e.getClassName();
                if (c.startsWith("RLRun") || c.startsWith("jdk.internal.reflect") || c.startsWith("java.lang.reflect")) continue;
                l.add(e);
            }
            t.setStackTrace(l.toArray(new StackTraceElement[0]));
            t = t.getCause();
        }
    }

    public static void main(String[] a) throws Exception {
        if (a[0].equals("compile")) compile(a[1], a[2], a[3]);
        else if (a[0].equals("clean")) del(new File(a[1]));
        else run(a[1], a[2], a[3], a[4].equals("1"), a[5]);
    }

    static void compile(String bundle, String work, String res) throws Exception {
        String text = new String(readAll(bundle), "UTF-8");
        String[] parts = text.split(String.valueOf((char) 1));
        List<String> files = new ArrayList<>();
        for (String p : parts) {
            if (p.isEmpty()) continue;
            int i = p.indexOf((char) 2);
            if (i < 0) continue;
            String name = p.substring(0, i);
            String path = work + "/src/" + name;
            write(path, p.substring(i + 1).getBytes("UTF-8"));
            files.add(path);
        }
        String out = work + "/out";
        new File(out).mkdirs();
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        int rc;
        javax.tools.JavaCompiler c = javax.tools.ToolProvider.getSystemJavaCompiler();
        if (c == null) {
            err.write("error: the Java compiler is not available in this runtime\n".getBytes("UTF-8"));
            rc = 2;
        } else {
            List<String> args = new ArrayList<>(Arrays.asList("-d", out, "-encoding", "UTF-8", "-proc:none", "-Xlint:none"));
            args.addAll(files);
            rc = c.run(null, null, err, args.toArray(new String[0]));
        }
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        all.write(("RC:" + rc + "\n").getBytes("UTF-8"));
        all.write(err.toByteArray());
        write(res, all.toByteArray());
    }

    static void run(String outDir, String mainCls, String inFile, boolean eof, String res) throws Exception {
        final Sink sink = new Sink();
        final In in = new In(sink, readAll(inFile), eof);
        final PrintStream so = new PrintStream(sink.stream(2), true, "UTF-8");
        final PrintStream se = new PrintStream(sink.stream(1), true, "UTF-8");
        System.setIn(in);
        System.setOut(so);
        System.setErr(se);
        final AtomicBoolean saved = new AtomicBoolean();
        final String[] status = { "0" };
        final Runnable save = () -> {
            if (saved.compareAndSet(false, true)) {
                try {
                    so.flush(); se.flush();
                    write(res, sink.buf.toByteArray());
                    write(res + ".st", status[0].getBytes("UTF-8"));
                } catch (Throwable t) { }
            }
        };
        Runtime.getRuntime().addShutdownHook(new Thread(save));
        try {
            URLClassLoader cl = new URLClassLoader(new URL[] { new File(outDir).toURI().toURL() }, RLRun.class.getClassLoader());
            Thread.currentThread().setContextClassLoader(cl);
            Class<?> c = Class.forName(mainCls, true, cl);
            Method m = c.getDeclaredMethod("main", String[].class);
            m.setAccessible(true);
            m.invoke(null, (Object) new String[0]);
            status[0] = in.needed ? "NEED" : "0";
        } catch (Throwable t) {
            Throwable r = t;
            while (r instanceof InvocationTargetException && r.getCause() != null) r = r.getCause();
            if (in.needed || r instanceof NeedInput) {
                status[0] = "NEED";
            } else if (r instanceof NoSuchMethodException) {
                se.println("error: no 'public static void main(String[] args)' found in class " + mainCls);
                status[0] = "1";
            } else {
                trim(r);
                se.print("Exception in thread \"main\" ");
                r.printStackTrace(se);
                status[0] = "1";
            }
        }
        save.run();
    }
}
`;

  const strip = s => s.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const baseOf = p => p.slice(p.lastIndexOf('/') + 1);
  const TYPE_RX = /\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/;
  const PUBLIC_RX = /\bpublic\s+(?:(?:final|abstract|sealed|non-sealed|static|strictfp)\s+)*(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/;
  const MAIN_RX = /\bstatic\s+void\s+main\s*\(/;

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (typeof window.cheerpjInit === 'function') return res();
      const s = document.createElement('script');
      s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('Could not download CheerpJ from ' + src));
      document.head.appendChild(s);
    });
  }
  async function readText(path) {
    try { const b = await window.cjFileBlob(path); return b ? await b.text() : null; } catch { return null; }
  }
  async function exists(path) {
    try { const b = await window.cjFileBlob(path); return !!b && b.size > 0; } catch { return false; }
  }

  /* turn the project's files into a bundle + decide which class holds main() */
  function plan(files) {
    const srcs = [], mains = [];
    for (const f of files) {
      if (!/\.java$/i.test(f.name)) continue;
      const clean = strip(f.code);
      const pub = PUBLIC_RX.exec(clean);
      const base = baseOf(f.name).replace(/\.java$/i, '');
      // javac needs a public class to live in <ClassName>.java, so name the bundled file after it
      const fileBase = pub ? pub[1] : base;
      const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(clean);
      const decl = pub ? pub[1] : (new RegExp('\\b(?:class|interface|enum|record)\\s+' + base.replace(/\$/g, '\\$') + '\\b').test(clean) ? base : (TYPE_RX.exec(clean) || [])[1]);
      srcs.push({ name: fileBase + '.java', code: f.code });
      if (MAIN_RX.test(clean) && decl) mains.push({ cls: (pkg ? pkg[1] + '.' : '') + decl, active: !!f.active });
    }
    const m = mains.find(x => x.active) || mains[0];
    return { srcs, main: m && m.cls };
  }

  window.RunLocalJava = function (host) {
    let loadP = null, ready = false, seq = 0, dirty = false, workP = null, token = 0, abortFn = null;
    const cache = { key: null, out: null, main: null };

    const eng = {
      available: true,
      label: 'Java ' + JAVA_VERSION + ' · CheerpJ',
      isReady: false,
      ready() { return ready; },

      start() {
        if (loadP) return loadP;
        host.setEngine('loading', 'Loading Java (JVM downloads once, then cached)…');
        loadP = (async () => {
          await loadScript(LOADER);
          await window.cheerpjInit({ version: JAVA_VERSION });
          if (!(await exists(BOOT + '/RLRun.class'))) {
            window.cheerpOSAddStringFile('/str/RLRun.java', RL_SRC);
            await window.cheerpjRunMain('com.sun.tools.javac.Main', '', '-d', BOOT, '-encoding', 'UTF-8', '/str/RLRun.java');
            if (!(await exists(BOOT + '/RLRun.class'))) throw new Error('The Java compiler did not start (see the browser console).');
          }
          try { await window.cheerpjRunMain('RLRun', BOOT, 'clean', WORK); } catch {}
          ready = true; eng.isReady = true;
          if (host.isActive()) host.setEngine('ready', eng.label + ' · ready');
        })();
        loadP.catch(e => {
          if (host.isActive()) host.setEngine('off', 'Java failed to load');
          host.print('Could not load the Java engine: ' + (e && e.message || e) + '\nIt needs the network the first time (CheerpJ runtime). Reload the page to retry.\n', 'e');
          loadP = null;
        });
        return loadP;
      },

      async run(code, inputs, skip, eof, emit, files) {
        if (dirty) {
          host.print('A Java program that was force-stopped is probably still running inside the page. Reload the page to reset the Java engine.\n', 'e');
          return { ok: false };
        }
        this.start();
        let note = null;
        if (!ready) note = host.print('Loading Java for the first time (downloading the JVM, this can take a minute)…\n', 'm');
        try { await loadP; } catch { return { ok: false }; }
        if (note) note.remove();

        const my = ++token;
        let emitted = 0;
        const out = (text, cls) => {
          if (!text || my !== token) return;
          const s = emitted; emitted += text.length;
          if (emitted <= skip) return;
          emit(s >= skip ? text : text.slice(skip - s), cls);
        };

        const work = (async () => {
          const list = files && files.length ? files : [{ name: 'Main.java', code, active: true }];
          const { srcs, main } = plan(list);
          if (!srcs.length) { out('error: no .java file to compile\n', 'e'); return { ok: false }; }
          if (!main) {
            out("error: no main method found. Add a class with 'public static void main(String[] args)'.\n", 'e');
            return { ok: false };
          }

          // 1) compile (cached while the source is unchanged, so typing input does not recompile)
          const key = JSON.stringify(srcs);
          if (cache.key !== key) {
            const id = ++seq, dir = WORK + '/c' + id, res = dir + '/compile.txt', bundle = '/str/rlsrc' + id + '.txt';
            window.cheerpOSAddStringFile(bundle, srcs.map(s => '\u0001' + s.name + '\u0002' + s.code).join(''));
            await window.cheerpjRunMain('RLRun', BOOT, 'compile', bundle, dir, res);
            const txt = await readText(res);
            if (txt == null) { out('error: the Java compiler produced no result (see the browser console)\n', 'e'); return { ok: false }; }
            const nl = txt.indexOf('\n'), rc = parseInt(txt.slice(3, nl), 10);
            if (rc !== 0) {
              cache.key = null;
              out(txt.slice(nl + 1).split(dir + '/src/').join('').replace(/\s+$/, '') + '\n', 'e');
              return { ok: false };
            }
            cache.key = key; cache.out = dir + '/out'; cache.main = main;
          }

          // 2) run main() with the lines typed so far
          const id = ++seq, inFile = '/str/rlin' + id + '.txt', res = WORK + '/r' + id + '.txt';
          window.cheerpOSAddStringFile(inFile, inputs.map(l => l + '\n').join(''));
          const rc = await window.cheerpjRunMain('RLRun', BOOT, 'run', cache.out, cache.main, inFile, eof ? '1' : '0', res);
          const status = ((await readText(res + '.st')) || '').trim();
          const text = (await readText(res)) || '';
          const parts = text.split(/([\u0001-\u0003])/);
          let cls = undefined;
          for (const p of parts) {
            if (p === '\u0001') cls = 'e'; else if (p === '\u0002') cls = undefined; else if (p === '\u0003') cls = 'in';
            else out(p, cls);
          }
          if (status === 'NEED') return { ok: true, needInput: true };
          if (status === '1') return { ok: false };
          if (rc && !status) { out('\n[exit code ' + rc + ']\n', 'm'); }
          return { ok: true };
        })();
        workP = work;
        busy = true;
        work.finally(() => { if (workP === work) busy = false; }).catch(() => {});

        return new Promise(resolve => {
          abortFn = () => resolve({ ok: false, stopped: true });
          work.then(r => { if (my === token) resolve(r); })
              .catch(e => { if (my === token) { out('\n' + (e && e.message || e) + '\n', 'e'); resolve({ ok: false }); } });
        });
      },

      stop() {
        if (!busy) return;
        const w = workP;
        dirty = true;
        w.finally(() => { dirty = false; }).catch(() => {});
        token++;
        host.print('\nNote: a running JVM cannot be killed from inside the page. If it keeps running, reload the page.\n', 'm');
        if (abortFn) abortFn();
      }
    };
    let busy = false;
    return eng;
  };
})();
