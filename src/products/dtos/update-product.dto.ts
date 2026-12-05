import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsPositive,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  brand?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  slug?: string;

  @IsOptional()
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

  @IsOptional()
  @IsBoolean()
  isVisible?: boolean;
}
