import {
  IsBoolean,
  IsInt,
  IsPositive,
  IsString,
  Matches,
  ValidateIf,
} from 'class-validator';

export class CompleteLegacyOrderDto {
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  address?: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  isPaymentReceived?: boolean;

  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @IsPositive()
  adId?: number;
}
