-- Complemento de stub.sql para testar a migração de retorno/pagamentos:
-- versões mínimas de gf_retornos, gf_is_admin e da coluna pagamento_status, como já existem no Supabase.
alter table public.gf_pedidos add column pagamento_status text not null default 'fora_da_plataforma';
alter table public.gf_pedidos add constraint gf_pedidos_pagamento_chk check (pagamento_status in ('fora_da_plataforma','processado'));
create table public.gf_retornos(id uuid primary key default gen_random_uuid(), guincheiro_id uuid references public.gf_perfis(id),
  origem text, destino text, saida timestamptz, equipamento text, obs text, status text default 'ativo',
  criado_em timestamptz default now(), sentido text default 'retorno', vagas int default 1);
create function public.gf_is_admin() returns boolean language sql stable security definer as $$
  select coalesce((select is_admin from public.gf_perfis where id = auth.uid()), false) $$;
grant execute on function public.gf_is_admin() to authenticated;
