import {
  IsInt,
  IsNumber,
  IsObject,
  ValidateIf,
  IsPositive,
  Min,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
} from 'class-validator';
import { Type } from 'class-transformer';

import { CreatePurchaseProductDto } from './create-purchase-product.dto.js';

@ValidatorConstraint({
  name: 'exactlyOneProductSource',
  async: false,
})
class ExactlyOneProductSource implements ValidatorConstraintInterface {
  validate(_: unknown, args: ValidationArguments): boolean {
    const item = args.object as CreatePurchaseItemDto;

    const hasProductId = item.productId !== undefined;
    const hasNewProduct = item.newProduct !== undefined;

    return hasProductId !== hasNewProduct;
  }

  defaultMessage(): string {
    return 'Provide either productId or newProduct, not both.';
  }
}

export class CreatePurchaseItemDto {
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  productId?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => CreatePurchaseProductDto)
  newProduct?: CreatePurchaseProductDto;

  // This field also triggers the cross-field validation above.
  @Validate(ExactlyOneProductSource)
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  quantity: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitCost: number;
}
