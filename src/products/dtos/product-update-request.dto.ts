import {
  ArrayUnique,
  IsArray,
  IsDefined,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

import { UpdateProductDto } from './update-product.dto.js';
import { ProductImageType } from '../enums/product-images-type.enum.js';

class UpdateImageDto {
  @IsInt()
  @Min(1)
  id: number;

  @IsOptional()
  @IsEnum(ProductImageType)
  type?: ProductImageType;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

class NewImageDto {
  @IsInt()
  @Min(0)
  fileIndex: number;

  @IsEnum(ProductImageType)
  type: ProductImageType;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class ImageChangesDto {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  deleteIds?: number[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateImageDto)
  @ArrayUnique((image: UpdateImageDto) => image?.id)
  updates?: UpdateImageDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NewImageDto)
  @ArrayUnique((image: NewImageDto) => image?.fileIndex)
  additions?: NewImageDto[];
}

export class ProductUpdateRequestDto {
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateProductDto)
  product: UpdateProductDto;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => ImageChangesDto)
  images?: ImageChangesDto;
}