/* SIGEC — camada de dados: modo demonstração (local) e Supabase (produção) */
'use strict';

const LADOS = ['Norte', 'Sul', 'Leste', 'Oeste', 'Marginal Norte', 'Marginal Sul', 'Marginal Leste', 'Marginal Oeste', 'Dispositivo'];
const CRITICIDADES = { baixa: 'Baixa', media: 'Média', alta: 'Alta', critica: 'Crítica' };
const ORDEM_CRIT = { critica: 0, alta: 1, media: 2, baixa: 3 };

/* Catálogo padrão em formato de tabelas (mesmos ids no modo demo) */
function catalogoDoPadrao(P) {
  P = P || window.CATALOGO_PADRAO;
  const c = { tipos: P.tipos.map(t => ({ ...t, ativo: true })), rodovias: P.rodovias.map((n, i) => ({ id: i + 1, nome: n, ativo: true, ordem: i + 1 })), secoes: [], subsecoes: [], servicos: [], unidades: P.unidades };
  let si = 0, vi = 0;
  P.secoes.forEach(s => {
    const sec = { id: s.codigo, codigo: s.codigo, nome: s.nome, descricao: s.descricao, ativo: true, ordem: s.codigo }; c.secoes.push(sec);
    s.subsecoes.forEach((sub, i) => {
      const ss = { id: ++si, secao_id: sec.id, nome: sub.nome, unidade: sub.unidade, ativo: true, ordem: i + 1 }; c.subsecoes.push(ss);
      sub.servicos.forEach((sv, j) => c.servicos.push({ id: ++vi, subsecao_id: ss.id, nome: sv.nome, tipo_codigo: sv.tipo, ativo: true, ordem: j + 1 }));
    });
  });
  return c;
}
const PERFIS = { admin: 'Administrador', escritorio: 'Escritório', tecnico: 'Sala técnica', operador: 'Operador de campo', supervisor: 'Supervisor', personalizado: 'Personalizado' };
/* Acessos que podem ser marcados para cada usuário */
const ACESSOS = [
  ['campo', 'Campo', 'Recebe e executa eventos no celular, com fotos e GPS'],
  ['painel', 'Painel', 'Vê o painel e os indicadores'],
  ['programacao_ver', 'Ver programação', 'Consulta todos os eventos e exporta a planilha'],
  ['programacao_editar', 'Programar', 'Cria, edita, cancela e exclui eventos'],
  ['validar', 'Validar', 'Valida ou devolve o que o campo executou'],
  ['arquivo', 'Fotos e espaço', 'Vê o espaço usado e arquiva fotos antigas'],
  ['catalogo', 'Catálogo', 'Mantém seções, subseções, serviços e rodovias']
];
const MODELOS = {
  operador: ['campo'],
  supervisor: ['campo', 'painel', 'programacao_ver'],
  escritorio: ['painel', 'programacao_ver', 'programacao_editar'],
  tecnico: ['painel', 'programacao_ver', 'validar', 'arquivo'],
  admin: ACESSOS.map(a => a[0])
};
const temAcesso = (u, a) => !!u && (u.perfil === 'admin' || (u.acessos || []).includes(a));
const veTudo = u => ['painel', 'programacao_ver', 'programacao_editar', 'validar', 'arquivo'].some(a => temAcesso(u, a));
const fazCampo = p => p.ativo && (p.acessos || []).includes('campo');
const STATUS = {
  programado: 'Programado', recebido: 'Em campo', executado: 'Aguardando validação',
  devolvido: 'Devolvido', concluido: 'Concluído', cancelado: 'Cancelado'
};

const hojeISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const diasISO = n => { const d = new Date(Date.now() + n * 864e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const agoraISO = (minAtras = 0) => new Date(Date.now() - minAtras * 60000).toISOString();
const codigoEv = id => 'EV-' + String(id).padStart(5, '0');

/* ---------- IndexedDB (fila offline e cache de fotos) ---------- */
const idb = (() => {
  let dbp = null;
  function open() {
    if (!dbp) dbp = new Promise((res, rej) => {
      let r; try { r = indexedDB.open('sigec', 1); } catch (e) { rej(e); return; }
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('fila', { keyPath: 'id' }); d.createObjectStore('cache'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function run(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode); const r = fn(t.objectStore(store));
      t.oncomplete = () => res(r && 'result' in r ? r.result : undefined);
      t.onerror = t.onabort = () => rej(t.error);
    });
  }
  return {
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    put: (s, v, k) => run(s, 'readwrite', o => (k === undefined ? o.put(v) : o.put(v, k))),
    del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
    all: s => run(s, 'readonly', o => o.getAll())
  };
})();

/* Guarda local seguro (o navegador pode bloquear) */
const memo = {};
const store = {
  get(k) { try { const v = localStorage.getItem(k); return v == null ? memo[k] ?? null : JSON.parse(v); } catch { return memo[k] ?? null; } },
  set(k, v) { memo[k] = v; try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  del(k) { delete memo[k]; try { localStorage.removeItem(k); } catch { } }
};

/* ---------- Foto: GPS + redução + carimbo ---------- */
function pegarGPS(timeout = 12000) {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    let feito = false;
    const fim = v => { if (!feito) { feito = true; res(v); } };
    setTimeout(() => fim(window.__ultimoGPS || null), timeout);
    try {
      navigator.geolocation.getCurrentPosition(
        p => { const g = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }; window.__ultimoGPS = g; fim(g); },
        () => fim(window.__ultimoGPS || null),
        { enableHighAccuracy: true, timeout, maximumAge: 30000 }
      );
    } catch { fim(null); }
  });
}
let gpsWatch = null;
function aquecerGPS() {
  if (gpsWatch != null || !navigator.geolocation) return;
  try {
    gpsWatch = navigator.geolocation.watchPosition(
      p => { window.__ultimoGPS = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }; document.dispatchEvent(new Event('gps')); },
      () => document.dispatchEvent(new Event('gps')),
      { enableHighAccuracy: true, maximumAge: 15000 }
    );
  } catch { }
}
function pararGPS() { if (gpsWatch != null) { try { navigator.geolocation.clearWatch(gpsWatch); } catch { } gpsWatch = null; } }

async function carregarImagem(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { } }
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file); const im = new Image();
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(u), 1000); };
    im.onerror = rej; im.src = u;
  });
}
/* Reduz para no máx. 1600 px e grava o carimbo (texto) na parte de baixo */
async function processarFoto(file, linhas) {
  const im = await carregarImagem(file);
  const w0 = im.width, h0 = im.height, k = Math.min(1, 1600 / Math.max(w0, h0));
  const w = Math.round(w0 * k), h = Math.round(h0 * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0, w, h);
  if (linhas && linhas.length) {
    const fs = Math.max(14, Math.round(w / 52)), pad = Math.round(fs * .6), lh = Math.round(fs * 1.3);
    const bh = pad * 2 + lh * linhas.length;
    g.fillStyle = 'rgba(20,24,28,.72)'; g.fillRect(0, h - bh, w, bh);
    g.fillStyle = '#F2B705'; g.fillRect(0, h - bh, Math.round(fs * .35), bh);
    g.fillStyle = '#fff'; g.textBaseline = 'top';
    linhas.forEach((t, i) => { g.font = `${i === 0 ? 700 : 400} ${fs}px Overpass, Arial, sans-serif`; g.fillText(t, pad + fs * .5, h - bh + pad + i * lh); });
  }
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .78));
  return blob;
}
function blobParaDataURL(b) { return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }

/* Cena de exemplo (só no modo demonstração) */
function cenaDemo(tipo, n = 1) {
  const capim = tipo === 'antes' || tipo === 'ref';
  const hue = 90 + (n * 13) % 30, alt = capim ? 120 : 24;
  let tufos = '';
  for (let i = 0; i < 26; i++) {
    const x = (i * 37 + n * 11) % 400, base = 300 - ((i * 7) % 16), hh = alt * (0.6 + ((i * 29 + n) % 10) / 20);
    tufos += `<path d="M${x} ${base} q${-6} ${-hh * .5} ${-2} ${-hh} M${x} ${base} q4 ${-hh * .6} ${10} ${-hh * .9} M${x} ${base} q8 ${-hh * .3} ${18} ${-hh * .7}" stroke="hsl(${hue} 45% ${capim ? 30 : 38}%)" stroke-width="4" fill="none" stroke-linecap="round"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="c" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9ECBE8"/><stop offset="1" stop-color="#DCEBF2"/></linearGradient></defs><rect width="400" height="300" fill="url(#c)"/><path d="M0 150 Q120 120 220 140 T400 130 V300 H0Z" fill="hsl(${hue} 30% 55%)"/><path d="M180 300 L230 150 L262 150 L400 300Z" fill="#3A3F44"/><path d="M246 160 L250 170 M252 190 L258 206 M262 230 L272 256" stroke="#F2B705" stroke-width="4"/><rect x="${210 + (n % 3) * 4}" y="128" width="26" height="20" fill="#0B6B47" stroke="#fff" stroke-width="1.5"/><rect x="${222 + (n % 3) * 4}" y="148" width="2" height="18" fill="#777"/><path d="M0 230 Q100 210 200 240 L200 300 H0Z" fill="hsl(${hue} 35% ${capim ? 40 : 52}%)"/>${tufos}</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/* =====================================================================
   MODO DEMONSTRAÇÃO — tudo fica neste navegador
   ===================================================================== */
function DemoApi() {
  const KEY = 'sigec_demo_v5';
  let db = store.get(KEY) || semente();
  const salvar = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { memo[KEY] = db; } };
  const nomeDe = id => (db.perfis.find(p => p.id === id) || {}).nome || '';
  const espera = (ms = 120) => new Promise(r => setTimeout(r, ms));
  const ouvintes = new Set();
  const avisar = () => ouvintes.forEach(f => f());

  function semente() {
    const P = (id, nome, usuario, perfil, equipe) => ({ id, nome, usuario, perfil, equipe, acessos: perfil === 'admin' ? [] : MODELOS[perfil].slice(), ativo: true, criado_em: agoraISO(60 * 24 * 40) });
    const perfis = [
      P('u-adm', 'Alexandre', 'alexandre', 'admin', null),
      P('u-esc', 'Ana Paula Rocha', 'ana', 'escritorio', null),
      P('u-tec', 'Marcos Vieira', 'marcos', 'tecnico', null),
      P('u-sup', 'Paulo Henrique', 'paulo', 'supervisor', 'RM 01'),
      P('u-op1', 'João Batista', 'joao', 'operador', 'RM 01'),
      P('u-op2', 'Ronaldo Souza', 'ronaldo', 'operador', 'RM 02'),
      P('u-op3', 'Edson Lima', 'edson', 'operador', 'RM 03'),
      P('u-op4', 'Cláudio Reis', 'claudio', 'operador', 'RM 04'),
      P('u-op5', 'Wesley Martins', 'wesley', 'operador', 'RM 05')
    ];
    const eventos = [], fotos = [], historico = [];
    let fid = 1, hid = 1;
    const H = (evento_id, acao, de, para, usuario_id, em, comentario) => historico.push({ id: hid++, evento_id, acao, status_de: de, status_para: para, usuario_id, em, comentario: comentario || null });
    const F = (evento_id, tipo, etapa, n, em, lat, lon) => fotos.push({ id: fid++, evento_id, tipo, etapa, path: 'demo', demo: { cena: tipo === 'referencia' ? 'ref' : etapa, n }, bytes: 240000, lat, lon, precisao: lat ? 6 + n % 9 : null, tirada_em: em, criado_em: em, arquivada_em: null });
    const cat = catalogoDoPadrao();
    const ref = (secCod, subNome, svNome) => {
      const sub = cat.subsecoes.find(x => x.secao_id === secCod && x.nome === subNome);
      const sv = cat.servicos.find(x => x.subsecao_id === sub.id && x.nome === svNome);
      return { secao_id: secCod, subsecao_id: sub.id, servico_id: sv.id, tipo_codigo: sv.tipo_codigo, secao: cat.secoes.find(x => x.id === secCod).nome, subsecao: sub.nome, servico: sv.nome, unidade: sub.unidade };
    };
    const base = [
      ['BR-153/MG', 845.2, 847, 'Norte', ref(3, 'Roçada manual', 'Corte'), 3600, 'alta', 1, 'u-op1', 'programado', 'Roçada manual na faixa de domínio. Mato acima de 40 cm encostando no acostamento.'],
      ['BR-262/MG', 812.4, null, 'Oeste', ref(1, 'Bueiro tubular', 'Desobstrução'), 1, 'critica', 0, 'u-op2', 'recebido', 'Bueiro obstruído com galhos e lixo após a chuva. Desobstruir entrada e saída.'],
      ['BR-060/GO', 120.0, 121, 'Leste', ref(1, 'Sarjeta', 'Limpeza'), 1000, 'alta', 3, 'u-op3', 'executado', 'Limpeza da sarjeta no trecho urbano.'],
      ['BR-153/MG', 861.7, null, 'Dispositivo', ref(12, 'Resíduos sólidos', 'Recolhimento'), 4, 'media', 2, 'u-op1', 'executado', 'Recolher pneus e entulho no canteiro central.'],
      ['BR-262/MG', 799.9, 801, 'Leste', ref(2, 'Vegetação sobre a pista', 'Corte'), 220, 'alta', -1, 'u-op4', 'devolvido', 'Galhos sobre a pista. Manter gabarito mínimo de 5,5 m.'],
      ['BR-153/GO', 118.3, null, 'Sul', ref(8, 'Placas indicativas', 'Substituição'), 1, 'media', 5, 'u-op5', 'programado', 'Placa de km 118 caída. Reinstalar e conferir prumo.'],
      ['BR-153/MG', 830.0, 833, 'Marginal Norte', ref(3, 'Aceiro', 'Implantação'), 9000, 'baixa', 6, 'u-sup', 'programado', 'Aceiro de 3 m junto à cerca, prevenção de queimada.'],
      ['BR-262/MG', 826.5, null, 'Oeste', ref(1, 'Canaleta', 'Limpeza'), 380, 'media', -2, 'u-op3', 'concluido', 'Limpeza de canaleta de crista.'],
      ['BR-153/MG', 852.1, 853, 'Sul', ref(3, 'Roçada mecanizada', 'Corte'), 12000, 'media', -3, 'u-op1', 'concluido', 'Roçada mecanizada com trator.'],
      ['BR-153/GO', 95.4, null, 'Norte', ref(5, 'Panelas', 'Tapa-buraco'), 0.8, 'critica', -1, 'u-op4', 'recebido', 'Panela no acostamento, aprox. 0,8 m². Tapa-buraco a frio.'],
      ['BR-262/MG', 805.0, 807, 'Marginal Leste', ref(3, 'Cerca de divisa', 'Reparo'), 40, 'baixa', 8, null, 'programado', 'Arame rompido em dois pontos.', 'RM 05'],
      ['BR-153/MG', 870.3, null, 'Norte', ref(12, 'Animais mortos', 'Recolhimento'), 1, 'alta', -6, 'u-op5', 'concluido', 'Animal morto na faixa, recolher.'],
      ['BR-060/GO', 110.8, 112, 'Oeste', ref(7, 'Faixa de bordo', 'Repintura'), 2400, 'alta', 2, 'u-op3', 'executado', 'Repintura da faixa de bordo antes da curva.'],
      ['BR-262/MG', 818.0, null, 'Marginal Sul', ref(10, 'Erosões', 'Tratamento'), 12, 'media', -4, 'u-op2', 'cancelado', 'Erosão no pé do aterro (cancelado: concessionária já atendeu).']
    ];
    base.forEach((b, i) => {
      const id = i + 1, [rodovia, km_ini, km_fim, lado, r, quantidade, criticidade, prazoD, operador_id, status, descricao, equipe] = b;
      const criado = agoraISO(60 * 24 * (6 + (i % 5)) + i * 37);
      const ev = { id, rodovia, km_ini, km_fim, lado, ...r, quantidade, qtd_executada: null, criticidade, prazo: diasISO(prazoD), descricao, operador_id, equipe: equipe || (db0(operador_id, perfis) || {}).equipe || null, status, criado_por: 'u-esc', criado_em: criado, atualizado_em: criado, recebido_em: null, executado_em: null, executado_por: null, obs_execucao: null, exec_lat: null, exec_lon: null, validado_em: null, validado_por: null, devolvido_em: null, motivo_devolucao: null, cancelado_em: null, motivo_cancelamento: null };
      const lat = -18.9 - (km_ini % 10) / 100 - i * 0.003, lon = -48.25 - (km_ini % 7) / 100;
      H(id, 'Programação criada', null, 'programado', 'u-esc', criado);
      if (i % 3 === 0) F(id, 'referencia', null, id, criado);
      const ord = ['programado', 'recebido', 'executado', 'devolvido', 'concluido'];
      if (status !== 'programado' && status !== 'cancelado') { ev.recebido_em = agoraISO(60 * 24 * 3 + i * 20); H(id, 'Recebido em campo', 'programado', 'recebido', operador_id, ev.recebido_em); }
      if (['executado', 'devolvido', 'concluido'].includes(status)) {
        ev.executado_em = agoraISO(60 * 24 * 1 + i * 41); ev.executado_por = operador_id; ev.exec_lat = lat; ev.exec_lon = lon;
        ev.obs_execucao = ['Serviço feito com roçadeira costal, 2 homens.', 'Executado conforme programação.', 'Feito. Material recolhido no caminhão.'][i % 3];
        ev.qtd_executada = Math.round(quantidade * (i % 4 === 0 ? 0.9 : 1) * 100) / 100;
        F(id, 'execucao', 'antes', id * 3, ev.executado_em, lat, lon); F(id, 'execucao', 'depois', id * 3 + 1, ev.executado_em, lat + .0002, lon);
        if (i % 2) F(id, 'execucao', 'depois', id * 3 + 2, ev.executado_em, lat + .0003, lon - .0001);
        H(id, 'Executado em campo', 'recebido', 'executado', operador_id, ev.executado_em, ev.obs_execucao);
      }
      if (status === 'devolvido') { ev.devolvido_em = agoraISO(60 * 10); ev.motivo_devolucao = 'As fotos não mostram os galhos sobre a pista. Tirar foto de baixo para cima mostrando o gabarito.'; H(id, 'Devolvido ao campo', 'executado', 'devolvido', 'u-tec', ev.devolvido_em, ev.motivo_devolucao); }
      if (status === 'concluido') { ev.validado_em = agoraISO(60 * 5 + i * 30); ev.validado_por = 'u-tec'; H(id, 'Validado e concluído', 'executado', 'concluido', 'u-tec', ev.validado_em); }
      if (status === 'cancelado') { ev.cancelado_em = agoraISO(60 * 24); ev.motivo_cancelamento = 'Concessionária já atendeu.'; H(id, 'Cancelado', 'programado', 'cancelado', 'u-esc', ev.cancelado_em, ev.motivo_cancelamento); }
      void ord; eventos.push(ev);
    });
    return { perfis, eventos, fotos, historico, catalogo: cat, seq: { ev: eventos.length, foto: fid, hist: hid }, sessao: null };
  }
  function db0(id, perfis) { return perfis.find(p => p.id === id); }

  function comFotos(e) { return { ...e, fotos: db.fotos.filter(f => f.evento_id === e.id) }; }
  function hist(evento_id, acao, de, para, comentario) { db.historico.push({ id: db.seq.hist++, evento_id, acao, status_de: de, status_para: para, usuario_id: db.sessao, em: agoraISO(), comentario: comentario || null }); }
  function eu() { return db.perfis.find(p => p.id === db.sessao); }
  function pode(e) { const u = eu(); return u && temAcesso(u, 'campo') && (e.operador_id === u.id || (!e.operador_id && e.equipe && e.equipe === u.equipe)); }
  function ev(id) { const e = db.eventos.find(x => x.id === id); if (!e) throw new Error('Evento não encontrado'); return e; }
  async function guardarFotos(evento_id, tipo, lista) {
    for (const f of lista) {
      let url = null; try { url = await blobParaDataURL(f.blob); } catch { }
      db.fotos.push({ id: db.seq.foto++, evento_id, tipo, etapa: f.etapa || null, path: 'demo-local', url, bytes: f.blob.size, lat: f.lat ?? null, lon: f.lon ?? null, precisao: f.acc ?? null, tirada_em: f.tirada_em || agoraISO(), criado_em: agoraISO(), enviado_por: db.sessao, arquivada_em: null });
    }
  }

  return {
    demo: true,
    async sessao() { return eu() || null; },
    async entrar(usuario) { const p = db.perfis.find(x => x.usuario === String(usuario).trim().toLowerCase()); if (!p) throw new Error('Usuário não encontrado'); if (!p.ativo) throw new Error('Usuário desativado'); db.sessao = p.id; salvar(); return p; },
    async entrarComo(id) { db.sessao = id; salvar(); return eu(); },
    async sair() { db.sessao = null; salvar(); },
    async primeiroAcesso() { throw new Error('No modo demonstração use os usuários de exemplo'); },
    async perfis() { return db.perfis.slice().sort((a, b) => a.nome.localeCompare(b.nome)); },
    async eventos() {
      await espera(60); const u = eu();
      let l = db.eventos;
      if (!veTudo(u)) l = l.filter(pode);
      return l.map(comFotos).sort((a, b) => b.id - a.id);
    },
    async historico(id) { return db.historico.filter(h => h.evento_id === id).sort((a, b) => a.em.localeCompare(b.em)); },
    async criarEvento(d, fotos) {
      await espera(); const id = ++db.seq.ev, t = agoraISO();
      const e = { id, ...d, status: 'programado', criado_por: db.sessao, criado_em: t, atualizado_em: t };
      db.eventos.push(e); hist(id, 'Programação criada', null, 'programado');
      await guardarFotos(id, 'referencia', fotos || []); salvar(); avisar(); return e;
    },
    async editarEvento(id, d, fotos) { await espera(); Object.assign(ev(id), d, { atualizado_em: agoraISO() }); hist(id, 'Programação editada'); await guardarFotos(id, 'referencia', fotos || []); salvar(); avisar(); },
    async excluirFoto(fotoId) { db.fotos = db.fotos.filter(f => f.id !== fotoId); salvar(); },
    async excluirEvento(id) { const e = ev(id); if (e.status !== 'programado') throw new Error('Só dá para excluir evento ainda não recebido'); db.eventos = db.eventos.filter(x => x.id !== id); db.fotos = db.fotos.filter(f => f.evento_id !== id); salvar(); avisar(); },
    async receber(id) { const e = ev(id); if (!pode(e)) return; if (e.status === 'programado') { e.status = 'recebido'; e.recebido_em = agoraISO(); e.operador_id = e.operador_id || db.sessao; hist(id, 'Recebido em campo', 'programado', 'recebido'); salvar(); avisar(); } },
    async concluir(id, { obs, lat, lon, fotos, qtd }) {
      await espera(300); const e = ev(id); if (!pode(e)) throw new Error('Evento não pertence a este operador');
      if (!fotos || !fotos.length) throw new Error('Envie pelo menos uma foto da execução');
      await guardarFotos(id, 'execucao', fotos);
      const de = e.status; Object.assign(e, { status: 'executado', executado_em: agoraISO(), executado_por: db.sessao, operador_id: e.operador_id || db.sessao, obs_execucao: obs || null, exec_lat: lat ?? null, exec_lon: lon ?? null, qtd_executada: qtd ?? e.qtd_executada ?? null });
      hist(id, 'Executado em campo', de, 'executado', obs); salvar(); avisar(); return { enviado: true };
    },
    async validar(id, comentario) { const e = ev(id); if (e.status !== 'executado') throw new Error('Evento não está aguardando validação'); Object.assign(e, { status: 'concluido', validado_em: agoraISO(), validado_por: db.sessao }); hist(id, 'Validado e concluído', 'executado', 'concluido', comentario); salvar(); avisar(); },
    async devolver(id, motivo) { const e = ev(id); if (e.status !== 'executado') throw new Error('Evento não está aguardando validação'); if (!motivo) throw new Error('Informe o motivo'); Object.assign(e, { status: 'devolvido', devolvido_em: agoraISO(), motivo_devolucao: motivo }); hist(id, 'Devolvido ao campo', 'executado', 'devolvido', motivo); salvar(); avisar(); },
    async cancelar(id, motivo) { const e = ev(id); const de = e.status; Object.assign(e, { status: 'cancelado', cancelado_em: agoraISO(), motivo_cancelamento: motivo || null }); hist(id, 'Cancelado', de, 'cancelado', motivo); salvar(); avisar(); },
    fotoSrc(f) { if (f.url) return f.url; if (f.demo) return cenaDemo(f.demo.cena, f.demo.n); return null; },
    async hidratar(imgs) { imgs.forEach(({ el, foto }) => { const s = this.fotoSrc(foto); if (s) el.src = s; }); },
    async criarUsuario({ nome, usuario, perfil, equipe, acessos }) {
      usuario = usuario.trim().toLowerCase(); if (db.perfis.some(p => p.usuario === usuario)) throw new Error('Esse usuário já existe');
      db.perfis.push({ id: 'u-' + Date.now(), nome, usuario, perfil, equipe: equipe || null, acessos: acessos || [], ativo: true, criado_em: agoraISO() }); salvar();
    },
    async atualizarUsuario(id, d) { Object.assign(db.perfis.find(p => p.id === id), d); salvar(); },
    async trocarSenha() { await espera(); },
    async armazenamento() { const l = db.fotos.filter(f => !f.arquivada_em); return { bytes: l.reduce((s, f) => s + (f.bytes || 0), 0), qtd: l.length }; },
    async fotosParaArquivar() { return db.fotos.filter(f => !f.arquivada_em && ['concluido', 'cancelado'].includes((db.eventos.find(e => e.id === f.evento_id) || {}).status)).map(f => ({ ...f, evento: db.eventos.find(e => e.id === f.evento_id) })); },
    async baixarFoto(f) { const s = this.fotoSrc(f); const r = await fetch(s); return r.blob(); },
    async confirmarArquivo(lista) { const ids = new Set(lista.map(f => f.id)); db.fotos.forEach(f => { if (ids.has(f.id)) { f.arquivada_em = agoraISO(); f.url = null; } }); salvar(); avisar(); },
    assinar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); },
    async pendentes() { return 0; },
    async sincronizar() { return 0; },
    async catalogo() { return db.catalogo; },
    async salvarCatalogo(tabela, dados, id) {
      const c = db.catalogo, lista = c[{ tipos_servico: 'tipos', rodovias: 'rodovias', secoes: 'secoes', subsecoes: 'subsecoes', subsecao_servicos: 'servicos' }[tabela]];
      if (id != null) { Object.assign(lista.find(x => (x.id ?? x.codigo) === id), dados); }
      else {
        if (tabela !== 'tipos_servico' && lista.some(x => x.nome === dados.nome && (dados.secao_id == null || x.secao_id === dados.secao_id) && (dados.subsecao_id == null || x.subsecao_id === dados.subsecao_id))) throw new Error('Já existe um item com esse nome aqui');
        const nid = Math.max(0, ...lista.map(x => x.id || 0)) + 1;
        lista.push({ id: nid, ativo: true, ordem: lista.length + 1, ...dados, ...(tabela === 'secoes' ? { codigo: dados.codigo ?? Math.max(...lista.map(x => x.codigo)) + 1 } : {}) });
      }
      salvar(); avisar();
    },
    restaurar() { db = semente(); salvar(); },
    nomeDe
  };
}

/* =====================================================================
   SUPABASE — produção
   ===================================================================== */
function SupaApi(cfg) {
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true } });
  const dominio = cfg.dominio || 'sigec.app';
  const email = u => (u.includes('@') ? u.trim() : `${u.trim().toLowerCase()}@${dominio}`);
  let perfisCache = store.get('sigec_perfis') || [];
  const urls = new Map();
  const ouvintes = new Set();
  const avisar = () => ouvintes.forEach(f => f());
  const erro = e => { if (!e) return; const m = e.message || String(e); throw new Error(traduz(m)); };
  function traduz(m) {
    if (/Invalid login credentials/i.test(m)) return 'Usuário ou senha incorretos';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sem conexão com o servidor';
    if (/already registered/i.test(m)) return 'Esse usuário já existe';
    if (/Password should be/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres';
    if (/Email not confirmed/i.test(m)) return 'Desligue a confirmação de e-mail no Supabase (veja o tutorial)';
    return m;
  }
  const offline = e => /Failed to fetch|NetworkError|Sem conexão|network|Load failed/i.test(e && (e.message || e));

  async function meuPerfil(uid) {
    const { data, error } = await sb.from('perfis').select('*').eq('id', uid).maybeSingle();
    if (error) erro(error);
    if (!data) throw new Error('Perfil não encontrado. Rode o setup.sql no Supabase.');
    if (!data.ativo) throw new Error('Seu acesso ainda não foi liberado pelo administrador.');
    store.set('sigec_eu', data); return data;
  }

  async function subirFoto(path, blob) {
    const { error } = await sb.storage.from('fotos').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) erro(error);
  }
  async function inserirFotos(evento_id, tipo, lista, prefixo) {
    for (let i = 0; i < lista.length; i++) {
      const f = lista[i]; const path = f.path || `${evento_id}/${prefixo}-${Date.now()}-${i}.jpg`;
      await subirFoto(path, f.blob);
      const { error } = await sb.from('fotos').upsert({ evento_id, tipo, etapa: f.etapa || null, path, bytes: f.blob.size, lat: f.lat ?? null, lon: f.lon ?? null, precisao: f.acc ?? null, tirada_em: f.tirada_em || new Date().toISOString() }, { onConflict: 'path', ignoreDuplicates: true });
      if (error) erro(error);
    }
  }

  /* Fila offline: tudo que o operador faz passa por aqui */
  let sincronizando = false;
  async function processarFila() {
    if (sincronizando) return 0; sincronizando = true; let feitos = 0;
    try {
      const fila = (await idb.all('fila')).sort((a, b) => a.criado - b.criado);
      for (const item of fila) {
        try {
          if (item.tipo === 'receber') { const { error } = await sb.rpc('ev_receber', { p_id: item.eventoId }); if (error) erro(error); }
          if (item.tipo === 'concluir') {
            await inserirFotos(item.eventoId, 'execucao', item.fotos, 'exe');
            const { error } = await sb.rpc('ev_concluir', { p_id: item.eventoId, p_obs: item.obs || null, p_lat: item.lat ?? null, p_lon: item.lon ?? null, p_qtd: item.qtd ?? null });
            if (error) erro(error);
          }
          await idb.del('fila', item.id); feitos++;
        } catch (e) {
          if (offline(e)) break;
          item.erro = e.message; item.tentativas = (item.tentativas || 0) + 1;
          if (item.tentativas >= 5) { await idb.del('fila', item.id); store.set('sigec_erro_fila', { evento: item.eventoId, msg: e.message, em: Date.now() }); }
          else await idb.put('fila', item);
        }
      }
    } finally { sincronizando = false; }
    if (feitos) avisar();
    return feitos;
  }
  async function enfileirar(item) {
    item.id = item.id || `${item.tipo}-${item.eventoId}-${Date.now()}`; item.criado = Date.now();
    if (item.fotos) item.fotos = item.fotos.map((f, i) => ({ ...f, path: f.path || `${item.eventoId}/exe-${item.criado}-${i}.jpg` }));
    await idb.put('fila', item);
    if (navigator.onLine) await processarFila();
  }
  window.addEventListener('online', () => processarFila());
  setInterval(() => { if (navigator.onLine) processarFila(); }, 60000);

  return {
    demo: false, sb,
    async sessao() {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return null;
      try { return await meuPerfil(session.user.id); }
      catch (e) { if (offline(e)) { const c = store.get('sigec_eu'); if (c && c.id === session.user.id) return c; } throw e; }
    },
    async entrar(usuario, senha) {
      const { data, error } = await sb.auth.signInWithPassword({ email: email(usuario), password: senha });
      if (error) erro(error);
      try { return await meuPerfil(data.user.id); } catch (e) { await sb.auth.signOut(); throw e; }
    },
    async primeiroAcesso(nome, usuario, senha) {
      const { data, error } = await sb.auth.signUp({ email: email(usuario), password: senha, options: { data: { nome } } });
      if (error) erro(error);
      if (!data.session) throw new Error('Conta criada. Desligue a confirmação de e-mail no Supabase e entre de novo.');
      return meuPerfil(data.user.id);
    },
    async sair() { try { await sb.auth.signOut(); } catch { } store.del('sigec_eu'); store.del('sigec_eventos'); },
    async perfis() {
      try { const { data, error } = await sb.from('perfis').select('*').order('nome'); if (error) erro(error); perfisCache = data; store.set('sigec_perfis', data); return data; }
      catch (e) { if (offline(e)) return perfisCache; throw e; }
    },
    async eventos() {
      const desde = new Date(Date.now() - 90 * 864e5).toISOString();
      try {
        const { data, error } = await sb.from('eventos')
          .select('*, fotos(id,evento_id,tipo,etapa,path,bytes,lat,lon,precisao,tirada_em,arquivada_em,enviado_por)')
          .or(`status.in.(programado,recebido,executado,devolvido),atualizado_em.gte."${desde}"`)
          .order('id', { ascending: false }).limit(2000);
        if (error) erro(error);
        store.set('sigec_eventos', data); return data;
      } catch (e) { if (offline(e)) return store.get('sigec_eventos') || []; throw e; }
    },
    async historico(id) { const { data, error } = await sb.from('historico').select('*').eq('evento_id', id).order('em'); if (error) erro(error); return data; },
    async criarEvento(d, fotos) {
      const { data, error } = await sb.from('eventos').insert(d).select().single(); if (error) erro(error);
      await inserirFotos(data.id, 'referencia', fotos || [], 'ref'); avisar(); return data;
    },
    async editarEvento(id, d, fotos) { const { error } = await sb.from('eventos').update(d).eq('id', id); if (error) erro(error); await inserirFotos(id, 'referencia', fotos || [], 'ref'); avisar(); },
    async excluirFoto(fotoId, path) { await sb.storage.from('fotos').remove([path]); const { error } = await sb.from('fotos').delete().eq('id', fotoId); if (error) erro(error); },
    async excluirEvento(id) {
      const { data: fs } = await sb.from('fotos').select('path').eq('evento_id', id);
      const { error } = await sb.from('eventos').delete().eq('id', id); if (error) erro(error);
      if (fs && fs.length) await sb.storage.from('fotos').remove(fs.map(f => f.path)); avisar();
    },
    async receber(id) { await enfileirar({ tipo: 'receber', eventoId: id }); },
    async concluir(id, { obs, lat, lon, fotos, qtd }) {
      await enfileirar({ tipo: 'concluir', eventoId: id, obs, lat, lon, fotos, qtd });
      const resta = (await idb.all('fila')).some(i => i.eventoId === id && i.tipo === 'concluir');
      return { enviado: !resta };
    },
    async validar(id, c) { const { error } = await sb.rpc('ev_validar', { p_id: id, p_comentario: c || null }); if (error) erro(error); avisar(); },
    async devolver(id, m) { const { error } = await sb.rpc('ev_devolver', { p_id: id, p_motivo: m }); if (error) erro(error); avisar(); },
    async cancelar(id, m) { const { error } = await sb.rpc('ev_cancelar', { p_id: id, p_motivo: m || null }); if (error) erro(error); avisar(); },
    fotoSrc(f) { return f.url || urls.get(f.path) || null; },
    async hidratar(imgs) {
      const faltam = [...new Set(imgs.filter(i => !i.foto.url && !urls.has(i.foto.path) && !i.foto.arquivada_em).map(i => i.foto.path))];
      if (faltam.length) {
        try {
          for (let i = 0; i < faltam.length; i += 100) {
            const { data } = await sb.storage.from('fotos').createSignedUrls(faltam.slice(i, i + 100), 3600);
            (data || []).forEach(d => d.signedUrl && urls.set(d.path, d.signedUrl));
          }
        } catch { }
        for (const p of faltam) if (!urls.has(p)) { try { const b = await idb.get('cache', 'foto:' + p); if (b) urls.set(p, URL.createObjectURL(b)); } catch { } }
      }
      imgs.forEach(({ el, foto }) => { const s = this.fotoSrc(foto); if (s) el.src = s; });
    },
    /* Operador: guarda fotos de referência no aparelho para ver sem sinal */
    async guardarReferencias(eventos) {
      for (const e of eventos) for (const f of (e.fotos || []).filter(f => f.tipo === 'referencia')) {
        try { if (await idb.get('cache', 'foto:' + f.path)) continue; const { data } = await sb.storage.from('fotos').download(f.path); if (data) await idb.put('cache', data, 'foto:' + f.path); } catch { }
      }
    },
    async criarUsuario({ nome, usuario, senha, perfil, equipe, acessos }) {
      const tmp = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'sigec-tmp' } });
      const { data, error } = await tmp.auth.signUp({ email: email(usuario), password: senha, options: { data: { nome } } });
      if (error) erro(error);
      if (!data.user || (data.user.identities && data.user.identities.length === 0)) throw new Error('Esse usuário já existe');
      const { error: e2 } = await sb.from('perfis').update({ nome, perfil, equipe: equipe || null, acessos: acessos || [], ativo: true }).eq('id', data.user.id);
      if (e2) erro(e2);
    },
    async atualizarUsuario(id, d) { const { error } = await sb.from('perfis').update(d).eq('id', id); if (error) erro(error); },
    async trocarSenha(nova) { const { error } = await sb.auth.updateUser({ password: nova }); if (error) erro(error); },
    async armazenamento() {
      let bytes = 0, qtd = 0, de = 0;
      for (; ;) { const { data, error } = await sb.from('fotos').select('bytes').is('arquivada_em', null).range(de, de + 999); if (error) erro(error); data.forEach(f => { bytes += f.bytes || 0; qtd++; }); if (data.length < 1000) break; de += 1000; }
      return { bytes, qtd };
    },
    async fotosParaArquivar() {
      const { data, error } = await sb.from('fotos').select('*, eventos!inner(id,status,rodovia,km_ini,km_fim,secao,subsecao,servico,lado)')
        .is('arquivada_em', null).in('eventos.status', ['concluido', 'cancelado']).limit(3000);
      if (error) erro(error); return data.map(f => ({ ...f, evento: f.eventos }));
    },
    async baixarFoto(f) { const { data, error } = await sb.storage.from('fotos').download(f.path); if (error) erro(error); return data; },
    async confirmarArquivo(lista) {
      const paths = lista.map(f => f.path), ids = lista.map(f => f.id);
      for (let i = 0; i < paths.length; i += 100) { const { error } = await sb.storage.from('fotos').remove(paths.slice(i, i + 100)); if (error) erro(error); }
      for (let i = 0; i < ids.length; i += 200) { const { error } = await sb.from('fotos').update({ arquivada_em: new Date().toISOString() }).in('id', ids.slice(i, i + 200)); if (error) erro(error); }
      avisar();
    },
    assinar(fn) {
      ouvintes.add(fn);
      let t; const ch = sb.channel('eventos-' + Math.random().toString(36).slice(2))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'eventos' }, () => { clearTimeout(t); t = setTimeout(fn, 600); })
        .subscribe();
      return () => { ouvintes.delete(fn); sb.removeChannel(ch); };
    },
    async catalogo() {
      try {
        const q = (t, o) => sb.from(t).select('*').order(o).limit(5000);
        const r = await Promise.all([q('tipos_servico', 'codigo'), q('rodovias', 'ordem'), q('secoes', 'ordem'), q('subsecoes', 'ordem'), q('subsecao_servicos', 'ordem')]);
        r.forEach(x => { if (x.error) erro(x.error); });
        const c = { tipos: r[0].data, rodovias: r[1].data, secoes: r[2].data, subsecoes: r[3].data, servicos: r[4].data, unidades: (window.CATALOGO_PADRAO || {}).unidades || ['m', 'm²', 'm³', 'km', 'un'] };
        store.set('sigec_catalogo', c); return c;
      } catch (e) { if (offline(e)) return store.get('sigec_catalogo') || catalogoDoPadrao(); throw e; }
    },
    async salvarCatalogo(tabela, dados, id) {
      const chave = tabela === 'tipos_servico' ? 'codigo' : 'id';
      const r = id != null ? await sb.from(tabela).update(dados).eq(chave, id) : await sb.from(tabela).insert(dados);
      if (r.error) { if (/duplicate key/i.test(r.error.message)) throw new Error('Já existe um item com esse nome aqui'); erro(r.error); }
      avisar();
    },
    async pendentes() { try { return (await idb.all('fila')).length; } catch { return 0; } },
    async itensFila() { try { return await idb.all('fila'); } catch { return []; } },
    sincronizar: processarFila,
    nomeDe: id => (perfisCache.find(p => p.id === id) || {}).nome || ''
  };
}

async function testarConexao(url, key) {
  if (!window.supabase) throw new Error('Biblioteca do Supabase não carregou (arquivo vendor/supabase.js).');
  const c = window.supabase.createClient(url, key, { auth: { persistSession: false } });
  const { error } = await c.from('perfis').select('id', { count: 'exact', head: true });
  if (error) {
    if (/relation .* does not exist|42P01|Could not find the table/i.test(error.message + error.code)) throw new Error('Conectou, mas o banco ainda não foi criado. Rode o setup.sql no SQL Editor.');
    throw new Error(error.message);
  }
  return true;
}
