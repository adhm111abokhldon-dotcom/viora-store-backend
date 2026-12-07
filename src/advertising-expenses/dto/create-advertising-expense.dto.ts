import {
  IsInt,
  IsPositive,
  IsNumber,
  IsOptional,
  IsString,
  IsNotEmpty,
  IsDateString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateAdvertisingExpenseDto {
  @IsInt()
  @IsPositive()
  adId: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;

  @IsDateString()
  date: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  platform: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}
