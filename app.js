/* SIGEC — interface */
'use strict';
{
/* Aceita a URL do Supabase em qualquer formato: com /rest/v1, sem https, ou o endereço do painel */
function urlSupabase(u) {
  u = String(u || '').trim(); if (!u) return '';
  const painel = u.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i); if (painel) return `https://${painel[1].toLowerCase()}.supabase.co`;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  const m = u.match(/^(https?:\/\/[^\/?#]+)/i); return m ? m[1].toLowerCase() : u;
}
const CFG_LOCAL = store.get('sigec_cfg');
if (CFG_LOCAL && CFG_LOCAL.supabaseUrl) CFG_LOCAL.supabaseUrl = urlSupabase(CFG_LOCAL.supabaseUrl);
if (window.APP_CONFIG && window.APP_CONFIG.supabaseUrl) window.APP_CONFIG.supabaseUrl = urlSupabase(window.APP_CONFIG.supabaseUrl);
const CFG = Object.assign({ nomeSistema: 'SIGEC', subtitulo: 'Eventos de campo', limiteGB: 1, dominio: 'sigec.app' }, window.APP_CONFIG || {}, CFG_LOCAL || {});
const DEMO = !(CFG.supabaseUrl && CFG.supabaseKey && window.supabase);
const api = DEMO ? DemoApi() : SupaApi(CFG);

const S = {
  user: null, perfis: [], eventos: [], view: 'painel', drawer: null, online: navigator.onLine, fila: 0,
  f: { busca: '', status: '', rodovia: '', secao: '', tipo: '', operador: '' }, cat: null, catSec: 1, qtd: '',
  opTab: 'fazer', opEvento: null, cap: [], obs: '', carregando: true, menu: false
};
const app = document.getElementById('app');

/* ---------- utilidades ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fKm = n => (n == null || n === '') ? '' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 3 });
const fDia = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '';
const fDH = d => d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const fDHc = d => d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const fMB = b => b >= 1e9 ? (b / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' GB' : Math.round(b / 1e6).toLocaleString('pt-BR') + ' MB';
const nome = id => (S.perfis.find(p => p.id === id) || {}).nome || '';
const primeiro = id => nome(id).split(' ')[0];
const atrasado = e => e.prazo && e.prazo < hojeISO() && ['programado', 'recebido', 'devolvido'].includes(e.status);
const kmTxt = e => e.km_fim != null && e.km_fim !== '' && Number(e.km_fim) !== Number(e.km_ini) ? `${fKm(e.km_ini)}–${fKm(e.km_fim)}` : fKm(e.km_ini);
const placa = (e, lg) => `<span class="placa${lg ? ' lg' : ''}"><small>${esc(e.rodovia)}</small><b>km ${esc(kmTxt(e))}</b></span>`;
const pill = s => `<span class="st ${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const priTxt = p => `<span class="pri-${esc(p)}">${esc(CRITICIDADES[p] || p)}</span>`;
const titulo = e => `${e.servico} · ${e.subsecao}`;
const fQtd = (n, u) => n == null || n === '' ? '' : `${Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${u || ''}`.trim();
const tipoNome = cod => { const t = S.cat && S.cat.tipos.find(x => x.codigo === Number(cod)); return t ? t.nome : ''; };
const tipoTxt = cod => cod ? `${String(cod).padStart(2, '0')} ${tipoNome(cod)}` : '';
const rodovias = () => S.cat ? S.cat.rodovias.filter(r => r.ativo).map(r => r.nome) : [];
const mapa = (lat, lon) => lat != null ? `https://www.google.com/maps?q=${lat},${lon}` : null;
const gpsTxt = (lat, lon) => lat != null ? `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}` : '';
const tem = a => temAcesso(S.user, a);
const veProg = () => tem('programacao_ver') || tem('programacao_editar') || tem('validar');
const temSistema = () => S.user && (veTudo(S.user) || tem('catalogo'));
const ehSistema = () => temSistema() && !(tem('campo') && S.modo === 'campo');
const meu = e => e.operador_id === S.user.id || (!e.operador_id && e.equipe && e.equipe === S.user.equipe);
function definirModo() {
  const salvo = store.get('sigec_modo_' + (S.user && S.user.id));
  if (!tem('campo')) S.modo = 'sistema'; else if (!temSistema()) S.modo = 'campo';
  else S.modo = salvo || (window.innerWidth < 820 ? 'campo' : 'sistema');
}

const IC = {
  painel: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 9h8V3h-8z"/>',
  lista: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  tree: '<path d="M3 4h6v5H3zM15 4h6v5h-6zM15 15h6v5h-6zM6 9v8h9M12 6.5h3"/>',
  arq: '<path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>',
  cfg: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  cam: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  menu: '<path d="M3 12h18M3 6h18M3 18h18"/>',
  dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  sync: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>'
};
const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

/* ---------- toast, modal, lightbox ---------- */
function toast(msg, tipo = '') {
  const t = document.createElement('div'); t.className = 'toast ' + tipo; t.textContent = msg;
  document.getElementById('toasts').appendChild(t); setTimeout(() => t.remove(), tipo === 'err' ? 6000 : 3200);
}
function modal({ titulo, texto = '', campo = null, ok = 'Confirmar', cancelar = 'Voltar', perigo = false, obrigatorio = false }) {
  return new Promise(res => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-labelledby="mt"><h3 id="mt">${esc(titulo)}</h3>${texto ? `<p>${esc(texto)}</p>` : ''}
      ${campo ? `<label class="f"><span>${esc(campo)}</span><textarea class="in" id="mcampo" rows="3"></textarea></label>` : ''}
      <div class="row">${cancelar ? `<button class="btn" data-r="0">${esc(cancelar)}</button>` : ''}<button class="btn ${perigo ? 'warn' : 'pri'}" data-r="1">${esc(ok)}</button></div></div>`;
    document.getElementById('modal-root').appendChild(m);
    const ta = m.querySelector('#mcampo'); (ta || m.querySelector('[data-r="1"]')).focus();
    const fim = v => { m.remove(); res(v); };
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-r]'); if (!b && e.target !== m) return;
      if (!b || b.dataset.r === '0') return fim(null);
      const val = ta ? ta.value.trim() : true;
      if (obrigatorio && !val) { ta.focus(); ta.style.borderColor = 'var(--cone)'; return; }
      fim(val === '' ? true : val);
    });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') fim(null); });
  });
}
function lightbox(src, cap) {
  const m = document.createElement('div'); m.className = 'lb';
  m.innerHTML = `<button class="x" aria-label="Fechar">×</button><img alt=""><div class="cap">${cap || ''}</div>`;
  m.querySelector('img').src = src;
  m.addEventListener('click', e => { if (e.target.tagName !== 'A') m.remove(); });
  document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { m.remove(); document.removeEventListener('keydown', k); } });
  document.body.appendChild(m);
}

/* ---------- carga de dados ---------- */
async function carregar(silencioso) {
  try {
    const [perfis, eventos, cat] = await Promise.all([api.perfis(), api.eventos(), api.catalogo()]);
    S.perfis = perfis; S.eventos = eventos; S.cat = cat;
    S.fila = await api.pendentes();
    if (S.opEvento) { const e = S.eventos.find(x => x.id === S.opEvento.id); if (e) S.opEvento = e; }
    if (!api.demo && tem('campo') && navigator.onLine) api.guardarReferencias(eventos.filter(e => meu(e) && ['programado', 'recebido', 'devolvido'].includes(e.status)));
  } catch (e) { if (!silencioso) toast(e.message, 'err'); }
  S.carregando = false; render();
}

/* ---------- render raiz ---------- */
function render() {
  const foco = document.activeElement && document.activeElement.id;
  const scr = window.scrollY;
  let html = DEMO ? demoBanner() : '';
  if (!S.user) html += vLogin();
  else if (!ehSistema()) html += vOperador();
  else html += vSistema();
  app.innerHTML = html;
  hidratar(app);
  if (S.drawer && S.drawer.tipo === 'evento') abrirDrawerDOM();
  if (foco) { const el = document.getElementById(foco); if (el) { el.focus(); if (el.setSelectionRange && el.type === 'search') el.setSelectionRange(el.value.length, el.value.length); } }
  window.scrollTo(0, scr);
}
function rotular(root) {
  root.querySelectorAll('table.stack').forEach(t => { const h = [...t.querySelectorAll('thead th')].map(x => x.textContent); t.querySelectorAll('tbody tr').forEach(r => [...r.cells].forEach((c, i) => { if (!c.dataset.l) c.dataset.l = h[i] || ''; })); });
}
function hidratar(root) {
  rotular(root);
  const imgs = [...root.querySelectorAll('img[data-foto]')].map(el => ({ el, foto: fotoPorChave(el.dataset.foto) })).filter(x => x.foto);
  if (imgs.length) api.hidratar(imgs);
}
const fotoIndex = new Map();
function chaveFoto(f) { const k = 'f' + (f.id ?? f.path); fotoIndex.set(k, f); return k; }
function fotoPorChave(k) { return fotoIndex.get(k); }

function demoBanner() {
  const roles = [['escritorio', 'u-esc', 'Escritório'], ['tecnico', 'u-tec', 'Sala técnica'], ['supervisor', 'u-sup', 'Supervisor'], ['operador', 'u-op1', 'Operador (celular)'], ['admin', 'u-adm', 'Administrador']];
  return `<div class="demo"><b>Modo demonstração</b><span class="dtxt">Dados de exemplo, só neste navegador. Ver como:</span>
    <span class="roles">${roles.map(([p, id, l]) => `<button data-act="demo-as" data-id="${id}" aria-pressed="${S.user && S.user.id === id}">${l}</button>`).join('')}</span>
    <button class="reset" data-act="demo-reset">Restaurar exemplo</button></div>`;
}

/* ---------- Login ---------- */
function vLogin() {
  const estrada = `<svg viewBox="0 0 600 260" aria-hidden="true"><path d="M0 200 Q150 170 300 185 T600 175 V260 H0Z" fill="#2B3137"/>
    <path d="M230 260 L292 120 L318 120 L420 260Z" fill="#3A424A"/><path d="M304 130 L305 142 M307 160 L309 178 M312 198 L316 226 M320 244 L322 260" stroke="#F2B705" stroke-width="4"/>
    <g transform="translate(400 60)"><rect width="118" height="64" rx="4" fill="#0B6B47"/><rect x="4" y="4" width="110" height="56" rx="2" fill="none" stroke="#fff" stroke-width="2"/>
    <text x="59" y="26" fill="#fff" font-family="Overpass,Arial" font-size="13" font-weight="600" text-anchor="middle">BR-153/MG</text><text x="59" y="50" fill="#fff" font-family="Overpass,Arial" font-size="22" font-weight="800" text-anchor="middle">km 845</text>
    <rect x="55" y="64" width="8" height="70" fill="#5E6872"/></g>
    <g fill="#E35D0B"><path d="M150 205 l10 -34 l10 34z"/><path d="M190 208 l10 -34 l10 34z"/></g><g fill="#fff"><rect x="153" y="190" width="14" height="4"/><rect x="193" y="193" width="14" height="4"/></g></svg>`;
  return `<div class="login"><div class="art"><div><div class="brand" style="padding:0 0 26px"><div class="logo">${esc(CFG.nomeSistema.slice(0, 2))}</div><div><b>${esc(CFG.nomeSistema)}</b><small>${esc(CFG.subtitulo)}</small></div></div>
      <h1>Programação, execução e validação no mesmo lugar</h1><p>O escritório programa, o operador executa e fotografa em campo, e a sala técnica valida. Cada passo fica registrado com data, hora e GPS.</p></div>${estrada}</div>
    <div class="frm"><form id="flogin" autocomplete="on">
      <h2>Entrar</h2><p>${DEMO ? 'Escolha um perfil de exemplo para conhecer o sistema.' : 'Use o usuário e a senha que o administrador criou para você.'}</p>
      ${DEMO ? `<div class="demo-users">${S.perfis.filter(p => ['u-esc', 'u-tec', 'u-sup', 'u-op1', 'u-adm'].includes(p.id)).map(p => `<button type="button" data-act="demo-as" data-id="${p.id}"><span><b>${esc(p.nome)}</b><br><small>${esc(PERFIS[p.perfil])}${p.equipe ? ' · ' + esc(p.equipe) : ''}</small></span>${ic('next')}</button>`).join('')}</div>`
      : `<div class="stackf"><label class="f"><span>Usuário</span><input class="in" id="lu" name="username" autocomplete="username" required autocapitalize="none"></label>
      <label class="f"><span>Senha</span><input class="in" id="ls" type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn pri" style="width:100%;min-height:48px">Entrar</button>
      <button type="button" class="linkbtn" data-act="primeiro">Primeiro acesso: criar o administrador</button>
      ${CFG_LOCAL ? `<button type="button" class="linkbtn" data-act="reset-cfg" style="color:var(--muted)">Desfazer a conexão deste aparelho</button>` : ''}</div>`}
    </form></div></div>`;
}

/* ---------- Sistema (escritório / sala técnica / admin) ---------- */
function menuItens() {
  const aguard = S.eventos.filter(e => e.status === 'executado').length;
  const it = [];
  if (tem('painel')) it.push(['painel', 'Painel', 'painel']);
  if (veProg()) it.push(['programacao', 'Programação', 'lista']);
  if (tem('validar')) it.push(['validacao', 'Validação', 'check', aguard]);
  if (tem('arquivo')) it.push(['arquivo', 'Fotos e espaço', 'arq']);
  if (tem('catalogo')) it.push(['catalogo', 'Catálogo de serviços', 'tree']);
  if (S.user.perfil === 'admin') it.push(['usuarios', 'Usuários', 'users'], ['config', 'Conexão', 'cfg']);
  return it;
}
function vSistema() {
  const itens = menuItens();
  if (!itens.some(i => i[0] === S.view)) S.view = itens.length ? itens[0][0] : 'painel';
  const views = { painel: vPainel, programacao: vProgramacao, validacao: vValidacao, arquivo: vArquivo, catalogo: vCatalogo, usuarios: vUsuarios, config: vConfig };
  return `<div class="mob-top"><button data-act="menu" aria-label="Menu">${ic('menu')}</button><b>${esc(CFG.nomeSistema)}</b></div>
  <div class="sys"><aside class="side${S.menu ? ' open' : ''}">
    <div class="brand"><div class="logo">${esc(CFG.nomeSistema.slice(0, 2))}</div><div><b>${esc(CFG.nomeSistema)}</b><small>${esc(CFG.subtitulo)}</small></div></div>
    <nav class="nav">${itens.map(([id, l, i, b]) => `<a href="#${id}" data-act="go" data-v="${id}" ${S.view === id ? 'aria-current="page"' : ''}>${ic(i)}${l}${b ? `<span class="badge">${b}</span>` : ''}</a>`).join('')}</nav>
    <div class="me"><b>${esc(S.user.nome)}</b>${esc(PERFIS[S.user.perfil] || '')}
      <div class="conn"><span class="dot ${S.online ? '' : 'off'}"></span>${DEMO ? 'Demonstração local' : S.online ? 'Conectado ao servidor' : 'Sem conexão'}</div>
      ${tem('campo') ? `<button class="modo" data-act="modo" data-m="campo">${ic('cam')}Abrir modo campo</button>` : ''}
      <div class="row"><button data-act="senha">Trocar senha</button><button data-act="sair">Sair</button></div></div>
  </aside><main class="main" id="main">${S.carregando ? '<div class="empty">Carregando…</div>' : views[S.view]()}</main></div>`;
}

function contar() {
  const c = { programado: 0, recebido: 0, executado: 0, devolvido: 0, concluido: 0, cancelado: 0 };
  S.eventos.forEach(e => c[e.status]++);
  const mes = hojeISO().slice(0, 7);
  c.concluidoMes = S.eventos.filter(e => e.status === 'concluido' && (e.validado_em || '').slice(0, 7) === mes).length;
  c.concluidoHoje = S.eventos.filter(e => e.status === 'concluido' && e.validado_em && new Date(e.validado_em).toDateString() === new Date().toDateString()).length;
  c.atrasados = S.eventos.filter(atrasado);
  return c;
}
function vPainel() {
  const c = contar();
  const ops = S.perfis.filter(fazCampo);
  const linhaOp = ops.map(p => {
    const l = S.eventos.filter(e => e.operador_id === p.id);
    return { p, abertos: l.filter(e => ['programado', 'recebido', 'devolvido'].includes(e.status)).length, aguard: l.filter(e => e.status === 'executado').length, mes: l.filter(e => e.status === 'concluido' && (e.validado_em || '').slice(0, 7) === hojeISO().slice(0, 7)).length, atr: l.filter(atrasado).length };
  }).sort((a, b) => (b.abertos + b.aguard) - (a.abertos + a.aguard));
  const porRod = rodovias().map(r => {
    const l = S.eventos.filter(e => e.rodovia === r && e.status !== 'cancelado');
    return { r, tot: l.length, ok: l.filter(e => e.status === 'concluido').length, ag: l.filter(e => e.status === 'executado').length, ab: l.filter(e => ['programado', 'recebido', 'devolvido'].includes(e.status)).length };
  });
  const maxR = Math.max(1, ...porRod.map(x => x.tot)); porRod.forEach(x => x.max = maxR);
  const resumo = l => ({ tot: l.length, ok: l.filter(e => e.status === 'concluido').length, ag: l.filter(e => e.status === 'executado').length, ab: l.filter(e => ['programado', 'recebido', 'devolvido'].includes(e.status)).length });
  const vivos = S.eventos.filter(e => e.status !== 'cancelado');
  const porSec = [...new Set(vivos.map(e => e.secao))].map(nm => ({ nome: nm, ...resumo(vivos.filter(e => e.secao === nm)) })).sort((a, b) => b.tot - a.tot);
  const maxS = Math.max(1, ...porSec.map(x => x.tot)); porSec.forEach(x => x.max = maxS);
  const mesAtual = hojeISO().slice(0, 7), prodMap = {};
  S.eventos.filter(e => e.status === 'concluido' && (e.validado_em || '').slice(0, 7) === mesAtual).forEach(e => {
    const k = e.tipo_codigo || 0; prodMap[k] = prodMap[k] || { cod: k, n: 0, q: {} }; prodMap[k].n++;
    const v = Number(e.qtd_executada ?? e.quantidade); if (!isNaN(v) && e.unidade) prodMap[k].q[e.unidade] = (prodMap[k].q[e.unidade] || 0) + v;
  });
  const prod = Object.values(prodMap).map(x => ({ ...x, q: Object.entries(x.q) })).sort((a, b) => b.n - a.n);
  const st = (cls, n, l, s, filtro) => `<button class="station ${cls}" data-act="filtrar" data-status="${filtro}"><span class="n num">${n}</span><span class="l">${l}</span><span class="s">${s}</span></button>`;
  return `<div class="head"><div><h1>${c.executado ? `${c.executado} ${c.executado === 1 ? 'evento aguarda' : 'eventos aguardam'} validação` : 'Nenhum evento aguardando validação'}</h1>
    <p>${c.recebido + c.programado + c.devolvido} em aberto no campo, ${c.atrasados.length} com prazo vencido, ${c.concluidoMes} concluídos neste mês.</p></div>
    <div class="actions">${tem('programacao_editar') ? `<button class="btn pri" data-act="novo">${ic('plus')}Nova programação</button>` : ''}${tem('validar') && c.executado ? `<button class="btn" data-act="go" data-v="validacao">${ic('check')}Validar agora</button>` : ''}</div></div>
  <section class="road"><h2>Fluxo dos eventos</h2>
    <div class="stations">
      ${st('c1', c.programado, 'Programados', 'Enviados, ainda não abertos', 'programado')}
      ${st('c2', c.recebido, 'Em campo', 'Operador já recebeu', 'recebido')}
      ${st('c3', c.executado, 'Aguardando validação', 'Executados com fotos', 'executado')}
      ${st('c4', c.concluidoMes, 'Concluídos no mês', c.concluidoHoje ? `${c.concluidoHoje} validados hoje` : 'Validados pela sala técnica', 'concluido')}
      <div class="lane"><i></i><i></i><i></i><i></i></div>
    </div>
    <div class="retorno"><span>Volta para o campo:</span><button data-act="filtrar" data-status="devolvido">${c.devolvido} ${c.devolvido === 1 ? 'devolvido' : 'devolvidos'} pela sala técnica</button>${c.cancelado ? `<span>${c.cancelado} ${c.cancelado === 1 ? 'cancelado' : 'cancelados'}</span>` : ''}</div>
  </section>
  <div class="cols">
    <section class="panel"><h2>Prazo vencido <small>${c.atrasados.length} ${c.atrasados.length === 1 ? 'evento' : 'eventos'}</small></h2>
      ${c.atrasados.length ? `<div class="tablewrap" style="border:0;border-radius:0"><table class="stack"><thead><tr><th>Evento</th><th>Local</th><th>Prazo</th><th>Status</th></tr></thead><tbody>
      ${c.atrasados.sort((a, b) => a.prazo.localeCompare(b.prazo)).map(e => `<tr class="click" data-act="abrir" data-id="${e.id}"><td><span class="code">${codigoEv(e.id)}</span><span class="sub">${esc(titulo(e))} · ${esc(primeiro(e.operador_id) || e.equipe || '')}</span></td><td>${placa(e)}</td><td class="late">${fDia(e.prazo)}</td><td>${pill(e.status)}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">Nenhum evento com prazo vencido.</div>`}
    </section>
    <section class="panel"><h2>Por operador <small>${ops.length} ativos</small></h2>
      ${linhaOp.length ? `<div class="tablewrap" style="border:0;border-radius:0"><table class="stack"><thead><tr><th>Operador</th><th class="n">Em aberto</th><th class="n">Aguardando</th><th class="n">Concluídos no mês</th></tr></thead><tbody>
      ${linhaOp.map(x => `<tr class="click" data-act="filtrar" data-op="${x.p.id}"><td><b>${esc(x.p.nome)}</b><span class="sub">${esc(x.p.equipe || '')}${x.atr ? ` · <span class="late">${x.atr} vencido${x.atr > 1 ? 's' : ''}</span>` : ''}</span></td><td class="n">${x.abertos}</td><td class="n">${x.aguard}</td><td class="n">${x.mes}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">Cadastre os operadores em Usuários.</div>`}
    </section>
  </div>
  <div class="cols" style="margin-top:22px">
  <section class="panel"><h2>Por seção <small>últimos 90 dias</small></h2><div class="pad bars">
    ${porSec.length ? porSec.map(x => barra(x.nome, x)).join('') : '<p class="hint">Sem eventos.</p>'}
  </div></section>
  <section class="panel"><h2>Produção concluída no mês <small>por tipo de serviço</small></h2>
    ${prod.length ? `<div class="tablewrap" style="border:0;border-radius:0"><table class="stack"><thead><tr><th>Tipo de serviço</th><th class="n">Eventos</th><th class="n">Quantidade executada</th></tr></thead><tbody>
    ${prod.map(x => `<tr class="click" data-act="filtrar" data-tipo="${x.cod}" data-status="concluido"><td><b>${esc(tipoTxt(x.cod))}</b></td><td class="n">${x.n}</td><td class="n">${x.q.map(([u, v]) => esc(fQtd(v, u))).join('<br>')}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">Nenhum evento concluído neste mês.</div>'}
  </section></div>
  <section class="panel" style="margin-top:22px"><h2>Por rodovia <small>últimos 90 dias</small></h2><div class="pad bars">
    ${porRod.map(x => barra(x.r, x)).join('')}
  </div></section>`;
}
function barra(rot, x) {
  return `<div class="bar"><div class="t"><b>${esc(rot)}</b><span class="num">${x.ok} ${x.ok === 1 ? 'concluído' : 'concluídos'} · ${x.ag} aguardando · ${x.ab} em aberto</span></div>
    <div class="track" style="width:${Math.max(4, x.tot / x.max * 100)}%"><i style="width:${x.tot ? x.ok / x.tot * 100 : 0}%;background:var(--placa)"></i><i style="width:${x.tot ? x.ag / x.tot * 100 : 0}%;background:var(--faixa)"></i><i style="width:${x.tot ? x.ab / x.tot * 100 : 0}%;background:#7DB4E8"></i></div></div>`;
}

function filtrados() {
  const f = S.f, q = f.busca.trim().toLowerCase();
  return S.eventos.filter(e =>
    (!f.status || (f.status === 'atrasado' ? atrasado(e) : e.status === f.status)) && (!f.rodovia || e.rodovia === f.rodovia) &&
    (!f.secao || e.secao === f.secao) && (!f.tipo || String(e.tipo_codigo) === String(f.tipo)) && (!f.operador || e.operador_id === f.operador) &&
    (!q || [codigoEv(e.id), e.secao, e.subsecao, e.servico, tipoNome(e.tipo_codigo), e.rodovia, e.lado, e.descricao, nome(e.operador_id), e.equipe, fKm(e.km_ini), String(e.km_ini)].join(' ').toLowerCase().includes(q)));
}
function vProgramacao() {
  const l = filtrados(), f = S.f;
  const ops = S.perfis.filter(p => (p.acessos || []).includes('campo'));
  const sel = (id, v, opts, todos) => `<select class="in" id="${id}" data-f="${id.slice(2)}"><option value="">${todos}</option>${opts.map(([k, t]) => `<option value="${esc(k)}" ${v === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  return `<div class="head"><div><h1>Programação</h1><p>${l.length} de ${S.eventos.length} eventos${S.eventos.length ? ' (abertos e dos últimos 90 dias)' : ''}</p></div>
    <div class="actions"><button class="btn" data-act="csv">${ic('dl')}Exportar planilha</button>${tem('programacao_editar') ? `<button class="btn pri" data-act="novo">${ic('plus')}Nova programação</button>` : ''}</div></div>
  <div class="filters">
    <input class="in busca" type="search" id="f-busca" data-f="busca" placeholder="Buscar código, km, serviço, operador…" value="${esc(f.busca)}">
    ${sel('f-status', f.status, [...Object.entries(STATUS), ['atrasado', 'Prazo vencido']], 'Todos os status')}
    ${sel('f-rodovia', f.rodovia, rodovias().map(r => [r, r]), 'Todas as rodovias')}
    ${sel('f-secao', f.secao, (S.cat ? S.cat.secoes : []).map(x => [x.nome, x.nome]), 'Todas as seções')}
    ${sel('f-tipo', f.tipo, (S.cat ? S.cat.tipos : []).map(t => [String(t.codigo), tipoTxt(t.codigo)]), 'Todos os tipos de serviço')}
    ${sel('f-operador', f.operador, ops.map(p => [p.id, p.nome]), 'Todos os operadores')}
    ${Object.values(f).some(Boolean) ? `<button class="btn ghost" data-act="limpar">Limpar filtros</button>` : ''}
  </div>
  <div class="tablewrap">${l.length ? `<table class="stack"><thead><tr><th>Evento</th><th>Serviço</th><th>Local</th><th class="n">Quantidade</th><th>Operador</th><th>Prazo</th><th>Criticidade</th><th>Status</th></tr></thead><tbody>
    ${l.map(e => { const fr = (e.fotos || []).filter(x => x.tipo === 'referencia').length, fe = (e.fotos || []).filter(x => x.tipo === 'execucao').length; return `<tr class="click" data-act="abrir" data-id="${e.id}">
      <td><span class="code">${codigoEv(e.id)}</span><span class="sub">${esc(tipoTxt(e.tipo_codigo))}</span></td><td><b>${esc(titulo(e))}</b><span class="sub">${esc(e.secao)}</span></td><td>${placa(e)}<span class="sub">${esc(e.lado || '')}</span></td><td class="n" style="white-space:nowrap">${esc(fQtd(e.quantidade, e.unidade))}</td>
      <td>${esc(nome(e.operador_id) || (e.equipe ? 'Equipe ' + e.equipe : ''))}</td><td class="${atrasado(e) ? 'late' : ''}">${fDia(e.prazo)}</td><td>${priTxt(e.criticidade)}</td><td>${pill(e.status)}</td>
</tr>`; }).join('')}
  </tbody></table>` : `<div class="empty">${S.eventos.length ? 'Nenhum evento com esses filtros.' : 'Nenhum evento programado ainda.'}${tem('programacao_editar') ? `<p><button class="btn pri" data-act="novo">${ic('plus')}Nova programação</button></p>` : ''}</div>`}</div>`;
}

function vValidacao() {
  const l = S.eventos.filter(e => e.status === 'executado').sort((a, b) => (a.executado_em || '').localeCompare(b.executado_em || ''));
  const dev = S.eventos.filter(e => e.status === 'devolvido');
  return `<div class="head"><div><h1>${l.length ? `${l.length} ${l.length === 1 ? 'evento para validar' : 'eventos para validar'}` : 'Fila de validação vazia'}</h1><p>Os mais antigos primeiro. Abra o evento, compare as fotos com a programação e valide ou devolva ao campo.</p></div></div>
  <div class="fila">${l.length ? l.map(e => { const fs = (e.fotos || []).filter(f => f.tipo === 'execucao'); return `<div class="vitem" data-act="abrir" data-id="${e.id}" role="button" tabindex="0">
      ${placa(e)}<div><h3>${codigoEv(e.id)} · ${esc(titulo(e))}</h3><p>${esc(nome(e.executado_por || e.operador_id))}, executado ${fDH(e.executado_em)}${e.qtd_executada != null ? ` · ${esc(fQtd(e.qtd_executada, e.unidade))}` : ''} · ${fs.length} foto${fs.length === 1 ? '' : 's'}${e.exec_lat != null ? ' com GPS' : ''}</p>
      ${e.obs_execucao ? `<p style="color:var(--ink)">“${esc(e.obs_execucao)}”</p>` : ''}</div>
      <div class="thumbs">${fs.slice(0, 4).map(f => `<img alt="" data-foto="${chaveFoto(f)}">`).join('')}</div></div>`; }).join('')
    : `<div class="panel"><div class="empty">Tudo validado. Quando um operador concluir um evento, ele aparece aqui na hora.</div></div>`}</div>
  ${dev.length ? `<h2 style="font-size:17px;font-weight:800;margin:30px 0 12px">Devolvidos, aguardando o campo refazer</h2><div class="tablewrap"><table class="stack"><thead><tr><th>Evento</th><th>Local</th><th>Operador</th><th>Motivo</th><th>Devolvido em</th></tr></thead><tbody>
    ${dev.map(e => `<tr class="click" data-act="abrir" data-id="${e.id}"><td><span class="code">${codigoEv(e.id)}</span><span class="sub">${esc(titulo(e))}</span></td><td>${placa(e)}</td><td>${esc(nome(e.operador_id))}</td><td>${esc(e.motivo_devolucao || '')}</td><td>${fDH(e.devolvido_em)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

let usoCache = null;
function vArquivo() {
  if (!usoCache) { api.armazenamento().then(u => { usoCache = u; if (S.view === 'arquivo') render(); }).catch(e => toast(e.message, 'err')); }
  const lim = (CFG.limiteGB || 1) * 1e9, u = usoCache || { bytes: 0, qtd: 0 }, pct = Math.min(100, u.bytes / lim * 100);
  const arquivaveis = S.eventos.filter(e => ['concluido', 'cancelado'].includes(e.status)).reduce((s, e) => s + (e.fotos || []).filter(f => !f.arquivada_em).length, 0);
  return `<div class="head"><div><h1>Fotos e espaço</h1><p>Fotos de eventos concluídos podem ser baixadas para o seu computador e apagadas do servidor, liberando espaço.</p></div></div>
  <div class="cols">
    <section class="panel"><h2>Espaço usado no servidor <small>limite de ${CFG.limiteGB || 1} GB</small></h2><div class="pad">
      <div style="font-size:34px;font-weight:800" class="num">${usoCache ? fMB(u.bytes) : '…'}</div>
      <div class="meter" style="margin:10px 0 8px"><i class="${pct > 80 ? 'hi' : ''}" style="width:${pct}%"></i></div>
      <div class="kv"><span>Fotos no servidor</span><b class="num">${u.qtd}</b></div>
      <div class="kv"><span>De eventos concluídos ou cancelados (podem ser arquivadas)</span><b class="num">${arquivaveis}</b></div>
      <div class="kv"><span>Uso</span><b class="num">${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</b></div>
      <p class="hint">Para mudar o limite mostrado aqui (por exemplo, 100 GB no plano Pro), ajuste em Conexão.</p></div></section>
    <section class="panel"><h2>Arquivar fotos</h2><div class="pad stackf">
      <p style="margin:0">O sistema baixa um arquivo .zip com as fotos dos eventos concluídos, organizadas por data e evento, junto com uma planilha dos dados. Depois que o download terminar, ele pergunta se pode apagar essas fotos do servidor.</p>
      <p class="hint" style="margin:0">Os eventos continuam no sistema com GPS, datas, histórico e observações. Só a imagem sai do servidor.</p>
      <button class="btn pri" data-act="arquivar" ${arquivaveis ? '' : 'disabled'}>${ic('dl')}Baixar e arquivar ${arquivaveis} foto${arquivaveis === 1 ? '' : 's'}</button>
      <div id="arqstatus" class="hint"></div></div></section>
  </div>`;
}

function vCatalogo() {
  const C = S.cat; if (!C) return '<div class="empty">Carregando…</div>';
  const sec = C.secoes.find(x => x.id === S.catSec) || C.secoes[0]; if (sec) S.catSec = sec.id;
  const subsDe = id => C.subsecoes.filter(x => x.secao_id === id);
  const svsDe = id => C.servicos.filter(x => x.subsecao_id === id);
  const sit = x => x.ativo ? '' : ' <span class="st cancelado">Inativo</span>';
  const tog = (t, x) => `<button class="btn sm ghost" data-act="cat-tog" data-t="${t}" data-id="${x.id ?? x.codigo}" data-on="${x.ativo ? 1 : 0}">${x.ativo ? 'Desativar' : 'Ativar'}</button>`;
  const subs = sec ? subsDe(sec.id) : [];
  return `<div class="head"><div><h1>Catálogo de serviços</h1><p>${C.secoes.length} seções, ${C.subsecoes.length} subseções, ${C.servicos.length} serviços e ${C.tipos.length} tipos padronizados. Item desativado some da programação nova, mas continua nos eventos antigos.</p></div>
    <div class="actions"><button class="btn" data-act="cat-nova-sec">${ic('plus')}Nova seção</button></div></div>
  <div class="catgrid">
    <nav class="panel catnav" aria-label="Seções"><h2>Seções</h2>
      ${C.secoes.map(x => `<button data-act="cat-sec" data-id="${x.id}" aria-current="${x.id === S.catSec}"><span class="num">${x.codigo}</span><span>${esc(x.nome)}${x.ativo ? '' : ' (inativa)'}</span><small>${subsDe(x.id).length}</small></button>`).join('')}
    </nav>
    <div class="stackf" style="gap:22px">
    ${sec ? `<section class="panel"><h2><span>${sec.codigo}. ${esc(sec.nome)}${sit(sec)}</span><span class="actions"><button class="btn sm" data-act="cat-edit-sec" data-id="${sec.id}">Editar</button>${tog('secoes', sec)}<button class="btn sm pri" data-act="cat-nova-sub" data-id="${sec.id}">${ic('plus')}Subseção</button></span></h2>
      ${sec.descricao ? `<p class="pad hint" style="margin:0;padding-bottom:0">${esc(sec.descricao)}</p>` : ''}
      <div class="tablewrap" style="border:0;border-radius:0"><table class="stack"><thead><tr><th>Subseção / elemento</th><th>Unidade</th><th>Serviços (tipo padronizado)</th><th></th></tr></thead><tbody>
      ${subs.map(x => `<tr><td><b>${esc(x.nome)}</b>${sit(x)}</td><td>${esc(x.unidade)}</td>
        <td><div class="chips">${svsDe(x.id).map(v => `<button class="chip${v.ativo ? '' : ' off'}" data-act="cat-edit-sv" data-id="${v.id}" title="Editar serviço">${esc(v.nome)} <small>${String(v.tipo_codigo).padStart(2, '0')}</small></button>`).join('')}<button class="chip add" data-act="cat-novo-sv" data-id="${x.id}">+ serviço</button></div></td>
        <td class="n"><span class="actions" style="justify-content:flex-end;flex-wrap:nowrap"><button class="btn sm" data-act="cat-edit-sub" data-id="${x.id}">Editar</button>${tog('subsecoes', x)}</span></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhuma subseção. Use + Subseção.</td></tr>'}
      </tbody></table></div></section>` : ''}
    <div class="cols">
      <section class="panel"><h2>Rodovias <button class="btn sm" data-act="cat-nova-rod">${ic('plus')}Rodovia</button></h2><div class="pad">
        ${C.rodovias.map(r => `<div class="kv"><span>${esc(r.nome)}${sit(r)}</span>${tog('rodovias', r)}</div>`).join('')}</div></section>
      <section class="panel"><h2>Tipos padronizados <button class="btn sm" data-act="cat-novo-tipo">${ic('plus')}Tipo</button></h2><div class="pad tipos">
        ${C.tipos.map(t => `<button class="kv" data-act="cat-edit-tipo" data-id="${t.codigo}"><span><b class="num">${String(t.codigo).padStart(2, '0')}</b> ${esc(t.nome)}${sit(t)}</span><small class="hint">${C.servicos.filter(v => v.tipo_codigo === t.codigo).length} serviços</small></button>`).join('')}</div></section>
    </div></div>
  </div>`;
}

/* Formulário genérico em janela */
function formModal({ titulo, texto = '', campos, ok = 'Salvar' }) {
  return new Promise(res => {
    const m = document.createElement('div'); m.className = 'modal';
    const campo = c => c.type === 'select'
      ? `<label class="f"><span>${esc(c.label)}</span><select class="in" name="${c.name}">${c.options.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(c.value ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`
      : `<label class="f"><span>${esc(c.label)}</span><input class="in" name="${c.name}" ${c.required ? 'required' : ''} ${c.type === 'number' ? 'type="number" min="1" step="1"' : ''} value="${esc(c.value ?? '')}"></label>`;
    m.innerHTML = `<form class="box stackf"><h3>${esc(titulo)}</h3>${texto ? `<p style="margin:0">${esc(texto)}</p>` : ''}${campos.map(campo).join('')}
      <div class="row"><button type="button" class="btn" data-x>Cancelar</button><button class="btn pri">${esc(ok)}</button></div></form>`;
    document.getElementById('modal-root').appendChild(m);
    const f = m.querySelector('form'); (f.querySelector('input,select')).focus();
    const fim = v => { m.remove(); res(v); };
    m.querySelector('[data-x]').onclick = () => fim(null);
    m.addEventListener('keydown', e => { if (e.key === 'Escape') fim(null); });
    f.onsubmit = e => { e.preventDefault(); const d = Object.fromEntries(new FormData(f).entries()); Object.keys(d).forEach(k => d[k] = d[k].trim()); fim(d); };
  });
}
async function acaoCatalogo(a, el) {
  const C = S.cat, id = el.dataset.id != null ? Number(el.dataset.id) : null;
  const unids = (C.unidades || []).map(u => [u, u]);
  const tiposOpt = C.tipos.filter(t => t.ativo).map(t => [t.codigo, tipoTxt(t.codigo)]);
  const salvar = async (tabela, dados, chave) => { try { await api.salvarCatalogo(tabela, dados, chave); S.cat = await api.catalogo(); toast('Catálogo atualizado', 'ok'); render(); } catch (e) { toast(e.message, 'err'); } };
  if (a === 'cat-sec') { S.catSec = id; render(); return; }
  if (a === 'cat-tog') { return salvar(el.dataset.t, { ativo: el.dataset.on !== '1' }, id); }
  if (a === 'cat-nova-sec' || a === 'cat-edit-sec') {
    const x = a === 'cat-edit-sec' ? C.secoes.find(z => z.id === id) : {};
    const d = await formModal({ titulo: x.id ? 'Editar seção' : 'Nova seção', campos: [{ name: 'nome', label: 'Nome', value: x.nome, required: true }, { name: 'descricao', label: 'Descrição (opcional)', value: x.descricao }] });
    if (!d) return;
    const dados = { nome: d.nome, descricao: d.descricao || null };
    if (!x.id) { dados.codigo = Math.max(0, ...C.secoes.map(z => z.codigo)) + 1; dados.ordem = dados.codigo; }
    await salvar('secoes', dados, x.id); if (!x.id) { const n = S.cat.secoes.find(z => z.nome === d.nome); if (n) { S.catSec = n.id; render(); } }
    return;
  }
  if (a === 'cat-nova-sub' || a === 'cat-edit-sub') {
    const x = a === 'cat-edit-sub' ? C.subsecoes.find(z => z.id === id) : { secao_id: id, unidade: 'un' };
    const d = await formModal({ titulo: x.id ? 'Editar subseção' : 'Nova subseção', campos: [{ name: 'nome', label: 'Nome do elemento', value: x.nome, required: true }, { name: 'unidade', label: 'Unidade de medição', type: 'select', options: unids, value: x.unidade }] });
    if (!d) return;
    return salvar('subsecoes', x.id ? { nome: d.nome, unidade: d.unidade } : { secao_id: x.secao_id, nome: d.nome, unidade: d.unidade, ordem: C.subsecoes.filter(z => z.secao_id === x.secao_id).length + 1 }, x.id);
  }
  if (a === 'cat-novo-sv' || a === 'cat-edit-sv') {
    const x = a === 'cat-edit-sv' ? C.servicos.find(z => z.id === id) : { subsecao_id: id, ativo: true };
    const sub = C.subsecoes.find(z => z.id === x.subsecao_id);
    const campos = [{ name: 'nome', label: 'Serviço', value: x.nome, required: true }, { name: 'tipo_codigo', label: 'Tipo padronizado', type: 'select', options: tiposOpt, value: x.tipo_codigo ?? 2 }];
    if (x.id) campos.push({ name: 'ativo', label: 'Situação', type: 'select', options: [['1', 'Ativo'], ['0', 'Inativo']], value: x.ativo ? '1' : '0' });
    const d = await formModal({ titulo: x.id ? 'Editar serviço' : 'Novo serviço', texto: sub ? `Elemento: ${sub.nome}` : '', campos });
    if (!d) return;
    const dados = { nome: d.nome, tipo_codigo: Number(d.tipo_codigo) };
    if (x.id) dados.ativo = d.ativo === '1'; else { dados.subsecao_id = x.subsecao_id; dados.ordem = C.servicos.filter(z => z.subsecao_id === x.subsecao_id).length + 1; }
    return salvar('subsecao_servicos', dados, x.id);
  }
  if (a === 'cat-nova-rod') {
    const d = await formModal({ titulo: 'Nova rodovia', campos: [{ name: 'nome', label: 'Rodovia (ex.: BR-365/MG)', required: true }] });
    if (d) return salvar('rodovias', { nome: d.nome.toUpperCase(), ordem: C.rodovias.length + 1 });
    return;
  }
  if (a === 'cat-novo-tipo' || a === 'cat-edit-tipo') {
    const x = a === 'cat-edit-tipo' ? C.tipos.find(t => t.codigo === id) : { codigo: Math.max(0, ...C.tipos.map(t => t.codigo)) + 1, ativo: true };
    const campos = [{ name: 'nome', label: 'Nome do tipo', value: x.nome, required: true }];
    if (!x.nome) campos.unshift({ name: 'codigo', label: 'Código', type: 'number', value: x.codigo, required: true });
    else campos.push({ name: 'ativo', label: 'Situação', type: 'select', options: [['1', 'Ativo'], ['0', 'Inativo']], value: x.ativo ? '1' : '0' });
    const d = await formModal({ titulo: x.nome ? `Tipo ${String(x.codigo).padStart(2, '0')}` : 'Novo tipo padronizado', campos });
    if (!d) return;
    return x.nome ? salvar('tipos_servico', { nome: d.nome, ativo: d.ativo === '1' }, x.codigo) : salvar('tipos_servico', { codigo: Number(d.codigo), nome: d.nome });
  }
}

function vUsuarios() {
  const l = S.perfis.slice().sort((a, b) => (b.ativo - a.ativo) || a.perfil.localeCompare(b.perfil) || a.nome.localeCompare(b.nome));
  const ops = l.filter(fazCampo).length;
  return `<div class="head"><div><h1>Usuários</h1><p>${l.filter(p => p.ativo).length} ativos, ${ops} com acesso de campo.${l.some(p => !p.ativo) ? ' Quem criou conta sozinho aparece como inativo até você liberar.' : ''}</p></div>
    <div class="actions"><button class="btn pri" data-act="novo-user">${ic('plus')}Novo usuário</button></div></div>
  <div class="tablewrap"><table class="stack"><thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Acessos</th><th>Equipe</th><th>Situação</th><th></th></tr></thead><tbody>
  ${l.map(p => `<tr><td><b>${esc(p.nome)}</b></td><td>${esc(p.usuario)}</td><td>${esc(PERFIS[p.perfil] || p.perfil)}</td><td><div class="chips">${p.perfil === 'admin' ? '<span class="chip on">Todos</span>' : ACESSOS.filter(a => (p.acessos || []).includes(a[0])).map(a => `<span class="chip on">${a[1]}</span>`).join('') || '<span class="hint">Nenhum</span>'}</div></td><td>${esc(p.equipe || '')}</td><td>${p.ativo ? '<span class="st concluido">Ativo</span>' : '<span class="st cancelado">Inativo</span>'}</td>
    <td class="n"><button class="btn sm" data-act="edit-user" data-id="${esc(p.id)}">Editar</button></td></tr>`).join('')}
  </tbody></table></div>`;
}

function vConfig() {
  const c = Object.assign({ supabaseUrl: '', supabaseKey: '' }, window.APP_CONFIG || {}, CFG_LOCAL || {});
  const txt = cfgTexto(c);
  return `<div class="head"><div><h1>Conexão com o servidor</h1><p>${DEMO ? 'O sistema está em modo demonstração: ainda não está ligado a um banco Supabase.' : 'Conectado ao Supabase.'}</p></div></div>
  <div class="cols"><section class="panel"><h2>Dados do Supabase</h2><form class="pad stackf" id="fcfg">
    <label class="f"><span>Project URL</span><input class="in" name="supabaseUrl" value="${esc(c.supabaseUrl)}" placeholder="https://xxxxx.supabase.co"></label>
    <label class="f"><span>Chave pública (anon / publishable)</span><input class="in" name="supabaseKey" value="${esc(c.supabaseKey)}" placeholder="eyJ... ou sb_publishable_..."></label>
    <div class="grid2"><label class="f"><span>Nome do sistema</span><input class="in" name="nomeSistema" value="${esc(CFG.nomeSistema)}"></label>
    <label class="f"><span>Subtítulo</span><input class="in" name="subtitulo" value="${esc(CFG.subtitulo)}"></label></div>
    <label class="f"><span>Limite de espaço do plano (GB)</span><input class="in" name="limiteGB" type="number" min="1" step="1" value="${esc(CFG.limiteGB)}"><span class="hint">1 no plano grátis, 100 no Pro.</span></label>
    <div class="actions"><button class="btn" type="button" data-act="testar">Testar conexão</button><button class="btn" type="button" data-act="usar-aqui">Usar neste aparelho</button><button class="btn pri" type="button" data-act="gerar-cfg">${ic('dl')}Baixar config.js</button></div>
    <p class="hint" style="margin:0">Para valer em todos os celulares, suba o config.js no GitHub junto com o app (veja o tutorial). “Usar neste aparelho” serve para testar antes.</p>
  </form></section>
  <section class="panel"><h2>Conteúdo do config.js <button class="btn sm" data-act="copiar-cfg">Copiar</button></h2><div class="pad"><pre class="cfg" id="cfgtxt">${esc(txt)}</pre></div></section></div>`;
}
function cfgTexto(c) {
  return `window.APP_CONFIG = ${JSON.stringify({ supabaseUrl: c.supabaseUrl || '', supabaseKey: c.supabaseKey || '', nomeSistema: c.nomeSistema || CFG.nomeSistema, subtitulo: c.subtitulo || CFG.subtitulo, limiteGB: Number(c.limiteGB || CFG.limiteGB) }, null, 2)};\n`;
}

/* ---------- Drawer de evento / formulários ---------- */
function abrirDrawerDOM() {
  let d = document.getElementById('drawer');
  if (!d) { const v = document.createElement('div'); v.className = 'veil'; v.dataset.act = 'fechar'; v.id = 'veil'; const dr = document.createElement('aside'); dr.className = 'drawer'; dr.id = 'drawer'; dr.setAttribute('role', 'dialog'); document.body.append(v, dr); d = dr; }
  const D = S.drawer;
  d.innerHTML = D.tipo === 'evento' ? dEvento(D) : D.tipo === 'form' ? dForm(D) : dUser(D);
  hidratar(d);
}
function fecharDrawer() { S.drawer = null; document.getElementById('drawer')?.remove(); document.getElementById('veil')?.remove(); }
async function abrirEvento(id) {
  S.drawer = { tipo: 'evento', id, hist: null }; abrirDrawerDOM(); S.menu = false;
  try { const h = await api.historico(id); if (S.drawer && S.drawer.id === id) { S.drawer.hist = h; abrirDrawerDOM(); } } catch (e) { toast(e.message, 'err'); }
}
function galeria(fs, vazio) {
  if (!fs.length) return `<p class="hint">${vazio}</p>`;
  return `<div class="gal">${fs.map(f => { const k = chaveFoto(f); return `<figure class="foto" style="margin:0">${f.arquivada_em ? `<div class="empty" style="aspect-ratio:4/3;display:grid;place-items:center;padding:8px">Arquivada em ${fDia(f.arquivada_em.slice(0, 10))}</div>` : `<button data-act="zoom" data-k="${k}" aria-label="Ampliar foto"><img alt="" data-foto="${k}" loading="lazy"></button>`}
    <figcaption class="cap">${f.etapa ? `<b>${f.etapa === 'antes' ? 'Antes' : 'Depois'}</b> · ` : ''}${fDH(f.tirada_em)}${f.lat != null ? `<br><a href="${mapa(f.lat, f.lon)}" target="_blank" rel="noopener">${gpsTxt(f.lat, f.lon)}</a>${f.precisao ? ` ±${Math.round(f.precisao)} m` : ''}` : f.tipo === 'execucao' ? '<br>sem GPS' : ''}</figcaption></figure>`; }).join('')}</div>`;
}
function dEvento(D) {
  const e = S.eventos.find(x => x.id === D.id); if (!e) return `<div class="dhead"><h2>Evento não encontrado</h2><button class="btn ghost" data-act="fechar">${ic('x')}</button></div>`;
  const fr = (e.fotos || []).filter(f => f.tipo === 'referencia'), fe = (e.fotos || []).filter(f => f.tipo === 'execucao');
  const info = [['Seção', e.secao], ['Subseção', e.subsecao], ['Serviço', e.servico], ['Tipo padronizado', tipoTxt(e.tipo_codigo)], ['Sentido', e.lado], ['Quantidade programada', fQtd(e.quantidade, e.unidade)], ['Quantidade executada', fQtd(e.qtd_executada, e.unidade)], ['Criticidade', CRITICIDADES[e.criticidade]], ['Operador', nome(e.operador_id) || (e.equipe ? 'Equipe ' + e.equipe + ' (qualquer um)' : '—')], ['Equipe', e.equipe || '—'], ['Prazo', fDia(e.prazo) + (atrasado(e) ? ' (vencido)' : '')], ['Programado por', nome(e.criado_por)], ['Programado em', fDHc(e.criado_em)]];
  const acoes = [];
  if (tem('validar') && e.status === 'executado') acoes.push(`<button class="btn warn" data-act="devolver" data-id="${e.id}">Devolver ao campo</button>`, `<button class="btn pri" data-act="validar" data-id="${e.id}">${ic('check')}Validar e concluir</button>`);
  if (tem('programacao_editar') && ['programado', 'recebido', 'devolvido'].includes(e.status)) acoes.unshift(`<button class="btn" data-act="editar" data-id="${e.id}">Editar</button>`);
  if (tem('programacao_editar') && e.status === 'programado') acoes.unshift(`<button class="btn ghost" data-act="excluir" data-id="${e.id}">Excluir</button>`);
  else if (tem('programacao_editar') && !['concluido', 'cancelado'].includes(e.status)) acoes.unshift(`<button class="btn ghost" data-act="cancelar" data-id="${e.id}">Cancelar evento</button>`);
  return `<div class="dhead"><h2>${codigoEv(e.id)}</h2>${pill(e.status)}<button class="btn ghost" data-act="fechar" aria-label="Fechar">${ic('x')}</button></div>
  <div class="dbody">
    <div class="sec" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">${placa(e, true)}<div><div style="font-size:22px;font-weight:800">${esc(titulo(e))}</div><div class="hint" style="font-size:15px">${esc(e.secao)}${e.lado ? ' · ' + esc(e.lado) : ''}</div></div></div>
    ${e.status === 'devolvido' ? `<div class="sec alert dev"><b>Devolvido ao campo ${fDH(e.devolvido_em)}</b>${esc(e.motivo_devolucao)}</div>` : ''}
    ${e.status === 'cancelado' ? `<div class="sec alert dev"><b>Cancelado ${fDH(e.cancelado_em)}</b>${esc(e.motivo_cancelamento || '')}</div>` : ''}
    <div class="sec"><dl class="info" style="margin:0">${info.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v || '—')}</dd></div>`).join('')}</dl></div>
    ${e.descricao ? `<div class="sec"><h3>O que fazer</h3><div class="desc">${esc(e.descricao)}</div></div>` : ''}
    <div class="sec"><h3>Fotos da programação <span class="hint">${fr.length}</span></h3>${galeria(fr, 'Sem fotos de referência.')}</div>
    ${['executado', 'concluido', 'devolvido'].includes(e.status) || fe.length ? `<div class="sec"><h3>Execução em campo <span class="hint">${fe.length} foto${fe.length === 1 ? '' : 's'}</span></h3>
      ${e.executado_em ? `<p style="margin:0 0 10px">${esc(nome(e.executado_por))}, ${fDHc(e.executado_em)}${e.exec_lat != null ? ` · <a href="${mapa(e.exec_lat, e.exec_lon)}" target="_blank" rel="noopener">ver no mapa</a>` : ''}</p>` : ''}
      ${e.obs_execucao ? `<div class="desc" style="margin-bottom:10px">${esc(e.obs_execucao)}</div>` : ''}${galeria(fe, 'Sem fotos.')}</div>` : ''}
    <div class="sec"><h3>Histórico</h3>${D.hist ? `<ol class="tl">${D.hist.map(h => `<li class="${esc(h.status_para || '')}"><b>${esc(h.acao)}</b><small>${fDHc(h.em)} · ${esc(nome(h.usuario_id) || '—')}</small>${h.comentario ? `<q>${esc(h.comentario)}</q>` : ''}</li>`).join('')}</ol>` : '<p class="hint">Carregando…</p>'}</div>
  </div>${acoes.length ? `<div class="dfoot">${acoes.join('')}</div>` : ''}`;
}

function dForm(D) {
  const e = D.id ? S.eventos.find(x => x.id === D.id) : {};
  const v = (k, def = '') => esc(D.dados?.[k] ?? e[k] ?? def);
  const ops = S.perfis.filter(fazCampo);
  const equipes = [...new Set(S.perfis.map(p => p.equipe).filter(Boolean))].sort();
  const opt = (arr, cur) => arr.map(([k, t]) => `<option value="${esc(k)}" ${String(cur) === String(k) ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const atuais = D.id ? (e.fotos || []).filter(f => f.tipo === 'referencia') : [];
  const C = S.cat, ativo = (x, cur) => x.ativo || String(x.id) === String(cur);
  const secId = v('secao_id'), subId = v('subsecao_id'), svId = v('servico_id');
  const secs = C.secoes.filter(x => ativo(x, secId));
  const subs = secId ? C.subsecoes.filter(x => String(x.secao_id) === String(secId) && ativo(x, subId)) : [];
  const svs = subId ? C.servicos.filter(x => String(x.subsecao_id) === String(subId) && ativo(x, svId)) : [];
  const svSel = C.servicos.find(x => String(x.id) === String(svId));
  const rods = rodovias(); if (e.rodovia && !rods.includes(e.rodovia)) rods.push(e.rodovia);
  const unids = [...new Set([...(C.unidades || []), v('unidade')].filter(Boolean))];
  return `<div class="dhead"><h2>${D.id ? 'Editar ' + codigoEv(D.id) : 'Nova programação'}</h2><button class="btn ghost" data-act="fechar" aria-label="Fechar">${ic('x')}</button></div>
  <form class="dbody stackf" id="fev">
    <div class="cascata">
      <label class="f"><span>Seção</span><select class="in" name="secao_id" id="fsec" required><option value="">Escolha a seção</option>${opt(secs.map(x => [x.id, `${x.codigo}. ${x.nome}`]), secId)}</select></label>
      <label class="f"><span>Subseção / elemento</span><select class="in" name="subsecao_id" id="fsub" required ${secId ? '' : 'disabled'}><option value="">${secId ? 'Escolha o elemento' : 'Escolha a seção primeiro'}</option>${opt(subs.map(x => [x.id, x.nome]), subId)}</select></label>
      <label class="f"><span>Serviço</span><select class="in" name="servico_id" id="fsv" required ${subId ? '' : 'disabled'}><option value="">${subId ? 'Escolha o serviço' : 'Escolha o elemento primeiro'}</option>${opt(svs.map(x => [x.id, x.nome]), svId)}</select>
        <span class="hint">${svSel ? 'Tipo padronizado: ' + esc(tipoTxt(svSel.tipo_codigo)) : '&nbsp;'}</span></label>
    </div>
    <div class="grid3"><label class="f"><span>Rodovia</span><select class="in" name="rodovia" required>${opt(rods.map(r => [r, r]), v('rodovia', rods[0]))}</select></label>
      <label class="f"><span>km inicial</span><input class="in" name="km_ini" inputmode="decimal" required value="${v('km_ini')}" placeholder="845,2"></label>
      <label class="f"><span>km final <span class="hint">(opcional)</span></span><input class="in" name="km_fim" inputmode="decimal" value="${v('km_fim')}"></label></div>
    <div class="grid4"><label class="f"><span>Sentido</span><select class="in" name="lado" required><option value="">Escolha</option>${opt([...LADOS, ...(v('lado') && !LADOS.includes(D.dados?.lado ?? e.lado) ? [D.dados?.lado ?? e.lado] : [])].map(x => [x, x]), v('lado'))}</select></label>
      <label class="f"><span>Quantidade</span><input class="in" name="quantidade" inputmode="decimal" value="${esc(D.dados ? (D.dados.quantidade || '') : (e.quantidade != null ? String(e.quantidade).replace('.', ',') : ''))}" placeholder="1.000"></label>
      <label class="f"><span>Unidade</span><select class="in" name="unidade">${opt(unids.map(x => [x, x]), v('unidade', 'un'))}</select></label>
      <label class="f"><span>Criticidade</span><select class="in" name="criticidade">${opt(Object.entries(CRITICIDADES), v('criticidade', 'media'))}</select></label></div>
    <div class="grid2"><label class="f"><span>Operador responsável</span><select class="in" name="operador_id"><option value="">Qualquer um da equipe</option>${opt(ops.map(p => [p.id, p.nome + (p.equipe ? ' (' + p.equipe + ')' : '')]), v('operador_id'))}</select></label>
      <label class="f"><span>Equipe</span><select class="in" name="equipe"><option value="">—</option>${opt(equipes.map(x => [x, x]), v('equipe'))}</select><span class="hint">Sem operador escolhido, o primeiro da equipe que abrir assume.</span></label></div>
    <label class="f"><span>Prazo</span><input class="in" type="date" name="prazo" value="${v('prazo', diasISO(3))}"></label>
    <label class="f"><span>O que fazer</span><textarea class="in" name="descricao" rows="4" placeholder="Descreva o serviço, o ponto de referência e o que o operador precisa mostrar nas fotos.">${v('descricao')}</textarea></label>
    <div class="f"><span style="font-weight:600">Fotos de referência</span>
      ${atuais.length ? `<div class="prev">${atuais.map(f => `<div><img alt="" data-foto="${chaveFoto(f)}"><button type="button" data-act="del-foto" data-id="${f.id}" aria-label="Remover foto">×</button></div>`).join('')}</div>` : ''}
      <label class="upl" style="position:relative">${ic('cam')}<br>Adicionar fotos (pode escolher várias)<input type="file" accept="image/*" multiple id="fref"></label>
      <div class="prev" id="prevref">${(D.novas || []).map((f, i) => `<div><img alt="" src="${f.url}"><button type="button" data-act="rm-nova" data-i="${i}" aria-label="Remover">×</button></div>`).join('')}</div></div>
  </form>
  <div class="dfoot"><button class="btn" data-act="fechar">Cancelar</button><button class="btn pri" data-act="salvar-ev" id="bsalvar">${D.id ? 'Salvar alterações' : 'Enviar para o campo'}</button></div>`;
}

function dUser(D) {
  const p = D.id ? S.perfis.find(x => x.id === D.id) : { perfil: 'operador', ativo: true };
  const opt = (arr, cur) => arr.map(([k, t]) => `<option value="${esc(k)}" ${cur === k ? 'selected' : ''}>${esc(t)}</option>`).join('');
  return `<div class="dhead"><h2>${D.id ? 'Editar usuário' : 'Novo usuário'}</h2><button class="btn ghost" data-act="fechar" aria-label="Fechar">${ic('x')}</button></div>
  <form class="dbody stackf" id="fuser">
    <label class="f"><span>Nome completo</span><input class="in" name="nome" required value="${esc(p.nome || '')}"></label>
    ${D.id ? `<div class="kv"><span>Usuário de acesso</span><b>${esc(p.usuario)}</b></div>` : `<div class="grid2"><label class="f"><span>Usuário de acesso</span><input class="in" name="usuario" required autocapitalize="none" pattern="[a-z0-9._\\-]+" placeholder="joao.batista"><span class="hint">Só letras minúsculas, números, ponto ou traço.</span></label>
      <label class="f"><span>Senha inicial</span><input class="in" name="senha" required minlength="6" value=""><span class="hint">Mínimo 6 caracteres. Passe para a pessoa.</span></label></div>`}
    <div class="grid2"><label class="f"><span>Perfil (modelo)</span><select class="in" name="perfil" id="uperfil">${opt(Object.entries(PERFIS), p.perfil)}</select><span class="hint">Escolher um modelo marca os acessos abaixo. Pode ajustar um por um.</span></label>
      <label class="f"><span>Equipe <span class="hint">(quem vai a campo)</span></span><input class="in" name="equipe" value="${esc(p.equipe || '')}" placeholder="RM 01"></label></div>
    <fieldset class="acessos" id="uacessos"><legend>Acessos</legend>
      ${ACESSOS.map(([k, t, d]) => `<label class="ac"><input type="checkbox" name="ac_${k}" value="${k}" ${p.perfil === 'admin' || (p.acessos || []).includes(k) ? 'checked' : ''} ${p.perfil === 'admin' ? 'disabled' : ''}><span><b>${t}</b><small>${d}</small></span></label>`).join('')}
      <p class="hint" style="margin:4px 0 0">${p.perfil === 'admin' ? 'O administrador tem todos os acessos, inclusive usuários e conexão.' : 'Quem tem Campo e mais algum acesso alterna entre o modo campo e o sistema pelo botão no topo.'}</p>
    </fieldset>
    ${D.id ? `<label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" name="ativo" ${p.ativo ? 'checked' : ''} style="width:20px;height:20px"> Usuário ativo (pode entrar no sistema)</label>` : ''}
  </form>
  <div class="dfoot"><button class="btn" data-act="fechar">Cancelar</button><button class="btn pri" data-act="salvar-user">${D.id ? 'Salvar' : 'Criar usuário'}</button></div>`;
}

/* ---------- Operador (celular) ---------- */
function opListas() {
  const fazer = S.eventos.filter(e => meu(e) && ['programado', 'recebido', 'devolvido'].includes(e.status))
    .sort((a, b) => (b.status === 'devolvido') - (a.status === 'devolvido') || (ORDEM_CRIT[a.criticidade] - ORDEM_CRIT[b.criticidade]) || (a.prazo || '9').localeCompare(b.prazo || '9'));
  const enviados = S.eventos.filter(e => meu(e) && e.status === 'executado');
  const feitos = S.eventos.filter(e => meu(e) && e.status === 'concluido').slice(0, 40);
  return { fazer, enviados, feitos };
}
function vOperador() {
  if (S.opEvento) return vOpEvento();
  const L = opListas(), tab = S.opTab, lista = tab === 'fazer' ? L.fazer : tab === 'enviados' ? L.enviados : L.feitos;
  const sync = DEMO ? 'Demonstração local' : S.online ? (S.fila ? `${S.fila} envio${S.fila > 1 ? 's' : ''} na fila, enviando…` : 'Online, tudo enviado') : (S.fila ? `Sem sinal: ${S.fila} envio${S.fila > 1 ? 's' : ''} guardado${S.fila > 1 ? 's' : ''} no celular` : 'Sem sinal: trabalhando com o que já baixou');
  return `<div class="op"><header class="optop"><div class="r1"><b>${esc(S.user.nome.split(' ')[0])}${S.user.equipe ? ` · ${esc(S.user.equipe)}` : ''}</b>${temSistema() ? `<button data-act="modo" data-m="sistema">${ic('painel')} Sistema</button>` : ''}<button data-act="sair">Sair</button></div>
    <div class="sync"><span class="dot ${S.online ? '' : 'off'}"></span>${sync}<button data-act="atualizar">${ic('sync')} Atualizar</button></div>
    <div class="tabs" role="tablist">${[['fazer', 'A fazer', L.fazer.length], ['enviados', 'Enviados', L.enviados.length], ['feitos', 'Concluídos', L.feitos.length]].map(([k, l, n]) => `<button role="tab" aria-selected="${tab === k}" data-act="optab" data-t="${k}">${l}<span>${n}</span></button>`).join('')}</div></header>
  <div class="oplist">${S.carregando ? '<div class="empty">Carregando…</div>' : lista.length ? lista.map(opCard).join('') : `<div class="empty">${tab === 'fazer' ? 'Nenhum serviço para fazer agora. Toque em Atualizar para buscar novos.' : tab === 'enviados' ? 'Nada aguardando a sala técnica.' : 'Nenhum concluído ainda.'}</div>`}</div></div>`;
}
function opCard(e) {
  const nf = (e.fotos || []).filter(f => f.tipo === 'referencia').length;
  return `<button class="ocard ${e.status === 'devolvido' ? 'dev' : ''}" data-act="opabrir" data-id="${e.id}">${placa(e)}
    <div><h3>${esc(titulo(e))}</h3><p>${esc(e.lado || '')}${e.quantidade != null ? ' · ' + esc(fQtd(e.quantidade, e.unidade)) : ''} · ${codigoEv(e.id)}</p>
    <div class="meta">${e.status === 'devolvido' ? pill('devolvido') : e.status === 'programado' ? '<span class="st programado">Novo</span>' : pill(e.status)}${e.prazo ? `<span class="${atrasado(e) ? 'late' : ''}">Prazo ${fDia(e.prazo)}</span>` : ''}${e.criticidade !== 'media' ? priTxt(e.criticidade) : ''}${nf ? `<span>${nf} foto${nf > 1 ? 's' : ''} ref.</span>` : ''}</div></div>
    ${e.status === 'devolvido' && e.motivo_devolucao ? `<div class="motivo"><b>Refazer:</b> ${esc(e.motivo_devolucao)}</div>` : ''}</button>`;
}
function vOpEvento() {
  const e = S.opEvento, fr = (e.fotos || []).filter(f => f.tipo === 'referencia'), fe = (e.fotos || []).filter(f => f.tipo === 'execucao');
  const aberto = ['programado', 'recebido', 'devolvido'].includes(e.status);
  const g = window.__ultimoGPS;
  const naFila = S.filaIds && S.filaIds.has(e.id);
  return `<div class="op opdet"><div class="top"><div class="r1"><button data-act="opvoltar">${ic('back')}Voltar</button><span style="flex:1"></span>${pill(naFila ? 'executado' : e.status)}</div>
    <div class="r2">${placa(e, true)}<div><h2>${esc(titulo(e))}</h2><p>${esc(e.secao)}${e.lado ? ' · ' + esc(e.lado) : ''} · ${codigoEv(e.id)}</p></div></div></div>
  <div class="body">
    ${e.status === 'devolvido' ? `<div class="sec alert dev"><b>A sala técnica devolveu este serviço</b>${esc(e.motivo_devolucao || '')}</div>` : ''}
    ${naFila ? `<div class="sec alert exe"><b>Concluído e guardado no celular</b>Será enviado sozinho quando tiver sinal.</div>` : ''}
    <div class="sec"><dl class="info info2" style="margin:0"><div><dt>Prazo</dt><dd class="${atrasado(e) ? 'late' : ''}">${fDia(e.prazo) || '—'}</dd></div><div><dt>Criticidade</dt><dd>${priTxt(e.criticidade)}</dd></div><div><dt>Quantidade programada</dt><dd>${esc(fQtd(e.quantidade, e.unidade)) || '—'}</dd></div><div><dt>Sentido</dt><dd>${esc(e.lado || '—')}</dd></div></dl></div>
    ${e.descricao ? `<div class="sec"><h3>O que fazer</h3><div class="desc">${esc(e.descricao)}</div></div>` : ''}
    ${fr.length ? `<div class="sec"><h3>Fotos do escritório</h3>${galeria(fr, '')}</div>` : ''}
    ${aberto && !naFila ? `<div class="sec"><h3>Fotos da execução <span class="hint">${S.cap.length} tirada${S.cap.length === 1 ? '' : 's'}</span></h3>
      <div class="capbtns"><label class="capbtn">${ic('cam')}Foto antes<input type="file" accept="image/*" capture="environment" data-etapa="antes" id="cap-antes"></label>
      <label class="capbtn">${ic('cam')}Foto depois<input type="file" accept="image/*" capture="environment" data-etapa="depois" id="cap-depois"></label></div>
      <p class="gps" id="gpsinfo">${ic('pin')}${g ? `GPS pronto, precisão de ${g.acc} m` : 'Buscando GPS… fique a céu aberto'}</p>
      ${S.cap.length ? `<div class="gal" style="margin-top:12px">${S.cap.map((c, i) => `<figure class="foto" style="margin:0"><button data-act="zoomcap" data-i="${i}" aria-label="Ampliar"><img alt="" src="${c.url}"></button>
        <figcaption class="cap"><b>${c.etapa === 'antes' ? 'Antes' : 'Depois'}</b> · ${fDH(c.tirada_em)}<br>${c.lat != null ? `${gpsTxt(c.lat, c.lon)} ±${c.acc} m` : '<span class="late">sem GPS</span>'}<br><button class="linkbtn" data-act="rmcap" data-i="${i}" style="padding:2px 0">Apagar</button></figcaption></figure>`).join('')}</div>` : ''}
    </div>
    <div class="sec"><label class="f"><span>Quantidade executada${e.unidade ? ` (${esc(e.unidade)})` : ''}</span><input class="in" id="opqtd" inputmode="decimal" value="${esc(S.qtd)}" placeholder="${e.quantidade != null ? esc(String(e.quantidade).replace('.', ',')) : ''}"><span class="hint">Deixe em branco se foi exatamente o programado.</span></label></div>
    <div class="sec"><label class="f"><span>Observação <span class="hint">(opcional)</span></span><textarea class="in" id="opobs" rows="3" placeholder="Ex.: feito com roçadeira, 2 homens, material recolhido.">${esc(S.obs)}</textarea></label></div>` : ''}
    ${fe.length ? `<div class="sec"><h3>Fotos enviadas</h3>${galeria(fe, '')}</div>` : ''}
    ${e.qtd_executada != null && !aberto ? `<div class="sec"><h3>Quantidade executada</h3><div class="desc">${esc(fQtd(e.qtd_executada, e.unidade))}</div></div>` : ''}
    ${e.obs_execucao && !aberto ? `<div class="sec"><h3>Sua observação</h3><div class="desc">${esc(e.obs_execucao)}</div></div>` : ''}
  </div>
  ${aberto && !naFila ? `<div class="opfoot"><div class="in2"><button class="btn pri" data-act="concluir" ${S.cap.length ? '' : 'disabled'}>${ic('check')}${S.cap.length ? 'Concluir e enviar' : 'Tire ao menos 1 foto para concluir'}</button></div></div>` : ''}</div>`;
}

/* Capturas guardadas no aparelho até o envio (sobrevivem a fechar o app) */
async function carregarCapturas(id) {
  S.cap.forEach(c => URL.revokeObjectURL(c.url)); S.cap = []; S.obs = ''; S.qtd = '';
  try { const r = await idb.get('cache', 'cap:' + id); if (r) { S.cap = r.fotos.map(f => ({ ...f, url: URL.createObjectURL(f.blob) })); S.obs = r.obs || ''; S.qtd = r.qtd || ''; } } catch { }
}
async function salvarCapturas(id) {
  try { await idb.put('cache', { fotos: S.cap.map(({ url, ...f }) => f), obs: S.obs, qtd: S.qtd }, 'cap:' + id); } catch { }
}
async function limparCapturas(id) { try { await idb.del('cache', 'cap:' + id); } catch { } S.cap.forEach(c => URL.revokeObjectURL(c.url)); S.cap = []; S.obs = ''; S.qtd = ''; }

async function capturar(input) {
  const file = input.files && input.files[0]; if (!file) return;
  const e = S.opEvento, etapa = input.dataset.etapa;
  toast('Processando foto…');
  const [g] = await Promise.all([pegarGPS(8000)]);
  const quando = new Date();
  const linhas = [`${codigoEv(e.id)}  ${titulo(e)}  ${e.rodovia} km ${kmTxt(e)} ${e.lado || ''}  (${etapa === 'antes' ? 'ANTES' : 'DEPOIS'})`,
    `${quando.toLocaleString('pt-BR')}   ${g ? `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}  ±${g.acc} m` : 'GPS indisponível'}   ${S.user.nome}`];
  try {
    const blob = await processarFoto(file, linhas);
    S.cap.push({ id: Date.now(), blob, url: URL.createObjectURL(blob), etapa, lat: g ? g.lat : null, lon: g ? g.lon : null, acc: g ? g.acc : null, tirada_em: quando.toISOString() });
    await salvarCapturas(e.id); render();
    if (!g) toast('Foto salva sem GPS. Ative a localização para as próximas.', 'err');
  } catch (err) { toast('Não consegui ler a foto: ' + err.message, 'err'); }
  input.value = '';
}

/* ---------- ações ---------- */
async function acao(a, el, ev) {
  const id = el.dataset.id ? (isNaN(el.dataset.id) ? el.dataset.id : Number(el.dataset.id)) : null;
  switch (a) {
    case 'go': ev.preventDefault(); S.view = el.dataset.v; S.menu = false; try { history.replaceState(null, '', '#' + S.view); } catch { } if (S.view === 'arquivo') usoCache = null; render(); window.scrollTo(0, 0); break;
    case 'menu': S.menu = !S.menu; render(); break;
    case 'modo': S.modo = el.dataset.m; store.set('sigec_modo_' + S.user.id, S.modo); S.opEvento = null; S.menu = false; fecharDrawer(); render(); window.scrollTo(0, 0); break;
    case 'demo-as': { const u = await api.entrarComo(el.dataset.id); S.user = u; S.opEvento = null; S.view = 'painel'; fecharDrawer(); store.del('sigec_modo_' + u.id); await iniciarSessao(); break; }
    case 'demo-reset': if (await modal({ titulo: 'Restaurar os dados de exemplo?', texto: 'Tudo o que você criou nesta demonstração será apagado.', ok: 'Restaurar' })) { api.restaurar(); const u = S.user && await api.entrarComo(S.user.id); S.user = u; fecharDrawer(); S.opEvento = null; await carregar(); } break;
    case 'primeiro': return primeiroAcesso();
    case 'reset-cfg': if (await modal({ titulo: 'Desfazer a conexão deste aparelho?', texto: 'O app volta ao modo demonstração neste aparelho, para você corrigir a URL ou a chave em Conexão. Nada é apagado no servidor.', ok: 'Desfazer' })) { store.del('sigec_cfg'); location.reload(); } break;
    case 'sair': if (await modal({ titulo: 'Sair do sistema?', ok: 'Sair' })) { if (S.fila && !DEMO) { toast('Há envios na fila. Eles continuam guardados e saem quando você entrar de novo.'); } await api.sair(); S.user = null; S.eventos = []; S.opEvento = null; fecharDrawer(); if (DEMO) S.perfis = await api.perfis(); render(); } break;
    case 'senha': { const n = await modal({ titulo: 'Trocar minha senha', campo: 'Nova senha (mínimo 6 caracteres)', ok: 'Trocar', obrigatorio: true }); if (n && n !== true) { if (n.length < 6) return toast('A senha precisa ter pelo menos 6 caracteres', 'err'); try { await api.trocarSenha(n); toast('Senha trocada', 'ok'); } catch (e) { toast(e.message, 'err'); } } break; }
    case 'filtrar': S.f = { busca: '', status: el.dataset.status || '', rodovia: '', secao: '', tipo: el.dataset.tipo || '', operador: el.dataset.op || '' }; S.view = 'programacao'; render(); window.scrollTo(0, 0); break;
    case 'limpar': S.f = { busca: '', status: '', rodovia: '', secao: '', tipo: '', operador: '' }; render(); break;
    case 'abrir': abrirEvento(id); break;
    case 'fechar': fecharDrawer(); break;
    case 'novo': S.drawer = { tipo: 'form', id: null, novas: [] }; abrirDrawerDOM(); break;
    case 'editar': S.drawer = { tipo: 'form', id, novas: [] }; abrirDrawerDOM(); break;
    case 'rm-nova': guardarForm(); S.drawer.novas.splice(Number(el.dataset.i), 1); abrirDrawerDOM(); break;
    case 'del-foto': { const e = S.eventos.find(x => x.id === S.drawer.id); const f = (e.fotos || []).find(x => x.id === id); if (await modal({ titulo: 'Remover esta foto de referência?', ok: 'Remover', perigo: true })) { try { guardarForm(); await api.excluirFoto(f.id, f.path); e.fotos = e.fotos.filter(x => x.id !== f.id); abrirDrawerDOM(); } catch (er) { toast(er.message, 'err'); } } break; }
    case 'salvar-ev': return salvarEvento(el);
    case 'excluir': if (await modal({ titulo: `Excluir ${codigoEv(id)}?`, texto: 'O evento ainda não foi recebido pelo operador. Ele some da programação.', ok: 'Excluir', perigo: true })) { try { await api.excluirEvento(id); fecharDrawer(); toast('Evento excluído'); await carregar(true); } catch (e) { toast(e.message, 'err'); } } break;
    case 'cancelar': { const m = await modal({ titulo: `Cancelar ${codigoEv(id)}?`, texto: 'O evento sai do celular do operador e fica registrado como cancelado.', campo: 'Motivo', ok: 'Cancelar evento', cancelar: 'Voltar', perigo: true }); if (m) { try { await api.cancelar(id, m === true ? '' : m); toast('Evento cancelado'); await carregar(true); abrirEvento(id); } catch (e) { toast(e.message, 'err'); } } break; }
    case 'validar': { const c = await modal({ titulo: `Validar ${codigoEv(id)}?`, texto: 'O evento fica concluído.', campo: 'Comentário (opcional)', ok: 'Validar e concluir' }); if (c) { try { await api.validar(id, c === true ? '' : c); toast(`${codigoEv(id)} concluído`, 'ok'); await carregar(true); proximoValidar(id); } catch (e) { toast(e.message, 'err'); } } break; }
    case 'devolver': { const m = await modal({ titulo: `Devolver ${codigoEv(id)} ao campo?`, texto: 'O evento volta para o celular do operador com o motivo abaixo.', campo: 'O que precisa ser refeito', ok: 'Devolver', perigo: true, obrigatorio: true }); if (m && m !== true) { try { await api.devolver(id, m); toast(`${codigoEv(id)} devolvido ao operador`); await carregar(true); proximoValidar(id); } catch (e) { toast(e.message, 'err'); } } break; }
    case 'zoom': { const f = fotoPorChave(el.dataset.k); const s = api.fotoSrc(f); if (s) lightbox(s, `${f.etapa ? (f.etapa === 'antes' ? 'Antes' : 'Depois') + ' · ' : ''}${fDHc(f.tirada_em)}${f.lat != null ? ` · <a href="${mapa(f.lat, f.lon)}" target="_blank" rel="noopener" style="color:#F2B705">${gpsTxt(f.lat, f.lon)}</a>` : ''}`); break; }
    case 'csv': return exportarCSV();
    case 'arquivar': return arquivar();
    case 'novo-user': S.drawer = { tipo: 'user', id: null }; abrirDrawerDOM(); break;
    case 'edit-user': S.drawer = { tipo: 'user', id: el.dataset.id }; abrirDrawerDOM(); break;
    case 'salvar-user': return salvarUser(el);
    case 'testar': case 'usar-aqui': case 'gerar-cfg': case 'copiar-cfg': return acaoCfg(a);
    case 'cat-sec': case 'cat-tog': case 'cat-nova-sec': case 'cat-edit-sec': case 'cat-nova-sub': case 'cat-edit-sub': case 'cat-novo-sv': case 'cat-edit-sv': case 'cat-nova-rod': case 'cat-novo-tipo': case 'cat-edit-tipo': return acaoCatalogo(a, el);
    /* operador */
    case 'optab': S.opTab = el.dataset.t; render(); break;
    case 'atualizar': if (!DEMO) { await api.sincronizar(); } await carregar(); await atualizarFila(); toast(S.online || DEMO ? 'Atualizado' : 'Sem sinal: mostrando o que já estava no celular'); break;
    case 'opabrir': {
      const e = S.eventos.find(x => x.id === id); S.opEvento = e; await carregarCapturas(id); aquecerGPS(); render(); window.scrollTo(0, 0);
      if (e.status === 'programado') { try { await api.receber(id); await carregar(true); } catch { } }
      break;
    }
    case 'opvoltar': S.opEvento = null; S.cap.forEach(c => URL.revokeObjectURL(c.url)); S.cap = []; pararGPS(); render(); break;
    case 'rmcap': if (await modal({ titulo: 'Apagar esta foto?', ok: 'Apagar', perigo: true })) { const c = S.cap.splice(Number(el.dataset.i), 1)[0]; URL.revokeObjectURL(c.url); await salvarCapturas(S.opEvento.id); render(); } break;
    case 'zoomcap': { const c = S.cap[Number(el.dataset.i)]; lightbox(c.url, ''); break; }
    case 'concluir': return concluirOp(el);
  }
}
function proximoValidar(idAtual) {
  const prox = S.eventos.filter(e => e.status === 'executado' && e.id !== idAtual).sort((a, b) => (a.executado_em || '').localeCompare(b.executado_em || ''))[0];
  if (prox && S.view === 'validacao') abrirEvento(prox.id); else fecharDrawer();
  render();
}
async function concluirOp(btn) {
  const e = S.opEvento; if (!S.cap.length) return;
  const semGps = S.cap.filter(c => c.lat == null).length;
  if (!await modal({ titulo: 'Concluir e enviar para a sala técnica?', texto: `${S.cap.length} foto${S.cap.length > 1 ? 's' : ''}${semGps ? `, ${semGps} sem GPS` : ''}. Depois de enviado, só a sala técnica pode devolver.`, ok: 'Concluir e enviar' })) return;
  btn.disabled = true; btn.textContent = 'Enviando…';
  const g = window.__ultimoGPS || S.cap.find(c => c.lat != null);
  try {
    const q = String(S.qtd || '').trim(), qn = q ? Number(q.replace(/\./g, '').replace(',', '.')) : (e.quantidade ?? null);
    if (q && isNaN(qn)) { toast('Quantidade executada inválida', 'err'); btn.disabled = false; render(); return; }
    const r = await api.concluir(e.id, { obs: S.obs.trim(), lat: g ? g.lat : null, lon: g ? g.lon : null, qtd: qn, fotos: S.cap.map(({ url, id, ...f }) => f) });
    await limparCapturas(e.id); pararGPS();
    toast(r && r.enviado === false ? 'Guardado no celular. Envia sozinho quando tiver sinal.' : 'Enviado para a sala técnica', 'ok');
    S.opEvento = null; S.opTab = 'fazer'; await atualizarFila(); await carregar(true);
  } catch (err) { toast(err.message, 'err'); btn.disabled = false; render(); }
}
async function atualizarFila() {
  S.fila = await api.pendentes();
  if (!DEMO && api.itensFila) { const it = await api.itensFila(); S.filaIds = new Set(it.filter(i => i.tipo === 'concluir').map(i => i.eventoId)); }
  const er = store.get('sigec_erro_fila'); if (er) { store.del('sigec_erro_fila'); toast(`Não foi possível enviar ${codigoEv(er.evento)}: ${er.msg}`, 'err'); }
}

function guardarForm() {
  const f = document.getElementById('fev'); if (!f || !S.drawer) return;
  S.drawer.dados = Object.fromEntries(new FormData(f).entries());
}
async function salvarEvento(btn) {
  const f = document.getElementById('fev'); if (!f.reportValidity()) return;
  const d = Object.fromEntries(new FormData(f).entries());
  const num = v => { if (v == null || String(v).trim() === '') return null; const n = Number(String(v).replace(/\./g, '').replace(',', '.')); return isNaN(n) ? NaN : n; };
  const km_ini = num(d.km_ini), km_fim = num(d.km_fim);
  if (km_ini == null || isNaN(km_ini)) return toast('km inicial inválido', 'err');
  if (isNaN(km_fim)) return toast('km final inválido', 'err');
  if (!d.operador_id && !d.equipe) return toast('Escolha um operador ou uma equipe', 'err');
  const op = S.perfis.find(p => p.id === d.operador_id);
  const quantidade = num(d.quantidade); if (isNaN(quantidade)) return toast('Quantidade inválida', 'err');
  const sec = S.cat.secoes.find(x => String(x.id) === d.secao_id), sub = S.cat.subsecoes.find(x => String(x.id) === d.subsecao_id), sv = S.cat.servicos.find(x => String(x.id) === d.servico_id);
  if (!sec || !sub || !sv) return toast('Escolha seção, subseção e serviço', 'err');
  const dados = { rodovia: d.rodovia, km_ini, km_fim, lado: d.lado, secao_id: sec.id, subsecao_id: sub.id, servico_id: sv.id, tipo_codigo: sv.tipo_codigo, secao: sec.nome, subsecao: sub.nome, servico: sv.nome, quantidade, unidade: d.unidade || sub.unidade, criticidade: d.criticidade, prazo: d.prazo || null, descricao: d.descricao.trim() || null, operador_id: d.operador_id || null, equipe: d.equipe || (op && op.equipe) || null };
  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    const novas = (S.drawer.novas || []).map(n => ({ blob: n.blob }));
    if (S.drawer.id) { await api.editarEvento(S.drawer.id, dados, novas); toast(`${codigoEv(S.drawer.id)} atualizado`, 'ok'); }
    else { const e = await api.criarEvento(dados, novas); toast(`${codigoEv(e.id)} enviado para o campo`, 'ok'); }
    (S.drawer.novas || []).forEach(n => URL.revokeObjectURL(n.url));
    fecharDrawer(); await carregar(true);
  } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = 'Tentar de novo'; }
}
async function salvarUser(btn) {
  const f = document.getElementById('fuser'); if (!f.reportValidity()) return;
  const d = Object.fromEntries(new FormData(f).entries());
  btn.disabled = true;
  try {
    const acessos = d.perfil === 'admin' ? [] : ACESSOS.map(a => a[0]).filter(k => d['ac_' + k]);
    if (d.perfil !== 'admin' && !acessos.length) { btn.disabled = false; return toast('Marque pelo menos um acesso', 'err'); }
    let perfil = d.perfil; const mod = MODELOS[perfil];
    if (perfil !== 'admin' && perfil !== 'personalizado' && (!mod || mod.length !== acessos.length || mod.some(a => !acessos.includes(a)))) perfil = 'personalizado';
    if (S.drawer.id) await api.atualizarUsuario(S.drawer.id, { nome: d.nome.trim(), perfil, acessos, equipe: d.equipe.trim() || null, ativo: !!d.ativo });
    else await api.criarUsuario({ nome: d.nome.trim(), usuario: d.usuario.trim().toLowerCase(), senha: d.senha, perfil, acessos, equipe: d.equipe.trim() || null });
    toast(S.drawer.id ? 'Usuário atualizado' : `Usuário ${d.usuario} criado`, 'ok'); fecharDrawer(); await carregar(true);
  } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
}
async function primeiroAcesso() {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<form class="box stackf" id="fprim"><h3>Criar o administrador</h3><p style="margin:0">Use só na primeira vez. O primeiro usuário do sistema vira administrador. Os próximos você cria em Usuários.</p>
    <label class="f"><span>Seu nome</span><input class="in" name="nome" required></label><label class="f"><span>Usuário</span><input class="in" name="usuario" required autocapitalize="none" pattern="[a-z0-9._\\-]+"></label>
    <label class="f"><span>Senha</span><input class="in" name="senha" type="password" minlength="6" required></label>
    <div class="row"><button type="button" class="btn" data-x>Voltar</button><button class="btn pri">Criar e entrar</button></div></form>`;
  document.getElementById('modal-root').appendChild(m);
  m.querySelector('[data-x]').onclick = () => m.remove();
  m.querySelector('form').onsubmit = async ev => {
    ev.preventDefault(); const d = Object.fromEntries(new FormData(ev.target).entries());
    try { S.user = await api.primeiroAcesso(d.nome.trim(), d.usuario.trim().toLowerCase(), d.senha); m.remove(); await iniciarSessao(); toast('Bem-vindo! Agora crie os usuários da equipe.', 'ok'); }
    catch (e) { toast(e.message, 'err'); }
  };
}
async function acaoCfg(a) {
  const f = document.getElementById('fcfg'); const d = Object.fromEntries(new FormData(f).entries());
  d.supabaseUrl = urlSupabase(d.supabaseUrl); f.supabaseUrl.value = d.supabaseUrl; d.supabaseKey = d.supabaseKey.trim(); d.limiteGB = Number(d.limiteGB) || 1;
  if (a === 'copiar-cfg') { try { await navigator.clipboard.writeText(cfgTexto(d)); toast('Copiado', 'ok'); } catch { toast('Selecione o texto e copie manualmente', 'err'); } return; }
  if (a === 'gerar-cfg') { baixar(new Blob([cfgTexto(d)], { type: 'text/javascript' }), 'config.js'); document.getElementById('cfgtxt').textContent = cfgTexto(d); return; }
  if (!d.supabaseUrl || !d.supabaseKey) return toast('Preencha a URL e a chave', 'err');
  try { await testarConexao(d.supabaseUrl, d.supabaseKey); toast('Conexão funcionando', 'ok'); }
  catch (e) { return toast(e.message, 'err'); }
  if (a === 'usar-aqui') { store.set('sigec_cfg', d); toast('Salvo neste aparelho. Recarregando…', 'ok'); setTimeout(() => location.reload(), 900); }
}
function baixar(blob, nomeArq) {
  if (window.__SIGEC_ARTIFACT) { toast(`Na versão instalada, aqui o arquivo ${nomeArq} é baixado. Nesta demonstração online o download fica desligado.`); return; }
  const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = nomeArq; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}
function csvLinha(v) { return v.map(x => { const s = String(x ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(';'); }
function exportarCSV() {
  const l = filtrados();
  const cab = ['Evento', 'Status', 'Rodovia', 'km inicial', 'km final', 'Sentido', 'Seção', 'Subseção', 'Serviço', 'Código tipo', 'Tipo de serviço', 'Quantidade programada', 'Quantidade executada', 'Unidade', 'Criticidade', 'Prazo', 'Operador', 'Equipe', 'Descrição', 'Programado em', 'Executado em', 'Executado por', 'Observação execução', 'Latitude', 'Longitude', 'Validado em', 'Validado por', 'Motivo devolução', 'Fotos execução'];
  const nbr = v => v == null ? '' : String(v).replace('.', ',');
  const linhas = l.map(e => [codigoEv(e.id), STATUS[e.status], e.rodovia, fKm(e.km_ini), fKm(e.km_fim), e.lado, e.secao, e.subsecao, e.servico, e.tipo_codigo ? String(e.tipo_codigo).padStart(2, '0') : '', tipoNome(e.tipo_codigo), nbr(e.quantidade), nbr(e.qtd_executada), e.unidade, CRITICIDADES[e.criticidade], fDia(e.prazo), nome(e.operador_id), e.equipe, e.descricao, fDHc(e.criado_em), fDHc(e.executado_em), nome(e.executado_por), e.obs_execucao, e.exec_lat, e.exec_lon, fDHc(e.validado_em), nome(e.validado_por), e.motivo_devolucao, (e.fotos || []).filter(f => f.tipo === 'execucao').length]);
  const txt = '﻿' + [cab, ...linhas].map(csvLinha).join('\r\n');
  baixar(new Blob([txt], { type: 'text/csv;charset=utf-8' }), `eventos_${hojeISO()}.csv`);
  toast(`${l.length} eventos exportados`);
}
async function arquivar() {
  const st = document.getElementById('arqstatus'); const btn = document.querySelector('[data-act="arquivar"]');
  if (window.__SIGEC_ARTIFACT) {
    const lista = await api.fotosParaArquivar();
    if (await modal({ titulo: 'Simular o arquivamento?', texto: `Na versão instalada, aqui é baixado um .zip com ${lista.length} fotos e uma planilha. Nesta demonstração online o download fica desligado, então só simulamos a limpeza do servidor.`, ok: 'Simular' })) { await api.confirmarArquivo(lista); usoCache = null; toast(`${lista.length} fotos arquivadas (simulação)`, 'ok'); await carregar(true); }
    return;
  }
  if (!window.JSZip) return toast('Biblioteca de zip não carregou (vendor/jszip.min.js).', 'err');
  btn.disabled = true;
  try {
    const lista = await api.fotosParaArquivar();
    if (!lista.length) { toast('Nenhuma foto para arquivar'); btn.disabled = false; return; }
    const zip = new JSZip(); const ok = [];
    const rows = [['Arquivo', 'Evento', 'Rodovia', 'km', 'Seção', 'Subseção', 'Serviço', 'Tipo', 'Etapa', 'Tirada em', 'Latitude', 'Longitude', 'Precisão (m)']];
    for (let i = 0; i < lista.length; i++) {
      const f = lista[i], e = f.evento || {};
      st.textContent = `Baixando ${i + 1} de ${lista.length}…`;
      try {
        const b = await api.baixarFoto(f);
        const dia = (f.tirada_em || f.criado_em || '').slice(0, 10) || 'sem-data';
        const nomeF = `${dia}/${codigoEv(f.evento_id)}_${(e.rodovia || '').replace('/', '-')}_km${String(e.km_ini ?? '').replace('.', ',')}_${(e.subsecao + '-' + e.servico).replace(/[^\p{L}\p{N}]+/gu, '-')}/${f.tipo}${f.etapa ? '-' + f.etapa : ''}_${f.id}.${/svg/.test(b.type) ? 'svg' : 'jpg'}`;
        zip.file(nomeF, b); ok.push(f);
        rows.push([nomeF, codigoEv(f.evento_id), e.rodovia, fKm(e.km_ini), e.secao, e.subsecao, e.servico, f.tipo, f.etapa, fDHc(f.tirada_em), f.lat, f.lon, f.precisao]);
      } catch (er) { console.warn(er); }
    }
    zip.file('fotos.csv', '﻿' + rows.map(csvLinha).join('\r\n'));
    st.textContent = 'Montando o arquivo .zip…';
    const blob = await zip.generateAsync({ type: 'blob' });
    const nomeZip = `fotos_arquivadas_${hojeISO()}.zip`;
    baixar(blob, nomeZip);
    st.textContent = `${nomeZip} gerado com ${ok.length} fotos (${fMB(blob.size)}).`;
    const conf = await modal({ titulo: 'O download terminou?', texto: `Confira se o arquivo ${nomeZip} está salvo e abre no seu computador. Depois disso, as ${ok.length} fotos serão apagadas do servidor.`, ok: 'Sim, apagar do servidor', cancelar: 'Ainda não', perigo: true });
    if (conf) { await api.confirmarArquivo(ok); usoCache = null; toast(`${ok.length} fotos arquivadas`, 'ok'); await carregar(true); }
    else { st.textContent += ' Nada foi apagado.'; btn.disabled = false; }
  } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
}

/* ---------- eventos globais ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.tagName === 'LABEL' || (el.tagName === 'INPUT')) return;
  acao(el.dataset.act, el, e);
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.vitem[data-act]')) { e.preventDefault(); acao('abrir', e.target, e); }
  if (e.key === 'Escape' && S.drawer && !document.querySelector('.modal,.lb')) fecharDrawer();
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.f) { S.f[t.dataset.f] = t.value; render(); }
  if (t.id === 'opobs') { S.obs = t.value; clearTimeout(t._s); t._s = setTimeout(() => salvarCapturas(S.opEvento.id), 500); }
  if (t.id === 'opqtd') { S.qtd = t.value; clearTimeout(t._s); t._s = setTimeout(() => salvarCapturas(S.opEvento.id), 500); }
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.f && t.tagName === 'SELECT') { S.f[t.dataset.f] = t.value; render(); }
  if (t.id === 'uperfil') {
    const mod = t.value === 'admin' ? ACESSOS.map(a => a[0]) : MODELOS[t.value];
    document.querySelectorAll('#uacessos input[type=checkbox]').forEach(c => { if (mod) c.checked = mod.includes(c.value); c.disabled = t.value === 'admin'; });
    return;
  }
  if (t.name && t.name.startsWith('ac_')) {
    const sel = document.getElementById('uperfil'), marc = [...document.querySelectorAll('#uacessos input:checked')].map(c => c.value);
    const achado = Object.entries(MODELOS).find(([k, m]) => k !== 'admin' && m.length === marc.length && m.every(a => marc.includes(a)));
    sel.value = achado ? achado[0] : 'personalizado';
    return;
  }
  if (t.id === 'fsec' || t.id === 'fsub' || t.id === 'fsv') {
    guardarForm(); const D = S.drawer.dados;
    if (t.id === 'fsec') { D.subsecao_id = ''; D.servico_id = ''; }
    if (t.id === 'fsub') { D.servico_id = ''; const sub = S.cat.subsecoes.find(x => String(x.id) === t.value); if (sub) D.unidade = sub.unidade; const svs = S.cat.servicos.filter(x => String(x.subsecao_id) === t.value && x.ativo); if (svs.length === 1) D.servico_id = String(svs[0].id); }
    abrirDrawerDOM(); const prox = document.getElementById(t.id === 'fsec' ? 'fsub' : t.id === 'fsub' ? 'fsv' : 'fsv'); if (prox && !prox.disabled) prox.focus();
    return;
  }
  if (t.id === 'fref') {
    guardarForm();
    for (const file of t.files) { try { const blob = await processarFoto(file, null); S.drawer.novas.push({ blob, url: URL.createObjectURL(blob) }); } catch { toast('Não consegui ler ' + file.name, 'err'); } }
    abrirDrawerDOM();
  }
  if (t.dataset.etapa) capturar(t);
});
document.addEventListener('submit', e => {
  if (e.target.id === 'flogin') {
    e.preventDefault(); const u = document.getElementById('lu').value, s = document.getElementById('ls').value;
    api.entrar(u, s).then(async p => { S.user = p; await iniciarSessao(); }).catch(er => toast(er.message, 'err'));
  }
  if (e.target.id === 'fev' || e.target.id === 'fuser' || e.target.id === 'fcfg') e.preventDefault();
});
document.addEventListener('gps', () => { const g = window.__ultimoGPS, el = document.getElementById('gpsinfo'); if (el) el.innerHTML = ic('pin') + (g ? `GPS pronto, precisão de ${g.acc} m` : 'GPS indisponível. Ative a localização do celular.'); });
window.addEventListener('online', () => { S.online = true; setTimeout(async () => { await atualizarFila(); if (S.user) carregar(true); }, 1500); render(); });
window.addEventListener('offline', () => { S.online = false; render(); });
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (S.user && ehSistema() && v && v !== S.view) { S.view = v; render(); } });

let desassinar = null;
async function iniciarSessao() {
  S.carregando = true; definirModo();
  const v = location.hash.slice(1); if (v && ['painel', 'programacao', 'validacao', 'arquivo', 'catalogo', 'usuarios', 'config'].includes(v)) S.view = v;
  render();
  if (desassinar) desassinar();
  desassinar = api.assinar(() => carregar(true));
  if (!DEMO) { await api.sincronizar().catch(() => { }); await atualizarFila(); }
  await carregar();
}

(async function iniciar() {
  try { S.perfis = DEMO ? await api.perfis() : []; } catch { }
  try { S.user = await api.sessao(); } catch (e) { toast(e.message, 'err'); S.user = null; }
  if (S.user) await iniciarSessao(); else { S.carregando = false; render(); }
  if ('serviceWorker' in navigator && !DEMO_ARTIFACT()) { try { navigator.serviceWorker.register('sw.js').catch(() => { }); } catch { } }
})();
function DEMO_ARTIFACT() { return !!window.__SIGEC_ARTIFACT; }
}
