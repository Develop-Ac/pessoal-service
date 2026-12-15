import type { Catalogo } from './common/avisos/avisos-client';

/**
 * O QUE O PESSOAL-SERVICE EMITE — catálogo sincronizado no boot com o
 * avisos-service (regra nasce inativa; liga-se em /avisos/config).
 */
export const CATALOGO_PESSOAL: Catalogo = {
  'escala.envio_falhou': {
    descricao:
      'Última passada do sábado (12h) terminou com colaboradores sem o aviso da escala da semana, ou com o resumo ao responsável não entregue.',
    titulo: 'Escala da semana de {semana}: {total} aviso(s) não enviados',
    corpo: '{nomes}',
    link: '/pessoal/colaboradores',
    canais: ['badge'],
    prioridade: 'alta',
    alvo: { tipo: 'tela', valor: '/pessoal/colaboradores' },
  },
  'escala.lider_falhou': {
    descricao:
      'Última passada do aviso diário ao líder (7h50) terminou com líder sem o aviso, equipe móvel com ausência e sem líder, ou escala do dia não carregada.',
    titulo: 'Aviso ao líder de {data}: {total} pendência(s)',
    corpo: '{detalhes}',
    link: '/pessoal/escala',
    canais: ['badge'],
    prioridade: 'alta',
    alvo: { tipo: 'tela', valor: '/pessoal/escala' },
  },
};
