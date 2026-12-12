import {
  IsBoolean,
  ValidateIf,
  Matches,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateProductDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  brand?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(180)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  defaultSalePrice?: number;

  @IsOptional()
  @IsString()
  shortDescription?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  benefits?: string | null;

  @IsOptional()
  @IsString()
  ingredients?: string | null;

  @IsOptional()
  @IsString()
  howToUse?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  size?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  sizeUnit?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isVisible?: boolean;
}
