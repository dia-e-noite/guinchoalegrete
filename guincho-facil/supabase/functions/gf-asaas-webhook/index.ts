// GF · webhook do Asaas: confirma Pix/cartão sem o cliente precisar abrir o app.
// Configurar no Asaas (Integrações → Webhooks): URL desta função, eventos de cobrança
// (PAYMENT_*) e um token de autenticação. O mesmo token vai no segredo ASAAS_WEBHOOK_TOKEN.
// Publicar com verify_jwt desligado: quem autentica é o token do Asaas.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1';

const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const ESTORNO = ['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE'];
const ok = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

function iguais(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return ok({ error: 'Use POST.' }, 405);
  if (!iguais(req.headers.get('asaas-access-token') ?? '', Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? '')) return ok({ error: 'Não autorizado.' }, 401);
  let ev: any;
  try { ev = await req.json(); } catch { return ok({ error: 'Corpo inválido.' }, 400); }
  const pay = ev?.payment;
  if (!pay?.id || typeof pay.id !== 'string') return ok({ ignorado: true }); // eventos sem cobrança: só confirma o recebimento

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: x } = await db.from('gf_pagamentos').select('id,status,pago_em').eq('asaas_id', pay.id).maybeSingle();
  if (!x) return ok({ ignorado: true }); // cobrança de outro sistema na mesma conta Asaas

  const m: Record<string, unknown> = { asaas_status: pay.status ?? null };
  if (ev.event === 'PAYMENT_DELETED' || pay.deleted) m.status = 'cancelado';
  else if (PAGO.includes(pay.status)) {
    m.status = 'pago';
    m.pago_em = x.pago_em || new Date((pay.paymentDate || pay.clientPaymentDate || new Date().toISOString().slice(0, 10)) + 'T12:00:00-03:00').toISOString();
  } else if (ESTORNO.includes(pay.status)) m.status = 'estornado';
  if (x.status === 'pago' && m.status === 'cancelado') delete m.status; // pago não volta a cancelado

  const { error } = await db.from('gf_pagamentos').update(m).eq('id', x.id);
  if (error) { console.error('webhook update', error.message); return ok({ error: 'Falha ao gravar.' }, 500); } // o Asaas tenta de novo
  console.log('webhook', ev.event, pay.id, m.status ?? x.status);
  return ok({ ok: true });
});
