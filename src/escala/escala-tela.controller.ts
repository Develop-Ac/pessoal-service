import {
  BadRequestException, Body, Controller, createParamDecorator, ExecutionContext, Get, Param, ParseIntPipe, Patch, Post, Put, Query,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AlterarDiasDto, AtualizarPessoaDto, GradeQuery, IncluirPessoaDto, LideresDto, LogQuery } from './escala.dto';
import { EscalaTelaService } from './escala-tela.service';

export interface UsuarioTela { id: string; nome: string }

/**
 * Quem fez a gravação. O proxy da intranet autentica com token de serviço
 * (req.user vazio), então a identidade chega em x-usuario-id e x-usuario-nome
 * (nome com encodeURIComponent, porque cabeçalho não aceita acento).
 */
export function lerUsuario(headers: Record<string, unknown>): UsuarioTela {
  const id = String(headers['x-usuario-id'] ?? '').trim();
  let nome = '';
  try {
    nome = decodeURIComponent(String(headers['x-usuario-nome'] ?? '')).trim().slice(0, 120);
  } catch {
    // nome mal codificado conta como ausente
  }
  if (!id || !nome) {
    throw new BadRequestException({ error: 'USUARIO_NAO_INFORMADO', message: 'Envie x-usuario-id e x-usuario-nome.' });
  }
  return { id: id.slice(0, 40), nome };
}

export const Usuario = createParamDecorator((_: unknown, ctx: ExecutionContext) => lerUsuario(ctx.switchToHttp().getRequest().headers));

/**
 * Tela Pessoal › Escala (pela intranet, via proxy /api/proxy/pessoal):
 * leitura da grade do mês, do histórico de alterações e das equipes; gravação
 * dos dias, dos líderes e das pessoas (exigem x-usuario-id e x-usuario-nome).
 */
@ApiTags('Escala')
@Controller('escala')
export class EscalaTelaController {
  constructor(private readonly service: EscalaTelaService) {}

  @Get('grade')
  @ApiOperation({ summary: 'Grade do mês: equipes, líderes, pessoas ativas e o código de cada dia' })
  grade(@Query() q: GradeQuery) {
    return this.service.grade(q.mes);
  }

  @Get('log')
  @ApiOperation({ summary: 'Histórico de alterações da escala (50 por página, mais novo primeiro)' })
  log(@Query() q: LogQuery) {
    return this.service.log(q);
  }

  @Put('dias')
  @ApiHeader({ name: 'x-usuario-id', required: true })
  @ApiHeader({ name: 'x-usuario-nome', required: true, description: 'encodeURIComponent do nome' })
  @ApiOperation({ summary: 'Altera um período da escala de uma pessoa e grava o histórico' })
  alterarDias(@Body() dto: AlterarDiasDto, @Usuario() usuario: UsuarioTela) {
    return this.service.alterarDias(dto, usuario);
  }

  @Get('equipes')
  @ApiOperation({ summary: 'Equipes com líderes e pessoas (inclusive as fora da escala)' })
  equipes() {
    return this.service.listarEquipes();
  }

  @Put('equipes/:id/lideres')
  @ApiHeader({ name: 'x-usuario-id', required: true })
  @ApiHeader({ name: 'x-usuario-nome', required: true, description: 'encodeURIComponent do nome' })
  @ApiOperation({ summary: 'Troca os líderes da equipe (todos do cadastro vigente e ativo)' })
  trocarLideres(@Param('id', ParseIntPipe) id: number, @Body() dto: LideresDto, @Usuario() _usuario: UsuarioTela) {
    return this.service.trocarLideres(id, dto.lideres);
  }

  @Post('pessoas')
  @ApiHeader({ name: 'x-usuario-id', required: true })
  @ApiHeader({ name: 'x-usuario-nome', required: true, description: 'encodeURIComponent do nome' })
  @ApiOperation({ summary: 'Inclui na escala uma pessoa do cadastro vigente' })
  incluirPessoa(@Body() dto: IncluirPessoaDto, @Usuario() _usuario: UsuarioTela) {
    return this.service.incluirPessoa(dto);
  }

  @Patch('pessoas')
  @ApiHeader({ name: 'x-usuario-id', required: true })
  @ApiHeader({ name: 'x-usuario-nome', required: true, description: 'encodeURIComponent do nome' })
  @ApiOperation({ summary: 'Muda equipe, função, móvel ou ativo de uma pessoa da escala (os dias gravados ficam)' })
  atualizarPessoa(@Body() dto: AtualizarPessoaDto, @Usuario() _usuario: UsuarioTela) {
    return this.service.atualizarPessoa(dto);
  }
}
