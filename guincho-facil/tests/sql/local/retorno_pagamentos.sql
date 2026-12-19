-- Teste local da migração 20261206120000_gf_retorno_desvio_pagamentos.sql.
-- Rodar depois de stub.sql, da migração de avisos (sem pg_net) e desta migração:
--   psql -d teste -v ON_ERROR_STOP=1 -f tests/sql/local/stub.sql
--   psql -d teste -v ON_ERROR_STOP=1 -f tests/sql/local/stub_retorno_pagamentos.sql
--   grep -v "create extension if not exists pg_net" supabase/migrations/20261101120000_gf_avisos.sql | psql -d teste -v ON_ERROR_STOP=1
--   psql -d teste -v ON_ERROR_STOP=1 -f supabase/migrations/20261206120000_gf_retorno_desvio_pagamentos.sql
--   psql -d teste -v ON_ERROR_STOP=1 -f supabase/migrations/20261219130000_gf_pagamento_estorno_reserva.sql
--   psql -d teste -v ON_ERROR_STOP=1 -f tests/sql/local/retorno_pagamentos.sql   # termina com "TESTES_OK 17" e desfaz tudo
begin;
create temp table _ok(n int);
insert into _ok values (0);
grant all on _ok to public;
create or replace function pg_temp.ok(cond boolean, nome text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FALHOU: %', nome; end if; update _ok set n = n + 1; end $$;

insert into public.gf_perfis(id, tipo, nome, aprovacao) values
  ('a0000000-0000-4000-8000-000000000001', 'cliente', 'Cliente', 'aprovado'),
  ('a0000000-0000-4000-8000-000000000002', 'guincheiro', 'Guincheiro', 'aprovado'),
  ('a0000000-0000-4000-8000-000000000003', 'cliente', 'Outro', 'aprovado');
insert into public.gf_push(endpoint, user_id, p256dh, auth) values
  ('https://push.exemplo/1', 'a0000000-0000-4000-8000-000000000002', repeat('x', 30), repeat('y', 10));
insert into public.gf__config values ('avisos_url', 'https://x/functions/v1/gf-avisos'), ('avisos_segredo', 's');
insert into public.gf_pedidos(id, autor_id, prestador_id, origem, destino, veiculo, status) values
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002',
   'Cacequi', 'Alegrete', 'Gol', 'aceito');

-- 1) desvio_km: padrão 50 e limites
insert into public.gf_retornos(id, guincheiro_id, origem, destino, saida, equipamento)
  values ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'Santa Maria', 'Alegrete', now(), 'Plataforma');
select pg_temp.ok((select desvio_km from public.gf_retornos where id = 'c0000000-0000-4000-8000-000000000001') = 50, 'desvio padrão 50');
update public.gf_retornos set desvio_km = 20 where id = 'c0000000-0000-4000-8000-000000000001';
select pg_temp.ok((select desvio_km from public.gf_retornos where id = 'c0000000-0000-4000-8000-000000000001') = 20, 'desvio atualiza');
do $$ begin
  begin update public.gf_retornos set desvio_km = 500; raise exception 'deveria recusar';
  exception when check_violation then null; end;
end $$;
select pg_temp.ok(true, 'desvio acima de 300 recusado');

-- 2) pagamento pendente marca o pedido como cobrança aberta
insert into public.gf_pagamentos(pedido_id, cliente_id, prestador_id, valor, metodo, asaas_id)
  values ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 350, 'pix', 'pay_1');
select pg_temp.ok((select pagamento_status from public.gf_pedidos where id = 'b0000000-0000-4000-8000-000000000001') = 'cobranca_aberta', 'cobrança aberta');
select pg_temp.ok(not exists (select 1 from public.gf_avisos where tipo = 'pagamento'), 'sem aviso antes de pagar');

-- 3) pago → processado + aviso para guincheiro e cliente, com envio ao celular só de quem tem aparelho
update public.gf_pagamentos set status = 'pago', pago_em = now() where asaas_id = 'pay_1';
select pg_temp.ok((select pagamento_status from public.gf_pedidos where id = 'b0000000-0000-4000-8000-000000000001') = 'processado', 'pedido processado');
select pg_temp.ok((select count(*) from public.gf_avisos where tipo = 'pagamento') = 2, 'dois avisos de pagamento');
select pg_temp.ok(exists (select 1 from public.gf_avisos where tipo = 'pagamento' and user_id = 'a0000000-0000-4000-8000-000000000002'
  and titulo = 'Pagamento confirmado: R$ 350,00'), 'aviso do guincheiro com valor');
select pg_temp.ok((select count(*) from net.chamadas) = 1, 'um envio ao celular');
-- repetir o "pago" (webhook duplicado) não duplica aviso
update public.gf_pagamentos set status = 'pago', asaas_status = 'RECEIVED' where asaas_id = 'pay_1';
select pg_temp.ok((select count(*) from public.gf_avisos where tipo = 'pagamento') = 2, 'webhook repetido não duplica');

-- 3b) estorno NÃO pode virar 'fora_da_plataforma' (ficava igual a quem nunca cobrou pelo app);
-- cobrança cancelada, sim: não há mais nada em aberto no app.
update public.gf_pagamentos set status = 'estornado' where asaas_id = 'pay_1';
select pg_temp.ok((select pagamento_status from public.gf_pedidos where id = 'b0000000-0000-4000-8000-000000000001') = 'estornado', 'estorno marcado no pedido');
update public.gf_pagamentos set status = 'cancelado' where asaas_id = 'pay_1';
select pg_temp.ok((select pagamento_status from public.gf_pedidos where id = 'b0000000-0000-4000-8000-000000000001') = 'fora_da_plataforma', 'cancelado volta a fora da plataforma');
update public.gf_pagamentos set status = 'pendente' where asaas_id = 'pay_1';

-- 4) permissões: cliente e guincheiro leem; outro não; ninguém do app grava
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001"}', true);
select pg_temp.ok((select count(*) from public.gf_pagamentos) = 1, 'cliente lê a cobrança');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000003"}', true);
select pg_temp.ok((select count(*) from public.gf_pagamentos) = 0, 'outro não lê');
do $$ begin
  begin update public.gf_pagamentos set status = 'pago'; raise exception 'deveria recusar';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.gf_asaas_clientes; raise exception 'deveria recusar';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.ok(true, 'app não grava pagamento nem lê clientes Asaas');
reset role;

-- 5) reserva desfeita: quando o Asaas recusa, a Edge Function apaga a linha que tinha reservado
-- e o pedido não pode continuar apontando para uma cobrança que não existe.
select pg_temp.ok((select pagamento_status from public.gf_pedidos where id = 'b0000000-0000-4000-8000-000000000001') = 'cobranca_aberta', 'reserva abre cobrança');
delete from public.gf_pagamentos where asaas_id = 'pay_1';
select pg_temp.ok((select pagamento_status from public.gf_pedidos where id = 'b0000000-0000-4000-8000-000000000001') = 'fora_da_plataforma', 'reserva apagada limpa o pedido');

select 'TESTES_OK ' || n from _ok;
rollback;
