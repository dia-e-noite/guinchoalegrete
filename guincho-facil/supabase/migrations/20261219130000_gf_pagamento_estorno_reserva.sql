-- GF · pagamento: estorno deixa de virar "fora da plataforma" e a linha reservada some sozinha.
--
-- 1) gf_pedidos.pagamento_status ganha 'estornado'. Antes, 'estornado' e 'cancelado' caíam os dois
--    no 'fora_da_plataforma' (o padrão de quem nunca cobrou pelo app), então um pagamento devolvido
--    ficava indistinguível de um pedido pago na mão, e o relatório de pagamentos processados perdia
--    o rastro do dinheiro que voltou. Agora: pago → processado, pendente → cobranca_aberta,
--    estornado → estornado, cancelado → fora_da_plataforma (cobrança cancelada, nada em aberto).
-- 2) Gatilho de exclusão: a Edge Function gf-pagamento passa a reservar a linha do pagamento ANTES
--    de criar a cobrança no Asaas (o unique em pedido_id é o cadeado contra cobrança duplicada).
--    Se o Asaas recusar, ela apaga a reserva; sem este gatilho o pedido ficaria 'cobranca_aberta'
--    para sempre, apontando para uma cobrança que não existe.

-- 1) novo estado
alter table public.gf_pedidos drop constraint if exists gf_pedidos_pagamento_chk;
alter table public.gf_pedidos add constraint gf_pedidos_pagamento_chk
  check (pagamento_status in ('fora_da_plataforma', 'cobranca_aberta', 'processado', 'estornado'));

create or replace function public.gf__pagamento_depois() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ped public.gf_pedidos;
begin
  update public.gf_pedidos set pagamento_status = case new.status
      when 'pago' then 'processado'
      when 'pendente' then 'cobranca_aberta'
      when 'estornado' then 'estornado'
      else 'fora_da_plataforma' end
    where id = new.pedido_id;
  if new.status = 'pago' and (tg_op = 'INSERT' or old.status is distinct from 'pago') then
    select * into v_ped from public.gf_pedidos where id = new.pedido_id;
    begin
      perform public.gf__avisar(new.prestador_id, 'pagamento', 'Pagamento confirmado: ' || public.gf__brl(new.valor),
        v_ped.origem || ' › ' || v_ped.destino || ' · pago pelo app (' || case new.metodo when 'pix' then 'Pix' else 'cartão' end || ')',
        '#pedido/' || new.pedido_id, new.pedido_id);
      perform public.gf__avisar(new.cliente_id, 'pagamento', 'Pagamento recebido',
        v_ped.origem || ' › ' || v_ped.destino, '#pedido/' || new.pedido_id, new.pedido_id);
    exception when others then null; -- aviso nunca bloqueia o pagamento
    end;
  end if;
  return new;
end $$;

-- 2) linha de pagamento apagada: o pedido volta a não ter cobrança nenhuma pelo app.
-- Quando o próprio pedido é apagado, o cascade já tirou a linha dele e o update não acha nada.
create or replace function public.gf__pagamento_apagado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.gf_pedidos set pagamento_status = 'fora_da_plataforma' where id = old.pedido_id;
  return old;
end $$;

drop trigger if exists gf_pagamento_apagado on public.gf_pagamentos;
create trigger gf_pagamento_apagado after delete on public.gf_pagamentos
  for each row execute function public.gf__pagamento_apagado();
