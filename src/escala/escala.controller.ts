import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ehSegunda } from './aviso-regras';
import { EnviarAvisosDto, SemanaQuery } from './escala.dto';
import { EscalaAvisoService } from './escala-aviso.service';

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
