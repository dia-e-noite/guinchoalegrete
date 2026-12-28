// GF · pagamento do pedido pelo Asaas (Pix e cartão).
// Adaptado da função "pagamento" da versão anterior para as tabelas gf_*.
// Segredo (Supabase → Edge Functions → Secrets): ASAAS_API_KEY. Chave que começa com
// $aact_hmlg_ usa o sandbox do Asaas; as outras, produção. O app nunca vê a chave.
// O cartão é digitado na página segura do Asaas (invoiceUrl); o GF não guarda dados de cartão.
// Ações: ambiente (admin), status (cliente, guincheiro do pedido ou admin), criar e cancelar (cliente).
// CORS: só os endereços de ORIGENS. Para liberar um domínio de pré-visualização da Vercel, ponha o
// endereço exato (https://...vercel.app, sem barra no fim) no segredo ORIGENS_EXTRA, separando por vírgula.
// A função confere o login ela mesma (auth.getUser), por isso é publicada com verify_jwt desligado.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1';

const ORIGENS = ['https://appdoguincheiro.com', 'https://www.appdoguincheiro.com', 'http://localhost:5173', 'http://localhost:4173']
  .concat((Deno.env.get('ORIGENS_EXTRA') || '').split(',').map((o) => o.trim()).filter(Boolean));
const KEY = (Deno.env.get('ASAAS_API_KEY') || '').trim();
const SANDBOX = KEY.startsWith('$aact_hmlg_');
const ASAAS = SANDBOX ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const ESTORNO = ['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE'];
const PODE_PAGAR = ['aceito', 'a_caminho', 'no_local', 'em_transporte', 'concluido'];

function cors(req: Request) {
  const o = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGENS.includes(o) ? o : ORIGENS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    Vary: 'Origin',
  };
}

class Falha extends Error { constructor(public status: number, message: string) { super(message); } }

async function asaas(caminho: string, init: RequestInit = {}) {
  if (!KEY) throw new Falha(503, 'Pagamento pelo app ainda não configurado.');
  const res = await fetch(`${ASAAS}${caminho}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'GuinchoFacil/1.0', access_token: KEY, ...(init.headers || {}) },
  });
  const txt = await res.text();
  let json: any = null;
  try { json = txt ? JSON.parse(txt) : null; } catch { json = null; }
  if (!res.ok) {
    const desc = json?.errors?.map((e: any) => e.description).join(' ') || `HTTP ${res.status}`;
    console.error('asaas', init.method || 'GET', caminho, res.status, desc);
    if (res.status === 401) throw new Falha(503, 'Pagamento indisponível: a chave do Asaas não foi aceita.');
    throw new Falha(400, `Asaas: ${desc}`);
  }
  return json;
}

function cpfCnpjValido(d: string): boolean {
  if (/^(\d)\1+$/.test(d)) return false;
  if (d.length === 11) {
    const c = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return c(9) === +d[9] && c(10) === +d[10];
  }
  if (d.length === 14) {
    const c = (n: number) => { const w = n === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2]; let s = 0; for (let i = 0; i < n; i++) s += +d[i] * w[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
    return c(12) === +d[12] && c(13) === +d[13];
  }
  return false;
}

const hojeSP = (dias = 0) => new Date(Date.now() + dias * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

Deno.serve(async (req) => {
  const h = cors(req);
  const responde = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: h });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return responde({ error: 'Método não permitido.' }, 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await db.auth.getUser(token);
    const user = auth?.user;
    if (!user) throw new Falha(401, 'Entre na sua conta para continuar.');
    const { data: eu } = await db.from('gf_perfis').select('id,nome,whatsapp,is_admin,aprovacao').eq('id', user.id).maybeSingle();
    if (!eu) throw new Falha(401, 'Complete seu perfil antes de continuar.');
    if (eu.aprovacao === 'bloqueado') throw new Falha(403, 'Cadastro bloqueado. Fale com o suporte.');

    let b: any;
    try { b = await req.json(); } catch { throw new Falha(400, 'Dados inválidos.'); }
    const acao = String(b.acao || '');

    if (acao === 'ambiente') {
      if (!eu.is_admin) throw new Falha(403, 'Acesso só da administração.');
      return responde({ ambiente: !KEY ? 'sem_chave' : SANDBOX ? 'sandbox' : 'producao' });
    }

    const pedidoId = String(b.pedido_id || '');
    if (!/^[0-9a-f-]{36}$/.test(pedidoId)) throw new Falha(400, 'Pedido inválido.');
    const { data: p } = await db.from('gf_pedidos').select('id,autor_id,prestador_id,status,valor_combinado,origem,destino,veiculo').eq('id', pedidoId).maybeSingle();
    if (!p) throw new Falha(404, 'Pedido não encontrado.');
    const ehCliente = p.autor_id === user.id;
    const ehPrestador = p.prestador_id === user.id;
    if (!ehCliente && !ehPrestador && !eu.is_admin) throw new Falha(404, 'Pedido não encontrado.');
    const { data: pag } = await db.from('gf_pagamentos').select('*').eq('pedido_id', p.id).maybeSingle();

    // confere no Asaas a situação real e grava (o gatilho atualiza o pedido e avisa no pagamento)
    async function sincroniza(x: any) {
      if (!x?.asaas_id) return x;
      const a = await asaas(`/payments/${x.asaas_id}`);
      const m: Record<string, unknown> = { asaas_status: a.status, invoice_url: a.invoiceUrl ?? x.invoice_url };
      if (a.deleted) Object.assign(m, { status: 'cancelado' });
      else if (PAGO.includes(a.status)) Object.assign(m, { status: 'pago', pago_em: x.pago_em || new Date((a.paymentDate || a.clientPaymentDate || hojeSP()) + 'T12:00:00-03:00').toISOString() });
      else if (ESTORNO.includes(a.status)) Object.assign(m, { status: 'estornado' });
      const { data, error } = await db.from('gf_pagamentos').update(m).eq('id', x.id).select('*').single();
      if (error) { console.error('gf_pagamentos update', error.message); throw new Falha(500, 'Não foi possível atualizar o pagamento.'); }
      return data;
    }
    async function pixDe(x: any) {
      if (!x || x.metodo !== 'pix' || !x.asaas_id || x.status !== 'pendente') return null;
      const q = await asaas(`/payments/${x.asaas_id}/pixQrCode`);
      if (q?.payload && q.payload !== x.pix_payload) {
        const { error } = await db.from('gf_pagamentos').update({ pix_payload: q.payload }).eq('id', x.id);
        if (error) console.error('gf_pagamentos pix_payload', x.id, error.message); // só cache: não impede o Pix
      }
      return { imagem: q?.encodedImage ?? null, copia_cola: q?.payload ?? null, expira: q?.expirationDate ?? null };
    }
    const vista = (x: any, pix: unknown = null) => x ? ({ status: x.status, metodo: x.metodo, valor: Number(x.valor), invoice_url: x.invoice_url, pago_em: x.pago_em, pix })
      : { status: 'sem_cobranca' };

    if (acao === 'status') {
      const x = pag ? await sincroniza(pag) : null;
      return responde(vista(x, ehCliente ? await pixDe(x) : null));
    }

    if (!ehCliente) throw new Falha(403, 'Só quem fez o pedido pode pagar.');

    if (acao === 'cancelar') {
      if (!pag || pag.status !== 'pendente') throw new Falha(400, 'Não há cobrança aberta para cancelar.');
      const x = await sincroniza(pag);
      if (x.status !== 'pendente') return responde(vista(x));
      await asaas(`/payments/${x.asaas_id}`, { method: 'DELETE' });
      const { data, error } = await db.from('gf_pagamentos').update({ status: 'cancelado', pix_payload: null }).eq('id', x.id).select('*').single();
      if (error) { console.error('gf_pagamentos cancelar', x.id, error.message); throw new Falha(500, 'A cobrança foi cancelada no Asaas, mas o cancelamento não ficou gravado. Fale com o suporte antes de abrir outra.'); }
      return responde(vista(data));
    }

    if (acao !== 'criar') throw new Falha(400, 'Ação inválida.');
    const metodo = b.metodo === 'cartao' ? 'cartao' : b.metodo === 'pix' ? 'pix' : null;
    if (!metodo) throw new Falha(400, 'Escolha Pix ou cartão.');
    if (!PODE_PAGAR.includes(p.status) || !p.prestador_id) throw new Falha(400, 'O pagamento fica disponível depois que você escolhe a proposta.');
    const valor = Number(p.valor_combinado);
    if (!(valor >= 5)) throw new Falha(400, 'Este pedido não tem valor combinado para cobrar.');
    const billingType = metodo === 'pix' ? 'PIX' : 'CREDIT_CARD';

    let x = pag ? await sincroniza(pag) : null;
    if (x?.status === 'pago') return responde(vista(x));
    if (x?.status === 'estornado') throw new Falha(400, 'Este pagamento foi estornado. Fale com o suporte.');
    if (x?.status === 'pendente') {
      if (x.metodo !== metodo) {
        const a = await asaas(`/payments/${x.asaas_id}`, { method: 'PUT', body: JSON.stringify({ billingType }) });
        const { data, error } = await db.from('gf_pagamentos').update({ metodo, invoice_url: a.invoiceUrl ?? x.invoice_url, pix_payload: null }).eq('id', x.id).select('*').single();
        if (error) { console.error('gf_pagamentos troca', x.id, error.message); throw new Falha(500, 'A forma de pagamento mudou no Asaas, mas não ficou gravada. Atualize a tela.'); }
        x = data;
      }
      return responde(vista(x, await pixDe(x)));
    }

    // cliente no Asaas: CPF/CNPJ só no primeiro pagamento, e fica só no Asaas
    const { data: cad } = await db.from('gf_asaas_clientes').select('asaas_id').eq('perfil_id', user.id).maybeSingle();
    let cliente = cad?.asaas_id as string | undefined;
    if (!cliente) {
      const doc = String(b.cpf_cnpj || '').replace(/\D/g, '');
      if (!cpfCnpjValido(doc)) throw new Falha(422, 'Informe um CPF ou CNPJ válido.');
      const achado = await asaas(`/customers?cpfCnpj=${doc}&limit=1`);
      cliente = achado?.data?.[0]?.id;
      if (!cliente) {
        const c = await asaas('/customers', { method: 'POST', body: JSON.stringify({
          name: eu.nome, cpfCnpj: doc, email: user.email, mobilePhone: eu.whatsapp || undefined,
          externalReference: user.id, notificationDisabled: true,
        }) });
        cliente = c.id;
      }
      await db.from('gf_asaas_clientes').upsert({ perfil_id: user.id, asaas_id: cliente });
    }

    // Reserva a linha ANTES de falar com o Asaas: pedido_id é unique, então de dois toques no
    // botão (ou duas abas) só uma reserva passa. Sem isso, as duas chamadas criavam cobrança no
    // Asaas e o upsert guardava só uma: o cliente podia pagar duas vezes o mesmo pedido.
    const ocupado = 'A cobrança deste pedido está sendo criada. Espere alguns segundos e atualize a tela.';
    const nova = !x; // sem linha ainda; com linha, aqui só sobra o caso 'cancelado'
    let linha: any;
    if (nova) {
      const r = await db.from('gf_pagamentos').insert({
        pedido_id: p.id, cliente_id: p.autor_id, prestador_id: p.prestador_id,
        valor, metodo, status: 'pendente', pix_payload: null, pago_em: null,
      }).select('*').single();
      if (r.error) {
        if (r.error.code === '23505') { // outra chamada chegou primeiro
          const { data: outra } = await db.from('gf_pagamentos').select('*').eq('pedido_id', p.id).maybeSingle();
          if (outra?.asaas_id) { const y = await sincroniza(outra); return responde(vista(y, await pixDe(y))); }
          throw new Falha(409, ocupado);
        }
        console.error('gf_pagamentos reserva', r.error.message);
        throw new Falha(500, 'Não foi possível abrir a cobrança. Tente de novo.');
      }
      linha = r.data;
    } else {
      // cobrança cancelada antes: reabre a mesma linha, e só se ninguém reabriu primeiro
      const r = await db.from('gf_pagamentos').update({
        valor, metodo, status: 'pendente', asaas_id: null, asaas_status: null,
        invoice_url: null, pix_payload: null, vencimento: null, pago_em: null,
      }).eq('id', x.id).eq('status', 'cancelado').select('*').maybeSingle();
      if (r.error) { console.error('gf_pagamentos reabre', r.error.message); throw new Falha(500, 'Não foi possível abrir a cobrança. Tente de novo.'); }
      if (!r.data) throw new Falha(409, ocupado);
      linha = r.data;
    }

    let a: any;
    try {
      a = await asaas('/payments', { method: 'POST', body: JSON.stringify({
        customer: cliente, billingType, value: Math.round(valor * 100) / 100, dueDate: hojeSP(1),
        description: `Guincho Fácil: ${p.origem} › ${p.destino} · ${p.veiculo}`.slice(0, 500),
        externalReference: p.id,
        fine: { value: 0 }, interest: { value: 0 }, // sem multa/juros (o Asaas recusa multa padrão maior que serviços pequenos)
      }) });
    } catch (erro) {
      // sem cobrança no Asaas a reserva não pode travar o pedido: desfaz o que ela reservou
      // (o gatilho do banco devolve gf_pedidos.pagamento_status ao que era antes)
      const volta = nova
        ? db.from('gf_pagamentos').delete().eq('id', linha.id).is('asaas_id', null)
        : db.from('gf_pagamentos').update({ status: 'cancelado' }).eq('id', linha.id).is('asaas_id', null);
      const { error: eVolta } = await volta;
      if (eVolta) console.error('gf_pagamentos reserva presa', linha.id, eVolta.message);
      throw erro;
    }

    const { data: salvo, error } = await db.from('gf_pagamentos')
      .update({ asaas_id: a.id, asaas_status: a.status, invoice_url: a.invoiceUrl, vencimento: a.dueDate })
      .eq('id', linha.id).select('*').single();
    if (error) { console.error('gf_pagamentos save', error.message, a.id); throw new Falha(500, 'Cobrança criada no Asaas, mas não foi salva. Fale com o suporte.'); }
    console.log('cobrança criada', p.id, metodo, a.id);
    return responde(vista(salvo, await pixDe(salvo)), 201);
  } catch (e) {
    if (e instanceof Falha) return responde({ error: e.message }, e.status);
    console.error('gf-pagamento erro', e);
    return responde({ error: 'Não foi possível processar o pagamento agora. Tente de novo.' }, 500);
  }
});
