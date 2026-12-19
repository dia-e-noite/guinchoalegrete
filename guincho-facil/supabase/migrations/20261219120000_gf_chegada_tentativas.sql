-- GF · conserta o limite de tentativas do código de chegada.
--
-- Problema: em gf_confirmar_chegada, o código errado incrementava
-- gf_pedido_segredos.tentativas e logo em seguida chamava gf__erro(), que faz
-- "raise exception". A exceção desfaz a transação inteira, inclusive o incremento,
-- então tentativas nunca saía de 0 e a trava "tentativas >= 5" jamais pegava:
-- o guincheiro podia tentar os 10 mil códigos de 4 dígitos sem nenhum freio.
--
-- Correção: código errado e bloqueio deixam de lançar exceção e passam a devolver
-- {"ok": false, "erro": ...}, de modo que o incremento commita junto. Falta de
-- permissão e atendimento fora de andamento continuam lançando, porque ali não há
-- nada para gravar. O "for update" em gf_pedido_segredos serializa tentativas
-- simultâneas, então duas chamadas em paralelo não compartilham o mesmo contador.
--
-- O retorno muda de void para jsonb, e isso "create or replace" não faz: precisa
-- de drop + create, e os grants têm de ser refeitos depois do drop.

drop function if exists public.gf_confirmar_chegada(uuid, text);

create function public.gf_confirmar_chegada(p_pedido uuid, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ped public.gf_pedidos; v_s public.gf_pedido_segredos; v_restam int;
begin
  select * into v_ped from public.gf_pedidos where id = p_pedido for update;
  if not found or v_ped.prestador_id is distinct from auth.uid() then perform public.gf__erro('Você não atende este pedido.'); end if;
  if v_ped.status not in ('aceito', 'a_caminho', 'no_local', 'em_transporte') then perform public.gf__erro('O atendimento não está em andamento.'); end if;
  if v_ped.chegada_confirmada_em is not null then return jsonb_build_object('ok', true, 'ja_confirmada', true); end if;
  select * into v_s from public.gf_pedido_segredos where pedido_id = p_pedido for update;
  if not found then perform public.gf__erro('Código ainda não gerado para este atendimento.'); end if;

  if v_s.tentativas >= 5 then
    return jsonb_build_object('ok', false, 'bloqueado', true,
      'erro', 'Muitas tentativas. Peça ao cliente para conferir o código no app dele e fale com o GF.');
  end if;

  if btrim(coalesce(p_codigo, '')) <> v_s.codigo then
    update public.gf_pedido_segredos set tentativas = tentativas + 1 where pedido_id = p_pedido
      returning 5 - tentativas into v_restam;
    return jsonb_build_object('ok', false, 'restam', v_restam,
      'erro', 'Código incorreto. Confira com o cliente.');
  end if;

  update public.gf_pedidos set chegada_confirmada_em = now(), atualizado_em = now(),
    status = case when status in ('aceito', 'a_caminho') then 'no_local' else status end
  where id = p_pedido;
  if v_ped.status in ('aceito', 'a_caminho') then
    perform public.gf__evento(p_pedido, 'status', v_ped.status, 'no_local', 'Chegada confirmada pelo código do cliente');
  else
    perform public.gf__evento(p_pedido, 'chegada', null, null, 'Chegada confirmada pelo código do cliente');
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.gf_confirmar_chegada(uuid, text) from public, anon;
grant execute on function public.gf_confirmar_chegada(uuid, text) to authenticated;
