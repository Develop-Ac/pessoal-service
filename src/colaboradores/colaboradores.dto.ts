import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Converte 'true'/'false'/'1'/'0' (query string) em booleano. */
export const toBool =({ value }: { value: unknown }) => {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return value;
};

export const aparar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Tipos de alocação suportados (CadastroColaboradores.tipo_alocacao). */
export const TIPOS_ALOCACAO = [
  'FIXO',
  'CORPORATIVO',
  'RATEIO_FIXO',
  'EXCECAO',
] as const;
export type TipoAlocacao = (typeof TIPOS_ALOCACAO)[number];

/** Filtros da listagem de colaboradores. */
export class ListarColaboradoresQuery {
  @ApiPropertyOptional({ description: 'Filtra por ativo (true/false)' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  ativo?: boolean;

  @ApiPropertyOptional({
    description: 'Apenas registros vigentes (vigencia_final IS NULL)',
    default: true,
  })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  vigentes?: boolean;

  @ApiPropertyOptional({
    description: 'Apenas colaboradores sem alocação (tipo_alocacao nulo)',
  })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  semAlocacao?: boolean;

  @ApiPropertyOptional({ description: 'Busca por nome ou matrícula' })
  @IsOptional()
  @IsString()
  busca?: string;
}

const MSG_NOME = 'Nome: informe o nome completo.';
const MSG_CPF = 'CPF inválido: confira os 11 dígitos.';

/**
 * Cadastro feito pelo RH antes de a pessoa aparecer na folha. Com equipe_id, a
 * pessoa também entra na escala; funcao e movel só valem nesse caso.
 */
export class CriarColaboradorDto {
  @ApiProperty({ example: 'JOSE DA SILVA', description: 'Gravado em maiúsculas e sem acento' })
  @IsString({ message: MSG_NOME })
  @IsNotEmpty({ message: MSG_NOME })
  @MaxLength(200, { message: 'Nome: até 200 caracteres.' })
  nome!: string;

  @ApiProperty({ example: '123' })
  @Transform(aparar)
  @Matches(/^\d{1,20}$/, { message: 'Matrícula: informe só números.' })
  matricula!: string;

  @ApiProperty({ example: '529.982.247-25', description: 'Com ou sem máscara' })
  @IsString({ message: MSG_CPF })
  @MaxLength(14, { message: MSG_CPF })
  cpf!: string;

  @ApiPropertyOptional({
    description: 'WhatsApp do aviso da escala; aceita máscara, grava só dígitos com 55.',
    example: '(65) 99999-9999',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  whatsapp?: string | null;

  @ApiPropertyOptional({
    description: 'Como o colaborador é chamado no aviso da escala; vazio usa o primeiro nome.',
    example: 'Zé',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60, { message: 'Nome no aviso: até 60 caracteres.' })
  nome_aviso?: string | null;

  @ApiPropertyOptional({ example: 1, description: 'Equipe da escala' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  equipe_id?: number;

  @ApiPropertyOptional({ example: 'Vendedor' })
  @IsOptional()
  @Transform(aparar)
  @IsString()
  @MaxLength(120)
  funcao?: string;

  @ApiPropertyOptional({ description: 'Folga móvel (recebe o aviso semanal)', default: false })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  movel?: boolean;
}

/** Atualização parcial do cadastro/alocação de um colaborador. */
export class AtualizarColaboradorDto {
  @ApiPropertyOptional({
    example: 'JOSE DA SILVA',
    description: 'Só em cadastro manual ainda não confirmado pela folha (vale também para matricula e cpf)',
  })
  @IsOptional()
  @IsString({ message: MSG_NOME })
  @IsNotEmpty({ message: MSG_NOME })
  @MaxLength(200, { message: 'Nome: até 200 caracteres.' })
  nome?: string;

  @ApiPropertyOptional({ example: '123' })
  @IsOptional()
  @Transform(aparar)
  @Matches(/^\d{1,20}$/, { message: 'Matrícula: informe só números.' })
  matricula?: string;

  @ApiPropertyOptional({ example: '529.982.247-25', description: 'Com ou sem máscara' })
  @IsOptional()
  @IsString({ message: MSG_CPF })
  @MaxLength(14, { message: MSG_CPF })
  cpf?: string;

  @ApiPropertyOptional({ example: 'ATACADO' })
  @IsOptional()
  @IsString()
  centro_custo_padrao?: string | null;

  @ApiPropertyOptional({ enum: TIPOS_ALOCACAO, example: 'RATEIO_FIXO' })
  @IsOptional()
  @IsIn(TIPOS_ALOCACAO)
  tipo_alocacao?: TipoAlocacao | null;

  @ApiPropertyOptional({ example: 40, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual_atacado?: number;

  @ApiPropertyOptional({ example: 30, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual_varejo?: number;

  @ApiPropertyOptional({ example: 20, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual_servico?: number;

  @ApiPropertyOptional({
    description: 'Rateio misto varejo+serviço',
    example: 10,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual_varejo_servico?: number;

  @ApiPropertyOptional({ example: 0, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual_corporativo?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  @ApiPropertyOptional({ example: 'Observação livre' })
  @IsOptional()
  @IsString()
  observacao?: string | null;

  @ApiPropertyOptional({
    description: 'WhatsApp do aviso da escala; aceita máscara, grava só dígitos com 55. Vazio limpa.',
    example: '(65) 99999-9999',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  whatsapp?: string | null;

  @ApiPropertyOptional({
    description: 'Como o colaborador é chamado no aviso da escala; vazio usa o primeiro nome.',
    example: 'Zé',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60, { message: 'Nome no aviso: até 60 caracteres.' })
  nome_aviso?: string | null;
}
