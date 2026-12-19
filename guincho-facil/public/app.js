'use strict';
// estilo do bloco de pagamento (fica aqui para não precisar mexer no app.html publicado)
(() => { const st = document.createElement('style'); st.textContent = '.pag{margin-top:12px;padding-top:12px;border-top:1px solid var(--gf-line)}.pag .acoes{margin-top:8px}'; document.head.appendChild(st); })();
// GF · Guincho Fácil — app (PWA). Toda escrita relevante passa por funções do
// banco (rpc gf_*), que validam papel, estado e dados. A tela só orienta.
const { STATUS, ETAPAS, ATIVOS, PROXIMO, ACAO_PRESTADOR, CONDICAO, VEICULO, EQUIPAMENTOS, CAPACIDADE, APROVACAO, OCORRENCIA,
  esc, brl, dataHora, dataCurta, soNum, zapValido, mascaraZap, linkZap, linkMaps, placaValida, valorDigitado,
  dentroDoPeriodo, totalRegistrado, progressoCadastro, ANTECIPACAO } = window.GF;
const CFG = window.GF_CONFIG;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
const $ = s => document.querySelector(s);
const V = $('#v');
const S = { user: null, perfil: null, timer: null, raio: null, filtros: {} };

document.getElementById('dlCidades').innerHTML = Object.keys(GF_CIDADES).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  .map(c => `<option value="${esc(c)}">`).join('');

// ───────────────────────── utilidades de tela ─────────────────────────
// tom claro / escuro: o botão do topo troca e a escolha fica salva neste aparelho
const ICONE_TEMA = { claro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  escuro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' };
function aplicaTema(t) {
  document.body.dataset.tema = t;
  const bt = $('#btTema');
  bt.innerHTML = ICONE_TEMA[t];
  bt.setAttribute('aria-label', t === 'claro' ? 'Mudar para o tom escuro' : 'Mudar para o tom claro');
  try { localStorage.setItem('gf-tema', t); } catch { /* sem armazenamento: vale só nesta visita */ }
}
aplicaTema(document.body.dataset.tema === 'escuro' ? 'escuro' : 'claro');
$('#btTema').onclick = () => aplicaTema(document.body.dataset.tema === 'escuro' ? 'claro' : 'escuro');

function toast(msg, erro) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast on' + (erro ? ' err' : '');
  clearTimeout(t._h); t._h = setTimeout(() => t.className = 'toast', erro ? 5000 : 3200);
}
function titulo(t) { $('#titulo').textContent = t; document.title = t + ' · GF'; }
function carregando(msg = 'Carregando…') { V.innerHTML = `<div class="carregando">${esc(msg)}</div>`; }
function mensagemErro(e) {
  const m = String(e?.message || e || '');
  if (/Failed to fetch|NetworkError|Load failed|fetch/i.test(m)) return 'Sem conexão. Confira a internet e tente de novo.';
  if (/permission denied|row-level security/i.test(m)) return 'Você não tem permissão para fazer isso.';
  if (/JWT|session/i.test(m)) return 'Sua sessão expirou. Entre de novo.';
  if (e?.code === 'P0001' || /^[A-ZÁÉÍÓÚ]/.test(m)) return m;
  return 'Não deu certo. Tente de novo em instantes.';
}
function falha(e, msg) { console.error('[GF]', e); toast(msg || mensagemErro(e), true); }
function telaErro(e) {
  console.error('[GF]', e);
  V.innerHTML = `<div class="erro-tela"><h2>Não foi possível carregar</h2><p style="color:var(--cinza)">${esc(mensagemErro(e))}</p>
    <button class="btn" id="btRetry">Tentar de novo</button></div>`;
  $('#btRetry').onclick = rota;
}
// resultado do supabase → dados ou exceção
function ok(r) { if (r.error) throw r.error; return r.data; }
async function rpc(nome, args) { return ok(await sb.rpc(nome, args || {})); }
async function comBotao(bt, fn) {
  if (bt) bt.disabled = true;
  try { return await fn(); } finally { if (bt) bt.disabled = false; }
}
const ehGuincho = () => S.perfil?.tipo === 'guincheiro';
const aprovado = () => S.perfil?.aprovacao === 'aprovado';
const cidadeOk = c => !!GF_CIDADES[c];
const kmTxt = n => n == null ? '' : `~${n} km`;
// quanto o guincheiro aceita sair da rota do retorno para pegar um pedido
const DESVIOS = [10, 20, 30, 50, 80, 100, 150], DESVIO_PADRAO = 50;
const CONVITE = 'https://wa.me/?text=' + encodeURIComponent('Fala, colega! Tô usando o GF – Guincho Fácil: anuncia a volta e pega frete no caminho, repassa serviço e recebe na hora. Já tá funcionando, te cadastra: https://appdoguincheiro.com/app');
// valor em destaque sem centavos quando redondo: R$ 380 / R$ 380,50
const reais = v => v == null ? '' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 });
// trajeto em forma de rota: origem ● ┆ ● destino
const trajeto = (o, d) => `<div class="trajeto" aria-label="De ${esc(o)} para ${esc(d)}"><span class="parada o">${esc(o)}</span><span class="parada d">${esc(d)}</span></div>`;
function tagStatus(st) {
  const cls = { aberto: 'am', concluido: 'vd', cancelado: 'vm' }[st] || (ATIVOS.includes(st) ? 'az' : '');
  return `<span class="tag ${cls}">${esc(STATUS[st] || st)}</span>`;
}
function chips(nome, opcoes, atual) {
  return `<div class="chips" role="group" data-chips="${nome}">${opcoes.map(([v, t]) =>
    `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(atual)}">${esc(t)}</button>`).join('')}</div>`;
}
function ligaChips(nome, aoMudar) {
  V.querySelectorAll(`[data-chips="${nome}"] button`).forEach(b => b.onclick = () => aoMudar(b.dataset.v));
}
// diálogo de confirmação, com campo opcional
function perguntar({ titulo: t, texto = '', campo = null, ok: okTxt = 'Confirmar', perigo = false }) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog"><h2 style="font-size:28px">${esc(t)}</h2>${texto ? `<p style="color:var(--cinza)">${esc(texto)}</p>` : ''}
    ${campo ? `<label for="dlgCampo">${esc(campo.label)}</label><textarea id="dlgCampo" maxlength="500" ${campo.obrigatorio ? 'required minlength="3"' : ''}></textarea>` : ''}
    <div class="acoes"><button class="btn ${perigo ? 'perigo' : ''}" value="ok">${esc(okTxt)}</button><button class="btn fant" value="cancelar" formnovalidate>Voltar</button></div></form>`;
  return new Promise(res => {
    d.onclose = () => res(d.returnValue === 'ok' ? (campo ? $('#dlgCampo').value.trim() : true) : null);
    d.returnValue = ''; d.showModal(); (campo ? $('#dlgCampo') : d.querySelector('button')).focus();
  });
}
function mapaRota(origem, destino) {
  if (mapaGoogle(origem, destino)) return;
  const A = GF_CIDADES[origem], B = GF_CIDADES[destino];
  if (!A || !B) return;
  const desenha = () => {
    const el = document.getElementById('mapa'); if (!el || !window.L) return;
    const m = L.map(el, { zoomControl: false, attributionControl: true, dragging: !L.Browser.mobile, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 13, attribution: '© OpenStreetMap' }).addTo(m);
    L.circleMarker(A, { radius: 8, color: '#04101f', fillColor: '#ffffff', fillOpacity: 1 }).addTo(m).bindTooltip(origem);
    L.circleMarker(B, { radius: 8, color: '#04101f', fillColor: '#1e8fff', fillOpacity: 1 }).addTo(m).bindTooltip(destino);
    L.polyline([A, B], { color: '#1e8fff', weight: 3, dashArray: '8 8' }).addTo(m);
    m.fitBounds([A, B], { padding: [30, 30] });
  };
  if (window.L) return desenha();
  if (!document.getElementById('leafletCss')) {
    const l = document.createElement('link'); l.id = 'leafletCss'; l.rel = 'stylesheet';
    l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l);
  }
  const s = document.createElement('script'); s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  s.onload = desenha; s.onerror = () => { const el = document.getElementById('mapa'); if (el) el.remove(); };
  document.head.appendChild(s);
}
// ───────────────────────── pagamento pelo app (Asaas: Pix e cartão) ─────────────────────────
// Liga quando GF_CONFIG.pagamentoApp = true (depois de cadastrar ASAAS_API_KEY nos segredos do Supabase).
// Quem fala com o Asaas é a função gf-pagamento; o app só lê gf_pagamentos e chama a função.
const PAGAVEL = ['aceito', 'a_caminho', 'no_local', 'em_transporte', 'concluido'];
async function chamaPagamento(body) {
  const { data, error } = await sb.functions.invoke('gf-pagamento', { body });
  if (!error) return data;
  let msg = 'Não foi possível falar com o pagamento agora.', status = error.context?.status;
  try { msg = (await error.context.json()).error || msg; } catch { /* resposta sem JSON */ }
  throw Object.assign(new Error(msg), { code: 'P0001', status });
}
async function blocoPagamento(p, papel) {
  const ligado = !!(window.GF_CONFIG && GF_CONFIG.pagamentoApp);
  if (!PAGAVEL.includes(p.status) || !(Number(p.valor_combinado) > 0)) return '';
  let pag = null;
  try { pag = ok(await sb.from('gf_pagamentos').select('status,metodo,valor,invoice_url,pago_em').eq('pedido_id', p.id).maybeSingle()); }
  catch { pag = null; } // tabela ainda não publicada: segue como pagamento direto
  if (pag?.status === 'pago') return `<div class="pag"><span class="tag vd">Pago pelo app · ${pag.metodo === 'pix' ? 'Pix' : 'cartão'}</span>
    <span style="color:var(--cinza);font-size:14px"> ${brl(pag.valor)} em ${dataHora(pag.pago_em)}</span></div>`;
  if (papel === 'prestador') return pag?.status === 'pendente'
    ? '<div class="pag"><span class="tag am">Cliente com cobrança aberta no app</span></div>' : '';
  if (pag?.status === 'estornado') return '<div class="pag"><span class="tag vm">Pagamento estornado</span> <span style="color:var(--cinza);font-size:14px">Fale com o suporte.</span></div>';
  if (!ligado) return '';
  if (pag?.status === 'pendente') return `<div class="pag" id="pagBloco"><b>Cobrança aberta: ${brl(pag.valor)} no ${pag.metodo === 'pix' ? 'Pix' : 'cartão'}</b>
    <div class="acoes"><button class="btn full" id="btPagVer">${pag.metodo === 'pix' ? 'Ver Pix copia e cola' : 'Pagar com cartão'}</button>
    <button class="btn fant full" id="btPagTroca">Trocar para ${pag.metodo === 'pix' ? 'cartão' : 'Pix'}</button>
    <button class="btn fant full" id="btPagCanc">Cancelar cobrança</button></div></div>`;
  return `<div class="pag" id="pagBloco"><b>Pagar pelo app</b>
    <p style="color:var(--cinza);font-size:14px;margin:4px 0 10px">Pix ou cartão, com recibo. Se preferir, combine o pagamento direto com o guincheiro.</p>
    <div class="acoes"><button class="btn full" data-pagar="pix">Pagar ${brl(p.valor_combinado)} no Pix</button>
    <button class="btn fant full" data-pagar="cartao">Pagar no cartão</button></div></div>`;
}
function mostraCobranca(r) {
  if (r.status === 'pago') { toast('Pagamento confirmado.'); return rota(); }
  if (r.metodo === 'cartao' && r.invoice_url) {
    const w = window.open(r.invoice_url, '_blank', 'noopener');
    if (!w) location.href = r.invoice_url; // navegador bloqueou a janela
    return;
  }
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog"><h2 style="font-size:26px">Pix de ${brl(r.valor)}</h2>
    ${r.pix?.imagem ? `<img alt="QR Code do Pix" src="data:image/png;base64,${esc(r.pix.imagem)}" style="width:220px;height:220px;display:block;margin:0 auto">` : ''}
    <label for="pixCC">Pix copia e cola</label><textarea id="pixCC" readonly rows="4">${esc(r.pix?.copia_cola || '')}</textarea>
    <p style="color:var(--cinza);font-size:14px">Pague no app do seu banco. Depois de pagar, feche esta janela: a confirmação aparece no pedido.</p>
    <div class="acoes"><button class="btn" type="button" id="btCopiaPix">Copiar código</button><button class="btn fant" value="ok">Fechar</button></div></form>`;
  d.onclose = () => rota(true);
  d.returnValue = ''; d.showModal();
  $('#btCopiaPix').onclick = async () => {
    try { await navigator.clipboard.writeText($('#pixCC').value); toast('Código copiado.'); }
    catch { $('#pixCC').select(); toast('Selecione e copie o código.'); }
  };
}
function ligaPagamento(p) {
  const criar = async (bt, metodo) => comBotao(bt, async () => {
    try { mostraCobranca(await chamaPagamento({ acao: 'criar', pedido_id: p.id, metodo })); rota(true); }
    catch (er) {
      if (er.status !== 422) return falha(er);
      const doc = await perguntar({ titulo: 'CPF ou CNPJ de quem paga', texto: 'Pedido só no primeiro pagamento, para emitir a cobrança no Asaas. O GF não guarda esse número.',
        campo: { label: 'CPF ou CNPJ', obrigatorio: true }, ok: 'Continuar' });
      if (!doc) return;
      try { mostraCobranca(await chamaPagamento({ acao: 'criar', pedido_id: p.id, metodo, cpf_cnpj: doc })); rota(true); }
      catch (er2) { falha(er2); }
    }
  });
  V.querySelectorAll('[data-pagar]').forEach(b => b.onclick = () => criar(b, b.dataset.pagar));
  if ($('#btPagVer')) $('#btPagVer').onclick = e => comBotao(e.currentTarget, async () => {
    try { mostraCobranca(await chamaPagamento({ acao: 'status', pedido_id: p.id })); } catch (er) { falha(er); }
  });
  if ($('#btPagTroca')) $('#btPagTroca').onclick = e => {
    const atual = $('#btPagVer').textContent.includes('Pix') ? 'pix' : 'cartao';
    criar(e.currentTarget, atual === 'pix' ? 'cartao' : 'pix');
  };
  if ($('#btPagCanc')) $('#btPagCanc').onclick = async e => {
    if (!await perguntar({ titulo: 'Cancelar a cobrança?', texto: 'Você pode gerar outra depois ou pagar direto ao guincheiro.', ok: 'Cancelar cobrança', perigo: true })) return;
    comBotao(e.currentTarget, async () => {
      try { await chamaPagamento({ acao: 'cancelar', pedido_id: p.id }); toast('Cobrança cancelada.'); rota(); } catch (er) { falha(er); }
    });
  };
}
// mapa do pedido: Google Maps (com a chave pública restrita ao domínio) ou, sem chave, o mapa aberto
function mapaGoogle(origem, destino) {
  const k = window.GF_CONFIG && GF_CONFIG.googleMapsKey;
  const el = document.getElementById('mapa');
  if (!k || !el) return false;
  const q = c => encodeURIComponent(c + ', RS, Brasil');
  el.innerHTML = `<iframe title="Rota de ${esc(origem)} até ${esc(destino)} no Google Maps" loading="lazy" referrerpolicy="no-referrer-when-downgrade"
    style="border:0;width:100%;height:100%;border-radius:inherit" src="https://www.google.com/maps/embed/v1/directions?key=${encodeURIComponent(k)}&origin=${q(origem)}&destination=${q(destino)}&mode=driving&language=pt-BR&region=BR"></iframe>`;
  return true;
}
// atualização automática enquanto a tela está aberta e ninguém está digitando
function aoVivo(segundos = 30) {
  clearInterval(S.timer);
  const h = location.hash;
  S.timer = setInterval(() => {
    if (location.hash !== h || document.hidden || $('#dlg').open) return;
    const a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) || V.querySelector('form[data-sujo]')) return;
    rota(true);
  }, segundos * 1000);
}

// ───────────────────────── navegação ─────────────────────────
const IC = {
  casa: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  rota: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M6 17V9a4 4 0 0 1 4-4h6M18 7v8a4 4 0 0 1-4 4H8"/>',
  lista: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  mais: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  busca: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  caminhao: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  admin: '<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/>',
  sino: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  alerta: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  cadeado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  celular: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  sair: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
  seta: '<path d="m9 6 6 6-6 6"/>',
  carteira: '<path d="M3 7a2 2 0 0 1 2-2h12v4"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h2"/>'
};
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${p}</svg>`;
function montaNav() {
  const itens = ehGuincho()
    ? [['inicio', 'Início', IC.casa], ['buscar', 'Buscar', IC.busca], ['rotas', 'Rotas', IC.rota], ['servicos', 'Serviços', IC.caminhao], ['ganhos', 'Ganhos', IC.carteira], ['perfil', 'Perfil', IC.user]]
    : [['inicio', 'Início', IC.casa], ['pedido/novo', 'Pedir', IC.mais], ['pedidos', 'Pedidos', IC.lista], ['perfil', 'Perfil', IC.user]];
  if (S.perfil?.is_admin && !ehGuincho()) itens.splice(3, 0, ['admin', 'Admin', IC.admin]);
  $('#nav').innerHTML = itens.map(([h, t, i]) => `<a href="#${h}" data-r="${h}">${svg(i)}${t}<span class="badge" data-b="${h}" hidden></span></a>`).join('');
  $('#nav').hidden = false; $('#btSair').hidden = false; $('#btAvisos').hidden = false;
}
function marcaNav(r) {
  let base = r.split('/')[0] || 'inicio';
  if (['rota', 'caminhoes', 'caminhao'].includes(base)) base = 'rotas';
  if (['os', 'conta', 'banco', 'recibo'].includes(base)) base = 'ganhos';
  document.querySelectorAll('#nav a').forEach(a => {
    const on = a.dataset.r.split('/')[0] === base || (a.dataset.r === 'pedido/novo' && r === 'pedido/novo');
    a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
}
function badge(r, n) { const b = document.querySelector(`[data-b="${r}"]`); if (b) { b.hidden = !n; b.textContent = n; } }

async function contadores() {
  if (!S.perfil) return;
  try {
    const { count: nAv } = await sb.from('gf_avisos').select('id', { count: 'exact', head: true }).is('lido_em', null);
    const b = $('#avBadge'); b.hidden = !nAv; b.textContent = nAv > 9 ? '9+' : nAv;
    $('#btAvisos').setAttribute('aria-label', nAv ? `Avisos, ${nAv} novo(s)` : 'Avisos');
  } catch (e) { /* tabela de avisos ainda não publicada */ }
  try {
    if (ehGuincho()) {
      const { count } = await sb.from('gf_pedidos').select('id', { count: 'exact', head: true }).eq('prestador_id', S.user.id).in('status', ATIVOS);
      badge('servicos', count || 0);
    } else {
      const d = ok(await sb.from('gf_pedidos').select('id, gf_propostas(status)').eq('autor_id', S.user.id).eq('status', 'aberto'));
      badge('pedidos', d.reduce((s, p) => s + p.gf_propostas.filter(x => x.status === 'enviada').length, 0));
    }
  } catch (e) { /* contador é acessório */ }
}

async function rota(silencioso) {
  const h = decodeURIComponent(location.hash.slice(1));
  const [a, b, c] = h.split('/');
  if (!silencioso) clearInterval(S.timer);
  if (S.recuperandoSenha) return telaNovaSenha();
  if (!S.user) return telaLogin();
  if (!S.perfil) return telaPerfil(true);
  marcaNav(h);
  if (!silencioso) { window.scrollTo(0, 0); carregando(); }
  try {
    if (!a || a === 'inicio') return await (ehGuincho() ? inicioGuincheiro() : inicioCliente());
    if (a === 'pedido' && b === 'novo') return telaNovoPedido('cliente');
    if (a === 'repasse') return telaNovoPedido('repasse');
    if (a === 'pedido') return await telaPedido(b);
    if (a === 'pedidos') return await telaMeusPedidos();
    if (a === 'buscar') return await telaBuscar();
    if (a === 'rotas' && b === 'nova') return telaNovaRota();
    if (a === 'rotas') return await telaRotas();
    if (a === 'rota') return await telaRota(b);
    if (a === 'vistoria' && b === 'nova') return await telaVistoriaNova(c, h.split('/')[3] === 'entrega' ? 'entrega' : 'retirada');
    if (a === 'vistoria') return await telaVistoria(b);
    if (a === 'caminhoes' && b === 'novo') return telaNovoCaminhao();
    if (a === 'caminhoes') return await telaCaminhoes();
    if (a === 'caminhao') return await telaCaminhao(b);
    if (a === 'servicos') return await telaServicos();
    if (a === 'os') return await telaOS(b);
    if (a === 'conta') return await telaConta(b);
    if (a === 'ganhos') return await telaGanhos();
    if (a === 'banco') return await telaBanco(b);
    if (a === 'recibo') return await telaRecibo(b);
    if (a === 'perfil') return telaPerfil(false);
    if (a === 'avisos') return await telaAvisos();
    if (a === 'ocorrencias') return await telaOcorrencias();
    if (a === 'ocorrencia') return telaNovaOcorrencia(c || null);
    if (a === 'admin') return await telaAdmin(b || 'indicadores');
    if (a === 'privacidade') { location.href = '/privacidade'; return; }
    location.hash = 'inicio';
  } catch (e) { silencioso ? console.error('[GF]', e) : telaErro(e); }
}
window.addEventListener('hashchange', () => rota());

// ───────────────────────── acesso ─────────────────────────
function telaLogin() {
  titulo('Entrar'); $('#nav').hidden = true; $('#btSair').hidden = true; $('#btAvisos').hidden = true;
  V.innerHTML = `
  <div class="boas-vindas"><h2>O seu caminhão nunca mais <em>volta vazio.</em></h2>
  <p>Entre ou crie sua conta. Quem precisa transportar pede; guincheiros recebem pedidos na rota.</p></div>
  <div class="seg c2">
    <label><input type="radio" name="modo" value="entrar" checked><span>Entrar</span></label>
    <label><input type="radio" name="modo" value="criar"><span>Criar conta</span></label>
  </div>
  <form id="fL" novalidate>
    <label for="em">E-mail</label><input id="em" type="email" autocomplete="email" required>
    <label for="se">Senha</label><input id="se" type="password" autocomplete="current-password" minlength="6" required>
    <button class="btn full" style="margin-top:18px" id="btL">Entrar</button>
  </form>
  <button class="btn fant full" style="margin-top:10px" id="btMagic">Receber link de acesso no e-mail</button>
  <button class="btn fant full" style="margin-top:10px" id="btEsqueci">Esqueci minha senha</button>
  <p style="text-align:center;margin-top:22px"><a href="/">Conhecer o GF</a> · <a href="/privacidade">Privacidade</a></p>`;
  const modo = () => document.querySelector('[name=modo]:checked').value;
  document.querySelectorAll('[name=modo]').forEach(r => r.onchange = () => {
    $('#btL').textContent = modo() === 'criar' ? 'Criar conta' : 'Entrar';
    $('#se').autocomplete = modo() === 'criar' ? 'new-password' : 'current-password';
  });
  const email = () => $('#em').value.trim();
  $('#fL').onsubmit = e => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email())) { $('#em').setAttribute('aria-invalid', 'true'); return toast('Digite um e-mail válido.', true); }
    if ($('#se').value.length < 6) { $('#se').setAttribute('aria-invalid', 'true'); return toast('A senha precisa de pelo menos 6 caracteres.', true); }
    comBotao($('#btL'), async () => {
      const password = $('#se').value;
      const r = modo() === 'criar'
        ? await sb.auth.signUp({ email: email(), password, options: { emailRedirectTo: location.origin + '/app' } })
        : await sb.auth.signInWithPassword({ email: email(), password });
      if (r.error) {
        const m = r.error.message || '';
        return toast(/Invalid login/i.test(m) ? 'E-mail ou senha incorretos.' : /already registered/i.test(m) ? 'Esse e-mail já tem conta. Use “Entrar”.'
          : /confirm/i.test(m) ? 'Confirme seu e-mail pelo link que enviamos.' : /rate|seconds/i.test(m) ? 'Muitas tentativas. Aguarde um minuto.' : 'Não foi possível: ' + m, true);
      }
      if (modo() === 'criar' && !r.data.session) toast('Conta criada. Abra o link que enviamos no seu e-mail para ativar.');
    });
  };
  $('#btMagic').onclick = e => {
    if (!/^\S+@\S+\.\S+$/.test(email())) return toast('Digite seu e-mail primeiro.', true);
    comBotao(e.currentTarget, async () => {
      const { error } = await sb.auth.signInWithOtp({ email: email(), options: { emailRedirectTo: location.origin + '/app' } });
      error ? falha(error, 'Não foi possível enviar o link.') : toast('Link enviado. Abra no e-mail deste celular.');
    });
  };
  $('#btEsqueci').onclick = e => {
    if (!/^\S+@\S+\.\S+$/.test(email())) return toast('Digite seu e-mail primeiro.', true);
    comBotao(e.currentTarget, async () => {
      const { error } = await sb.auth.resetPasswordForEmail(email(), { redirectTo: location.origin + '/app' });
      error ? falha(error, 'Não foi possível enviar.') : toast('Enviamos um link para criar uma nova senha.');
    });
  };
}
function telaNovaSenha() {
  titulo('Nova senha'); $('#nav').hidden = true;
  V.innerHTML = `<form id="fS"><label for="ns">Nova senha</label><input id="ns" type="password" minlength="6" autocomplete="new-password" required>
    <button class="btn full" style="margin-top:16px">Salvar nova senha</button></form>`;
  $('#fS').onsubmit = e => {
    e.preventDefault();
    if ($('#ns').value.length < 6) return toast('A senha precisa de pelo menos 6 caracteres.', true);
    comBotao(e.submitter, async () => {
      const { error } = await sb.auth.updateUser({ password: $('#ns').value });
      if (error) return falha(error);
      S.recuperandoSenha = false; toast('Senha atualizada.'); location.hash = 'inicio'; rota();
    });
  };
}

// ───────────────────────── perfil ─────────────────────────
function blocoProgresso() {
  const { itens, pct } = progressoCadastro(S.perfil);
  const st = S.perfil.aprovacao;
  return `<div class="aviso ${st === 'aprovado' ? '' : 'am'}">
    <b>Cadastro de guincheiro: ${esc(APROVACAO[st])}</b>
    ${st === 'pendente' ? '<p style="margin:6px 0 0">A equipe GF confere seus dados antes de liberar pedidos e propostas. Complete o que falta para agilizar.</p>' : ''}
    ${st === 'recusado' || st === 'bloqueado' ? `<p style="margin:6px 0 0">${esc(S.perfil.aprovacao_obs || 'Fale com o suporte para entender o motivo.')}</p>` : ''}
    <div class="barra-prog" aria-label="Cadastro ${pct}% completo"><i style="width:${pct}%"></i></div>
    <ul class="check">${itens.map(i => `<li class="${i.ok ? 'ok' : ''}">${esc(i.nome)}</li>`).join('')}</ul>
    ${st !== 'aprovado' ? `<a class="btn sec full" style="margin-top:10px" target="_blank" rel="noopener" href="${linkZap(CFG.whatsappSuporte, `Olá! Sou ${S.perfil.nome}, guincheiro em ${S.perfil.cidade}. Quero agilizar a aprovação do meu cadastro no GF.`)}">Falar com a equipe GF</a>` : ''}
  </div>`;
}
function telaPerfil(novo) {
  titulo(novo ? 'Seu perfil' : 'Perfil');
  if (novo) { $('#nav').hidden = true; $('#btSair').hidden = false; }
  const p = S.perfil || { tipo: 'cliente', raio_km: 100 };
  V.innerHTML = `
  ${novo ? '<h2 style="font-size:34px">Como você vai usar o GF?</h2>' : ''}
  ${!novo && ehGuincho() ? blocoProgresso() : ''}
  ${!novo ? `<ul class="menu-lista" aria-label="Conta">
    ${[ehGuincho() ? ['#pedidos', IC.lista, 'Meus repasses'] : null,
       ['#avisos', IC.sino, 'Avisos no celular'],
       ['#ocorrencias', IC.alerta, 'Minhas ocorrências'],
       S.perfil?.is_admin ? ['#admin', IC.admin, 'Painel da administração'] : null,
       ['/privacidade', IC.cadeado, 'Privacidade e dados']].filter(Boolean).map(([h, i, t]) =>
      `<li><a href="${h}">${svg(i)}${t}<span class="seta">${svg(IC.seta)}</span></a></li>`).join('')}
    ${instalado() ? '' : `<li><button type="button" id="btInst">${svg(IC.celular)}Instalar app no celular<span class="seta">${svg(IC.seta)}</span></button></li>`}
    <li><button type="button" class="sair" id="btSair2">${svg(IC.sair)}Sair da conta</button></li>
  </ul>` : ''}
  ${!novo ? '<h3 class="sec-t">Seus dados</h3>' : ''}
  <form id="fP" novalidate ${novo ? '' : 'class="bloco"'}>
    <div class="seg c2" role="radiogroup" aria-label="Tipo de conta">
      ${[['cliente', 'Preciso transportar'], ['guincheiro', 'Sou guincheiro']].map(([v, t]) =>
        `<label><input type="radio" name="tipo" value="${v}" ${(p.tipo === 'guincheiro' ? 'guincheiro' : 'cliente') === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}
    </div>
    <label for="pn">Nome</label><input id="pn" name="nome" value="${esc(p.nome)}" autocomplete="name" maxlength="80" required>
    <label for="pe">Empresa (opcional)</label><input id="pe" name="empresa" value="${esc(p.empresa)}" maxlength="80" autocomplete="organization">
    <label for="pc">Cidade base</label><input id="pc" name="cidade" list="dlCidades" value="${esc(p.cidade)}" required>
    <label for="pz">WhatsApp</label><input id="pz" name="whatsapp" inputmode="tel" autocomplete="tel" value="${esc(mascaraZap(p.whatsapp || ''))}" placeholder="(55) 99999-9999" required>
    <div id="bG">
      <label for="pq">Equipamento</label><select id="pq" name="equipamento">${EQUIPAMENTOS.map(e => `<option ${p.equipamento === e ? 'selected' : ''}>${e}</option>`).join('')}</select>
      <label for="pk">Capacidade de carga</label><select id="pk" name="capacidade"><option value="">Escolha</option>${Object.entries(CAPACIDADE).map(([v, t]) => `<option value="${v}" ${p.capacidade === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <label for="pl">Placa do caminhão</label><input id="pl" name="placa" value="${esc(p.placa)}" maxlength="8" style="text-transform:uppercase" placeholder="ABC1D23">
      <label for="pr">Área de atuação</label><select id="pr" name="raio_km">${[20, 50, 100, 150, 300, 500].map(r => `<option value="${r}" ${Number(p.raio_km) === r ? 'selected' : ''}>Até ${r} km da cidade base</option>`).join('')}</select>
    </div>
    ${novo ? '<label class="chk" style="margin-top:16px"><input type="checkbox" name="lgpd" required><span>Li e aceito a <a href="/privacidade" target="_blank">política de privacidade</a>. Meus dados servem só para operar o GF.</span></label>' : ''}
    <p style="color:var(--cinza);font-size:14px">Seu WhatsApp só aparece para quem fecha serviço com você.</p>
    <button class="btn full">${novo ? 'Começar a usar' : 'Salvar perfil'}</button>
  </form>
  ${novo ? '<button type="button" class="btn fant full" id="btSair2" style="margin-top:10px">Sair da conta</button>' : ''}
`;
  const zap = $('#pz'); zap.addEventListener('input', () => zap.value = mascaraZap(zap.value));
  const f = $('#fP'); const tg = () => $('#bG').hidden = f.tipo.value !== 'guincheiro'; tg(); f.addEventListener('change', tg);
  if ($('#btInst')) $('#btInst').onclick = instalar;
  if ($('#btSair2')) $('#btSair2').onclick = () => $('#btSair').click();
  f.onsubmit = e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    f.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid'));
    const erro = (id, m) => { const el = document.getElementById(id); el?.setAttribute('aria-invalid', 'true'); el?.focus(); toast(m, true); };
    if (d.nome.trim().length < 2) return erro('pn', 'Informe seu nome.');
    if (!cidadeOk(d.cidade)) return erro('pc', 'Escolha a cidade na lista de sugestões.');
    if (!zapValido(d.whatsapp)) return erro('pz', 'WhatsApp incompleto. Use DDD + número.');
    if (d.tipo === 'guincheiro' && !placaValida(d.placa)) return erro('pl', 'Placa inválida. Use ABC1234 ou ABC1D23.');
    if (novo && !d.lgpd) return toast('Para continuar, aceite a política de privacidade.', true);
    comBotao(f.querySelector('button'), async () => {
      try {
        S.perfil = await rpc('gf_salvar_perfil', { p: {
          tipo: d.tipo, nome: d.nome, empresa: d.empresa, cidade: d.cidade, whatsapp: soNum(d.whatsapp),
          equipamento: d.equipamento, capacidade: d.capacidade, placa: d.placa, raio_km: d.raio_km } });
        montaNav(); toast('Perfil salvo.');
        if (location.hash !== '#inicio') location.hash = 'inicio'; else rota();
        contadores();
      } catch (er) { falha(er); }
    });
  };
}

// ───────────────────────── cliente ─────────────────────────
function cardPedidoMeu(p) {
  const n = (p.gf_propostas || []).filter(x => x.status === 'enviada').length;
  return `<a class="item ${n || ATIVOS.includes(p.status) ? 'quente' : ''}" href="#pedido/${p.id}">
    ${trajeto(p.origem, p.destino)}
    <div class="meta">${esc(VEICULO[p.veiculo_tipo] || '')} · ${esc(p.veiculo)} · ${dataHora(p.criado_em)}</div>
    <div class="tags">${p.status === 'aberto' && n ? `<span class="tag am">${n} proposta${n > 1 ? 's' : ''} nova${n > 1 ? 's' : ''}</span>` : tagStatus(p.status)}
      ${p.tipo === 'repasse' ? '<span class="tag">Repasse</span>' : ''}${p.valor_combinado != null ? `<span class="tag">${brl(p.valor_combinado)}</span>` : p.valor_oferecido ? `<span class="tag">Você paga ${reais(p.valor_oferecido)}</span>` : ''}</div></a>`;
}
async function inicioCliente() {
  titulo('Olá, ' + S.perfil.nome.split(' ')[0]);
  const d = ok(await sb.from('gf_pedidos').select('id,origem,destino,veiculo,veiculo_tipo,tipo,status,valor_combinado,valor_oferecido,criado_em,gf_propostas(status)')
    .eq('autor_id', S.user.id).not('status', 'in', '(concluido,cancelado)').order('criado_em', { ascending: false }).limit(20));
  V.innerHTML = `${blocoInstalar()}
    <div class="chamada"><h2>Precisa mandar um veículo?</h2>
      <p>Guincheiros da região e quem está voltando pela sua rota mandam propostas. Você escolhe.</p>
      <a class="btn full" href="#pedido/novo">Pedir transporte de veículo</a></div>
    <h3 class="sec-t">Em andamento</h3>
    ${d.length ? d.map(cardPedidoMeu).join('') : '<div class="vazio">Nenhum pedido em andamento.<br>Quando pedir, as propostas aparecem aqui.</div>'}
    ${S.perfil.is_admin ? '<a class="btn sec full" style="margin-top:8px" href="#admin">Painel da administração</a>' : ''}`;
  ligaInstalar(); aoVivo();
}
function telaNovoPedido(tipo) {
  const rep = tipo === 'repasse';
  if (rep && !(ehGuincho() && aprovado())) { toast('Só guincheiros aprovados podem repassar serviços.', true); location.hash = 'inicio'; return; }
  titulo(rep ? 'Repassar serviço' : 'Pedir transporte');
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const pre = (rep && S.prefill) || {}; S.prefill = null;
  V.innerHTML = `${rep && pre.nota ? `<div class="aviso">${esc(pre.nota)}</div>` : ''}${rep ? '<p style="color:var(--cinza)">Não consegue atender? Ofereça para a rede e mantenha seu cliente bem atendido.</p>' : ''}
  <form id="fN" novalidate>
    <div class="linha2">
      <div><label for="no">Buscar em</label><input id="no" name="origem" list="dlCidades" value="${esc(pre.origem || S.perfil.cidade)}" required></div>
      <div><label for="nd">Levar para</label><input id="nd" name="destino" list="dlCidades" value="${esc(pre.destino || '')}" required></div>
    </div>
    <label for="nvt">Tipo de veículo</label>
    <select id="nvt" name="veiculo_tipo">${Object.entries(VEICULO).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
    <label for="nv">Modelo e ano</label><input id="nv" name="veiculo" maxlength="80" placeholder="Ex.: Gol 2015, S10 2019" required>
    <label for="npl">Placa (opcional)</label><input id="npl" name="placa" maxlength="8" style="text-transform:uppercase" placeholder="ABC1D23">
    <label>Condição</label>
    <div class="seg">${Object.entries(CONDICAO).map(([v, t], i) => `<label><input type="radio" name="condicao" value="${v}" ${i === 1 ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
    <label for="nvo">${rep ? 'Quanto você paga pelo repasse' : 'Quanto você paga'} (opcional)</label>
    <input id="nvo" name="valor_oferecido" inputmode="decimal" placeholder="Ex.: 380 · em branco = a combinar">
    <p style="color:var(--cinza);font-size:13.5px;margin:6px 0 0">Com valor, o guincheiro pode aceitar na hora ou negociar. Sem valor, os guincheiros mandam propostas.</p>
    <label class="urgente"><input type="checkbox" name="urgente" id="nurg"><span><b>Chamado urgente</b><small>Dispara alarme para a rede toda. O primeiro guincheiro que aceitar pelo seu valor leva. Se ninguém pegar em 3 minutos, segue recebendo propostas.</small></span></label>
    <label for="nt">Quando</label><input id="nt" name="data_servico" type="date" min="${hoje}" value="${pre.data && pre.data > hoje ? pre.data : hoje}">
    <label for="nb">Detalhes (opcional)</label><textarea id="nb" name="obs" maxlength="1000" placeholder="Ponto de referência, roda travada, subsolo, horário… Não coloque endereço completo: ele é combinado com o guincheiro escolhido.">${esc(pre.obs || '')}</textarea>
    <p id="nkm" style="color:var(--cinza);font-size:15px"></p>
    <button class="btn full" style="margin-top:10px">${rep ? 'Publicar repasse' : 'Publicar pedido'}</button>
  </form>`;
  const f = $('#fN');
  const km = () => { const k = GF_GEO.km(f.origem.value, f.destino.value); $('#nkm').textContent = k ? `Distância estimada: ${kmTxt(k)} por estrada.` : ''; };
  f.origem.oninput = f.destino.oninput = km; km();
  f.addEventListener('input', () => f.dataset.sujo = '1');
  f.onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(f));
    if (!cidadeOk(d.origem) || !cidadeOk(d.destino)) return toast('Escolha as cidades na lista de sugestões.', true);
    if (d.origem === d.destino) return toast('Origem e destino precisam ser diferentes.', true);
    if (d.veiculo.trim().length < 2) { f.veiculo.focus(); return toast('Informe o modelo do veículo.', true); }
    if (!placaValida(d.placa)) { f.placa.focus(); return toast('Placa inválida. Use ABC1234 ou ABC1D23.', true); }
    const vo = d.valor_oferecido.trim() ? valorDigitado(d.valor_oferecido) : null;
    if (d.valor_oferecido.trim() && !(vo >= 1 && vo <= 100000)) { f.valor_oferecido.focus(); return toast('Valor entre R$ 1 e R$ 100.000, ou deixe em branco para combinar.', true); }
    if (d.urgente && !vo) { f.valor_oferecido.focus(); return toast('Para chamado urgente, informe quanto você paga.', true); }
    comBotao(f.querySelector('button'), async () => {
      try {
        const p = ok(await sb.from('gf_pedidos').insert({ tipo, origem: d.origem, destino: d.destino, veiculo: d.veiculo.trim(), veiculo_tipo: d.veiculo_tipo,
          placa: d.placa || null, condicao: d.condicao, data_servico: d.data_servico || null, obs: d.obs.trim() || null,
          ...(vo ? { valor_oferecido: vo } : {}), ...(d.urgente ? { despacho_ate: new Date().toISOString() } : {}) }).select('id').single());
        toast(rep ? 'Repasse publicado.' : 'Pedido publicado. Avisamos quando chegar proposta.');
        location.hash = 'pedido/' + p.id;
      } catch (er) { falha(er, mensagemErro(er)); }
    });
  };
}
async function telaMeusPedidos() {
  titulo(ehGuincho() ? 'Meus repasses' : 'Meus pedidos');
  const f = S.filtros.pedidos ||= { st: 'todos', dias: '30' };
  const d = ok(await sb.from('gf_pedidos').select('id,origem,destino,veiculo,veiculo_tipo,tipo,status,valor_combinado,valor_oferecido,criado_em,gf_propostas(status)')
    .eq('autor_id', S.user.id).order('criado_em', { ascending: false }).limit(300));
  const noPeriodo = d.filter(p => dentroDoPeriodo(p.criado_em, Number(f.dias)));
  const grupo = { todos: () => true, andamento: p => !['concluido', 'cancelado'].includes(p.status), concluido: p => p.status === 'concluido', cancelado: p => p.status === 'cancelado' };
  const lista = noPeriodo.filter(grupo[f.st]);
  const cont = k => noPeriodo.filter(grupo[k]).length;
  V.innerHTML = `<a class="btn full" href="#${ehGuincho() ? 'repasse' : 'pedido'}/novo">${ehGuincho() ? 'Repassar serviço' : 'Pedir transporte'}</a>
    <div class="resumo c4" style="margin-top:14px"><div><b>${cont('todos')}</b>no período</div><div><b>${cont('andamento')}</b>em andamento</div>
      <div><b>${cont('concluido')}</b>concluídos</div><div><b>${cont('cancelado')}</b>cancelados</div></div>
    ${chips('st', [['todos', 'Todos'], ['andamento', 'Em andamento'], ['concluido', 'Concluídos'], ['cancelado', 'Cancelados']], f.st)}
    ${chips('dias', [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['0', 'Tudo']], f.dias)}
    ${lista.length ? lista.map(cardPedidoMeu).join('') : '<div class="vazio">Nada neste filtro.</div>'}`;
  ligaChips('st', v => { f.st = v; rota(); }); ligaChips('dias', v => { f.dias = v; rota(); });
}

// ───────────────────────── guincheiro ─────────────────────────
function cardPedidoAberto(p, extra) {
  return `<a class="item ${p.tipo === 'repasse' ? 'quente' : ''}" href="#pedido/${p.id}">
    ${trajeto(p.origem, p.destino)}
    <div class="meta">${esc(VEICULO[p.veiculo_tipo] || '')} · ${esc(p.veiculo)} · ${esc(CONDICAO[p.condicao] || p.condicao)} · ${dataCurta(p.data_servico)}</div>
    <div class="tags">${p.despacho_ate && new Date(p.despacho_ate) > Date.now() ? '<span class="tag vm">Urgente</span>' : ''}${p.valor_oferecido ? `<span class="tag vd">Paga ${reais(p.valor_oferecido)}</span>` : '<span class="tag">A combinar</span>'}${p.tipo === 'repasse' ? '<span class="tag am">Repasse de colega</span>' : ''}${extra ? `<span class="tag">${esc(extra)}</span>` : ''}
      ${GF_GEO.km(p.origem, p.destino) ? `<span class="tag">trajeto ${kmTxt(GF_GEO.km(p.origem, p.destino))}</span>` : ''}</div></a>`;
}
async function pedidosAbertos() {
  return ok(await sb.from('gf_pedidos').select('id,origem,destino,veiculo,veiculo_tipo,condicao,data_servico,tipo,criado_em,valor_oferecido,despacho_ate')
    .eq('status', 'aberto').neq('autor_id', S.user.id).order('criado_em', { ascending: false }).limit(300))
    .map(p => ({ ...p, dist: GF_GEO.km(S.perfil.cidade, p.origem) }));
}
// números agregados da rede (se a função ainda não existir no banco, a faixa some)
async function numerosRede() { try { return await rpc('gf_rede_numeros'); } catch { return null; } }
function faixaRede(n) {
  if (!n) return '';
  const it = [[n.guincheiros, 'guincheiros na rede'], [n.rotas_ativas, 'rotas anunciadas'], [n.pedidos_7d, 'pedidos na semana']];
  return `<div class="rede-faixa" aria-label="Rede GF agora">${it.map(([v, t]) => `<div><b>${v ?? 0}</b><span>${t}</span></div>`).join('')}</div>`;
}
async function inicioGuincheiro() {
  titulo('Olá, ' + S.perfil.nome.split(' ')[0]);
  if (!aprovado()) {
    V.innerHTML = `${blocoInstalar()}${blocoProgresso()}<a class="btn full" href="#perfil">Completar cadastro</a>${blocoAntecipar()}`;
    return ligaInstalar();
  }
  S.raio ||= String([20, 50, 100, 150].reduce((m, r) => r <= (S.perfil.raio_km || 100) ? r : m, 20));
  const inicioMes = new Date(); inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);
  const [abertos, propsR, meusR, retR, rede] = await Promise.all([
    pedidosAbertos(),
    sb.from('gf_propostas').select('id', { count: 'exact', head: true }).eq('guincheiro_id', S.user.id).eq('status', 'enviada'),
    sb.from('gf_pedidos').select('id,origem,destino,veiculo,status,valor_combinado,nota,concluido_em').eq('prestador_id', S.user.id)
      .or(`status.in.(${ATIVOS.join(',')}),concluido_em.gte.${inicioMes.toISOString()}`).order('atualizado_em', { ascending: false }).limit(200),
    sb.from('gf_retornos').select('id,origem,destino,saida,desvio_km').eq('guincheiro_id', S.user.id).eq('status', 'ativo')
      .gte('saida', new Date(Date.now() - 864e5).toISOString()).order('saida').limit(5),
    numerosRede()]);
  const meus = ok(meusR), rotas = ok(retR); ok(propsR);
  const emAndamento = meus.filter(p => ATIVOS.includes(p.status));
  const doMes = meus.filter(p => p.status === 'concluido');
  const notas = doMes.filter(p => p.nota);
  const perto = abertos.filter(p => p.dist != null && p.dist <= Number(S.raio)).sort((a, b) => a.dist - b.dist);
  const destaque = perto[0];
  const rotaAtual = rotas[0];
  const naRota = rotaAtual ? naRotaDe(rotaAtual, abertos) : [];
  const etapa = st => ETAPAS.indexOf(st); // aceito 1 … em_transporte 4
  V.innerHTML = `${blocoInstalar()}
    <label class="disp ${S.perfil.disponivel ? 'on' : ''}"><span><b>${S.perfil.disponivel ? 'Disponível para serviços' : 'Indisponível'}</b>
      <small>${S.perfil.disponivel ? 'Clientes e colegas sabem que você está atendendo.' : 'Ative quando puder pegar serviço.'}</small></span>
      <input type="checkbox" role="switch" id="disp" aria-label="Disponível para serviços" ${S.perfil.disponivel ? 'checked' : ''}></label>
    ${destaque ? `<a class="novo-pedido" href="#pedido/${destaque.id}">
        <div class="np-t"><span>${destaque.tipo === 'repasse' ? 'Repasse de colega' : 'Pedido perto de você'}</span><i>${destaque.dist} km</i></div>
        <div class="np-r">${esc(destaque.origem)} › ${esc(destaque.destino)}</div>
        <div class="np-m">${esc(VEICULO[destaque.veiculo_tipo] || '')} · ${esc(destaque.veiculo)} · ${esc(CONDICAO[destaque.condicao] || '')}</div>
        <div class="np-b">${destaque.valor_oferecido ? `<b>${reais(destaque.valor_oferecido)}<small>${kmTxt(GF_GEO.km(destaque.origem, destaque.destino))} de trajeto</small></b>`
          : `<b>${kmTxt(GF_GEO.km(destaque.origem, destaque.destino)) || '–'}<small>valor a combinar</small></b>`}<u>Ver e mandar proposta</u></div></a>` : ''}
    ${emAndamento.map(p => `<div class="andamento">
        <a href="#pedido/${p.id}" class="and-t"><span>Em andamento · etapa ${etapa(p.status)} de 4</span><b>${esc(p.origem)} › ${esc(p.destino)}</b>
          <small>${esc(p.veiculo)} · ${brl(p.valor_combinado)}</small></a>
        <div class="etapas">${[1, 2, 3, 4].map(i => `<i class="${i <= etapa(p.status) ? 'f' : ''}"></i>`).join('')}</div>
        <button class="btn full grande" data-av="${p.id}" data-st="${PROXIMO[p.status]}">${ACAO_PRESTADOR[p.status]}</button>
        ${['a_caminho', 'no_local'].includes(p.status) ? `<a class="btn fant full" style="margin-top:8px" href="#vistoria/nova/${p.id}">Vistoria do veículo</a>` : ''}</div>`).join('')}
    ${rotaAtual ? `<div class="sec-l"><h3 class="sec-t">No meu caminho</h3><a href="#rota/${rotaAtual.id}">${esc(rotaAtual.origem)} › ${esc(rotaAtual.destino)} · ${dataHora(rotaAtual.saida)} · desvio até ${rotaAtual.desvio_km ?? DESVIO_PADRAO} km</a></div>
      ${naRota.length ? naRota.slice(0, 4).map(p => `<a class="linha-ped" href="#pedido/${p.id}"><span><b>${esc(p.origem)} › ${esc(p.destino)}</b>
        <small>${esc(p.veiculo)} · ${p.desvio <= 5 ? 'no caminho' : '+' + p.desvio + ' km'}</small></span><em>${p.valor_oferecido ? reais(p.valor_oferecido) : 'a combinar'}</em></a>`).join('')
        : '<div class="vazio">Nenhum pedido na sua rota ainda. Ela fica ativa: quando aparecer um, você recebe aviso.</div>'}`
    : `<a class="anunciar" href="#rotas/nova"><b>Anunciar minha volta de hoje</b><span>Diga de onde sai e para onde volta. O GF mostra os pedidos que cabem no caminho.</span></a>`}
    <div class="mes" aria-label="Seu mês no GF">
      <div><b>${brl(totalRegistrado(doMes))}</b><span>no mês</span></div>
      <div><b>${doMes.length}</b><span>serviços</span></div>
      <a href="#servicos/propostas"><b>${propsR.count ?? 0}</b><span>propostas</span></a>
      <div><b>${notas.length ? '★ ' + (notas.reduce((s, p) => s + p.nota, 0) / notas.length).toFixed(1).replace('.', ',') : '–'}</b><span>sua nota</span></div></div>
    ${faixaRede(rede)}
    <h3 class="sec-t">Pedidos perto de ${esc(S.perfil.cidade)}</h3>
    ${chips('raio', [['20', '20 km'], ['50', '50 km'], ['100', '100 km'], ['150', '150 km']], S.raio)}
    ${perto.length > 1 ? perto.slice(1, 8).map(p => cardPedidoAberto(p, `${p.dist} km de você`)).join('')
      : perto.length ? '' : `<div class="vazio">Nenhum pedido aberto até ${S.raio} km agora.<br>Aumente o raio ou anuncie sua volta: os pedidos novos chegam como aviso no celular.</div>`}
    <h3 class="sec-t">Parceiros da rede</h3>
    <ul class="menu-lista duas" aria-label="Parceiros">
      ${[['#rotas/nova', IC.rota, 'Tenho vaga no caminhão', 'Anuncie a rota: quem estiver nela manda veículo'],
         ['#caminhoes/novo', IC.caminhao, 'Ceder meu caminhão', 'Com ou sem motorista, para colegas da região'],
         ['#rotas', IC.busca, 'Ver vagas e caminhões', 'De colegas que estão na sua rota'],
         ['#repasse/novo', IC.lista, 'Repassar um serviço', 'A rede atende seu cliente quando você não pode'],
         [CONVITE, IC.user, 'Convidar um colega', 'Quanto mais guincheiros na rede, mais frete na sua volta']].map(([h, i, t, d]) =>
        `<li><a href="${h}"${h.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${svg(i)}<span><b>${t}</b><small>${d}</small></span><span class="seta">${svg(IC.seta)}</span></a></li>`).join('')}
    </ul>
    ${blocoAntecipar()}`;
  ligaChips('raio', v => { S.raio = v; rota(); });
  V.querySelectorAll('[data-av]').forEach(bt => bt.onclick = () => avancar(bt, bt.dataset.av, bt.dataset.st));
  $('#disp').onchange = async e => {
    const el = e.currentTarget, v = el.checked;
    try { await rpc('gf_definir_disponivel', { p_disponivel: v }); S.perfil.disponivel = v; toast(v ? 'Você está disponível.' : 'Você está indisponível.'); rota(true); }
    catch (er) { el.checked = !v; falha(er); }
  };
  ligaInstalar(); aoVivo();
}
async function telaBuscar() {
  titulo('Buscar pedidos');
  if (!aprovado()) { V.innerHTML = blocoProgresso(); return; }
  const f = S.filtros.buscar ||= { raio: '0', tipo: 'todos' };
  let lista = await pedidosAbertos();
  if (f.raio !== '0') lista = lista.filter(p => p.dist != null && p.dist <= Number(f.raio));
  if (f.tipo === 'repasse') lista = lista.filter(p => p.tipo === 'repasse');
  lista.sort((a, b) => (a.dist ?? 9999) - (b.dist ?? 9999));
  V.innerHTML = `<p style="color:var(--cinza);margin-top:0">Pedidos abertos, do mais perto ao mais longe de ${esc(S.perfil.cidade)}. Atualiza sozinho a cada 30 s.</p>
    ${chips('raio', [['50', '50 km'], ['100', '100 km'], ['150', '150 km'], ['300', '300 km'], ['0', 'Todos']], f.raio)}
    ${chips('tipo', [['todos', 'Clientes e repasses'], ['repasse', 'Só repasses']], f.tipo)}
    ${lista.length ? lista.map(p => cardPedidoAberto(p, p.dist != null ? `${p.dist} km de você` : '')).join('') : '<div class="vazio"><h2>Sem pedidos abertos</h2>Anuncie sua rota para ver o que cabe no caminho.</div>'}`;
  ligaChips('raio', v => { f.raio = v; rota(); }); ligaChips('tipo', v => { f.tipo = v; rota(); });
  aoVivo();
}
async function telaRotas() {
  titulo('Rotas e vagas');
  if (!aprovado()) { V.innerHTML = blocoProgresso(); return; }
  const [minhas, rede] = await Promise.all([
    sb.from('gf_retornos').select('*').eq('guincheiro_id', S.user.id).order('saida', { ascending: false }).limit(50),
    sb.from('gf_retornos').select('id,origem,destino,saida,equipamento,sentido,vagas,desvio_km,g:gf_perfis!gf_retornos_guincheiro_id_fkey(nome,cidade)')
      .neq('guincheiro_id', S.user.id).eq('status', 'ativo').gte('saida', new Date(Date.now() - 864e5).toISOString()).order('saida').limit(50)]);
  const m = ok(minhas), r = ok(rede);
  const card = (x, meu) => `<a class="item ${x.status === 'ativo' || !meu ? 'quente' : ''}" href="#rota/${x.id}">
    ${trajeto(x.origem, x.destino)}
    <div class="meta">${dataHora(x.saida)} · ${esc(x.equipamento)} · ${x.vagas} vaga${x.vagas > 1 ? 's' : ''} · desvia até ${x.desvio_km ?? DESVIO_PADRAO} km${!meu && x.g ? ' · ' + esc(x.g.nome) : ''}</div>
    <div class="tags"><span class="tag ${x.sentido === 'retorno' ? 'am' : ''}">${x.sentido === 'retorno' ? 'Retorno' : 'Ida'}</span>
      ${meu ? `<span class="tag">${x.status === 'ativo' ? 'Ativa' : 'Encerrada'}</span>` : ''}</div></a>`;
  V.innerHTML = `${abasParceiros('rotas')}<a class="btn full" href="#rotas/nova">Anunciar rota ou vaga no caminhão</a>
    <h3 class="sec-t">Minhas rotas</h3>
    ${m.length ? m.map(x => card(x, true)).join('') : '<div class="vazio">Anuncie de onde sai e para onde volta. O GF mostra os pedidos que cabem no caminho.</div>'}
    <h3 class="sec-t">Vagas na rede</h3>
    <p style="color:var(--cinza);font-size:15px;margin-top:0">Colegas com espaço no caminhão. Abra a vaga para mandar um veículo ou chamar o colega.</p>
    ${r.length ? r.map(x => card(x, false)).join('') : '<div class="vazio">Nenhuma vaga anunciada por colegas agora.</div>'}`;
  ligaAbasParceiros();
}
function abasParceiros(atual) { return chips('parc', [['rotas', 'Vagas em rotas'], ['caminhoes', 'Caminhões cedidos']], atual); }
function ligaAbasParceiros() { ligaChips('parc', v => { location.hash = v; }); }
async function botaoParceiro(tipo, id, msg) {
  const bt = $('#btZapParc'); if (!bt) return;
  bt.onclick = () => comBotao(bt, async () => {
    try {
      const c = await rpc('gf_falar_com_parceiro', { p_tipo: tipo, p_id: id });
      const link = linkZap(c.whatsapp, `Olá ${c.nome.split(' ')[0]}! Sou ${S.perfil.nome}, do GF. ${msg}`);
      if (!link) return toast('O colega não tem WhatsApp válido no cadastro.', true);
      const w = window.open(link, '_blank');
      if (w) { w.opener = null; return; }
      const a = document.createElement('a'); a.className = bt.className; a.href = link; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = 'Abrir conversa no WhatsApp'; bt.replaceWith(a); // navegador bloqueou a janela: o toque no link abre
    } catch (er) { falha(er); }
  });
}
function telaNovaRota() {
  titulo('Anunciar rota');
  if (!aprovado()) { V.innerHTML = blocoProgresso(); return; }
  const agora = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4 + 36e5).toISOString().slice(0, 16);
  V.innerHTML = `<form id="fR" novalidate>
    <div class="seg c2" role="radiogroup" aria-label="Sentido"><label><input type="radio" name="sentido" value="retorno" checked><span>Retorno (voltando)</span></label>
      <label><input type="radio" name="sentido" value="ida"><span>Ida (vaga sobrando)</span></label></div>
    <div class="linha2">
      <div><label for="ro">Saio de</label><input id="ro" name="origem" list="dlCidades" required></div>
      <div><label for="rd">Vou para</label><input id="rd" name="destino" list="dlCidades" value="${esc(S.perfil.cidade)}" required></div>
    </div>
    <label for="rs">Saída</label><input id="rs" name="saida" type="datetime-local" value="${agora}" required>
    <div class="linha2">
      <div><label for="rq">Equipamento livre</label><select id="rq" name="equipamento">${EQUIPAMENTOS.map(e => `<option ${S.perfil.equipamento === e ? 'selected' : ''}>${e}</option>`).join('')}</select></div>
      <div><label for="rv">Vagas</label><input id="rv" name="vagas" type="number" min="1" max="12" value="1" required></div>
    </div>
    <label for="rk">Aceito desviar até</label>
    <select id="rk" name="desvio_km">${DESVIOS.map(k => `<option value="${k}" ${k === DESVIO_PADRAO ? 'selected' : ''}>${k} km da rota</option>`).join('')}</select>
    <p style="color:var(--cinza);font-size:14px;margin:6px 0 0">Quanto você topa sair do caminho para pegar um serviço. O GF só mostra os pedidos dentro desse desvio.</p>
    <label for="rb">Observação (opcional)</label><textarea id="rb" name="obs" maxlength="500" placeholder="Ex.: plataforma livre, aceito até 2 veículos leves"></textarea>
    <button class="btn full" style="margin-top:16px">Anunciar e ver pedidos na rota</button>
  </form>`;
  $('#fR').onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    if (!cidadeOk(d.origem) || !cidadeOk(d.destino)) return toast('Escolha as cidades na lista de sugestões.', true);
    if (d.origem === d.destino) return toast('Origem e destino precisam ser diferentes.', true);
    const vagas = parseInt(d.vagas, 10); if (!(vagas >= 1 && vagas <= 12)) return toast('Vagas entre 1 e 12.', true);
    if (!d.saida) return toast('Informe a saída.', true);
    const desvio = parseInt(d.desvio_km, 10); if (!DESVIOS.includes(desvio)) return toast('Escolha quanto aceita desviar.', true);
    comBotao(e.target.querySelector('button'), async () => {
      try {
        const r = ok(await sb.from('gf_retornos').insert({ guincheiro_id: S.user.id, sentido: d.sentido, origem: d.origem, destino: d.destino,
          saida: new Date(d.saida).toISOString(), equipamento: d.equipamento, vagas, desvio_km: desvio, obs: d.obs.trim() || null }).select('id').single());
        toast('Retorno anunciado.'); S.abaRota = 'caminho'; location.hash = 'rota/' + r.id;
      } catch (er) { falha(er, 'Não foi possível anunciar a rota.'); }
    });
  };
}
// pedidos abertos que cabem no desvio aceito do retorno (do menor para o maior desvio)
function naRotaDe(r, pedidos) {
  const lim = r.desvio_km ?? DESVIO_PADRAO;
  return pedidos.map(p => ({ ...p, desvio: GF_GEO.desvio(r.origem, r.destino, p.origem, p.destino) }))
    .filter(p => p.desvio != null && p.desvio <= lim).sort((a, b) => a.desvio - b.desvio);
}
const ABAS_ROTA = [['retorno', 'Retorno'], ['caminho', 'No caminho'], ['propostas', 'Propostas']];
async function telaRota(id) {
  const r = ok(await sb.from('gf_retornos').select('*, g:gf_perfis!gf_retornos_guincheiro_id_fkey(nome,cidade,empresa)').eq('id', id).maybeSingle());
  if (!r) { V.innerHTML = '<div class="vazio"><h2>Rota não encontrada</h2><a href="#rotas">Voltar</a></div>'; return; }
  titulo(r.origem + ' › ' + r.destino);
  const meu = r.guincheiro_id === S.user.id;
  const lim = r.desvio_km ?? DESVIO_PADRAO;
  const resumo = `<div class="item quente">${trajeto(r.origem, r.destino)}
    <div class="meta">${r.sentido === 'retorno' ? 'Retorno' : 'Ida'} · ${dataHora(r.saida)} · ${esc(r.equipamento)} · ${r.vagas} vaga(s) · ${kmTxt(GF_GEO.km(r.origem, r.destino))}</div>
    <div class="meta">Aceita desviar até <b>${lim} km</b> da rota</div>
    ${!meu && r.g ? `<div class="meta">${esc(r.g.nome)}${r.g.empresa ? ' · ' + esc(r.g.empresa) : ''} · ${esc(r.g.cidade)}</div>` : ''}
    ${r.obs ? `<div class="meta">${esc(r.obs)}</div>` : ''}</div>`;

  if (!meu) {
    V.innerHTML = resumo + (r.status === 'ativo' ? `<div class="acoes"><button class="btn full" id="btMandar">Mandar veículo nessa vaga</button>
      <button class="btn zap full" id="btZapParc">Chamar ${esc((r.g?.nome || 'colega').split(' ')[0])} no WhatsApp</button></div>
      <p style="color:var(--cinza);font-size:14px">“Mandar veículo” abre um repasse já com a rota preenchida. O colega recebe o aviso e manda a proposta; o valor e a entrega vocês combinam pelo WhatsApp.</p>`
      : '<div class="vazio">Esta vaga foi encerrada.</div>');
    if (r.status !== 'ativo') return;
    $('#btMandar').onclick = () => {
      S.prefill = { origem: r.origem, destino: r.destino, data: r.saida.slice(0, 10),
        obs: `Para a vaga de ${r.g?.nome || 'colega'} (${r.origem} › ${r.destino}, saída ${dataHora(r.saida)}).`,
        nota: `Repasse para a vaga de ${r.g?.nome || 'colega'}: ${r.origem} › ${r.destino}, saída ${dataHora(r.saida)}.` };
      location.hash = 'repasse/novo';
    };
    return botaoParceiro('vaga', r.id, `Vi sua vaga ${r.origem} › ${r.destino} (saída ${dataHora(r.saida)}) e tenho um veículo para mandar.`);
  }

  // meu retorno: abas Retorno / No caminho / Propostas
  const aba = ABAS_ROTA.some(([v]) => v === S.abaRota) ? S.abaRota : 'retorno';
  const [abertos, propsR] = await Promise.all([pedidosAbertos(),
    sb.from('gf_propostas').select('id,valor,status,atualizado_em,p:gf_pedidos(id,origem,destino,veiculo,status)')
      .eq('guincheiro_id', S.user.id).gte('atualizado_em', new Date(new Date(r.criado_em).getTime() - 864e5).toISOString())
      .order('atualizado_em', { ascending: false }).limit(100)]);
  const lista = naRotaDe(r, abertos);
  const props = ok(propsR).filter(x => x.p && GF_GEO.desvio(r.origem, r.destino, x.p.origem, x.p.destino) <= lim);
  const nomes = { retorno: 'Retorno', caminho: `No caminho (${lista.length})`, propostas: `Propostas (${props.length})` };
  let html = chips('abaRota', ABAS_ROTA.map(([v]) => [v, nomes[v]]), aba);
  if (aba === 'retorno') {
    html += resumo + `<label for="rkEd">Aceito desviar até</label>
      <select id="rkEd">${DESVIOS.map(k => `<option value="${k}" ${k === lim ? 'selected' : ''}>${k} km da rota</option>`).join('')}</select>
      <div class="acoes"><button class="btn fant full" id="btEnc">${r.status === 'ativo' ? 'Encerrar retorno' : 'Reativar retorno'}</button>
      <button class="btn perigo full" id="btDel">Excluir retorno</button></div>`;
  } else if (aba === 'caminho') {
    html += `<p style="color:var(--cinza);font-size:15px;margin-top:0">Pedidos abertos até ${lim} km fora da sua rota, do menor desvio para o maior. Atualiza sozinho.</p>`
      + (lista.length ? lista.map(p => cardPedidoAberto(p, p.desvio <= 5 ? 'no caminho' : `desvio ~${p.desvio} km`)).join('')
        : `<div class="vazio">Nenhum pedido aberto até ${lim} km da rota agora.<br>Deixe o retorno ativo: novos pedidos aparecem aqui${lim < 100 ? ', ou aumente o desvio na aba Retorno' : ''}.</div>`);
  } else {
    const rot = { enviada: 'Aguardando o cliente', aceita: 'Aceita', recusada: 'Não escolhida', cancelada: 'Retirada' };
    html += `<p style="color:var(--cinza);font-size:15px;margin-top:0">Propostas que você mandou para pedidos nesta rota.</p>`
      + (props.length ? props.map(x => `<a class="item ${x.status === 'aceita' ? 'quente' : ''}" href="#pedido/${x.p.id}">
        ${trajeto(x.p.origem, x.p.destino)}<div class="meta">${esc(x.p.veiculo)} · ${brl(x.valor)} · ${dataHora(x.atualizado_em)}</div>
        <div class="tags"><span class="tag ${x.status === 'aceita' ? 'vd' : x.status === 'recusada' ? 'vm' : ''}">${rot[x.status] || esc(x.status)}</span></div></a>`).join('')
        : '<div class="vazio">Nenhuma proposta ainda. Abra um pedido em “No caminho” e mande seu valor.</div>');
  }
  V.innerHTML = html;
  ligaChips('abaRota', v => { S.abaRota = v; rota(); });
  aoVivo();
  if (aba !== 'retorno') return;
  $('#rkEd').onchange = async e => {
    const el = e.currentTarget, v = parseInt(el.value, 10);
    try { ok(await sb.from('gf_retornos').update({ desvio_km: v }).eq('id', id)); toast(`Desvio de até ${v} km salvo.`); rota(true); }
    catch (er) { el.value = String(lim); falha(er); }
  };
  $('#btEnc').onclick = e => comBotao(e.currentTarget, async () => {
    try { ok(await sb.from('gf_retornos').update({ status: r.status === 'ativo' ? 'encerrado' : 'ativo' }).eq('id', id)); toast('Retorno atualizado.'); rota(); }
    catch (er) { falha(er); }
  });
  $('#btDel').onclick = async () => {
    if (!await perguntar({ titulo: 'Excluir este retorno?', ok: 'Excluir', perigo: true })) return;
    try { ok(await sb.from('gf_retornos').delete().eq('id', id)); toast('Retorno excluído.'); location.hash = 'rotas'; }
    catch (er) { falha(er); }
  };
}
const COBRANCA = { dia: 'por dia', viagem: 'por viagem', km: 'por km', combinar: 'a combinar' };
const precoCaminhao = x => x.valor ? `${brl(x.valor)} ${COBRANCA[x.cobranca]}` : 'Valor a combinar';
const periodoCaminhao = x => `de ${dataCurta(x.disponivel_de)}${x.disponivel_ate ? ' até ' + dataCurta(x.disponivel_ate) : ' em diante'}`;
async function telaCaminhoes() {
  titulo('Caminhões cedidos');
  if (!aprovado()) { V.innerHTML = blocoProgresso(); return; }
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const [minhas, rede] = await Promise.all([
    sb.from('gf_caminhoes').select('*').eq('guincheiro_id', S.user.id).order('criado_em', { ascending: false }).limit(50),
    sb.from('gf_caminhoes').select('*, g:gf_perfis!gf_caminhoes_guincheiro_id_fkey(nome,cidade)').neq('guincheiro_id', S.user.id)
      .eq('status', 'ativo').or(`disponivel_ate.is.null,disponivel_ate.gte.${hoje}`).limit(100)]);
  const m = ok(minhas);
  const r = ok(rede).map(x => ({ ...x, dist: x.cidade === S.perfil.cidade ? 0 : GF_GEO.km(S.perfil.cidade, x.cidade) }))
    .sort((a, b) => (a.dist ?? 9999) - (b.dist ?? 9999));
  const card = (x, meu) => `<a class="item ${x.status === 'ativo' ? 'quente' : ''}" href="#caminhao/${x.id}">
    <div class="tit">${esc(x.equipamento)} em ${esc(x.cidade)}</div>
    <div class="meta">${periodoCaminhao(x)} · atende até ${x.raio_km} km${!meu && x.g ? ' · ' + esc(x.g.nome) : ''}${!meu && x.dist ? ' · ' + kmTxt(x.dist) + ' de você' : ''}</div>
    <div class="tags"><span class="tag ${x.com_motorista ? 'az' : 'am'}">${x.com_motorista ? 'Com motorista' : 'Só o caminhão'}</span>
      <span class="tag">${precoCaminhao(x)}</span>${meu ? `<span class="tag">${x.status === 'ativo' ? 'Ativo' : 'Encerrado'}</span>` : ''}</div></a>`;
  V.innerHTML = `${abasParceiros('caminhoes')}<a class="btn full" href="#caminhoes/novo">Ceder meu caminhão</a>
    <h3 class="sec-t">Meus caminhões cedidos</h3>
    ${m.length ? m.map(x => card(x, true)).join('') : '<div class="vazio">Caminhão parado? Deixe à disposição de colegas da região, com ou sem motorista.</div>'}
    <h3 class="sec-t">Disponíveis na rede</h3>
    <p style="color:var(--cinza);font-size:15px;margin-top:0">Caminhões de colegas, do mais perto ao mais longe de ${esc(S.perfil.cidade)}.</p>
    ${r.length ? r.map(x => card(x, false)).join('') : '<div class="vazio">Nenhum caminhão cedido por colegas agora.</div>'}`;
  ligaAbasParceiros();
}
function telaNovoCaminhao() {
  titulo('Ceder caminhão');
  if (!aprovado()) { V.innerHTML = blocoProgresso(); return; }
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  V.innerHTML = `<p style="color:var(--cinza);margin-top:0">Seu caminhão fica visível só para guincheiros aprovados. Quem tiver interesse chama você no WhatsApp e vocês combinam tudo direto.</p>
  <form id="fC" novalidate>
    <div class="seg c2" role="radiogroup" aria-label="Motorista"><label><input type="radio" name="motorista" value="sim" checked><span>Com motorista</span></label>
      <label><input type="radio" name="motorista" value="nao"><span>Só o caminhão</span></label></div>
    <div class="linha2">
      <div><label for="cc">Cidade do caminhão</label><input id="cc" name="cidade" list="dlCidades" value="${esc(S.perfil.cidade)}" required></div>
      <div><label for="cr">Atende até</label><select id="cr" name="raio_km">${[50, 100, 200, 300, 500].map(k => `<option value="${k}" ${k === 100 ? 'selected' : ''}>${k} km</option>`).join('')}</select></div>
    </div>
    <label for="ce">Equipamento</label><select id="ce" name="equipamento">${EQUIPAMENTOS.map(e => `<option ${S.perfil.equipamento === e ? 'selected' : ''}>${e}</option>`).join('')}</select>
    <div class="linha2">
      <div><label for="cd">Disponível a partir de</label><input id="cd" name="de" type="date" min="${hoje}" value="${hoje}" required></div>
      <div><label for="ca">Até (opcional)</label><input id="ca" name="ate" type="date" min="${hoje}"></div>
    </div>
    <div class="linha2">
      <div><label for="cv">Valor (opcional)</label><input id="cv" name="valor" inputmode="decimal" placeholder="Ex.: 600"></div>
      <div><label for="cb">Cobrança</label><select id="cb" name="cobranca">${['dia', 'viagem', 'km'].map(v => `<option value="${v}">${COBRANCA[v]}</option>`).join('')}</select></div>
    </div>
    <label for="co">Observação (opcional)</label><textarea id="co" name="obs" maxlength="500" placeholder="Ex.: caminhão revisado, motorista com experiência em pesados, combustível por conta de quem pega"></textarea>
    <button class="btn full" style="margin-top:16px">Ceder caminhão para a rede</button>
  </form>`;
  $('#fC').onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    if (!cidadeOk(d.cidade)) return toast('Escolha a cidade na lista de sugestões.', true);
    if (!d.de) return toast('Informe a partir de quando.', true);
    if (d.ate && d.ate < d.de) return toast('A data final precisa ser depois da inicial.', true);
    const valor = d.valor.trim() ? valorDigitado(d.valor) : null;
    if (d.valor.trim() && !(valor >= 1 && valor <= 100000)) return toast('Valor inválido. Deixe em branco para combinar.', true);
    comBotao(e.target.querySelector('button'), async () => {
      try {
        const r = ok(await sb.from('gf_caminhoes').insert({ guincheiro_id: S.user.id, cidade: d.cidade, raio_km: Number(d.raio_km), equipamento: d.equipamento,
          com_motorista: d.motorista === 'sim', disponivel_de: d.de, disponivel_ate: d.ate || null, valor, cobranca: valor ? d.cobranca : 'combinar',
          obs: d.obs.trim() || null }).select('id').single());
        toast('Caminhão disponível para a rede.'); location.hash = 'caminhao/' + r.id;
      } catch (er) { falha(er, 'Não foi possível anunciar o caminhão.'); }
    });
  };
}
async function telaCaminhao(id) {
  const x = ok(await sb.from('gf_caminhoes').select('*, g:gf_perfis!gf_caminhoes_guincheiro_id_fkey(nome,cidade,empresa)').eq('id', id).maybeSingle());
  if (!x) { V.innerHTML = '<div class="vazio"><h2>Anúncio não encontrado</h2><a href="#caminhoes">Voltar</a></div>'; return; }
  titulo('Caminhão cedido');
  const meu = x.guincheiro_id === S.user.id;
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const vale = x.status === 'ativo' && (!x.disponivel_ate || x.disponivel_ate >= hoje);
  V.innerHTML = `<div class="item quente destaque">
    <div class="tit">${esc(x.equipamento)} em ${esc(x.cidade)}</div>
    <div class="meta">${periodoCaminhao(x)} · atende até ${x.raio_km} km</div>
    <div class="tags"><span class="tag ${x.com_motorista ? 'az' : 'am'}">${x.com_motorista ? 'Com motorista' : 'Só o caminhão'}</span><span class="tag">${precoCaminhao(x)}</span>
      ${vale ? '' : '<span class="tag vm">Encerrado</span>'}</div>
    ${!meu && x.g ? `<div class="meta">${esc(x.g.nome)}${x.g.empresa ? ' · ' + esc(x.g.empresa) : ''} · ${esc(x.g.cidade)}</div>` : ''}
    ${x.obs ? `<div class="meta">${esc(x.obs)}</div>` : ''}</div>
    ${meu ? `<div class="acoes"><button class="btn fant full" id="btEnc">${x.status === 'ativo' ? 'Encerrar anúncio' : 'Reativar anúncio'}</button>
      <button class="btn perigo full" id="btDel">Excluir anúncio</button></div>
      <p style="color:var(--cinza);font-size:14px">Você recebe um aviso quando um colega pedir o contato.</p>`
    : vale ? `<button class="btn zap full" id="btZapParc">Chamar ${esc((x.g?.nome || 'colega').split(' ')[0])} no WhatsApp</button>
      <p style="color:var(--cinza);font-size:14px">Valor, combustível, seguro e entrega do caminhão são combinados entre vocês. O GF só aproxima os parceiros.</p>`
    : '<div class="vazio">Este anúncio foi encerrado.</div>'}`;
  if (!meu) return vale && botaoParceiro('caminhao', x.id, `Vi seu caminhão (${x.equipamento}, ${x.cidade}) cedido na rede. Ainda está disponível?`);
  $('#btEnc').onclick = e => comBotao(e.currentTarget, async () => {
    try { ok(await sb.from('gf_caminhoes').update({ status: x.status === 'ativo' ? 'encerrado' : 'ativo' }).eq('id', id)); toast('Anúncio atualizado.'); rota(); }
    catch (er) { falha(er); }
  });
  $('#btDel').onclick = async () => {
    if (!await perguntar({ titulo: 'Excluir este anúncio?', ok: 'Excluir', perigo: true })) return;
    try { ok(await sb.from('gf_caminhoes').delete().eq('id', id)); toast('Anúncio excluído.'); location.hash = 'caminhoes'; }
    catch (er) { falha(er); }
  };
}
const ABAS_SERV = [['andamento', 'Em andamento'], ['financeiro', 'Financeiro e OS'], ['historico', 'Histórico'], ['propostas', 'Propostas'], ['antecipar', 'Antecipar']];
async function telaServicos() {
  titulo('Meus serviços');
  const aba = decodeURIComponent(location.hash).split('/')[1] || 'andamento';
  const f = S.filtros.servicos ||= { dias: '30' };
  if (aba === 'antecipar') return telaAntecipar();
  if (aba === 'financeiro') return telaFinanceiro();
  let html = chips('aba', ABAS_SERV, aba);
  if (aba === 'propostas') {
    const d = ok(await sb.from('gf_propostas').select('*, p:gf_pedidos(id,origem,destino,veiculo,status)').eq('guincheiro_id', S.user.id)
      .order('atualizado_em', { ascending: false }).limit(100));
    const rot = { enviada: 'Aguardando o cliente', aceita: 'Aceita', recusada: 'Não escolhida', cancelada: 'Retirada' };
    html += d.length ? d.map(x => `<a class="item ${x.status === 'aceita' ? 'quente' : ''}" href="#pedido/${x.p?.id}">
      ${trajeto(x.p?.origem, x.p?.destino)}<div class="meta">${esc(x.p?.veiculo)} · ${brl(x.valor)} · ${dataHora(x.atualizado_em)}</div>
      <div class="tags"><span class="tag ${x.status === 'aceita' ? 'vd' : x.status === 'recusada' ? 'vm' : ''}">${rot[x.status]}</span></div></a>`).join('')
      : '<div class="vazio"><h2>Nenhuma proposta ainda</h2><a href="#buscar">Ver pedidos abertos</a></div>';
  } else {
    const d = ok(await sb.from('gf_pedidos').select('id,origem,destino,veiculo,veiculo_tipo,status,valor_combinado,aceito_em,concluido_em,nota,criado_em')
      .eq('prestador_id', S.user.id).order('atualizado_em', { ascending: false }).limit(300));
    if (aba === 'andamento') {
      const at = d.filter(p => ATIVOS.includes(p.status));
      html += at.length ? at.map(p => `<div class="item quente"><a href="#pedido/${p.id}" style="color:inherit;text-decoration:none">
        ${trajeto(p.origem, p.destino)}<div class="meta">${esc(p.veiculo)} · ${brl(p.valor_combinado)}</div>
        <div class="tags">${tagStatus(p.status)}</div></a>
        <button class="btn full" style="margin-top:12px" data-av="${p.id}" data-st="${PROXIMO[p.status]}">${ACAO_PRESTADOR[p.status]}</button></div>`).join('')
        : '<div class="vazio">Nenhum serviço em andamento.<br>Quando um cliente aceitar sua proposta, ele aparece aqui.</div>';
    } else {
      const conc = d.filter(p => p.status === 'concluido' && dentroDoPeriodo(p.concluido_em || p.criado_em, Number(f.dias)));
      const notas = conc.filter(p => p.nota);
      html += chips('dias', [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['0', 'Tudo']], f.dias) +
        `<div class="resumo"><div><b>${conc.length}</b>serviços concluídos</div><div><b>${brl(totalRegistrado(conc))}</b>valores registrados</div>
          <div><b>${notas.length ? (notas.reduce((s, p) => s + p.nota, 0) / notas.length).toFixed(1) : '–'}</b>nota média</div><div><b>R$ 0,00</b>pago pelo GF</div></div>
        <p class="aviso" style="font-size:15px"><b>Valor registrado</b> é o combinado com o cliente na proposta aceita. O pagamento é acertado direto entre vocês: o GF não processa nem garante pagamentos nesta fase.</p>` +
        (conc.length ? conc.map(p => `<div class="item"><a href="#pedido/${p.id}" style="color:inherit;text-decoration:none">${trajeto(p.origem, p.destino)}
          <div class="meta">${esc(p.veiculo)} · ${dataHora(p.concluido_em)} · ${brl(p.valor_combinado)} registrado${p.nota ? ' · ' + '★'.repeat(p.nota) : ''}</div></a></div>`).join('')
          : '<div class="vazio">Nenhum serviço concluído neste período.</div>');
    }
  }
  V.innerHTML = html;
  ligaChips('aba', v => location.hash = 'servicos/' + v);
  ligaChips('dias', v => { f.dias = v; rota(); });
  V.querySelectorAll('[data-av]').forEach(b => b.onclick = () => avancar(b, b.dataset.av, b.dataset.st));
  if (aba === 'andamento') aoVivo();
}
// avança a etapa do serviço (guincheiro), com confirmação
async function avancar(bt, pedidoId, novo) {
  const txt = { a_caminho: 'Confirmar que saiu para o atendimento?', no_local: 'Confirmar que chegou no local?',
    em_transporte: 'Confirmar que o veículo está carregado?', concluido: 'Confirmar que entregou o veículo no destino?' }[novo];
  if (!await perguntar({ titulo: txt, texto: 'O cliente acompanha cada etapa no app.', ok: 'Confirmar' })) return;
  comBotao(bt, async () => {
    try { await rpc('gf_atualizar_status', { p_pedido: pedidoId, p_status: novo, p_detalhe: null }); toast('Atualizado: ' + STATUS[novo] + '.'); rota(); contadores(); }
    catch (er) { falha(er); }
  });
}
// ───────────── antecipação de recebíveis (parceira JK Invest; o GF só encaminha) ─────────────
function blocoAntecipar() {
  return `<a class="item quente antecipa" href="#servicos/antecipar"><div class="tit">Fez o serviço? Receba na hora.</div>
    <div class="meta">Antecipe o que você tem a receber de seguradora, empresa, cartão ou Pix a prazo com a ${ANTECIPACAO.parceira}. Dinheiro em até 3 horas após a aprovação.</div>
    <div class="tags"><span class="tag az">Antecipar recebíveis ›</span></div></a>`;
}
async function telaAntecipar() {
  titulo('Antecipar recebíveis');
  const d = ok(await sb.from('gf_antecipacoes').select('*').eq('guincheiro_id', S.user.id).order('criado_em', { ascending: false }).limit(50));
  const op = o => Object.entries(o).map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
  const amanha = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const tagAnt = st => `<span class="tag ${st === 'aprovado' ? 'vd' : st === 'recusado' || st === 'cancelado' ? 'vm' : 'am'}">${esc(ANTECIPACAO.status[st])}</span>`;
  V.innerHTML = `${chips('aba', ABAS_SERV, 'antecipar')}
  <div class="aviso"><b>Receba na hora o que você já trabalhou.</b> Serviço feito para seguradora, assistência, empresa, no cartão ou no Pix a prazo? A ${ANTECIPACAO.parceira}, securitizadora parceira do GF, antecipa o valor e o dinheiro cai em até 3 horas após a aprovação.
    <br><br>Pessoa física, MEI ou empresa podem pedir. A taxa vem na proposta, antes de você aceitar. <b>Valores pagos por TED não podem ser antecipados.</b></div>
  <form id="fA" novalidate>
    <label for="av">Quanto você tem a receber (R$)</label><input id="av" name="valor" inputmode="decimal" placeholder="Ex.: 1.500,00" required>
    <label for="apt">Quem vai pagar</label><select id="apt" name="pagador_tipo">${op(ANTECIPACAO.pagador)}</select>
    <label for="apn">Nome de quem paga</label><input id="apn" name="pagador_nome" maxlength="120" placeholder="Ex.: nome da seguradora ou empresa" required>
    <label for="af">Como vai ser pago</label><select id="af" name="forma">${op(ANTECIPACAO.forma)}</select>
    <label for="avc">Data em que você receberia</label><input id="avc" name="vencimento" type="date" min="${amanha}" required>
    <label for="ap">Você recebe como</label><select id="ap" name="pessoa">${op(ANTECIPACAO.pessoa)}</select>
    <label for="ao">Observação (opcional)</label><textarea id="ao" name="observacao" maxlength="500" placeholder="Ex.: número da nota ou do atendimento"></textarea>
    <label class="chk" style="margin-top:16px"><input type="checkbox" name="consentimento" value="1"><span>Autorizo o GF a enviar estes dados, meu nome e meu WhatsApp para a ${ANTECIPACAO.parceira} analisar a antecipação.</span></label>
    <button class="btn full" style="margin-top:16px">Pedir antecipação</button>
    <p style="color:var(--cinza);font-size:13px;margin:10px 0 0">O GF encaminha seu pedido e acompanha com você. A análise, a taxa e o pagamento são feitos pela ${ANTECIPACAO.parceira}.</p>
  </form>
  <h3 class="sec-t">Meus pedidos de antecipação</h3>
  ${d.length ? d.map(a => `<div class="item"><div style="display:flex;justify-content:space-between;gap:8px"><b class="valor" style="font-size:24px">${brl(a.valor)}</b>${tagAnt(a.status)}</div>
    <div class="meta">${esc(a.pagador_nome)} · ${esc(ANTECIPACAO.forma[a.forma])} · receberia em ${dataCurta(a.vencimento)}</div>
    <div class="meta">Pedido em ${dataHora(a.criado_em)}</div>
    ${a.nota_admin ? `<p style="margin:8px 0 0"><b>GF:</b> ${esc(a.nota_admin)}</p>` : ''}
    ${['recebido', 'enviado'].includes(a.status) ? `<button class="btn perigo peq" style="margin-top:10px" data-cant="${a.id}">Cancelar pedido</button>` : ''}</div>`).join('')
    : '<div class="vazio">Nenhum pedido ainda.</div>'}`;
  ligaChips('aba', v => location.hash = 'servicos/' + v);
  $('#fA').onsubmit = e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    const valor = valorDigitado(f.valor);
    if (!(valor > 0)) return toast('Informe o valor a receber.', true);
    if (f.pagador_nome.trim().length < 2) return toast('Informe quem vai pagar.', true);
    if (!f.vencimento || f.vencimento < amanha) return toast('Informe uma data de recebimento futura.', true);
    if (!f.consentimento) return toast('Marque a autorização para enviar seus dados à ' + ANTECIPACAO.parceira + '.', true);
    comBotao(e.target.querySelector('button'), async () => {
      try {
        await rpc('gf_pedir_antecipacao', { p: { ...f, valor, consentimento: true } });
        toast('Pedido enviado. A ' + ANTECIPACAO.parceira + ' vai falar com você pelo WhatsApp.'); rota();
      } catch (er) { falha(er); }
    });
  };
  V.querySelectorAll('[data-cant]').forEach(b => b.onclick = async () => {
    if (!await perguntar({ titulo: 'Cancelar este pedido de antecipação?', ok: 'Cancelar pedido', perigo: true })) return;
    try { await rpc('gf_cancelar_antecipacao', { p_id: b.dataset.cant }); toast('Pedido cancelado.'); rota(); } catch (er) { falha(er); }
  });
}
// vistoria do atendimento: fazer (guincheiro) ou ver o termo (os dois)
async function blocoVistoria(p, papel) {
  let vs = []; try { vs = ok(await sb.from('gf_vistorias').select('id,tipo,feita_em').eq('pedido_id', p.id)); } catch { /* tabela ainda não publicada */ }
  const de = t => vs.find(v => (v.tipo || 'retirada') === t);
  const pend = papel === 'prestador' && typeof vistPendentes === 'function' ? await vistPendentes() : [];
  const temPend = t => pend.some(x => x.pedido_id === p.id && (x.dados?.tipo || 'retirada') === t);
  const nome = { retirada: 'retirada', entrega: 'entrega' };
  let html = '';
  for (const t of ['retirada', 'entrega']) {
    const v = de(t);
    if (v) { html += `<a class="vs-cta feita" href="#vistoria/${v.id}"><b>Vistoria de ${nome[t]}</b><span>Fotos, avarias e assinatura · ${dataHora(v.feita_em)}</span></a>`; continue; }
    if (papel !== 'prestador') continue;
    const pode = t === 'retirada' ? ['aceito', 'a_caminho', 'no_local', 'em_transporte'].includes(p.status)
      : p.status === 'em_transporte' && de('retirada');
    if (!pode) continue;
    const href = `#vistoria/nova/${p.id}${t === 'entrega' ? '/entrega' : ''}`;
    html += temPend(t) ? `<a class="vs-cta" href="${href}"><b>Vistoria de ${nome[t]} salva no celular</b><span>Será enviada quando o sinal voltar. Toque para enviar agora.</span></a>`
      : t === 'retirada' ? `<a class="vs-cta fazer" href="${href}"><b>Fazer vistoria do veículo</b><span>Fotos, avarias e assinatura do cliente. Protege você contra reclamação de dano.</span></a>`
      : `<a class="vs-cta fazer" href="${href}"><b>Fazer vistoria de entrega</b><span>No destino, antes de descarregar: prova de que o veículo chegou como saiu.</span></a>`;
  }
  return html;
}
// "radar" do pedido aberto: mostra que a rede está vendo, sem inventar números
function radarPedido(p, alc, nProps) {
  const min = Math.max(1, Math.round((Date.now() - new Date(p.criado_em)) / 6e4));
  const quando = min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dia(s)`;
  const av = alc?.avisados || 0;
  if (!nProps && p.despacho_ate && new Date(p.despacho_ate) > Date.now()) {
    const s = Math.round((new Date(p.despacho_ate) - Date.now()) / 1000);
    return `<div class="radar urg"><div class="pulso" aria-hidden="true"><i></i><i></i><i></i></div><div><b>Chamado urgente na rede</b>
      <span>${av ? `Alarme tocando para ${av} guincheiro${av > 1 ? 's' : ''}` : 'Alarme tocando para os guincheiros disponíveis'}. O primeiro que aceitar ${reais(p.valor_oferecido)} leva.</span>
      <span>Faltam ~${Math.max(1, Math.ceil(s / 60))} min. Depois, segue recebendo propostas.</span></div></div>`;
  }
  return `<div class="radar ${nProps ? 'com' : ''}"><div class="pulso" aria-hidden="true"><i></i><i></i><i></i></div>
    <div><b>${nProps ? `${nProps} proposta${nProps > 1 ? 's' : ''} recebida${nProps > 1 ? 's' : ''}` : 'Procurando guincheiros…'}</b>
    <span>${av ? `Avisamos ${av} guincheiro${av > 1 ? 's' : ''} da rede no celular` : 'Seu pedido está visível para os guincheiros da rede'} · publicado ${quando}.</span>
    ${!nProps ? `<span>${alc?.minutos_tipicos ? `A primeira proposta costuma chegar em ~${alc.minutos_tipicos} min. ` : ''}Você recebe um aviso quando chegar.</span>` : ''}</div></div>`;
}
// ───────────────────────── detalhe do pedido ─────────────────────────
function linhaDoTempo(p) {
  if (p.status === 'cancelado') return `<div class="aviso"><b>Pedido cancelado.</b>${p.cancelado_motivo ? ' Motivo: ' + esc(p.cancelado_motivo) : ''}</div>`;
  const i = ETAPAS.indexOf(p.status);
  return `<ol class="passos" aria-label="Andamento">${ETAPAS.map((s, k) =>
    `<li class="${k < i || p.status === 'concluido' ? 'feito' : k === i ? 'atual' : ''}" ${k === i ? 'aria-current="step"' : ''}>${esc(STATUS[s])}</li>`).join('')}</ol>`;
}
async function botaoContato(p, papel) {
  try {
    const c = await rpc('gf_contato', { p_pedido: p.id });
    const msg = papel === 'cliente'
      ? `Olá ${c.nome}! Aceitei sua proposta no GF: ${p.origem} › ${p.destino}, ${p.veiculo}, ${brl(p.valor_combinado)}.`
      : `Olá ${c.nome}! Sou ${S.perfil.nome}, do GF. Vamos combinar o serviço ${p.origem} › ${p.destino} (${p.veiculo})?`;
    return `<a class="btn zap full" style="margin-top:12px" target="_blank" rel="noopener" href="${linkZap(c.whatsapp, msg)}">Chamar ${esc(c.nome.split(' ')[0])} no WhatsApp</a>
      ${papel === 'cliente' && c.placa ? `<p style="color:var(--cinza);font-size:14px;margin:8px 0 0">Placa do caminhão: <b style="color:var(--branco)">${esc(c.placa)}</b></p>` : ''}`;
  } catch (e) { return `<p style="color:var(--cinza)">${esc(mensagemErro(e))}</p>`; }
}
async function historico(id) {
  const ev = ok(await sb.from('gf_eventos').select('*').eq('pedido_id', id).order('criado_em', { ascending: false }).limit(50));
  const nome = { criado: 'Pedido criado', proposta: 'Proposta recebida', proposta_retirada: 'Proposta retirada', desistencia: 'Guincheiro desistiu',
    avaliacao: 'Serviço avaliado', ocorrencia: 'Ocorrência aberta' };
  return ev.length ? `<h3 class="sec-t">Histórico</h3><ul class="historico">${ev.map(e => `<li><time>${dataHora(e.criado_em)}</time>
    ${esc(e.tipo === 'status' ? STATUS[e.status_novo] || e.status_novo : nome[e.tipo] || e.tipo)}${e.detalhe ? ' · ' + esc(e.detalhe) : ''}</li>`).join('')}</ul>` : '';
}
async function telaPedido(id) {
  const p = ok(await sb.from('gf_pedidos').select('*, autor:gf_perfis!gf_pedidos_autor_id_fkey(nome,cidade,empresa), prestador:gf_perfis!gf_pedidos_prestador_id_fkey(nome,cidade,empresa,equipamento)')
    .eq('id', id).maybeSingle());
  if (!p) { titulo('Pedido'); V.innerHTML = '<div class="vazio"><h2>Pedido não encontrado</h2>Ele pode ter sido fechado com outro guincheiro.<br><a href="#inicio">Voltar ao início</a></div>'; return; }
  titulo(p.tipo === 'repasse' ? 'Repasse' : 'Pedido');
  const papel = p.autor_id === S.user.id ? 'cliente' : p.prestador_id === S.user.id ? 'prestador' : 'outro';
  const km = GF_GEO.km(p.origem, p.destino);
  let html = `<div class="item quente destaque">${trajeto(p.origem, p.destino)}
    <div class="meta">${esc(VEICULO[p.veiculo_tipo] || '')} · ${esc(p.veiculo)}${p.placa && papel !== 'outro' ? ' · ' + esc(p.placa) : ''} · ${esc(CONDICAO[p.condicao] || p.condicao)}</div>
    ${p.status === 'aberto' ? `<div class="oferta">${p.valor_oferecido ? `<b>${reais(p.valor_oferecido)}</b><span>${papel === 'cliente' ? 'valor que você ofereceu' : 'valor oferecido'}</span>` : '<b>A combinar</b><span>os guincheiros mandam propostas</span>'}</div>` : ''}
    <div class="meta">${dataCurta(p.data_servico)}${km ? ' · trajeto ' + kmTxt(km) : ''}${papel !== 'cliente' && p.autor ? ' · pedido por ' + esc(p.autor.nome.split(' ')[0]) : ''}</div>
    ${p.obs ? `<div class="meta">${esc(p.obs)}</div>` : ''}
    <div class="tags">${p.tipo === 'repasse' ? '<span class="tag am">Repasse</span>' : ''}${tagStatus(p.status)}</div>
    <div id="mapa" role="img" aria-label="Mapa aproximado de ${esc(p.origem)} até ${esc(p.destino)}"></div>
    <a class="btn fant full" style="margin-top:10px" target="_blank" rel="noopener" href="${linkMaps(p.origem, p.destino)}">Ver rota no Google Maps</a></div>
    <!--radar-->${papel !== 'outro' ? linhaDoTempo(p) : ''}`;

  if (papel === 'cliente') {
    if (p.status === 'aberto') {
      const props = ok(await sb.from('gf_propostas').select('*, g:gf_perfis!gf_propostas_guincheiro_id_fkey(nome,cidade,equipamento,empresa,capacidade)')
        .eq('pedido_id', id).eq('status', 'enviada').order('valor'));
      const rep = props.length ? ok(await sb.rpc('gf_reputacao', { p_ids: props.map(x => x.guincheiro_id) })) : [];
      const repDe = gid => rep.find(r => r.perfil_id === gid);
      let alc = null; try { alc = await rpc('gf_alcance_pedido', { p_pedido: id }); } catch { /* função ainda não publicada */ }
      html = html.replace('<!--radar-->', radarPedido(p, alc, props.length));
      html += `<h3 class="sec-t">Propostas (${props.length})</h3>` + (props.length ? props.map(x => {
        const r = repDe(x.guincheiro_id);
        return `<div class="prop"><div class="valor">${brl(x.valor)}</div>
          ${p.valor_oferecido ? `<span class="tag ${Number(x.valor) === Number(p.valor_oferecido) ? 'vd' : 'am'}" style="margin-bottom:6px">${Number(x.valor) === Number(p.valor_oferecido) ? 'Aceitou o seu valor' : 'Contraproposta'}</span>` : ''}
          <div><b>${esc(x.g?.nome || 'Guincheiro')}</b>${x.g?.empresa ? ' · ' + esc(x.g.empresa) : ''}</div>
          <div style="color:var(--cinza);font-size:15px">${esc(x.g?.cidade || '')} · ${esc(x.g?.equipamento || '')}${x.prazo ? ' · chega ' + esc(x.prazo) : ''}</div>
          <div style="color:var(--cinza);font-size:15px">${r ? `★ ${r.media ?? '–'} · ${r.concluidos} serviço${r.concluidos > 1 ? 's' : ''} pelo GF` : 'Novo no GF'}</div>
          ${x.mensagem ? `<div style="margin-top:6px">${esc(x.mensagem)}</div>` : ''}
          <button class="btn full" style="margin-top:12px" data-ac="${x.id}" data-v="${x.valor}">Aceitar esta proposta</button></div>`;
      }).join('') : '<div class="vazio">As propostas aparecem aqui, da mais barata para a mais cara. Esta tela atualiza sozinha.</div>');
    } else if (p.prestador_id) {
      html += `<h3 class="sec-t">Seu guincheiro</h3><div class="prop"><div class="valor">${brl(p.valor_combinado)}</div>
        <div><b>${esc(p.prestador?.nome || '')}</b>${p.prestador?.empresa ? ' · ' + esc(p.prestador.empresa) : ''}</div>
        <div style="color:var(--cinza);font-size:15px">${esc(p.prestador?.cidade || '')} · ${esc(p.prestador?.equipamento || '')}</div>
        <p style="color:var(--cinza);font-size:14px;margin:8px 0 0">Valor combinado na proposta (registrado).${p.pagamento_status === 'processado' ? '' : ' Pague pelo app ou direto ao guincheiro.'}</p>
        ${await blocoPagamento(p, 'cliente')}
        ${p.status !== 'concluido' ? await botaoContato(p, 'cliente') : ''}</div>`;
      if (p.status === 'em_transporte') html += '<button class="btn full" style="margin-top:14px" id="btReceb">Recebi o veículo</button>';
    }
    if (p.prestador_id) html += await blocoAcompanhamento(p, 'cliente');
    if (p.prestador_id && ['aceito', 'a_caminho', 'no_local', 'em_transporte'].includes(p.status)) html += await blocoLocal(p);
    if (p.prestador_id) html += await blocoVistoria(p, 'cliente');
    html += await blocoChat(p);
    if (p.status === 'concluido') {
      html += p.nota ? `<h3 class="sec-t">Sua avaliação</h3><p style="font-size:22px;margin:0;color:var(--placa)">${'★'.repeat(p.nota)}${'☆'.repeat(5 - p.nota)}</p>${p.avaliacao_comentario ? `<p>${esc(p.avaliacao_comentario)}</p>` : ''}`
        : `<h3 class="sec-t">Como foi o serviço?</h3><form id="fAv"><div class="seg c5" role="radiogroup" aria-label="Nota">${[1, 2, 3, 4, 5].map(n =>
          `<label><input type="radio" name="nota" value="${n}" required><span>${n}★</span></label>`).join('')}</div>
          <label for="avc">Comentário (opcional)</label><textarea id="avc" name="comentario" maxlength="500"></textarea>
          <button class="btn full" style="margin-top:12px">Enviar avaliação</button></form>`;
    }
    if (['aberto', 'aceito', 'a_caminho'].includes(p.status)) html += '<button class="btn perigo full" style="margin-top:18px" id="btCanc">Cancelar pedido</button>';
  } else if (papel === 'prestador') {
    html += await blocoAcompanhamento(p, 'prestador');
    html += await blocoVistoria(p, 'prestador');
    html += `<div class="prop"><div class="valor">${brl(p.valor_combinado)}</div><div style="color:var(--cinza);font-size:15px">Valor combinado (registrado).${p.pagamento_status === 'processado' ? '' : ' Pagamento pelo app ou direto com o cliente.'}</div>
      ${await blocoPagamento(p, 'prestador')}
      ${p.status !== 'concluido' ? await botaoContato(p, 'prestador') : ''}</div>
      ${PROXIMO[p.status] ? `<button class="btn full" style="margin-top:14px;min-height:64px;font-size:20px" id="btAv">${ACAO_PRESTADOR[p.status]}</button>` : ''}
      ${['aceito', 'a_caminho'].includes(p.status) ? '<button class="btn perigo full" style="margin-top:12px" id="btDesist">Não vou conseguir atender</button>' : ''}`;
    if (p.nota) html += `<p style="color:var(--placa);font-size:20px">Avaliação do cliente: ${'★'.repeat(p.nota)}</p>${p.avaliacao_comentario ? `<p>${esc(p.avaliacao_comentario)}</p>` : ''}`;
    html += await blocoChat(p);
  } else {
    const mine = ok(await sb.from('gf_propostas').select('*').eq('pedido_id', id).eq('guincheiro_id', S.user.id).maybeSingle());
    const rot = { enviada: 'Aguardando o cliente', aceita: 'Aceita', recusada: 'Não escolhida', cancelada: 'Retirada' };
    if (mine && (mine.status !== 'cancelada' || p.status !== 'aberto')) {
      html += `<h3 class="sec-t">Sua proposta</h3><div class="prop"><div class="valor">${brl(mine.valor)}</div>
        <span class="tag ${mine.status === 'recusada' ? 'vm' : ''}">${rot[mine.status]}</span></div>`;
    }
    if (p.status === 'aberto' && ehGuincho() && aprovado() && (!mine || mine.status !== 'aceita')) {
      html += blocoCusto(p);
      const ed = mine?.status === 'enviada';
      const vo = p.valor_oferecido;
      if (vo && !ed) html += `<button class="btn full grande" id="btAceitaValor" style="margin-top:14px">Aceitar por ${reais(vo)}</button>
        <p style="color:var(--cinza);font-size:13.5px;text-align:center;margin:8px 0 0">Ou negocie outro valor abaixo. Quem pediu escolhe a proposta.</p>`;
      html += `<h3 class="sec-t">${ed ? 'Alterar proposta' : vo ? 'Negociar outro valor' : 'Mandar proposta'}</h3><form id="fPr" novalidate>
        <label for="pv">Valor total (R$)</label><input id="pv" name="valor" inputmode="decimal" placeholder="Ex.: 450" value="${ed ? String(mine.valor).replace('.', ',') : ''}" required>
        <label for="pp">Quando consegue chegar</label><input id="pp" name="prazo" maxlength="80" placeholder="Ex.: hoje até 16h" value="${esc(ed ? mine.prazo : '')}">
        <label for="pm">Mensagem (opcional)</label><textarea id="pm" name="mensagem" maxlength="500" placeholder="Ex.: estou voltando de Santa Maria, passo aí no caminho">${esc(ed ? mine.mensagem : '')}</textarea>
        <button class="btn full" style="margin-top:14px">${ed ? 'Atualizar proposta' : 'Enviar proposta'}</button></form>
        ${ed ? '<button class="btn fant full" style="margin-top:10px" id="btRet">Retirar proposta</button>' : ''}`;
    } else if (p.status === 'aberto' && ehGuincho() && !aprovado()) html += blocoProgresso();
  }
  if (papel !== 'outro') {
    html += `<a class="btn fant full" style="margin-top:12px" href="#ocorrencia/nova/${p.id}">Abrir ocorrência</a>`;
    html += await historico(id);
  }
  if (!decodeURIComponent(location.hash).includes(id)) return; // a pessoa já foi para outra tela enquanto carregava
  V.innerHTML = html;
  mapaRota(p.origem, p.destino);
  ligaAcompanhamento(p); ligaChat(p); ligaCusto(p); ligaPagamento(p);

  if (['aberto', ...ATIVOS].includes(p.status)) aoVivo();

  V.querySelectorAll('[data-ac]').forEach(b => b.onclick = async () => {
    if (!await perguntar({ titulo: `Aceitar proposta de ${brl(b.dataset.v)}?`, texto: 'As outras propostas serão recusadas e o contato do guincheiro é liberado.', ok: 'Aceitar' })) return;
    comBotao(b, async () => {
      try { await rpc('gf_aceitar_proposta', { p_proposta: b.dataset.ac }); toast('Proposta aceita. Combine os detalhes pelo WhatsApp.'); rota(); contadores(); }
      catch (er) { falha(er); rota(true); }
    });
  });
  if ($('#btCanc')) $('#btCanc').onclick = async () => {
    const r = await perguntar({ titulo: 'Cancelar este pedido?', texto: p.status === 'aberto' ? '' : 'O guincheiro já foi escolhido. Conte o motivo.',
      campo: p.status === 'aberto' ? null : { label: 'Motivo', obrigatorio: true }, ok: 'Cancelar pedido', perigo: true });
    if (r == null) return;
    try { await rpc('gf_cancelar_pedido', { p_pedido: id, p_motivo: r === true ? null : r }); toast('Pedido cancelado.'); rota(); }
    catch (er) { falha(er); }
  };
  if ($('#btReceb')) $('#btReceb').onclick = e => avancar(e.currentTarget, id, 'concluido');
  if ($('#btAv')) $('#btAv').onclick = e => avancar(e.currentTarget, id, PROXIMO[p.status]);
  if ($('#btDesist')) $('#btDesist').onclick = async () => {
    const m = await perguntar({ titulo: 'Desistir deste atendimento?', texto: 'O pedido volta para a rede e o cliente pode escolher outra proposta.',
      campo: { label: 'Motivo (o cliente vê)', obrigatorio: true }, ok: 'Desistir', perigo: true });
    if (!m) return;
    try { await rpc('gf_cancelar_pedido', { p_pedido: id, p_motivo: m }); toast('Pedido devolvido para a rede.'); location.hash = 'servicos'; }
    catch (er) { falha(er); }
  };
  if ($('#fAv')) $('#fAv').onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    if (!d.nota) return toast('Escolha de 1 a 5 estrelas.', true);
    comBotao(e.target.querySelector('button'), async () => {
      try { await rpc('gf_avaliar', { p_pedido: id, p_nota: Number(d.nota), p_comentario: d.comentario }); toast('Obrigado pela avaliação!'); rota(); }
      catch (er) { falha(er); }
    });
  };
  if ($('#btAceitaValor')) $('#btAceitaValor').onclick = async e => {
    const bt = e.currentTarget;
    const prazo = await perguntar({ titulo: `Aceitar por ${reais(p.valor_oferecido)}?`, texto: 'Sua proposta vai com o valor que o cliente ofereceu. Ele escolhe e libera o contato.',
      campo: { label: 'Quando consegue chegar (opcional)' }, ok: 'Aceitar e enviar' });
    if (prazo == null) return;
    comBotao(bt, async () => {
      try { await rpc('gf_enviar_proposta', { p_pedido: id, p_valor: Number(p.valor_oferecido), p_prazo: prazo || null, p_mensagem: null }); toast('Proposta enviada pelo valor oferecido.'); rota(); }
      catch (er) { falha(er); }
    });
  };
  if ($('#fPr')) {
    $('#fPr').addEventListener('input', () => $('#fPr').dataset.sujo = '1');
    $('#fPr').onsubmit = e => {
      e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); const valor = valorDigitado(d.valor);
      if (!(valor >= 1 && valor <= 100000)) { $('#pv').setAttribute('aria-invalid', 'true'); $('#pv').focus(); return toast('Informe um valor entre R$ 1 e R$ 100.000.', true); }
      comBotao(e.target.querySelector('button'), async () => {
        try { await rpc('gf_enviar_proposta', { p_pedido: id, p_valor: valor, p_prazo: d.prazo, p_mensagem: d.mensagem }); toast('Proposta enviada.'); rota(); }
        catch (er) { falha(er); }
      });
    };
  }
  if ($('#btRet')) $('#btRet').onclick = async e => {
    const mine = ok(await sb.from('gf_propostas').select('id').eq('pedido_id', id).eq('guincheiro_id', S.user.id).maybeSingle());
    if (!mine || !await perguntar({ titulo: 'Retirar sua proposta?', ok: 'Retirar', perigo: true })) return;
    comBotao(e.target, async () => {
      try { await rpc('gf_retirar_proposta', { p_proposta: mine.id }); toast('Proposta retirada.'); rota(); } catch (er) { falha(er); }
    });
  };
}

// ───────────────────────── ocorrências ─────────────────────────
async function telaOcorrencias() {
  titulo('Ocorrências');
  const d = ok(await sb.from('gf_ocorrencias').select('*').eq('autor_id', S.user.id).order('criado_em', { ascending: false }).limit(50));
  const st = { aberta: 'Aberta', em_analise: 'Em análise', resolvida: 'Resolvida' };
  V.innerHTML = `<a class="btn full" href="#ocorrencia/nova">Abrir ocorrência</a><div style="height:12px"></div>
    ${d.length ? d.map(o => `<div class="item"><div class="meta">${dataHora(o.criado_em)} · ${esc(OCORRENCIA[o.tipo])}</div>
      <p style="margin:6px 0">${esc(o.descricao)}</p><div class="tags"><span class="tag ${o.status === 'resolvida' ? 'vd' : 'am'}">${st[o.status]}</span>
      ${o.pedido_id ? `<a class="tag" href="#pedido/${o.pedido_id}">ver pedido</a>` : ''}</div>
      ${o.resposta ? `<p style="margin:10px 0 0"><b>Resposta GF:</b> ${esc(o.resposta)}</p>` : ''}</div>`).join('')
      : '<div class="vazio">Nenhuma ocorrência. Se algo der errado num atendimento, registre aqui: a equipe GF acompanha.</div>'}`;
}
function telaNovaOcorrencia(pedidoId) {
  titulo('Nova ocorrência');
  V.innerHTML = `<form id="fO" novalidate>${pedidoId ? '<p style="color:var(--cinza)">Ligada ao pedido que você estava vendo.</p>' : ''}
    <label for="ot">Tipo</label><select id="ot" name="tipo">${Object.entries(OCORRENCIA).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
    <label for="od">O que aconteceu?</label><textarea id="od" name="descricao" minlength="10" maxlength="2000" required></textarea>
    <button class="btn full" style="margin-top:14px">Enviar para a equipe GF</button></form>`;
  $('#fO').onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    if (d.descricao.trim().length < 10) return toast('Descreva o que aconteceu (mínimo 10 letras).', true);
    comBotao(e.target.querySelector('button'), async () => {
      try { await rpc('gf_abrir_ocorrencia', { p_pedido: pedidoId, p_tipo: d.tipo, p_descricao: d.descricao }); toast('Ocorrência registrada.'); location.hash = 'ocorrencias'; }
      catch (er) { falha(er); }
    });
  };
}

// ───────────────────────── administração ─────────────────────────
function csv(rows, nome) {
  if (!rows.length) return toast('Nada para exportar.');
  const cols = Object.keys(rows[0]); const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const txt = '﻿' + [cols.join(';'), ...rows.map(r => cols.map(c => q(typeof r[c] === 'object' && r[c] ? JSON.stringify(r[c]) : r[c])).join(';'))].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' })); a.download = `gf-${nome}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
}
async function telaAdmin(aba) {
  if (!S.perfil.is_admin) { location.hash = 'inicio'; return; }
  titulo('Administração');
  let html = chips('adm', [['indicadores', 'Indicadores'], ['cadastros', 'Cadastros'], ['pedidos', 'Pedidos'], ['rotas', 'Rotas'], ['antecipacoes', 'Antecipações'], ['ocorrencias', 'Ocorrências'], ['lista', 'Lista de espera']], aba);
  let dados = [];
  if (aba === 'indicadores') {
    const k = await rpc('gf_admin_indicadores');
    const ps = k.por_status || {};
    const taxa = k.pedidos_total ? Math.round(100 * k.pedidos_com_proposta / k.pedidos_total) + '%' : '–';
    html += `<p style="color:var(--cinza);margin-top:0">Números calculados agora, direto do banco.</p>
      <div class="resumo">
        <div><b>${k.usuarios}</b>usuários (${k.clientes} clientes/empresas)</div>
        <a href="#admin/cadastros"><b>${k.guincheiros_pendentes}</b>guincheiros aguardando aprovação</a>
        <div><b>${k.guincheiros_aprovados}</b>guincheiros aprovados (${k.guincheiros_disponiveis} disponíveis)</div>
        <div><b>${k.pedidos_30d}</b>pedidos nos últimos 30 dias (${k.pedidos_total} no total)</div>
        <div><b>${taxa}</b>dos pedidos receberam proposta</div>
        <div><b>${k.minutos_ate_primeira_proposta ?? '–'}</b>minutos até a 1ª proposta (média)</div>
        <div><b>${ps.concluido || 0}</b>atendimentos concluídos</div>
        <div><b>${k.avaliacao_media ?? '–'}</b>nota média dos clientes</div>
        <div><b>${brl(k.valor_registrado_concluidos)}</b>valores registrados em concluídos</div>
        <div><b>${k.pagamentos_processados}</b>pagamentos processados pelo GF</div>
        <a href="#admin/rotas"><b>${k.retornos_ativos}</b>rotas/vagas ativas</a>
        <a href="#admin/ocorrencias"><b>${k.ocorrencias_abertas}</b>ocorrências em aberto</a>
        <a href="#admin/lista"><b>${k.lista_espera}</b>na lista de espera</a>
      </div>
      <h3 class="sec-t">Pedidos por situação</h3>
      <table><tbody>${Object.keys(STATUS).map(s => `<tr><td>${esc(STATUS[s])}</td><td style="text-align:right"><b>${ps[s] || 0}</b></td></tr>`).join('')}</tbody></table>`;
  } else if (aba === 'cadastros') {
    const f = S.filtros.adm ||= { quem: 'pendentes' };
    const todos = await rpc('gf_admin_usuarios');
    const filtro = { pendentes: u => u.tipo === 'guincheiro' && u.aprovacao === 'pendente', guincheiros: u => u.tipo === 'guincheiro', clientes: u => u.tipo !== 'guincheiro', todos: () => true };
    dados = todos.filter(filtro[f.quem]);
    html += chips('quem', [['pendentes', 'Aguardando'], ['guincheiros', 'Guincheiros'], ['clientes', 'Clientes'], ['todos', 'Todos']], f.quem) +
      `<button class="btn sec full" id="btCsv">Baixar CSV</button><div style="height:12px"></div>` +
      (dados.length ? dados.map(u => `<div class="item"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(u.nome)}</b><span class="tag ${u.aprovacao === 'aprovado' ? 'vd' : u.aprovacao === 'pendente' ? 'am' : 'vm'}">${esc(APROVACAO[u.aprovacao])}</span></div>
        <div class="meta">${esc({ guincheiro: 'Guincheiro', cliente: 'Cliente', empresa: 'Empresa' }[u.tipo])}${u.empresa ? ' · ' + esc(u.empresa) : ''} · ${esc(u.cidade)} · ${esc(u.email || '')}</div>
        ${u.tipo === 'guincheiro' ? `<div class="meta">${esc(u.equipamento || 'sem equipamento')} · ${esc(CAPACIDADE[u.capacidade] || 'capacidade não informada')} · placa ${esc(u.placa || '—')} · até ${u.raio_km} km</div>` : ''}
        ${u.aprovacao_obs ? `<div class="meta">Obs.: ${esc(u.aprovacao_obs)}</div>` : ''}
        <div class="meta">Cadastro em ${dataHora(u.criado_em)}${u.is_admin ? ' · administrador' : ''}</div>
        <div class="acoes" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr))">
          <a class="btn zap peq" target="_blank" rel="noopener" href="${linkZap(u.whatsapp, `Olá ${u.nome}, aqui é da equipe GF (Guincho Fácil).`)}">WhatsApp</a>
          ${u.tipo === 'guincheiro' && u.aprovacao !== 'aprovado' ? `<button class="btn peq" data-apr="${u.id}" data-st="aprovado">Aprovar</button>` : ''}
          ${u.tipo === 'guincheiro' && u.aprovacao === 'pendente' ? `<button class="btn fant peq" data-apr="${u.id}" data-st="recusado">Recusar</button>` : ''}
          ${u.aprovacao !== 'bloqueado' && !u.is_admin ? `<button class="btn perigo peq" data-apr="${u.id}" data-st="bloqueado">Bloquear</button>` : ''}
        </div></div>`).join('') : '<div class="vazio">Ninguém neste filtro.</div>');
  } else if (aba === 'pedidos') {
    const f = S.filtros.admPed ||= { st: 'ativos' };
    let q = sb.from('gf_pedidos').select('id,tipo,origem,destino,veiculo,status,valor_combinado,criado_em,autor:gf_perfis!gf_pedidos_autor_id_fkey(nome),prestador:gf_perfis!gf_pedidos_prestador_id_fkey(nome)')
      .order('criado_em', { ascending: false }).limit(300);
    if (f.st === 'ativos') q = q.not('status', 'in', '(concluido,cancelado)'); else if (f.st !== 'todos') q = q.eq('status', f.st);
    dados = ok(await q);
    html += chips('pst', [['ativos', 'Em aberto/andamento'], ['concluido', 'Concluídos'], ['cancelado', 'Cancelados'], ['todos', 'Todos']], f.st) +
      `<button class="btn sec full" id="btCsv">Baixar CSV</button><div style="height:12px"></div>` +
      (dados.length ? dados.map(p => `<div class="item">${trajeto(p.origem, p.destino)}
        <div class="meta">${esc(p.veiculo)} · ${dataHora(p.criado_em)} · cliente ${esc(p.autor?.nome || '')}${p.prestador ? ' · guincheiro ' + esc(p.prestador.nome) : ''}${p.valor_combinado != null ? ' · ' + brl(p.valor_combinado) : ''}</div>
        <div class="tags">${tagStatus(p.status)}${p.tipo === 'repasse' ? '<span class="tag">Repasse</span>' : ''}</div>
        ${!['concluido', 'cancelado'].includes(p.status) ? `<button class="btn perigo peq" style="margin-top:10px" data-canc="${p.id}">Cancelar (admin)</button>` : ''}</div>`).join('')
        : '<div class="vazio">Nenhum pedido neste filtro.</div>');
  } else if (aba === 'rotas') {
    dados = ok(await sb.from('gf_retornos').select('id,sentido,origem,destino,saida,equipamento,vagas,status,g:gf_perfis!gf_retornos_guincheiro_id_fkey(nome,cidade)')
      .order('saida', { ascending: false }).limit(300));
    html += `<button class="btn sec full" id="btCsv">Baixar CSV</button><div class="rolar"><table><thead><tr><th>Rota</th><th>Saída</th><th>Guincheiro</th><th>Vagas</th><th>Situação</th></tr></thead><tbody>
      ${dados.map(r => `<tr><td>${esc(r.origem)} › ${esc(r.destino)} (${r.sentido})</td><td>${dataHora(r.saida)}</td><td>${esc(r.g?.nome || '')}</td><td>${r.vagas}</td><td>${esc(r.status)}</td></tr>`).join('')}</tbody></table></div>
      ${dados.length ? '' : '<div class="vazio">Nenhuma rota anunciada.</div>'}`;
  } else if (aba === 'antecipacoes') {
    dados = await rpc('gf_admin_antecipacoes');
    const msg = a => `Olá ${ANTECIPACAO.contato}! Pedido de antecipação pelo GF:\n• Guincheiro: ${a.nome}${a.empresa ? ' (' + a.empresa + ')' : ''} – ${a.cidade}\n• WhatsApp: ${mascaraZap(String(a.whatsapp).replace(/^55/, ''))}\n• Valor: ${brl(a.valor)}\n• Quem paga: ${ANTECIPACAO.pagador[a.pagador_tipo]} – ${a.pagador_nome}\n• Forma: ${ANTECIPACAO.forma[a.forma]}\n• Receberia em: ${dataCurta(a.vencimento)}\n• Recebe como: ${ANTECIPACAO.pessoa[a.pessoa]}${a.observacao ? '\n• Obs.: ' + a.observacao : ''}`;
    html += `<p style="color:var(--cinza);margin-top:0">Pedidos dos guincheiros para a ${ANTECIPACAO.parceira}. Envie ao ${ANTECIPACAO.contato} pelo WhatsApp e atualize a situação: o guincheiro acompanha no app.</p>
      <button class="btn sec full" id="btCsv">Baixar CSV</button><div style="height:12px"></div>` +
      (dados.length ? dados.map(a => `<div class="item ${['recebido', 'enviado'].includes(a.status) ? 'quente' : ''}"><div style="display:flex;justify-content:space-between;gap:8px"><b class="valor" style="font-size:24px">${brl(a.valor)}</b>
        <span class="tag ${a.status === 'aprovado' ? 'vd' : ['recusado', 'cancelado'].includes(a.status) ? 'vm' : 'am'}">${esc(ANTECIPACAO.status[a.status])}</span></div>
        <div class="meta">${esc(a.nome)} · ${esc(a.cidade)} · ${esc(ANTECIPACAO.pessoa[a.pessoa])}</div>
        <div class="meta">${esc(ANTECIPACAO.pagador[a.pagador_tipo])}: ${esc(a.pagador_nome)} · ${esc(ANTECIPACAO.forma[a.forma])} · receberia em ${dataCurta(a.vencimento)}</div>
        ${a.observacao ? `<div class="meta">Obs.: ${esc(a.observacao)}</div>` : ''}${a.nota_admin ? `<div class="meta">Nota: ${esc(a.nota_admin)}</div>` : ''}
        <div class="meta">Pedido em ${dataHora(a.criado_em)}</div>
        <div class="acoes" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr))">
          ${a.status !== 'cancelado' ? `<a class="btn zap peq" target="_blank" rel="noopener" data-envia="${a.id}" data-st="${a.status}" href="${linkZap(ANTECIPACAO.zap, msg(a))}">Enviar à JK</a>` : ''}
          <a class="btn fant peq" target="_blank" rel="noopener" href="${linkZap(a.whatsapp, `Olá ${a.nome}, aqui é da equipe GF sobre sua antecipação de ${brl(a.valor)}.`)}">Falar com guincheiro</a>
          ${['recebido', 'enviado'].includes(a.status) ? `<button class="btn peq" data-ant="${a.id}" data-st="aprovado">Aprovado</button><button class="btn perigo peq" data-ant="${a.id}" data-st="recusado">Não aprovado</button>` : ''}
        </div></div>`).join('') : '<div class="vazio">Nenhum pedido de antecipação ainda.</div>');
  } else if (aba === 'ocorrencias') {
    dados = ok(await sb.from('gf_ocorrencias').select('*').order('status').order('criado_em', { ascending: false }).limit(200));
    html += dados.length ? dados.map(o => `<div class="item"><div class="meta">${dataHora(o.criado_em)} · ${esc(OCORRENCIA[o.tipo])}</div>
      <p style="margin:6px 0">${esc(o.descricao)}</p>${o.resposta ? `<p style="margin:0 0 6px"><b>Resposta:</b> ${esc(o.resposta)}</p>` : ''}
      <div class="tags"><span class="tag ${o.status === 'resolvida' ? 'vd' : 'am'}">${esc(o.status.replace('_', ' '))}</span>${o.pedido_id ? `<a class="tag" href="#pedido/${o.pedido_id}">ver pedido</a>` : ''}</div>
      ${o.status !== 'resolvida' ? `<div class="acoes" style="grid-template-columns:1fr 1fr"><button class="btn fant peq" data-oc="${o.id}" data-st="em_analise">Em análise</button>
        <button class="btn peq" data-oc="${o.id}" data-st="resolvida">Resolver</button></div>` : ''}</div>`).join('') : '<div class="vazio">Nenhuma ocorrência registrada.</div>';
  } else if (aba === 'lista') {
    dados = ok(await sb.from('gf_lista_espera').select('*').order('criado_em', { ascending: false }).limit(1000));
    html += `<button class="btn sec full" id="btCsv">Baixar CSV</button><div class="rolar"><table><thead><tr><th>Nome</th><th>Perfil</th><th>Cidade</th><th>WhatsApp</th><th>Equip./rota</th><th>Data</th></tr></thead><tbody>
      ${dados.map(l => `<tr><td>${esc(l.nome)}</td><td>${esc(l.perfil)}</td><td>${esc(l.cidade)}</td><td><a target="_blank" rel="noopener" href="${linkZap(l.whatsapp, `Olá ${l.nome}! Aqui é do GF (Guincho Fácil).`)}">${esc(mascaraZap(l.whatsapp.replace(/^55/, '')))}</a></td>
      <td>${esc([l.equipamento, l.rota].filter(Boolean).join(' · '))}</td><td>${dataHora(l.criado_em)}</td></tr>`).join('')}</tbody></table></div>
      ${dados.length ? '' : '<div class="vazio">Lista de espera vazia.</div>'}`;
  }
  V.innerHTML = html;
  ligaChips('adm', v => location.hash = 'admin/' + v);
  ligaChips('quem', v => { S.filtros.adm.quem = v; rota(); });
  ligaChips('pst', v => { S.filtros.admPed.st = v; rota(); });
  if ($('#btCsv')) $('#btCsv').onclick = () => csv(dados.map(x => { const { g, autor, prestador, ...r } = x; return { ...r, ...(g ? { guincheiro: g.nome } : {}), ...(autor ? { cliente: autor.nome } : {}), ...(prestador ? { prestador: prestador.nome } : {}) }; }), aba);
  V.querySelectorAll('[data-apr]').forEach(b => b.onclick = async () => {
    const st = b.dataset.st;
    const r = await perguntar({ titulo: { aprovado: 'Aprovar este guincheiro?', recusado: 'Recusar cadastro?', bloqueado: 'Bloquear usuário?' }[st],
      texto: st === 'aprovado' ? 'Ele passa a ver pedidos e mandar propostas.' : 'O usuário vê o motivo no app.',
      campo: st === 'aprovado' ? null : { label: 'Motivo', obrigatorio: true }, ok: 'Confirmar', perigo: st !== 'aprovado' });
    if (r == null) return;
    try { await rpc('gf_admin_aprovar', { p_perfil: b.dataset.apr, p_aprovacao: st, p_obs: r === true ? null : r }); toast('Cadastro atualizado.'); rota(); }
    catch (er) { falha(er); }
  });
  V.querySelectorAll('[data-canc]').forEach(b => b.onclick = async () => {
    const m = await perguntar({ titulo: 'Cancelar pedido como administração?', campo: { label: 'Motivo (cliente e guincheiro veem)', obrigatorio: true }, ok: 'Cancelar pedido', perigo: true });
    if (!m) return;
    try { await rpc('gf_cancelar_pedido', { p_pedido: b.dataset.canc, p_motivo: m }); toast('Pedido cancelado.'); rota(); } catch (er) { falha(er); }
  });
  V.querySelectorAll('[data-envia]').forEach(b => b.addEventListener('click', async () => {
    if (b.dataset.st !== 'recebido') return;
    try { await rpc('gf_admin_tratar_antecipacao', { p_id: b.dataset.envia, p_status: 'enviado', p_nota: null }); rota(true); } catch (er) { falha(er); }
  }));
  V.querySelectorAll('[data-ant]').forEach(b => b.onclick = async () => {
    const st = b.dataset.st;
    const r = await perguntar({ titulo: st === 'aprovado' ? 'Marcar como aprovado pela JK?' : 'Marcar como não aprovado?',
      campo: { label: 'Recado para o guincheiro (ele vê no app)', obrigatorio: st !== 'aprovado' }, ok: 'Salvar', perigo: st !== 'aprovado' });
    if (r == null) return;
    try { await rpc('gf_admin_tratar_antecipacao', { p_id: b.dataset.ant, p_status: st, p_nota: r === true ? null : r }); toast('Antecipação atualizada.'); rota(); } catch (er) { falha(er); }
  });
  V.querySelectorAll('[data-oc]').forEach(b => b.onclick = async () => {
    const st = b.dataset.st;
    const r = await perguntar({ titulo: st === 'resolvida' ? 'Resolver ocorrência' : 'Marcar em análise', campo: { label: 'Resposta para o usuário', obrigatorio: st === 'resolvida' }, ok: 'Salvar' });
    if (r == null) return;
    try { await rpc('gf_admin_tratar_ocorrencia', { p_id: b.dataset.oc, p_status: st, p_resposta: r }); toast('Ocorrência atualizada.'); rota(); } catch (er) { falha(er); }
  });
}

// ───────────────────────── instalação (PWA) ─────────────────────────
let promptInst = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptInst = e; document.querySelectorAll('.instalar').forEach(x => x.hidden = false); });
const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
function blocoInstalar() {
  if (instalado()) return '';
  return `<div class="aviso instalar" ${promptInst || ios() ? '' : 'hidden'}><span><b>Instale o GF no celular.</b> Abre em tela cheia e recebe avisos.</span>
    <button class="btn" data-inst>Instalar</button></div>`;
}
function ligaInstalar() { V.querySelectorAll('[data-inst]').forEach(b => b.onclick = instalar); }
async function instalar() {
  if (instalado()) return toast('O GF já está instalado.');
  if (promptInst) { promptInst.prompt(); await promptInst.userChoice; promptInst = null; return; }
  if (ios()) return perguntar({ titulo: 'Instalar no iPhone', texto: 'Toque em Compartilhar (quadrado com seta) e depois em “Adicionar à Tela de Início”.', ok: 'Entendi' });
  toast('Abra o menu do navegador (⋮) e toque em “Instalar app” ou “Adicionar à tela inicial”.');
}

// ───────────────────────── avisos (lista + celular) ─────────────────────────
// O aparelho se inscreve com a chave pública guardada no banco (gf_push_chave) e a
// inscrição fica ligada ao usuário logado (gf_registrar_push). Quem envia é a função gf-avisos.
const ehIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const temPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function registroSW() { return 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration() ? navigator.serviceWorker.ready : null; }
function bytesChave(b64) {
  const raw = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function estadoPush() {
  if (ehIOS() && !instalado()) return 'ios';
  if (!temPush()) return 'sem';
  if (Notification.permission === 'denied') return 'negado';
  const reg = await registroSW(); if (!reg) return 'sem';
  return (await reg.pushManager.getSubscription()) && Notification.permission === 'granted' ? 'ligado' : 'desligado';
}
async function salvarInscricao(sub) {
  const j = sub.toJSON();
  await rpc('gf_registrar_push', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_user_agent: navigator.userAgent.slice(0, 300) });
}
async function ligarPush() {
  if (await Notification.requestPermission() !== 'granted') return estadoPush();
  const reg = await registroSW(); if (!reg) throw new Error('Abra o app pelo endereço appdoguincheiro.com/app para ligar os avisos.');
  const chave = await rpc('gf_push_chave');
  if (!chave) throw new Error('Os avisos no celular ainda estão sendo configurados. Tente mais tarde.');
  const k = bytesChave(chave);
  let sub = await reg.pushManager.getSubscription();
  const mesma = sub?.options?.applicationServerKey && new Uint8Array(sub.options.applicationServerKey).every((v, i) => v === k[i]);
  if (sub && !mesma) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  await salvarInscricao(sub);
  return 'ligado';
}
async function desligarPush() {
  const sub = await (await registroSW())?.pushManager.getSubscription();
  if (sub) { await rpc('gf_remover_push', { p_endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
}
async function esquecerAparelho() { // ao sair: este aparelho para de receber os avisos desta conta
  try { const sub = await (await registroSW())?.pushManager.getSubscription(); if (sub) await rpc('gf_remover_push', { p_endpoint: sub.endpoint }); } catch (e) { /* sair não pode falhar */ }
}
async function sincronizarPush() { // ao entrar: aparelho já inscrito passa a avisar a conta atual
  try { if (temPush() && Notification.permission === 'granted') { const sub = await (await registroSW())?.pushManager.getSubscription(); if (sub) await salvarInscricao(sub); } } catch (e) { /* silencioso */ }
}
async function telaAvisos() {
  titulo('Avisos');
  const [lista, st] = await Promise.all([
    sb.from('gf_avisos').select('id,titulo,corpo,url,criado_em,lido_em').order('criado_em', { ascending: false }).limit(60), estadoPush()]);
  const d = ok(lista);
  const cartao = {
    ligado: '<b>Avisos no celular ligados.</b> Você recebe as novidades mesmo com o app fechado.<div class="acoes" style="grid-template-columns:1fr 1fr"><button class="btn peq" id="btTeste">Mandar um teste</button><button class="btn fant peq" id="btDesl">Desligar</button></div>',
    desligado: '<b>Receba os avisos no celular.</b> Proposta nova, guincheiro a caminho, pedido na sua região: chega na hora, mesmo com o app fechado.<button class="btn full" style="margin-top:12px" id="btLig">Ligar avisos</button>',
    negado: '<b>Os avisos estão bloqueados neste aparelho.</b> Libere nas configurações do navegador (Notificações → appdoguincheiro.com) e volte aqui.',
    ios: '<b>No iPhone, os avisos só funcionam com o app na tela inicial.</b> Toque em Compartilhar › Adicionar à Tela de Início, abra o GF pelo ícone e ligue os avisos.',
    sem: '<b>Este navegador não recebe avisos no celular.</b> Use o Chrome no Android ou o app instalado no iPhone. A lista abaixo continua funcionando.'
  }[st];
  V.innerHTML = `<div class="aviso ${st === 'ligado' ? '' : 'am'}">${cartao}</div>
    ${d.length ? d.map(a => `<a class="item aviso-item ${a.lido_em ? '' : 'novo'}" href="${esc(a.url || '#avisos')}">
      <b>${esc(a.titulo)}</b>${a.corpo ? `<div class="meta" style="margin-top:2px">${esc(a.corpo)}</div>` : ''}<div class="meta">${dataHora(a.criado_em)}</div></a>`).join('')
      : '<div class="vazio">Nenhum aviso ainda. Quando chegar proposta ou mudar a etapa de um pedido, aparece aqui.</div>'}`;
  if (d.some(a => !a.lido_em)) rpc('gf_marcar_avisos_lidos').then(contadores).catch(() => {});
  const bt = (id, fn) => { const b = document.getElementById(id); if (b) b.onclick = () => comBotao(b, fn); };
  bt('btLig', async () => { try { const r = await ligarPush(); toast(r === 'ligado' ? 'Avisos ligados neste aparelho.' : 'Permissão não concedida.', r !== 'ligado'); rota(); } catch (e) { falha(e, e.message); } });
  bt('btDesl', async () => { await desligarPush(); toast('Avisos desligados neste aparelho.'); rota(); });
  bt('btTeste', async () => { try { await rpc('gf_aviso_teste'); toast('Teste enviado. Deve chegar em alguns segundos.'); setTimeout(() => rota(true), 3000); } catch (e) { falha(e); } });
}

// ───────────────────────── sessão ─────────────────────────
async function carregaPerfil() {
  try { S.perfil = await rpc('gf_meu_perfil'); }
  catch (e) { S.perfil = null; throw e; }
  if (S.perfil) montaNav();
}
$('#btSair').onclick = async () => { await esquecerAparelho(); await sb.auth.signOut(); S.perfil = null; location.hash = ''; };
sb.auth.onAuthStateChange((ev, session) => {
  setTimeout(async () => {
    if (ev === 'PASSWORD_RECOVERY') S.recuperandoSenha = true;
    const novo = session?.user || null; const mudou = (novo?.id || null) !== (S.user?.id || null);
    S.user = novo;
    if (!S.user) { S.perfil = null; $('#nav').hidden = true; return rota(); }
    if (mudou || ev === 'INITIAL_SESSION') {
      try { await carregaPerfil(); rota(); contadores(); sincronizarPush(); sincronizarVistorias(); despIniciar(); locIniciar(); } catch (e) { telaErro(e); }
    }
  }, 0);
});
setInterval(contadores, 45000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(e => console.warn('[GF] service worker', e));
