import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ehSegunda } from './aviso-regras';
import { DataQuery, EnviarAvisosDto, EnviarLiderDto, SemanaQuery } from './escala.dto';
import { EscalaAvisoService } from './escala-aviso.service';
import { EscalaLiderService } from './escala-lider.service';

/** A semana do aviso é sempre identificada pela segunda-feira. */
function exigirSegunda(semana: string) {
  if (!ehSegunda(semana)) {
    throw new BadRequestException({ error: 'SEMANA_INVALIDA', message: 'semana precisa ser uma segunda-feira (AAAA-MM-DD).' });
  }
}

/**
 * Aviso semanal da escala. Sem tela na intranet: o proxy do front
 * (/api/proxy/pessoal) recusa /escala/*, então estas rotas só são chamadas
 * direto no serviço, com o APP_TOKEN.
 */
@ApiTags('Escala')
@Controller('escala/avisos')
export class EscalaController {
  constructor(private readonly service: EscalaAvisoService) {}

  @Get('previa')
  @ApiOperation({ summary: 'Prévia do aviso semanal: o que cada pessoa receberia (não envia nem grava)' })
  async previa(@Query() q: SemanaQuery) {
    exigirSegunda(q.semana);
    return this.service.previa(q.semana);
  }

  @Post('enviar')
  @HttpCode(202)
  @ApiOperation({ summary: 'Dispara a passada completa da semana em segundo plano (teste: só para ESCALA_TESTE_TELEFONE; nomes: só para algumas pessoas)' })
  async enviar(@Body() dto: EnviarAvisosDto) {
    exigirSegunda(dto.semana);
    const teste = dto.teste === true;
    if (teste && !process.env.ESCALA_TESTE_TELEFONE) {
      throw new BadRequestException({ error: 'TESTE_SEM_TELEFONE', message: 'Defina ESCALA_TESTE_TELEFONE para enviar em modo de teste.' });
    }
    if (!this.service.runnerConfigurado()) {
      throw new BadRequestException({ error: 'RUNNER_NAO_CONFIGURADO', message: 'RUNNER_URL e IA_RUNNER_TOKEN não configurados.' });
    }
    // Envio só para alguns: nome que não bate, ou bate em mais de uma pessoa, recusa o pedido inteiro.
    const escolha = dto.nomes ? await this.service.escolher(dto.semana, dto.nomes) : null;
    if (escolha?.problemas.length) {
      throw new BadRequestException({ error: 'NOMES_INVALIDOS', message: escolha.problemas.join('; ') });
    }
    this.service.iniciarPassada({ semana: dto.semana, modo: 'completa', teste, apenas: escolha?.chaves });
    return { iniciada: true, semana: dto.semana, teste, pessoas: escolha ? escolha.nomes : 'todas' };
  }

  @Get()
  @ApiOperation({ summary: 'Avisos gravados da semana (status de cada pessoa)' })
  async listar(@Query() q: SemanaQuery) {
    exigirSegunda(q.semana);
    return this.service.listar(q.semana);
  }
}

/**
 * Aviso diário ao líder (equipes de folga móvel). Como /escala/avisos, o proxy
 * do front recusa estas rotas: só são chamadas direto no serviço, com o APP_TOKEN.
 */
@ApiTags('Escala')
@Controller('escala/lideres')
export class EscalaLiderController {
  constructor(
    private readonly service: EscalaLiderService,
    private readonly aviso: EscalaAvisoService,
  ) {}

  @Get('previa')
  @ApiOperation({ summary: 'Prévia do aviso ao líder no dia: por equipe móvel, se envia, o motivo, os líderes e o texto (não envia nem grava)' })
  previa(@Query() q: DataQuery) {
    return this.service.previa(q.data);
  }

  @Post('enviar')
  @HttpCode(202)
  @ApiOperation({ summary: 'Dispara a passada completa do aviso ao líder no dia em segundo plano (teste: só para ESCALA_TESTE_TELEFONE)' })
  enviar(@Body() dto: EnviarLiderDto) {
    const teste = dto.teste === true;
    if (teste && !process.env.ESCALA_TESTE_TELEFONE) {
      throw new BadRequestException({ error: 'TESTE_SEM_TELEFONE', message: 'Defina ESCALA_TESTE_TELEFONE para enviar em modo de teste.' });
    }
    if (!this.aviso.runnerConfigurado()) {
      throw new BadRequestException({ error: 'RUNNER_NAO_CONFIGURADO', message: 'RUNNER_URL e IA_RUNNER_TOKEN não configurados.' });
    }
    this.service.iniciarPassada({ data: dto.data, modo: 'completa', teste });
    return { iniciada: true, data: dto.data, teste };
  }
}

/**
 * Aviso da escala de UMA pessoa, pelo botão da tela Pessoal › Colaboradores.
 * Fica sob /colaboradores para passar pelo proxy da intranet com as travas de
 * lá: sessão para ver a prévia, Editar em /pessoal/colaboradores para enviar.
 */
@ApiTags('Escala')
@Controller('colaboradores')
export class EscalaColaboradorController {
  constructor(private readonly service: EscalaAvisoService) {}

  @Get(':id/aviso-escala')
  @ApiOperation({ summary: 'Prévia do aviso da escala de um colaborador na semana (não envia nem grava)' })
  previa(@Param('id', ParseIntPipe) id: number, @Query() q: SemanaQuery) {
    exigirSegunda(q.semana);
    return this.service.previaIndividual(id, q.semana);
  }

  @Post(':id/aviso-escala')
  @HttpCode(200)
  @ApiOperation({ summary: 'Envia agora o aviso da escala da semana a um colaborador e grava o resultado' })
  enviar(@Param('id', ParseIntPipe) id: number, @Body() dto: SemanaQuery) {
    exigirSegunda(dto.semana);
    return this.service.enviarIndividual(id, dto.semana);
  }
}
