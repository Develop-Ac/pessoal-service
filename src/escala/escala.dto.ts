import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { toBool } from '../colaboradores/colaboradores.dto';
import { CODIGOS_ALTERACAO } from './alteracao';

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MSG_DATA = 'semana: use AAAA-MM-DD (a segunda-feira da semana).';

/** Semana do aviso: a segunda-feira, AAAA-MM-DD. */
export class SemanaQuery {
  @ApiProperty({ example: '2026-12-14', description: 'Segunda-feira da semana (AAAA-MM-DD)' })
  @Matches(DATA, { message: MSG_DATA })
  semana!: string;
}

/** Mês da grade da escala: AAAA-MM. */
export class GradeQuery {
  @ApiProperty({ example: '2026-12', description: 'Mês (AAAA-MM)' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'mes: use AAAA-MM.' })
  mes!: string;
}

/** Filtros do histórico de alterações da escala (de/ate = dia em que a alteração foi feita). */
export class LogQuery {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'Alterações feitas a partir deste dia (AAAA-MM-DD)' })
  @IsOptional()
  @Matches(DATA, { message: 'de: use AAAA-MM-DD.' })
  de?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Alterações feitas até este dia, inclusive (AAAA-MM-DD)' })
  @IsOptional()
  @Matches(DATA, { message: 'ate: use AAAA-MM-DD.' })
  ate?: string;

  @ApiPropertyOptional({ description: 'Pedaço do nome do colaborador' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  pessoa?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;
}

const aparar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Alteração de um período da escala de uma pessoa (PUT /escala/dias). Código vazio = dia de trabalho. */
export class AlterarDiasDto {
  @ApiProperty({ example: '123' })
  @Transform(aparar)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  matricula!: string;

  @ApiProperty({ example: 'JOSE DA SILVA' })
  @Transform(aparar)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  nome!: string;

  @ApiProperty({ example: '2026-12-15', description: 'Primeiro dia (AAAA-MM-DD)' })
  @Matches(DATA, { message: 'de: use AAAA-MM-DD.' })
  de!: string;

  @ApiProperty({ example: '2026-12-16', description: 'Último dia, inclusive (AAAA-MM-DD)' })
  @Matches(DATA, { message: 'ate: use AAAA-MM-DD.' })
  ate!: string;

  @ApiProperty({ enum: CODIGOS_ALTERACAO, description: "'' = trabalho, F = folga, FE = férias, A = atestado, X = loja fechada" })
  @IsIn(CODIGOS_ALTERACAO, { message: "codigo: use '', F, FE, A ou X." })
  codigo!: string;

  @ApiPropertyOptional({ example: 'Troca de folga', description: 'Opcional: a tela só manda na troca de folga' })
  @IsOptional()
  @Transform(aparar)
  @IsString()
  @MaxLength(300, { message: 'motivo: até 300 caracteres.' })
  motivo?: string;
}

/** Pessoa do cadastro (matrícula + nome), como em EscalaDia. */
export class PessoaRef {
  @ApiProperty({ example: '123' })
  @Transform(aparar)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  matricula!: string;

  @ApiProperty({ example: 'JOSE DA SILVA' })
  @Transform(aparar)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  nome!: string;
}

/** Lista nova de líderes de uma equipe (PUT /escala/equipes/:id/lideres). Vazia = equipe sem líder. */
export class LideresDto {
  @ApiProperty({ type: [PessoaRef] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PessoaRef)
  lideres!: PessoaRef[];
}

/** Inclusão de uma pessoa do cadastro vigente na escala (POST /escala/pessoas). */
export class IncluirPessoaDto extends PessoaRef {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  equipe_id!: number;

  @ApiPropertyOptional({ example: 'Vendedor' })
  @IsOptional()
  @Transform(aparar)
  @IsString()
  @MaxLength(120)
  funcao?: string;

  @ApiProperty({ description: 'Folga móvel (recebe o aviso semanal)' })
  @Transform(toBool)
  @IsBoolean()
  movel!: boolean;
}

/** Alteração de uma pessoa da escala (PATCH /escala/pessoas); só os campos enviados mudam. */
export class AtualizarPessoaDto extends PessoaRef {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  equipe_id?: number;

  @ApiPropertyOptional({ example: 'Vendedor', description: 'Vazio apaga a função' })
  @IsOptional()
  @Transform(aparar)
  @IsString()
  @MaxLength(120)
  funcao?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  movel?: boolean;

  @ApiPropertyOptional({ description: 'false tira a pessoa da escala (os dias gravados ficam)' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  ativo?: boolean;
}

/** Dia do aviso ao líder: AAAA-MM-DD. */
export class DataQuery {
  @ApiProperty({ example: '2026-12-15', description: 'Dia (AAAA-MM-DD)' })
  @Matches(DATA, { message: 'data: use AAAA-MM-DD.' })
  data!: string;
}

export class EnviarLiderDto extends DataQuery {
  @ApiPropertyOptional({ description: 'true: manda tudo para ESCALA_TESTE_TELEFONE e não grava nada' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  teste?: boolean;
}

export class EnviarAvisosDto extends SemanaQuery {
  @ApiPropertyOptional({ description: 'true: manda tudo para ESCALA_TESTE_TELEFONE e não grava nada' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  teste?: boolean;

  @ApiPropertyOptional({
    example: ['MANOEL CARLOS', 'JHAYMES'],
    description: 'Envia só para estas pessoas: pedaço do nome, cada um batendo em exatamente uma pessoa da escala da semana',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @IsString({ each: true })
  nomes?: string[];
}
