import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsString, Matches } from 'class-validator';
import { toBool } from '../colaboradores/colaboradores.dto';

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MSG_DATA = 'semana: use AAAA-MM-DD (a segunda-feira da semana).';

/** Semana do aviso: a segunda-feira, AAAA-MM-DD. */
export class SemanaQuery {
  @ApiProperty({ example: '2026-12-14', description: 'Segunda-feira da semana (AAAA-MM-DD)' })
  @Matches(DATA, { message: MSG_DATA })
  semana!: string;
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
