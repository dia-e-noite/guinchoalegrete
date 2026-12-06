-- GF · "Anunciar retorno" com desvio aceito e pagamento Pix/cartão pelo Asaas.
-- Só adiciona objetos novos (coluna com padrão, tabelas, funções); nada existente muda de comportamento.
--
-- 1) gf_retornos.desvio_km: quantos km o guincheiro aceita desviar da rota para pegar um pedido.
-- 2) gf_pagamentos: cobrança do pedido no Asaas (Pix ou cartão). Só o servidor (Edge Function
--    gf-pagamento, com service_role) grava; cliente, guincheiro do pedido e admin só leem.
-- 3) gf_asaas_clientes: id do cliente no Asaas por perfil. Ninguém do app lê (sem política).
-- 4) gf_pedidos.pagamento_status ganha 'cobranca_aberta' (cobrança criada, ainda não paga).
-- 5) Aviso no celular para o guincheiro quando o pagamento é confirmado.

-- 1) desvio aceito no retorno
alter table public.gf_retornos add column if not exists desvio_km integer not null default 50;
do $$ begin
  alter table public.gf_retornos add constraint gf_retornos_desvio_chk check (desvio_km between 0 and 300);
exception when duplicate_object then null; end $$;

-- 4) novo estado de pagamento do pedido
alter table public.gf_pedidos drop constraint if exists gf_pedidos_pagamento_chk;
alter table public.gf_pedidos add constraint gf_pedidos_pagamento_chk
  check (pagamento_status in ('fora_da_plataforma', 'cobranca_aberta', 'processado'));

-- 2) cobranças
create table if not exists public.gf_pagamentos (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null unique references public.gf_pedidos(id) on delete cascade,
  cliente_id uuid not null references public.gf_perfis(id),
  prestador_id uuid references public.gf_perfis(id),
  valor numeric(12,2) not null check (valor > 0),
  metodo text not null check (metodo in ('pix', 'cartao')),
  status text not null default 'pendente' check (status in ('pendente', 'pago', 'estornado', 'cancelado')),
  asaas_id text unique,
  asaas_status text,
  invoice_url text,
  pix_payload text,
  vencimento date,
  pago_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists gf_pagamentos_cliente_idx on public.gf_pagamentos(cliente_id);
create index if not exists gf_pagamentos_prestador_idx on public.gf_pagamentos(prestador_id);

-- 3) cliente no Asaas (CPF/CNPJ fica só no Asaas; aqui guardamos o id dele)
create table if not exists public.gf_asaas_clientes (
  perfil_id uuid primary key references public.gf_perfis(id) on delete cascade,
  asaas_id text not null,
  criado_em timestamptz not null default now()
);

alter table public.gf_pagamentos enable row level security;
alter table public.gf_asaas_clientes enable row level security;
revoke all on public.gf_pagamentos, public.gf_asaas_clientes from anon, authenticated;
grant select on public.gf_pagamentos to authenticated;
drop policy if exists gf_pag_sel on public.gf_pagamentos;
create policy gf_pag_sel on public.gf_pagamentos for select to authenticated
  using (cliente_id = auth.uid() or prestador_id = auth.uid() or public.gf_is_admin());

-- mantém gf_pedidos.pagamento_status em dia e avisa o guincheiro quando o dinheiro entra
create or replace function public.gf__pagamento_depois() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ped public.gf_pedidos;
begin
  update public.gf_pedidos set pagamento_status = case
      when new.status = 'pago' then 'processado'
      when new.status = 'pendente' then 'cobranca_aberta'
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

create or replace function public.gf__pagamento_antes() returns trigger
language plpgsql set search_path = public as $$
begin new.atualizado_em := now(); return new; end $$;

drop trigger if exists gf_pagamento_antes on public.gf_pagamentos;
create trigger gf_pagamento_antes before update on public.gf_pagamentos
  for each row execute function public.gf__pagamento_antes();
drop trigger if exists gf_pagamento_depois on public.gf_pagamentos;
create trigger gf_pagamento_depois after insert or update of status on public.gf_pagamentos
  for each row execute function public.gf__pagamento_depois();
