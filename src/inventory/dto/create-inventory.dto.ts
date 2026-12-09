import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateInventoryDto {
  @IsInt()
  @Min(1)
  productId: number;

  @IsInt()
  quantityChange: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}
