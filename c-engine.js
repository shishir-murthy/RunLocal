'use strict';
/* Runlocal C engine: a C interpreter in a Web Worker. Byte-addressable memory, so pointers,
   arrays, structs, unions, malloc/free and function pointers behave like real C. No downloads, works offline. */
const MEM=1<<25,STK=1<<20,HEAP=4<<20,FB=1e9;
const U8=new Uint8Array(MEM),DV=new DataView(U8.buffer);
const T=(k,s,o)=>Object.assign({k,s},o);
const INT=T('i',4,{u:0}),UINT=T('i',4,{u:1}),CHR=T('i',1,{u:0}),UCHR=T('i',1,{u:1}),SHT=T('i',2,{u:0}),USHT=T('i',2,{u:1}),LNG=T('i',8,{u:0}),ULNG=T('i',8,{u:1}),DBL=T('f',8),FLT=T('f',4),VOID=T('v',1),BOOL=T('i',1,{u:1,b:1});
const PTR=b=>T('p',8,{b}),ARR=(b,n)=>T('a',b.s*(n||0),{b,n}),FNT=(r,ps,va)=>T('F',1,{r,ps,va});
const alOf=t=>t.k=='a'?alOf(t.b):t.k=='S'?t.al:Math.min(t.s,8)||1,up=(n,a)=>Math.ceil(n/a)*a;
class CErr extends Error{} class Exit{constructor(c){this.c=c}} class Need{}
const enc=new TextEncoder(),dcd=new TextDecoder();
let vaBase,gl,gp,sp,fp,hp,rv,FUNCS,FLIST,G,TD,TAGS,CONST,GI,MAC,scopes,curFn,TK,ti,tk,isStatic;
const FREE=new Map();

/* ---------- memory ---------- */
function chk(a,n){if(!(a>=16&&a+n<=MEM))throw new CErr(a<16?'Segmentation fault (null pointer dereference)':'Segmentation fault (invalid memory access)')}
function ld(t,a){if(t.bf){const u=ld(t.ut,a),m=2**t.bw;let x=Math.floor(u/2**t.bo)%m;if(!t.u&&x>=m/2)x-=m;return x}chk(a,t.s);
  if(t.k=='f')return t.s==4?DV.getFloat32(a,true):DV.getFloat64(a,true);
  if(t.k=='p')return DV.getUint32(a,true);
  switch(t.s){case 1:return t.u?U8[a]:DV.getInt8(a);case 2:return t.u?DV.getUint16(a,true):DV.getInt16(a,true);case 4:return t.u?DV.getUint32(a,true):DV.getInt32(a,true);
  default:return(t.u?DV.getUint32(a+4,true):DV.getInt32(a+4,true))*4294967296+DV.getUint32(a,true)}}
function st(t,a,v){if(t.bf){const u=ld(t.ut,a),m=2**t.bw,o=Math.floor(u/2**t.bo)%m;st(t.ut,a,u+((((v%m)+m)%m)-o)*2**t.bo);return}chk(a,t.s);
  if(t.k=='f'){t.s==4?DV.setFloat32(a,v,true):DV.setFloat64(a,v,true);return}
  if(t.k=='p'){DV.setUint32(a,v>>>0,true);DV.setUint32(a+4,0,true);return}
  switch(t.s){case 1:U8[a]=v;break;case 2:DV.setUint16(a,v&65535,true);break;case 4:DV.setUint32(a,v>>>0,true);break;
  default:DV.setUint32(a,((v%4294967296)+4294967296)%4294967296,true);DV.setUint32(a+4,Math.floor(v/4294967296)>>>0,true)}}
function galloc(n,al=8){gp=up(gp,al);const a=gp;gp+=n;if(gp>STK)throw new CErr('out of static memory');return a}
function malloc(n){n=Math.max(8,up(n,8));const l=FREE.get(n);if(l&&l.length){const p=l.pop();U8.fill(0,p,p+n);return p}
  if(hp+n+8>MEM)return 0;const p=hp+8;DV.setUint32(p-8,n,true);hp=p+n;return p}
function freeMem(p){if(p){const n=DV.getUint32(p-8,true);(FREE.get(n)||FREE.set(n,[]).get(n)).push(p)}return 0}
function cstr(a){chk(a,1);let e=a;while(U8[e])e++;return dcd.decode(U8.subarray(a,e))}
function putstr(s){const b=enc.encode(s),a=galloc(b.length+1,1);U8.set(b,a);return a}
function wr(d,s){const b=enc.encode(s);U8.set(b,d);U8[d+b.length]=0;return b.length}

/* ---------- output / input ---------- */
let skip=0,emitted=0,ob='',obc='';
function out(text,cls){if(!text)return;cls=cls||'';if(cls!==obc){flush();obc=cls}ob+=text;if(ob.length>2048)flush()}
function flush(){if(!ob)return;const t=ob,c=obc;ob='';const s=emitted;emitted+=t.length;if(emitted<=skip)return;self.postMessage({type:'out',text:s>=skip?t:t.slice(skip-s),cls:c||undefined})}
let lines,eof,cur,pos;
const SI={pk(){if(pos>=cur.length){if(lines.length){cur=lines.shift()+'\n';pos=0;out(cur,'in')}else if(eof)return -1;else throw new Need()}return cur.charCodeAt(pos)},nx(){const c=this.pk();if(c>=0)pos++;return c}};
const SS=a=>{let p=a;return{pk:()=>U8[p]||-1,nx:()=>{const c=U8[p]||-1;if(c>=0)p++;return c}}};

/* ---------- printf / scanf ---------- */
function pad(s,w,fl,num){if(s.length>=w)return s;if(fl.includes('-'))return s+' '.repeat(w-s.length);
  if(num&&fl.includes('0')){const m=/^[+\- ]?(0[xX])?/.exec(s)[0];return m+'0'.repeat(w-s.length)+s.slice(m.length)}return ' '.repeat(w-s.length)+s}
const expo=(x,p,u)=>{let s=x.toExponential(p).replace(/e([+-])(\d)$/,'e$10$2');return u?s.toUpperCase():s};
function fmt(f,args){let o='',ai=0;
  for(let i=0;i<f.length;i++){const c=f[i];if(c!='%'){o+=c;continue}
    const m=/^%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?(hh|h|ll|l|L|z|j|t)?([diouxXcsfFeEgGp%])/.exec(f.slice(i,i+40));if(!m){o+=c;continue}
    i+=m[0].length-1;let[,fl,w,p,ln,cv]=m;
    if(w=='*'){w=args[ai++]|0;if(w<0){fl+='-';w=-w}}else w=w?+w:0;
    p=p=='*'?args[ai++]|0:p==null?-1:p===''?0:+p;
    if(cv=='%'){o+='%';continue}
    const a=args[ai++],sg=fl.includes('+')?'+':fl.includes(' ')?' ':'';let s,num=1,neg=0;
    if(cv=='d'||cv=='i'){let v=Math.trunc(a);if(!ln)v=v|0;else if(ln=='h')v=v<<16>>16;else if(ln=='hh')v=v<<24>>24;neg=v<0;s=String(Math.abs(v));if(p>=0){s=s.padStart(p,'0');num=0}s=(neg?'-':sg)+s}
    else if('uxXo'.includes(cv)){const b=cv=='u'?10:cv=='o'?8:16,v=Math.trunc(a);s=(ln&&ln!='h'&&ln!='hh'?BigInt.asUintN(64,BigInt(v)):ln=='h'?v&65535:ln=='hh'?v&255:v>>>0).toString(b);
      if(cv=='X')s=s.toUpperCase();if(p>=0){s=s.padStart(p,'0');num=0}if(fl.includes('#')&&v)s=(cv=='o'?'0':cv=='x'?'0x':cv=='X'?'0X':'')+s}
    else if(cv=='c'){s=String.fromCharCode(a&255);num=0}
    else if(cv=='s'){s=a?cstr(a):'(null)';if(p>=0)s=s.slice(0,p);num=0}
    else if(cv=='p'){s=a?'0x'+a.toString(16):'(nil)';num=0}
    else if(!isFinite(a)){s=isNaN(a)?'nan':a<0?'-inf':'inf';num=0;if(cv<'a')s=s.toUpperCase()}
    else{const x=Math.abs(a);neg=a<0||Object.is(a,-0);const P=p<0?6:p;
      if(cv=='f'||cv=='F')s=x.toFixed(Math.min(P,100));
      else if(cv=='e'||cv=='E')s=expo(x,Math.min(P,100),cv=='E');
      else{const g=P==0?1:Math.min(P,100),X=x==0?0:+x.toExponential(g-1).split('e')[1];
        if(X<-4||X>=g){s=expo(x,g-1,0);if(!fl.includes('#'))s=s.replace(/\.?0+e/,'e')}
        else{s=x.toFixed(Math.max(g-1-X,0));if(!fl.includes('#')&&s.includes('.'))s=s.replace(/\.?0+$/,'')}
        if(cv=='G')s=s.toUpperCase()}
      s=(neg?'-':sg)+s}
    o+=pad(s,w,fl,num)}
  return o}
function scan(S,f,args){let n=0,ai=0;
  const isws=c=>c==32||(c>=9&&c<=13),ws=()=>{while(S.pk()>=0&&isws(S.pk()))S.nx()};
  for(let i=0;i<f.length;i++){const c=f[i];
    if(/\s/.test(c)){ws();continue}
    if(c!='%'){if(S.pk()==c.charCodeAt(0))S.nx();else break;continue}
    const m=/^%(\*)?(\d+)?(hh|h|ll|l|L|z)?([diuxXofeEgcs%])/.exec(f.slice(i,i+20));if(!m)break;
    i+=m[0].length-1;const sup=m[1],W=m[2]?+m[2]:1e9,ln=m[3],cv=m[4];
    if(cv=='%'){ws();if(S.pk()==37)S.nx();else break;continue}
    if(cv!='c')ws();if(S.pk()<0)break;let txt='',ch;
    if('diuxXo'.includes(cv)){const b=cv=='x'||cv=='X'?16:cv=='o'?8:10,ok=c=>b==16?/[0-9a-fA-F]/.test(String.fromCharCode(c)):c>=48&&c<48+Math.min(b,10);
      if(S.pk()==43||S.pk()==45)txt+=String.fromCharCode(S.nx());
      if(b==16&&S.pk()==48){txt+='0';S.nx();if(S.pk()==120||S.pk()==88){S.nx();txt=txt.slice(0,-1)}}
      while(txt.length<W&&S.pk()>=0&&ok(S.pk()))txt+=String.fromCharCode(S.nx());
      const v=parseInt(txt,b);if(isNaN(v))break;if(!sup)st(ln=='l'||ln=='ll'||ln=='z'?LNG:ln=='h'?SHT:ln=='hh'?CHR:INT,args[ai++],v)}
    else if('feEg'.includes(cv)){while(txt.length<W&&S.pk()>=0&&/[0-9.+\-eE]/.test(String.fromCharCode(S.pk())))txt+=String.fromCharCode(S.nx());
      const v=parseFloat(txt);if(isNaN(v))break;if(!sup)st(ln=='l'||ln=='L'?DBL:FLT,args[ai++],v)}
    else if(cv=='s'){while(txt.length<W&&(ch=S.pk())>=0&&!isws(ch))txt+=String.fromCharCode(S.nx());if(!sup)wr(args[ai++],txt)}
    else{ch=S.nx();if(!sup)st(CHR,args[ai++],ch)}
    if(!sup)n++}
  return n==0&&S.pk()<0?-1:n}

/* ---------- C library ---------- */
const B={},RT={};
const def=(t,o)=>{for(const k in o){B[k]=o[k];RT[k]=t}};
const M1='sin cos tan asin acos atan sinh cosh tanh exp log log10 log2 sqrt cbrt floor ceil trunc expm1 log1p'.split(' '),MD={};
for(const n of M1){MD[n]=Math[n];MD[n+'f']=Math[n]}
Object.assign(MD,{fabs:Math.abs,fabsf:Math.abs,pow:Math.pow,powf:Math.pow,atan2:Math.atan2,hypot:Math.hypot,fmod:(a,b)=>a%b,fmin:Math.min,fmax:Math.max,exp2:x=>2**x,
  round:x=>x<0?-Math.round(-x):Math.round(x),roundf:x=>x<0?-Math.round(-x):Math.round(x),ldexp:(x,e)=>x*2**e,copysign:(a,b)=>(b<0||Object.is(b,-0))?-Math.abs(a):Math.abs(a),
  atof:a=>parseFloat(cstr(a))||0,strtod:(s,e)=>{const t=cstr(s),m=/^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(t);if(e)st(PTR(VOID),e,s+(m?m[0].length:0));return m?parseFloat(m[0]):0}});
def(DBL,MD);
const iscls=(re)=>c=>re.test(String.fromCharCode(c))&&c>=0&&c<128?1:0;
const FS=new Map(),FH=[];
const fsrc=h=>h<300?SI:{pk:()=>{const f=FH[h-300];return f&&f.p<f.d.length?f.d[f.p]:-1},nx:()=>{const f=FH[h-300],c=f&&f.p<f.d.length?f.d[f.p++]:-1;if(c<0&&f)f.e=1;return c}};
const fput=(h,b)=>{if(h<300){out(dcd.decode(Uint8Array.from(b)),h==258?'e':'');return}const f=FH[h-300];if(!f||!f.w)return;for(const x of b){if(f.a)f.p=f.d.length;f.d[f.p++]=x}};
def(INT,{abs:Math.abs,isalpha:iscls(/[a-zA-Z]/),isdigit:iscls(/[0-9]/),isalnum:iscls(/[a-zA-Z0-9]/),isspace:iscls(/\s/),isupper:iscls(/[A-Z]/),islower:iscls(/[a-z]/),ispunct:iscls(/[!-\/:-@\[-`{-~]/),isxdigit:iscls(/[0-9a-fA-F]/),isprint:iscls(/[ -~]/),
  toupper:c=>c>=97&&c<=122?c-32:c,tolower:c=>c>=65&&c<=90?c+32:c,
  printf:(f,...a)=>{const s=fmt(cstr(f),a);out(s);return enc.encode(s).length},puts:s=>{out(cstr(s)+'\n');return 1},putchar:c=>{out(String.fromCharCode(c&255));return c},
  getchar:()=>SI.nx(),scanf:(f,...a)=>scan(SI,cstr(f),a),sscanf:(s,f,...a)=>scan(SS(s),cstr(f),a),
  sprintf:(d,f,...a)=>wr(d,fmt(cstr(f),a)),snprintf:(d,n,f,...a)=>{const s=fmt(cstr(f),a);if(n>0)wr(d,enc.encode(s).length<n?s:dcd.decode(enc.encode(s).slice(0,n-1)));return enc.encode(s).length},
  fprintf:(h,f,...a)=>{const s=fmt(cstr(f),a);fput(h,enc.encode(s));return enc.encode(s).length},fputs:(s,h)=>{fput(h,enc.encode(cstr(s)));return 1},
  fputc:(c,h)=>{fput(h,[c&255]);return c},putc:(c,h)=>{fput(h,[c&255]);return c},fgetc:h=>fsrc(h).nx(),getc:h=>fsrc(h).nx(),fscanf:(h,f,...a)=>scan(fsrc(h),cstr(f),a),
  fwrite:(p,z,n,h)=>{fput(h,U8.slice(p,p+z*n));return n},fread:(p,z,n,h)=>{const s=fsrc(h);let i=0;for(;i<z*n;i++){const c=s.nx();if(c<0)break;U8[p+i]=c}return z?Math.floor(i/z):0},
  fflush:()=>0,fclose:()=>0,setbuf:()=>0,feof:h=>{const f=FH[h-300];return f&&f.e?1:0},ferror:()=>0,ftell:h=>{const f=FH[h-300];return f?f.p:-1},rewind:h=>{const f=FH[h-300];if(f){f.p=0;f.e=0}return 0},
  fseek:(h,o,w)=>{const f=FH[h-300];if(!f)return -1;f.p=Math.max(0,Math.min(f.d.length,w==0?o:w==1?f.p+o:f.d.length+o));f.e=0;return 0},
  remove:n=>FS.delete(cstr(n))?0:-1,perror:s=>{out(cstr(s)+': No such file or directory\n','e');return 0},
  atoi:a=>parseInt(cstr(a))|0,rand:()=>{B.seed=(Math.imul(B.seed,1103515245)+12345)>>>0;return(B.seed>>>16)&32767},srand:s=>{B.seed=s>>>0;return 0},
  exit:c=>{throw new Exit(c|0)},abort:()=>{throw new CErr('Aborted')},assert:c=>{if(!c)throw new CErr('Assertion failed')},free:p=>freeMem(p),
  strcmp:(a,b)=>{while(U8[a]&&U8[a]==U8[b]){a++;b++}return U8[a]-U8[b]},strncmp:(a,b,n)=>{while(n>1&&U8[a]&&U8[a]==U8[b]){a++;b++;n--}return n?U8[a]-U8[b]:0},memcmp:(a,b,n)=>{for(let i=0;i<n;i++)if(U8[a+i]!=U8[b+i])return U8[a+i]-U8[b+i];return 0},
  qsort:(b,n,z,cmp)=>{if(n<=1)return 0;const tmp=malloc(n*z+8);U8.copyWithin(tmp,b,b+n*z);const idx=[...Array(n).keys()];idx.sort((i,j)=>callFn(FLIST[cmp-FB],[tmp+i*z,tmp+j*z])|0);const c=U8.slice(tmp,tmp+n*z);idx.forEach((s,d)=>U8.set(c.subarray(s*z,s*z+z),b+d*z));freeMem(tmp);return 0}});
B.seed=1;
def(LNG,{labs:Math.abs,llabs:Math.abs,atol:a=>parseInt(cstr(a))||0,atoll:a=>parseInt(cstr(a))||0,time:p=>{const t=Math.floor(Date.now()/1000);if(p)st(LNG,p,t);return t},clock:()=>Math.floor(performance.now()*1000),
  strtol:(s,e,b)=>{const t=cstr(s),m=/^\s*[+-]?(0[xX])?[0-9a-zA-Z]*/.exec(t)[0];if(e)st(PTR(VOID),e,s+m.length);return parseInt(m,b||10)||0}});
def(ULNG,{strlen:a=>{chk(a,1);let e=a;while(U8[e])e++;return e-a}});
def(PTR(VOID),{malloc:n=>malloc(n),calloc:(n,z)=>malloc(n*z),realloc:(p,n)=>{if(!n){freeMem(p);return 0}if(!p)return malloc(n);const q=malloc(n);if(!q)return 0;const o=DV.getUint32(p-8,true);U8.copyWithin(q,p,p+Math.min(o,n));freeMem(p);return q},
  memcpy:(d,s,n)=>(U8.copyWithin(d,s,s+n),d),memmove:(d,s,n)=>(U8.copyWithin(d,s,s+n),d),memset:(d,c,n)=>(U8.fill(c&255,d,d+n),d),
  bsearch:(k,b,n,z,cmp)=>{let lo=0,hi=n;while(lo<hi){const mid=(lo+hi)>>>1,el=b+mid*z,r=callFn(FLIST[cmp-FB],[k,el])|0;if(r===0)return el;if(r<0)hi=mid;else lo=mid+1}return 0}});
def(PTR(CHR),{strcpy:(d,s)=>{let i=0;do{U8[d+i]=U8[s+i]}while(U8[s+i++]);return d},strncpy:(d,s,n)=>{let i=0;for(;i<n&&U8[s+i];i++)U8[d+i]=U8[s+i];for(;i<n;i++)U8[d+i]=0;return d},
  strcat:(d,s)=>{B.strcpy(d+B.strlen(d),s);return d},strncat:(d,s,n)=>{const e=d+B.strlen(d);let i=0;for(;i<n&&U8[s+i];i++)U8[e+i]=U8[s+i];U8[e+i]=0;return d},
  strchr:(s,c)=>{for(;;s++){if(U8[s]==(c&255))return s;if(!U8[s])return 0}},strrchr:(s,c)=>{let r=0;for(;;s++){if(U8[s]==(c&255))r=s;if(!U8[s])return r}},
  strstr:(h,n)=>{const i=cstr(h).indexOf(cstr(n));return i<0?0:h+enc.encode(cstr(h).slice(0,i)).length},strdup:s=>{const n=B.strlen(s),p=malloc(n+1);U8.copyWithin(p,s,s+n+1);return p},
  fopen:(n,m)=>{n=cstr(n);m=cstr(m);let d=FS.get(n);const r=m[0]=='r',w=m[0]=='w',a=m[0]=='a';if(r&&!d)return 0;if(!d||w){d=[];FS.set(n,d)}FH.push({d,p:a?d.length:0,w:!r||m.includes('+'),a,e:0});return 299+FH.length},
  fgets:(b,n,h)=>{const s=fsrc(h==null?256:h);let i=0,c=0;while(i<n-1){c=s.pk();if(c<0)break;s.nx();U8[b+i++]=c;if(c==10)break}if(c<0&&h>=300&&FH[h-300])FH[h-300].e=1;if(!i)return 0;U8[b+i]=0;return b}});
const K0={NULL:[PTR(VOID),0],true:[INT,1],false:[INT,0],EOF:[INT,-1],RAND_MAX:[INT,32767],EXIT_SUCCESS:[INT,0],EXIT_FAILURE:[INT,1],INT_MAX:[INT,2147483647],INT_MIN:[INT,-2147483648],UINT_MAX:[UINT,4294967295],
  LONG_MAX:[LNG,9223372036854775807],LONG_MIN:[LNG,-9223372036854775808],LLONG_MAX:[LNG,9223372036854775807],LLONG_MIN:[LNG,-9223372036854775808],CHAR_BIT:[INT,8],SHRT_MAX:[INT,32767],SHRT_MIN:[INT,-32768],CHAR_MAX:[INT,127],CHAR_MIN:[INT,-128],UCHAR_MAX:[INT,255],
  UINT8_MAX:[UINT,255],INT8_MAX:[INT,127],INT8_MIN:[INT,-128],UINT16_MAX:[UINT,65535],INT16_MAX:[INT,32767],INT16_MIN:[INT,-32768],UINT32_MAX:[UINT,4294967295],INT32_MAX:[INT,2147483647],INT32_MIN:[INT,-2147483648],UINT64_MAX:[ULNG,18446744073709551615],INT64_MAX:[LNG,9223372036854775807],INT64_MIN:[LNG,-9223372036854775808],
  M_PI:[DBL,Math.PI],M_E:[DBL,Math.E],M_SQRT2:[DBL,Math.SQRT2],M_LN2:[DBL,Math.LN2],M_LN10:[DBL,Math.LN10],M_PI_2:[DBL,Math.PI/2],M_PI_4:[DBL,Math.PI/4],M_LOG2E:[DBL,Math.LOG2E],M_LOG10E:[DBL,Math.LOG10E],
  INFINITY:[DBL,Infinity],HUGE_VAL:[DBL,Infinity],NAN:[DBL,NaN],DBL_MAX:[DBL,Number.MAX_VALUE],DBL_MIN:[DBL,2.2250738585072014e-308],DBL_EPSILON:[DBL,2.220446049250313e-16],FLT_MAX:[DBL,3.4028234663852886e38],FLT_EPSILON:[DBL,1.1920929e-7],
  CLOCKS_PER_SEC:[LNG,1e6],stdin:[INT,256],stdout:[INT,257],stderr:[INT,258]};
const TD0={size_t:ULNG,va_list:ULNG,ssize_t:LNG,ptrdiff_t:LNG,bool:BOOL,FILE:INT,time_t:LNG,clock_t:LNG,int8_t:CHR,uint8_t:UCHR,int16_t:SHT,uint16_t:USHT,int32_t:INT,uint32_t:UINT,int64_t:LNG,uint64_t:ULNG,intptr_t:LNG,uintptr_t:ULNG};

/* ---------- lexer + preprocessor ---------- */
const RX=/(\s+)|(\/\/[^\n]*)|(0[xX][0-9a-fA-F]+[uUlL]*|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fFuUlL]*)|([A-Za-z_]\w*)|("(?:\\.|[^"\\\n])*")|('(?:\\.|[^'\\\n])+')|(<<=|>>=|\.\.\.|->|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||##|[-+*\/%&|^]=|[-+*\/%&|^~!<>=?:;,.(){}\[\]#])/y;
function unesc(s){return s.replace(/\\(x[0-9a-fA-F]+|[0-7]{1,3}|.)/g,(_,e)=>{const c=e[0];if(c=='x')return String.fromCharCode(parseInt(e.slice(1),16));if(/[0-7]/.test(c))return String.fromCharCode(parseInt(e,8));return{n:'\n',t:'\t',r:'\r',a:'\x07',b:'\b',f:'\f',v:'\v'}[c]??c})}
function tokenize(s,l){const o=[];RX.lastIndex=0;
  while(RX.lastIndex<s.length){const m=RX.exec(s);if(!m)throw new CErr('main.c:'+l+": error: stray '"+s[RX.lastIndex]+"' in program");
    if(m[1]||m[2])continue;
    if(m[3]){let x=m[3],ty;if(/^0[xX]/.test(x)||!/[.eE]|^\d+[fF]/.test(x)){const suf=/[uUlL]*$/.exec(x)[0].toLowerCase();x=x.slice(0,x.length-suf.length);const v=/^0[xX]/.test(x)?parseInt(x,16):/^0\d/.test(x)?parseInt(x,8):parseInt(x,10);
        ty=suf.includes('l')||v>2147483647?(suf.includes('u')?ULNG:LNG):suf.includes('u')?UINT:INT;o.push({t:'n',v,ty,l})}
      else{const fl=/[fF]$/.test(x);o.push({t:'n',v:parseFloat(x),ty:fl?FLT:DBL,l})}}
    else if(m[4])o.push({t:'id',v:m[4],l});else if(m[5])o.push({t:'s',v:unesc(m[5].slice(1,-1)),l});
    else if(m[6])o.push({t:'c',v:unesc(m[6].slice(1,-1)).charCodeAt(0),l});else o.push({t:'p',v:m[7],l})}
  return o}
const tokStr=t=>t.t=='s'?JSON.stringify(t.v):t.t=='c'?("'"+String.fromCharCode(t.v)+"'"):String(t.v);
function expand(ts,d){const o=[];
  for(let i=0;i<ts.length;i++){const t=ts[i],m=t.t=='id'&&d<20&&MAC.get(t.v);
    if(!m){o.push(t);continue}
    if(!m.ps){o.push(...expand(tokenize(m.body,t.l),d+1));continue}
    if(!(ts[i+1]&&ts[i+1].t=='p'&&ts[i+1].v=='(')){o.push(t);continue}
    let j=i+2,dp=1;const args=[[]];
    for(;j<ts.length;j++){const x=ts[j];if(x.t=='p'){if(x.v=='(')dp++;else if(x.v==')'){dp--;if(!dp)break}else if(x.v==','&&dp==1){args.push([]);continue}}args[args.length-1].push(x)}
    i=j;
    const raw=tokenize(m.body,t.l),sub=[];
    for(let k=0;k<raw.length;k++){
      const x=raw[k];
      if(x.t=='p'&&x.v=='#'&&k+1<raw.length&&raw[k+1].t=='id'){
        const pi=m.ps.indexOf(raw[k+1].v);
        if(pi>=0){
          const txt=(args[pi]||[]).map(tokStr).join(' ').replace(/\s*([()[\].,;])\s*/g,'$1');
          sub.push({t:'s',v:txt,l:t.l});k++;continue;
        }
      }
      const pi=x.t=='id'?m.ps.indexOf(x.v):-1;
      if(pi>=0)sub.push(...(args[pi]||[]));
      else sub.push(x);
    }
    const pasted=[];
    for(let k=0;k<sub.length;k++){
      if(sub[k].t=='p'&&sub[k].v=='##'&&pasted.length>0&&k+1<sub.length){
        const prev=pasted.pop(),next=sub[++k];
        const joined=tokStr(prev)+tokStr(next);
        const rtoks=tokenize(joined,t.l);
        if(rtoks.length)pasted.push(...rtoks);
      }else pasted.push(sub[k]);
    }
    o.push(...expand(pasted,d+1))}
  return o}
function lex(src){src=src.replace(/\r/g,'').replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '));
  const stack=[];let on=true,all=[];
  src.split('\n').forEach((ln,i)=>{const m=/^\s*#\s*(\w+)\s*(.*)$/.exec(ln);
    if(!m){if(on)all.push(...tokenize(ln,i+1));return}
    const d=m[1],r=m[2].trim().replace(/\/\/.*$/,'').trim();
    if(d=='ifdef'||d=='ifndef'||d=='if'){stack.push(on);on=on&&(d=='ifdef'?MAC.has(r):d=='ifndef'?!MAC.has(r):r!='0')}
    else if(d=='else')on=stack[stack.length-1]&&!on;else if(d=='endif')on=stack.pop();
    else if(!on)return;else if(d=='undef')MAC.delete(r);
    else if(d=='define'){const q=/^(\w+)(?:\(([^)]*)\))?\s*(.*)$/.exec(r);if(q)MAC.set(q[1],{ps:q[2]!=null?q[2].split(',').map(s=>s.trim()).filter(Boolean):null,body:q[3]})}});
  const e=expand(all,0);e.push({t:'e',v:'<end of file>',l:src.split('\n').length});return e}

/* ---------- parser helpers ---------- */
const nx=()=>{tk=TK[Math.min(++ti,TK.length-1)]},peek=k=>TK[Math.min(ti+k,TK.length-1)];
const is=v=>tk.v===v&&(tk.t=='p'||tk.t=='id');
const err=m=>{throw new CErr('main.c:'+tk.l+': error: '+m)};
const expect=v=>{if(!is(v))err("expected '"+v+"' before '"+tk.v+"'");nx()};
const QUAL=new Set('const volatile static extern register inline auto restrict'.split(' '));
const TYKW=new Set('void char short int long float double signed unsigned struct union enum _Bool'.split(' '));
const isType=t=>t&&t.t=='id'&&(TYKW.has(t.v)||QUAL.has(t.v)||TD.has(t.v));
const getFn=n=>FUNCS.get(n)||(FUNCS.set(n,{name:n,idx:FLIST.length,body:null,ps:[],r:null,fs:0}),FLIST.push(FUNCS.get(n)),FUNCS.get(n));
const lalloc=t=>{const o=curFn.fs;curFn.fs+=up(Math.max(t.s,1),8);return o};
const lookup=n=>{for(let i=scopes.length-1;i>=0;i--){const v=scopes[i].get(n);if(v)return v}return G.get(n)};

/* ---------- types ---------- */
function structT(un){let tag=null;if(tk.t=='id'&&!is('{')){tag=tk.v;nx()}
  let s=tag&&TAGS.get(tag);if(!s){s=T('S',0,{fl:[],fm:new Map(),al:1,un});if(tag)TAGS.set(tag,s)}
  if(is('{')){nx();let size=0,al=1,bu=null;
    while(!is('}')){const bt=baseType();if(!bt)err('expected member declaration');
      for(;;){const d=declarator(bt);let w=0;if(is(':')){nx();w=cond().f()}
        const a=alOf(d.t);let f;
        if(w){const z=d.t.s;if(un||!bu||bu.z!=z||bu.p+w>8*z){const o=un?0:up(size,a);bu={z,o,p:0};size=un?Math.max(size,z):o+z;al=Math.max(al,a)}
          f={n:d.name,t:T('i',z,{u:d.t.u,bf:1,bo:bu.p,bw:w,ut:z==4?UINT:z==1?UCHR:z==2?USHT:ULNG}),o:bu.o};bu.p+=w}
        else{bu=null;const o=un?0:up(size,a);f={n:d.name,t:d.t,o};size=un?Math.max(size,d.t.s):o+d.t.s;al=Math.max(al,a)}
        if(f.n){s.fl.push(f);s.fm.set(f.n,f)}
        if(is(',')){nx();continue}break}
      expect(';')}
    nx();s.s=up(size,al);s.al=al}
  return s}
function enumT(){if(tk.t=='id'&&!is('{'))nx();
  if(is('{')){nx();let v=0;while(!is('}')){const n=tk.v;nx();if(is('=')){nx();v=cond().f()}CONST.set(n,[INT,v++]);if(is(','))nx()}nx()}
  return INT}
function baseType(){let u=0,l=0,s=0,c=0,i=0,f=0,d=0,v=0,t=null,any=0;
  while(tk.t=='id'){const k=tk.v;
    if(k=='static'){isStatic=1;nx()}else if(QUAL.has(k))nx();
    else if(k=='unsigned'){u=1;any=1;nx()}else if(k=='signed'){any=1;nx()}else if(k=='long'){l++;any=1;nx()}else if(k=='short'){s=1;any=1;nx()}
    else if(k=='char'){c=1;any=1;nx()}else if(k=='int'){i=1;any=1;nx()}else if(k=='float'){f=1;any=1;nx()}else if(k=='double'){d=1;any=1;nx()}
    else if(k=='void'){v=1;any=1;nx()}else if(k=='_Bool'){t=BOOL;any=1;nx()}
    else if(!any&&(k=='struct'||k=='union')){nx();t=structT(k=='union');any=1}
    else if(!any&&k=='enum'){nx();t=enumT();any=1}
    else if(!any&&TD.has(k)){t=TD.get(k);any=1;nx()}else break}
  if(!any)return null;if(t)return t;if(v)return VOID;if(d)return DBL;if(f)return FLT;if(c)return u?UCHR:CHR;if(s)return u?USHT:SHT;if(l)return u?ULNG:LNG;return u?UINT:INT}
function params(){nx();const ps=[];let va=0;
  if(is(')')){nx();return{ps,va}}
  if(is('void')&&peek(1).v==')'){nx();nx();return{ps,va}}
  for(;;){if(is('...')){va=1;nx()}else{const bt=baseType();if(!bt)err('expected parameter type');const d=declarator(bt);let t=d.t;if(t.k=='a')t=PTR(t.b);else if(t.k=='F')t=PTR(t);ps.push({name:d.name,t})}
    if(is(',')){nx();continue}break}
  expect(')');return{ps,va}}
function declarator(bt){let t=bt;while(is('*')){nx();t=PTR(t);while(QUAL.has(tk.v))nx()}
  let name=null,fpn=false;
  if(is('(')&&peek(1).v=='*'){nx();while(is('*'))nx();if(tk.t=='id'){name=tk.v;nx()}expect(')');fpn=true}
  else if(tk.t=='id'&&!QUAL.has(tk.v)){name=tk.v;nx()}
  if(fpn){let q={ps:[],va:0};if(is('('))q=params();return{name,t:PTR(FNT(t,q.ps,q.va))}}
  const dims=[];
  for(;;){if(is('[')){nx();dims.push(is(']')?null:cond().f());expect(']')}else if(is('(')){const q=params();t=FNT(t,q.ps,q.va);break}else break}
  for(let i=dims.length-1;i>=0;i--)t=ARR(t,dims[i]);
  return{name,t}}

/* ---------- expressions: each node is {t:type, f:()=>value, a:()=>address (lvalues)} ---------- */
const lv=(t,a)=>({t,a,f:t.k=='a'||t.k=='S'?a:()=>ld(t,a())});
const dec=e=>e.t.k=='a'?{t:PTR(e.t.b),f:e.a}:e.t.k=='F'?{t:PTR(e.t),f:e.f}:e;
function wrap(t,v){if(t.b)return v?1:0;switch(t.s){case 4:return t.u?v>>>0:v|0;case 2:return t.u?v&65535:v<<16>>16;case 1:return t.u?v&255:v<<24>>24;default:return v}}
function cvv(a,b,v){if(b.k=='f')return b.s==4?Math.fround(v):v;if(b.k=='i'){if(a.k=='f'){v=Math.trunc(v);if(!isFinite(v))v=0}return wrap(b,v)}return v}
const cvf=(e,t)=>e.t===t||e.t.k=='p'||t.k=='p'||t.k=='S'?e.f:()=>cvv(e.t,t,e.f());
const prom=t=>t.k=='i'&&t.s<4?INT:t;
const arith=(a,b)=>{if(a.k=='f'||b.k=='f')return a.k=='f'&&b.k=='f'&&a.s==4&&b.s==4?FLT:DBL;a=prom(a);b=prom(b);if(a.s==8||b.s==8)return(a.s==8&&a.u)||(b.s==8&&b.u)?ULNG:LNG;return a.u||b.u?UINT:INT};
const OPS={'+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'&':(a,b)=>a&b,'|':(a,b)=>a|b,'^':(a,b)=>a^b};
const CMP={'==':(a,b)=>a===b,'!=':(a,b)=>a!==b,'<':(a,b)=>a<b,'>':(a,b)=>a>b,'<=':(a,b)=>a<=b,'>=':(a,b)=>a>=b};
const PREC={'||':1,'&&':2,'|':3,'^':4,'&':5,'==':6,'!=':6,'<':7,'>':7,'<=':7,'>=':7,'<<':8,'>>':8,'+':9,'-':9,'*':10,'/':10,'%':10};
function bin(op,l,r){l=dec(l);r=dec(r);const lp=l.t.k=='p',rp=r.t.k=='p',a=l.f,b=r.f;
  if(op=='+'&&rp&&!lp)return bin(op,r,l);
  if(lp&&(op=='+'||op=='-')){const z=l.t.b.s||1;if(rp)return{t:LNG,f:()=>Math.trunc((a()-b())/z)};return{t:l.t,f:op=='+'?()=>a()+b()*z:()=>a()-b()*z}}
  if(CMP[op]){const t=lp||rp?ULNG:arith(l.t,r.t),x=cvf(l,t),y=cvf(r,t),g=CMP[op];return{t:INT,f:()=>g(x(),y())?1:0}}
  const t=arith(l.t,r.t),x=cvf(l,t),y=cvf(r,t),isF=t.k=='f',w=isF?(t.s==4?Math.fround:null):t.s==8?null:v=>wrap(t,v);let g;
  if(op=='/')g=isF?(p,q)=>p/q:(p,q)=>{if(!q)throw new CErr('Floating point exception (integer division by zero)');return Math.trunc(p/q)};
  else if(op=='%')g=(p,q)=>{if(!q)throw new CErr('Floating point exception (modulo by zero)');return p%q};
  else if(op=='*'&&!isF&&t.s==4)g=Math.imul;
  else if(op=='<<')g=t.s==8?(p,q)=>p*2**q:(p,q)=>p<<q;
  else if(op=='>>')g=t.s==8?(p,q)=>Math.floor(p/2**q):t.u?(p,q)=>p>>>q:(p,q)=>p>>q;
  else if(!isF&&t.s==8&&'&|^'.includes(op))g=(p,q)=>{const a=BigInt(Math.trunc(p)),b=BigInt(Math.trunc(q)),r=op=='&'?a&b:op=='|'?a|b:a^b;return Number(t.u?BigInt.asUintN(64,r):BigInt.asIntN(64,r))};
  else g=OPS[op];
  return{t,f:w?()=>w(g(x(),y())):()=>g(x(),y())}}
function assign(l,r){if(!l.a)err('lvalue required as left operand of assignment');const t=l.t;
  if(t.k=='S')return{t,a:l.a,f:()=>{const d=l.a(),s=r.f();U8.copyWithin(d,s,s+t.s);return d}};
  const c=cvf(dec(r),t);return{t,f:()=>{const a=l.a(),v=c();st(t,a,v);return v}}}
function incdec(l,d,post){if(!l.a)err('lvalue required as increment operand');const t=l.t,z=t.k=='p'?t.b.s||1:1;
  return{t,f:()=>{const a=l.a(),o=ld(t,a),n=t.k=='f'?o+d:cvv(INT,t,o+d*z);st(t,a,n);return post?o:n}}}
function deref(e){const t=e.t.b;if(t.k=='v')err('dereferencing void pointer');if(t.k=='F')return{t,f:e.f};return lv(t,e.f)}
function mkCall(fe,args){
  if(fe.fname!==undefined){const nm=fe.fname,k=FUNCS.get(nm),t=k&&k.r?k.r:B[nm]?RT[nm]||INT:INT;
    const f=()=>{const u=FUNCS.get(nm),av=args.map(a=>a.f());
      if(u&&u.body)return callFn(u,av.map((v,i)=>u.ps[i]?cvv(args[i].t,u.ps[i].t,v):v));
      if(B[nm])return B[nm](...av);throw new CErr("undefined reference to '"+nm+"'")};
    return{t,f,a:t.k=='S'?f:undefined}}
  const p=dec(fe),t=p.t.k=='p'&&p.t.b.k=='F'?p.t.b.r:INT;
  const f=()=>{const u=FLIST[p.f()-FB];if(!u)throw new CErr('call through invalid function pointer');const av=args.map(a=>a.f());return callFn(u,av.map((v,i)=>u.ps[i]?cvv(args[i].t,u.ps[i].t,v):v))};
  return{t,f,a:t.k=='S'?f:undefined}}
function callFn(fn,args){
  if(!fn.body)throw new CErr("undefined reference to '"+fn.name+"'");
  const sfp=fp,svb=vaBase;fp=sp;sp+=fn.fs;const vb=sp,nv=fn.va?Math.max(args.length-fn.ps.length,0):0;sp+=nv*8;if(sp>=hp)throw new CErr('Stack overflow (infinite recursion or heap collision)');U8.fill(0,fp,sp);vaBase=vb;for(let i=0;i<nv;i++)DV.setFloat64(vb+i*8,args[fn.ps.length+i],true);
  for(let i=0;i<fn.ps.length;i++){const p=fn.ps[i];if(args[i]===undefined)continue;if(p.t.k=='S')U8.copyWithin(fp+p.off,args[i],args[i]+p.t.s);else st(p.t,fp+p.off,args[i])}
  rv=0;fn.body();const r=rv;sp=fp;fp=sfp;vaBase=svb;return r}
function primary(){const t=tk;
  if(t.t=='n'){nx();return{t:t.ty,f:()=>t.v}}
  if(t.t=='c'){nx();return{t:INT,f:()=>t.v}}
  if(t.t=='s'){let s='';while(tk.t=='s'){s+=tk.v;nx()}const a=putstr(s);return{t:PTR(CHR),f:()=>a}}
  if(is('(')){nx();const e=expr();expect(')');return e}
  if(t.t=='id'&&/^va_(start|arg|end|copy)$/.test(t.v)){const op=t.v;nx();expect('(');const ap=assignE();let ty=VOID,b=null;
    if(is(',')){nx();if(op=='va_arg')ty=declarator(baseType()).t;else b=assignE()}expect(')');
    if(op=='va_arg')return{t:ty,f:()=>{const p=ld(ULNG,ap.a());st(ULNG,ap.a(),p+8);return cvv(DBL,ty,DV.getFloat64(p,true))}};
    if(op=='va_start')return{t:VOID,f:()=>{st(ULNG,ap.a(),vaBase)}};
    if(op=='va_copy')return{t:VOID,f:()=>{st(ULNG,ap.a(),ld(ULNG,b.a()))}};
    return{t:VOID,f:()=>0}}
  if(t.t=='id'){nx();const v=lookup(t.v);
    if(v){const a=v.off!=null?()=>fp+v.off:()=>v.addr;return lv(v.t,a)}
    const c=CONST.get(t.v);if(c)return{t:c[0],f:()=>c[1]};
    if(is('(')||FUNCS.has(t.v)||B[t.v]){const fo=getFn(t.v);return{t:FNT(fo.r||INT,[]),fname:t.v,f:()=>FB+fo.idx}}
    err("'"+t.v+"' undeclared")}
  err("expected expression before '"+t.v+"'")}
function postfix(){let e=primary();
  for(;;){
    if(is('[')){nx();const i=expr();expect(']');e=deref(bin('+',e,i))}
    else if(is('(')){nx();const args=[];if(!is(')'))for(;;){args.push(dec(assignE()));if(is(',')){nx();continue}break}expect(')');e=mkCall(e,args)}
    else if(is('.')||is('->')){const arrow=tk.v=='->';nx();const n=tk.v;nx();let S,A;if(arrow){const p=dec(e);S=p.t.b;A=p.f}else{S=e.t;A=e.a}
      if(!S||S.k!='S')err("request for member '"+n+"' in something not a structure or union");const fd=S.fm.get(n);if(!fd)err("no member named '"+n+"'");e=lv(fd.t,()=>A()+fd.o)}
    else if(is('++')||is('--')){const d=tk.v=='++'?1:-1;nx();e=incdec(e,d,true)}
    else return e}}
function unary(){const t=tk;
  if(t.t=='p')switch(t.v){
    case'-':{nx();const e=dec(unary()),ty=prom(e.t),f=e.f;return{t:ty,f:ty.k=='f'?()=>-f():()=>wrap(ty,-f())}}
    case'+':nx();return dec(unary());
    case'!':{nx();const f=dec(unary()).f;return{t:INT,f:()=>f()?0:1}}
    case'~':{nx();const e=dec(unary()),ty=prom(e.t),f=e.f;return{t:ty,f:()=>wrap(ty,ty.s==8?-f()-1:~f())}}
    case'*':{nx();const e=dec(unary());if(e.t.k!='p')err("invalid type argument of unary '*'");return deref(e)}
    case'&':{nx();const e=unary();if(e.fname!==undefined)return{t:PTR(e.t),f:e.f};if(!e.a)err("lvalue required as unary '&' operand");return{t:PTR(e.t),f:e.a}}
    case'++':case'--':{nx();return incdec(unary(),t.v=='++'?1:-1,false)}
    case'(':if(isType(peek(1))){nx();const d=declarator(baseType());expect(')');const ty=d.t,e=dec(unary());return ty.k=='v'?{t:VOID,f:e.f}:{t:ty,f:cvf(e,ty)}}}
  if(t.t=='id'&&t.v=='sizeof'){nx();let n;if(is('(')&&isType(peek(1))){nx();n=declarator(baseType()).t.s;expect(')')}else n=unary().t.s;return{t:ULNG,f:()=>n}}
  return postfix()}
function binary(mp){let l=unary();
  for(;;){const op=tk.t=='p'&&PREC[tk.v];if(!op||op<mp)return l;const o=tk.v;nx();const r=binary(op+1);
    if(o=='&&'||o=='||'){const a=dec(l).f,b=dec(r).f;l=o=='&&'?{t:INT,f:()=>a()&&b()?1:0}:{t:INT,f:()=>a()||b()?1:0}}else l=bin(o,l,r)}}
function cond(){const c=binary(1);if(!is('?'))return c;nx();const a=dec(expr());expect(':');const b=dec(cond()),cf=dec(c).f;
  const num=a.t.k!='p'&&b.t.k!='p'&&a.t.k!='S',t=num?arith(a.t,b.t):a.t,x=num?cvf(a,t):a.f,y=num?cvf(b,t):b.f;return{t,f:()=>cf()?x():y()}}
function assignE(){const l=cond();
  if(tk.t=='p'&&/^(?:[-+*\/%&|^]|<<|>>)?=$/.test(tk.v)){const op=tk.v;nx();const r=assignE();if(op=='=')return assign(l,r);
    const t=l.t;if(!l.a)err('lvalue required as left operand of assignment');let cur;const be=bin(op.slice(0,-1),{t,f:()=>cur},r),c=cvf(be,t);
    return{t,f:()=>{const a=l.a();cur=ld(t,a);const v=c();st(t,a,v);return v}}}
  return l}
function expr(){let e=assignE();while(is(',')){nx();const a=e,b=assignE();e={t:b.t,f:()=>{a.f();return b.f()}}}return e}

/* ---------- initializers ---------- */
function parseInit(){
  if(is('{')){nx();const list=[];while(!is('}')){list.push(parseInit());if(is(','))nx()}nx();return{list}}
  const str=tk.t=='s'&&[',',';','}'].includes(peek(1).v)?tk.v:null;return{e:assignE(),s:str}}
function genInit(t,A,tr){
  if(tr.list){
    if(t.k=='a'){const ps=tr.list.map((x,i)=>genInit(t.b,()=>A()+i*t.b.s,x));return()=>ps.forEach(p=>p())}
    if(t.k=='S'){const ps=tr.list.map((x,i)=>t.fl[i]&&genInit(t.fl[i].t,()=>A()+t.fl[i].o,x));return()=>ps.forEach(p=>p&&p())}
    return genInit(t,A,tr.list[0])}
  if(t.k=='a'&&tr.s!=null){const b=enc.encode(tr.s);return()=>{const a=A();for(let i=0;i<t.s;i++)U8[a+i]=b[i]||0}}
  if(t.k=='S')return()=>{const d=A(),s=tr.e.f();U8.copyWithin(d,s,s+t.s)};
  const c=cvf(dec(tr.e),t);return()=>st(t,A(),c())}
const fixSize=(t,tr)=>t.k=='a'&&t.n==null?ARR(t.b,tr&&tr.list?tr.list.length:tr&&tr.s!=null?enc.encode(tr.s).length+1:0):t;

/* ---------- statements ---------- */
function block(){expect('{');scopes.push(new Map());const L=[];while(!is('}')){if(tk.t=='e')err("expected '}'");L.push(stmt())}nx();scopes.pop();const n=L.length;
  const LB={};L.forEach((s,i)=>{if(s.lbl)LB[s.lbl]=i});return()=>{for(let i=0;i<n;i++){const r=L[i]();if(r==4&&gl in LB){i=LB[gl]-1;continue}if(r)return r}}}
function decl(){isStatic=0;const bt=baseType(),stc=isStatic;if(is(';')){nx();return()=>{}}const L=[];
  for(;;){const d=declarator(bt);if(!d.name)err('expected identifier');let t=d.t,tr=null;if(is('=')){nx();tr=parseInit()}
    if(t.k!='F'){t=fixSize(t,tr);
      if(stc){const a=galloc(t.s||1,8);scopes[scopes.length-1].set(d.name,{t,addr:a});if(tr)GI.push(genInit(t,()=>a,tr))}
      else{const off=lalloc(t);scopes[scopes.length-1].set(d.name,{t,off});if(tr){const g=genInit(t,()=>fp+off,tr),z=t.k=='a'||t.k=='S'||tr.list;L.push(()=>{if(z)U8.fill(0,fp+off,fp+off+t.s);g()})}}}
    if(is(',')){nx();continue}expect(';');break}
  return()=>{for(const c of L)c()}}
function stmt(){
  if(is('{'))return block();
  if(is(';')){nx();return()=>{}}
  if(tk.t=='id'&&peek(1).t=='p'&&peek(1).v==':'&&tk.v!='default'&&tk.v!='case'){const nm=tk.v;nx();nx();const s=stmt(),w=()=>s();w.lbl=nm;return w}
  if(tk.t=='id')switch(tk.v){
    case'if':{nx();expect('(');const c=dec(expr()).f;expect(')');const a=stmt();let b=null;if(is('else')){nx();b=stmt()}return()=>c()?a():b?b():undefined}
    case'while':{nx();expect('(');const c=dec(expr()).f;expect(')');const b=stmt();return()=>{while(c()){const r=b();if(r==1)break;if(r>2)return r}}}
    case'do':{nx();const b=stmt();expect('while');expect('(');const c=dec(expr()).f;expect(')');expect(';');return()=>{do{const r=b();if(r==1)break;if(r>2)return r}while(c())}}
    case'for':{nx();expect('(');scopes.push(new Map());let init=null;
      if(is(';'))nx();else if(isType(tk))init=decl();else{const e=expr();expect(';');init=()=>{e.f()}}
      const c=is(';')?null:dec(expr()).f;expect(';');const s=is(')')?null:expr().f;expect(')');const b=stmt();scopes.pop();
      return()=>{if(init)init();while(!c||c()){const r=b();if(r==1)break;if(r>2)return r;if(s)s()}}}
    case'return':{nx();let e=null;if(!is(';'))e=dec(expr());expect(';');const fn=curFn;return()=>{if(e)rv=fn.r&&fn.r.k=='S'?e.f():cvv(e.t,fn.r||INT,e.f());return 3}}
    case'goto':{nx();const nm=tk.v;nx();expect(';');return()=>{gl=nm;return 4}}
    case'break':nx();expect(';');return()=>1;
    case'continue':nx();expect(';');return()=>2;
    case'switch':{nx();expect('(');const c=dec(expr()).f;expect(')');expect('{');scopes.push(new Map());const items=[],cases=[];
      while(!is('}')){if(tk.t=='e')err("expected '}'");if(is('case')){nx();const v=cond().f();expect(':');cases.push({v,i:items.length})}else if(is('default')){nx();expect(':');cases.push({d:1,i:items.length})}else items.push(stmt())}
      nx();scopes.pop();
      return()=>{const v=c();let k=cases.find(x=>!x.d&&x.v===v)||cases.find(x=>x.d);if(!k)return;for(let i=k.i;i<items.length;i++){const r=items[i]();if(r==1)return;if(r)return r}}}
  }
  if(isType(tk))return decl();
  const e=expr();expect(';');return()=>{e.f()}}
function funcDef(d){const fn=getFn(d.name);fn.r=d.t.r;fn.va=d.t.va;fn.fs=0;scopes=[new Map()];curFn=fn;
  fn.ps=d.t.ps.map(p=>({name:p.name,t:p.t,off:lalloc(p.t)}));fn.ps.forEach(p=>{if(p.name)scopes[0].set(p.name,{t:p.t,off:p.off})});
  fn.body=block();scopes=[new Map()]}
function topDecl(){isStatic=0;
  if(is('typedef')){nx();const bt=baseType();for(;;){const d=declarator(bt);TD.set(d.name,d.t);if(is(',')){nx();continue}break}expect(';');return}
  const bt=baseType();if(!bt)err("expected declaration before '"+tk.v+"'");if(is(';')){nx();return}
  for(;;){const d=declarator(bt);if(!d.name)err('expected identifier');
    if(d.t.k=='F'){const fn=getFn(d.name);if(!fn.r||is('{'))fn.r=d.t.r;if(is('{')){funcDef(d);return}}
    else{let t=d.t,tr=null;if(is('=')){nx();tr=parseInit()}t=fixSize(t,tr);const a=galloc(t.s||1,8);G.set(d.name,{t,addr:a});if(tr)GI.push(genInit(t,()=>a,tr))}
    if(is(',')){nx();continue}expect(';');return}}

/* ---------- driver ---------- */
function runProg(m){
  lines=m.inputs.slice();eof=!!m.eof;cur='';pos=0;skip=m.skip||0;emitted=0;ob='';obc='';
  U8.fill(0);gp=16;sp=STK;fp=STK;hp=HEAP;rv=0;FREE.clear();B.seed=1;FS.clear();FH.length=0;vaBase=0;
  FUNCS=new Map();FLIST=[];G=new Map();TD=new Map(Object.entries(TD0));TAGS=new Map();CONST=new Map(Object.entries(K0));GI=[];MAC=new Map();scopes=[new Map()];
  let need=false,ok=true,code=0;
  try{
    TK=lex(m.code);ti=0;tk=TK[0];while(tk.t!='e')topDecl();
    const mn=FUNCS.get('main');if(!mn||!mn.body)throw new CErr("main.c: error: undefined reference to 'main'");
    GI.forEach(f=>f());
    const av=galloc(16);st(PTR(CHR),av,putstr('a.out'));
    code=callFn(mn,[1,av])|0;
  }catch(e){
    if(e instanceof Need)need=true;
    else if(e instanceof Exit)code=e.c;
    else{ok=false;flush();let msg=e instanceof CErr?e.message:e instanceof RangeError?'Stack overflow (too much recursion)':'Internal error: '+(e&&e.message||e);
      out((/^main\.c/.test(msg)?'':'\nRuntime error: ')+msg+'\n','e')}}
  if(ok&&!need&&code!==0)out('\n[exit code '+code+']\n','m');
  flush();self.postMessage({type:'done',ok,needInput:need})}
self.onmessage=e=>{const m=e.data;if(m.type=='init')self.postMessage({type:'ready'});else if(m.type=='run')runProg(m)};
