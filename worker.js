const H={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const buckets=new Map();
function json(d,s=200,x={}){return new Response(JSON.stringify(d),{status:s,headers:{...H,'Content-Type':'application/json; charset=utf-8',...x}})}
function limit(req){const ip=req.headers.get('cf-connecting-ip')||'anon';const now=Date.now();let b=buckets.get(ip);if(!b||now>b.r){b={c:0,r:now+60000};buckets.set(ip,b)}return ++b.c<=60}
// WinAnsi: preserva acentos latinos (c-cedilha, a-til, e-agudo...) como escape octal no stream
function esc(s){let out='';for(const ch of String(s)){const c=ch.codePointAt(0);
 if(ch==='\\')out+='\\\\';else if(ch==='(')out+='\\(';else if(ch===')')out+='\\)';
 else if(c>=0x20&&c<=0x7e)out+=ch;
 else if(c>=0xa0&&c<=0xff)out+='\\'+c.toString(8).padStart(3,'0');
 else if('–—'.includes(ch))out+='-';else if('“”'.includes(ch))out+='"';else if('‘’'.includes(ch))out+="'";
 else if(ch==='•')out+='-';else if(ch==='\t')out+='  ';}
 return out}
function wrap(s,max){s=String(s).replace(/\s+/g,' ').trim();if(!s)return[''];
 const words=s.split(' '),lines=[];let cur='';
 for(const w of words){if(w.length>max){if(cur){lines.push(cur);cur=''}for(let i=0;i<w.length;i+=max)lines.push(w.slice(i,i+max));continue}
  if(cur&&cur.length+1+w.length>max){lines.push(cur);cur=w}else cur=cur?cur+' '+w:w}
 if(cur)lines.push(cur);return lines.length?lines:['']}
function pdf(titulo,linhas){
 const titleLines=wrap(titulo,52).slice(0,3);
 const body=[];for(const l of linhas.slice(0,2000))body.push(...wrap(l,92));
 const pages=[];let i=0,first=true;
 while(i<body.length||first){const cap=first?38:42;pages.push(body.slice(i,i+cap));i+=cap;first=false;if(pages.length>=60)break}
 const objs=[]; // 1 catalogo, 2 pages, 3 fonte, depois pagina+conteudo por folha
 const kids=pages.map((_,p)=>`${4+p*2} 0 R`).join(' ');
 objs.push('<< /Type /Catalog /Pages 2 0 R >>');
 objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
 objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
 pages.forEach((lines,p)=>{
  let txt='BT 50 800 Td ';
  if(p===0){txt+='/F1 16 Tf '+titleLines.map((t,j)=>(j?'0 -20 Td ':'')+'('+esc(t)+') Tj').join(' ')+' /F1 11 Tf 0 -26 Td ';
   txt+=lines.map((l,j)=>(j?'0 -19 Td ':'')+'('+esc(l)+') Tj').join(' ')}
  else{txt+='/F1 11 Tf '+lines.map((l,j)=>(j?'0 -19 Td ':'')+'('+esc(l)+') Tj').join(' ')}
  txt+=' ET';
  objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5+p*2} 0 R >>`);
  objs.push(`<< /Length ${txt.length} >>\nstream\n${txt}\nendstream`)});
 let out='%PDF-1.4\n';const off=[];
 objs.forEach((o,idx)=>{off[idx]=out.length;out+=`${idx+1} 0 obj\n${o}\nendobj\n`});
 const xref=out.length;
 out+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n`+off.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objs.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 return new TextEncoder().encode(out)}
function validarChave(c){c=String(c||'').replace(/\D/g,'');if(c.length!==44)return{valida:false,motivo:'chave deve ter 44 digitos'};let s=0,w=2;for(let i=42;i>=0;i--){s+=+c[i]*w;w=w===9?2:w+1}const dv=(s*10)%11%10;return{valida:dv===+c[43],chave:c,uf:c.slice(0,2),modelo:c.slice(20,22),numero:c.slice(25,34)}}
export default{async fetch(req){if(req.method==='OPTIONS')return new Response(null,{status:204,headers:H});if(!['GET','POST'].includes(req.method))return json({ok:false,erro:'metodo_nao_permitido'},405);if(!limit(req))return json({ok:false,erro:'muitas_requisicoes'},429,{'Retry-After':'60'});
const u=new URL(req.url),p=u.pathname.replace(/\/$/,'')||'/';let body={};if(req.method==='POST'){const t=await req.text();if(t.length>262144)return json({ok:false,erro:'corpo_grande'},413);try{body=t?JSON.parse(t):{}}catch{return json({ok:false,erro:'json_invalido'},400)}}
const q={...Object.fromEntries(u.searchParams),...body};
if(p==='/'||p==='/health')return json({ok:true,servico:'PDF Pro API',semChave:true,rotas:['GET /api/pdf/gerar.pdf?titulo=&linha=','POST /api/pdf/gerar','GET /api/pdf/nfe/validar?chave=']});
if(p==='/api/pdf/nfe/validar')return json({ok:true,...validarChave(q.chave)});
if(p==='/api/pdf/gerar'||p==='/api/pdf/gerar.pdf'){const titulo=String(q.titulo||'Documento').slice(0,160);let linhas=Array.isArray(q.linhas)?q.linhas.map(String):[q.linha||q.texto||'Documento gerado'];
const nome=String(q.arquivo||'documento.pdf').replace(/[^a-zA-Z0-9._-]/g,'-').replace(/\.pdf$/i,'').slice(0,80)||'documento';
return new Response(pdf(titulo,linhas),{headers:{...H,'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+nome+'.pdf"','Cache-Control':'private, no-store'}})}
return json({ok:false,erro:'rota_nao_encontrada'},404)}}
