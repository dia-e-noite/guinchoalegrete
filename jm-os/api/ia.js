/**
 * /api/ia — IA do JM Serviços (Vercel Function).
 *
 * Recebe pedidos do app (os.html) e repassa ao Vercel AI Gateway, com a chave
 * AI_GATEWAY_API_KEY guardada só no servidor. Só atende quem manda a mesma
 * "chave secreta" do Perfil (conferida no Supabase), para ninguém de fora
 * gastar os créditos.
 *
 * Tarefas (campo `tarefa` do corpo JSON):
 *  - "resumo":    números do dashboard -> { texto }            resumo do dia em português
 *  - "os":        prints/páginas do PDF da assistência -> { dados } campos do serviço
 *  - "checklist": fotos da vistoria + itens -> { analise }      avarias, itens faltando, alertas
 *
 * GET devolve só se a IA está configurada (sem gastar crédito).
 */
"use strict";

const SUPA_URL = "https://rubzloqnfcuumaejfuuz.supabase.co";
const SUPA_KEY = "sb_publishable_r2uRooh-WYlD-D7Ids9_FA_Ca1GpjUh";
const GATEWAY = "https://ai-gateway.vercel.sh/v1/chat/completions";
const MODELO = process.env.MODELO_IA || "google/gemini-3-flash";
const MAX_IMAGENS = 8;
const MAX_IMAGEM_CHARS = 1_500_000; // ~1,1 MB de JPEG em base64 por imagem
const LIMITE_POR_MINUTO = 20;

const chavesValidas = new Map(); // chave -> quando foi conferida
const usoPorChave = new Map(); // chave -> [horários das últimas chamadas]

/** Confere a chave do app no Supabase (cache de 10 min por instância). */
async function chaveValida(chave) {
  if (typeof chave !== "string" || chave.length < 8 || chave.length > 200) return false;
  const visto = chavesValidas.get(chave);
  if (visto && Date.now() - visto < 10 * 60 * 1000) return true;
  const r = await fetch(SUPA_URL + "/rest/v1/rpc/jm_solicitacoes_listar", {
    method: "POST",
    headers: { apikey: SUPA_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ p_chave: chave }),
  });
  if (!r.ok) return false;
  chavesValidas.set(chave, Date.now());
  return true;
}

/** Limite simples de chamadas por minuto para cada chave. */
function dentroDoLimite(chave) {
  const agora = Date.now();
  const lista = (usoPorChave.get(chave) || []).filter((t) => agora - t < 60_000);
  if (lista.length >= LIMITE_POR_MINUTO) return false;
  lista.push(agora);
  usoPorChave.set(chave, lista);
  return true;
}

/** Aceita só imagens em data URL (JPEG/PNG/WebP) de tamanho razoável. */
function imagensValidas(lista, max) {
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((u) => typeof u === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(u) && u.length <= MAX_IMAGEM_CHARS)
    .slice(0, max);
}

const texto = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/** Chama o AI Gateway (formato OpenAI Chat Completions) e devolve o texto da resposta. */
async function perguntar(sistema, conteudo, maxTokens) {
  const r = await fetch(GATEWAY, {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.AI_GATEWAY_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODELO,
      max_tokens: maxTokens,
      temperature: 0.2,
      messages: [
        { role: "system", content: sistema },
        { role: "user", content: conteudo },
      ],
    }),
  });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = (corpo && corpo.error) || {};
    const e = new Error(err.message || "Falha na IA (" + r.status + ")");
    e.tipo = err.type || "";
    e.status = r.status;
    throw e;
  }
  const msg = corpo.choices && corpo.choices[0] && corpo.choices[0].message;
  const out = msg && (typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((p) => p.text || "").join("") : "");
  if (!out) throw new Error("A IA não respondeu. Tente de novo.");
  return out.trim();
}

/** Tira o JSON de dentro da resposta (aceita ```json ... ``` ou texto em volta). */
function lerJson(s) {
  const limpo = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(limpo);
  } catch (_) {
    const a = limpo.indexOf("{"), b = limpo.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(limpo.slice(a, b + 1));
    throw new Error("A IA respondeu num formato inesperado. Tente de novo.");
  }
}

const BASE =
  "Você trabalha para a JM Transportes e Autossocorro (Alegrete/RS): guincho, autossocorro, transporte e logística, " +
  "atendendo assistências e seguradoras (Mondial/Allianz pelo viaNET, Porto, Azul, Localiza etc.). Responda sempre em português do Brasil.";

/** Resumo do dia/período a partir dos números já calculados no app. */
async function tarefaResumo(body) {
  const dados = JSON.stringify(body.dados || {}).slice(0, 20_000);
  const sistema =
    BASE +
    " Escreva o resumo do período para o dono da empresa ler no celular: 3 a 5 frases curtas, tom direto e informal, " +
    "sem markdown, sem títulos e sem listas. Comece pelo principal (ganhos e atendimentos), compare com o período anterior " +
    "quando houver, e termine com o que pede atenção (valores a receber, notas vencendo ou vencidas, acionamentos em aberto, " +
    "serviços sem valor). Valores no formato R$ 1.234,56. Use só os números recebidos; não invente nada. " +
    "Se não houve atendimento no período, diga isso em uma frase e aponte só o que estiver pendente.";
  const out = await perguntar(sistema, "Números do app (JSON):\n" + dados, 2500);
  return { texto: out.replace(/\*\*/g, "").slice(0, 1500) };
}

/** Lê print ou PDF de OS/acionamento e devolve os campos do formulário. */
async function tarefaOs(body) {
  const imagens = imagensValidas(body.imagens, 4);
  const txt = texto(body.texto, 30_000);
  if (!imagens.length && !txt.trim()) throw Object.assign(new Error("Mande uma foto, print ou PDF."), { status: 400 });
  const clientes = (Array.isArray(body.clientes) ? body.clientes : []).filter((c) => typeof c === "string").slice(0, 200);
  const sistema =
    BASE +
    " Você lê ordens de serviço, acionamentos e prints de sistemas de assistência (viaNET, apps de seguradora, WhatsApp) " +
    "e devolve APENAS um objeto JSON, sem comentários, com estas chaves (use \"\" ou 0 quando não achar; nunca invente):\n" +
    '{"protocolo":"nº do protocolo/assistência/sinistro (no viaNET: Assistência/Solicitação, ex. 123456/2)",' +
    '"solicitante":"nome do segurado/cliente","telefone":"telefone do segurado",' +
    '"veiculoModelo":"marca e modelo (com ano se houver)","veiculoPlaca":"placa só letras e números, maiúsculas","veiculoCor":"",' +
    '"origem":"endereço completo de retirada/atendimento, com bairro e cidade/UF","destino":"endereço completo de destino",' +
    '"valor":0,"km":0,"dataHora":"AAAA-MM-DDTHH:MM (data/hora do acionamento ou aceite)",' +
    '"tipo":"GUINCHO | AUTOSSOCORRO | TRANSPORTE | LOGISTICA (reboque/remoção = GUINCHO; pane, bateria, pneu, chaveiro, combustível = AUTOSSOCORRO)",' +
    '"assistencia":"nome da assistência/seguradora que acionou","observacoes":"problema relatado, senhas de fechamento, avisos importantes, em poucas linhas"}\n' +
    "Se a assistência for uma destas já cadastradas, escreva o nome exatamente igual: " + (clientes.join("; ") || "(nenhuma)") + ".";
  const conteudo = [{ type: "text", text: "Hoje é " + texto(body.hoje, 30) + ". Extraia os dados desta OS." + (txt ? "\n\nTexto do PDF:\n" + txt : "") }];
  imagens.forEach((url) => conteudo.push({ type: "image_url", image_url: { url } }));
  const d = lerJson(await perguntar(sistema, conteudo, 4000));
  const num = (v) => {
    const n = typeof v === "number" ? v : parseFloat(String(v || "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
    return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  };
  const s = (v, max) => (typeof v === "string" ? v.trim().slice(0, max || 300) : "");
  const tipo = s(d.tipo).toUpperCase();
  const data = s(d.dataHora, 16);
  return {
    dados: {
      protocolo: s(d.protocolo, 60),
      solicitante: s(d.solicitante, 120),
      telefone: s(d.telefone, 40),
      veiculoModelo: s(d.veiculoModelo, 80),
      veiculoPlaca: s(d.veiculoPlaca, 10).toUpperCase().replace(/[^A-Z0-9]/g, ""),
      veiculoCor: s(d.veiculoCor, 30),
      origem: s(d.origem, 400),
      destino: s(d.destino, 400),
      valor: num(d.valor),
      km: num(d.km),
      dataHora: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(data) ? data : "",
      tipo: ["GUINCHO", "AUTOSSOCORRO", "TRANSPORTE", "LOGISTICA"].includes(tipo) ? tipo : "",
      assistencia: s(d.assistencia, 80),
      observacoes: s(d.observacoes, 1200),
    },
  };
}

/** Analisa as fotos da vistoria e confere o checklist. */
async function tarefaChecklist(body) {
  const fotos = imagensValidas(body.fotos, MAX_IMAGENS);
  const fotosColeta = imagensValidas(body.fotosColeta, 4);
  if (!fotos.length) throw Object.assign(new Error("Adicione fotos do veículo para a IA analisar."), { status: 400 });
  const etapa = body.etapa === "ENTREGA" ? "ENTREGA" : "COLETA";
  const sistema =
    BASE +
    " Você é vistoriador de guincho. Olhe as fotos do veículo e devolva APENAS um objeto JSON:\n" +
    '{"avarias":[{"local":"ex. porta traseira esquerda","descricao":"ex. risco de 10 cm","gravidade":"leve|media|grave"}],' +
    '"itensFaltando":["itens do checklist que as fotos mostram estar faltando ou que não dá para confirmar"],' +
    '"alertas":["avisos importantes, ex. falta foto da lateral direita, painel sem foto do km, avaria nova em relação à coleta"],' +
    '"resumo":"1 ou 2 frases"}\n' +
    "Descreva só o que dá para ver nas fotos; se uma foto estiver escura ou tremida, diga nos alertas. " +
    "Avise quando faltar foto de alguma das 4 laterais, do painel (km e combustível) ou de avarias anotadas. " +
    (etapa === "ENTREGA"
      ? "Esta é a vistoria de ENTREGA: compare com a coleta (texto e fotos da coleta, quando vierem) e coloque nos alertas qualquer avaria que pareça nova."
      : "Esta é a vistoria de COLETA (retirada): registre tudo o que já existe no veículo para proteger a JM.");
  const info = {
    etapa,
    veiculo: texto(body.veiculo, 120),
    placa: texto(body.placa, 10),
    kmAnotado: texto(body.km, 20),
    combustivelAnotado: texto(body.combustivel, 10),
    itensMarcados: (body.itensMarcados || []).slice(0, 40),
    itensNaoMarcados: (body.itensNaoMarcados || []).slice(0, 40),
    avariasAnotadas: texto(body.avarias, 2000),
    avariasDaColeta: texto(body.avariasColeta, 2000),
  };
  const conteudo = [{ type: "text", text: "Dados da vistoria:\n" + JSON.stringify(info) + "\n\nFotos desta vistoria (" + fotos.length + "):" }];
  fotos.forEach((url) => conteudo.push({ type: "image_url", image_url: { url } }));
  if (fotosColeta.length) {
    conteudo.push({ type: "text", text: "Fotos da vistoria de COLETA, para comparar (" + fotosColeta.length + "):" });
    fotosColeta.forEach((url) => conteudo.push({ type: "image_url", image_url: { url } }));
  }
  const a = lerJson(await perguntar(sistema, conteudo, 5000));
  const lista = (v, n) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 200)).slice(0, n) : []);
  const grav = (g) => (["leve", "media", "grave"].includes(String(g).toLowerCase().replace("é", "e")) ? String(g).toLowerCase().replace("é", "e") : "leve");
  return {
    analise: {
      avarias: (Array.isArray(a.avarias) ? a.avarias : [])
        .filter((x) => x && (x.descricao || x.local))
        .slice(0, 20)
        .map((x) => ({ local: String(x.local || "").slice(0, 80), descricao: String(x.descricao || "").slice(0, 200), gravidade: grav(x.gravidade) })),
      itensFaltando: lista(a.itensFaltando, 20),
      alertas: lista(a.alertas, 12),
      resumo: typeof a.resumo === "string" ? a.resumo.slice(0, 400) : "",
    },
  };
}

const TAREFAS = { resumo: tarefaResumo, os: tarefaOs, checklist: tarefaChecklist };

/** Mensagem amigável para os erros mais comuns do AI Gateway. */
function mensagemErro(e) {
  if (e.tipo === "customer_verification_required")
    return "A IA ainda não está liberada: falta cadastrar um cartão no AI Gateway da Vercel (Vercel → AI Gateway → Add credit card).";
  if (e.status === 401 || e.status === 403) return "A chave da IA (AI_GATEWAY_API_KEY) foi recusada. Gere uma nova na Vercel.";
  if (e.status === 402 || /credit|insufficient/i.test(e.message)) return "Acabaram os créditos da IA na Vercel.";
  if (e.status === 429) return "Muitos pedidos para a IA agora. Espere um minuto.";
  return e.message || "Falha na IA.";
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") return res.status(200).json({ ok: true, configurada: !!process.env.AI_GATEWAY_API_KEY, modelo: MODELO });
  if (req.method !== "POST") return res.status(405).json({ erro: "Use POST." });
  if (!process.env.AI_GATEWAY_API_KEY) return res.status(503).json({ erro: "A IA não está configurada no servidor (falta AI_GATEWAY_API_KEY)." });

  const chave = String(req.headers["x-chave"] || "");
  try {
    if (!(await chaveValida(chave))) return res.status(401).json({ erro: "Chave inválida. Confira a chave secreta em Perfil." });
  } catch (_) {
    return res.status(502).json({ erro: "Não foi possível conferir a chave agora. Tente de novo." });
  }
  if (!dentroDoLimite(chave)) return res.status(429).json({ erro: "Muitos pedidos seguidos. Espere um minuto." });

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (_) { body = null; }
  }
  const fn = body && TAREFAS[body.tarefa];
  if (!fn) return res.status(400).json({ erro: "Tarefa desconhecida." });

  try {
    return res.status(200).json(await fn(body));
  } catch (e) {
    const status = e.status === 400 ? 400 : e.status === 429 ? 429 : 502;
    return res.status(status).json({ erro: mensagemErro(e) });
  }
};
