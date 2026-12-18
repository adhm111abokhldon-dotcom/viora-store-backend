import {
  categories,
  concerns,
  type Category,
  type Concern,
} from '../storefront.js';
import {
  IsBoolean,
  IsIn,
  IsArray,
  ArrayUnique,
  IsInt,
  Max,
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
  @Matches(/\S/)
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
  @Max(99999999.99)
  defaultSalePrice?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  discountPercentage?: number | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  costPrice?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  stockQuantity?: number;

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

  @IsOptional()
  @IsString()
  @MaxLength(150)
  nameEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  nameAr?: string | null;

  @IsOptional()
  @IsString()
  shortDescriptionEn?: string | null;

  @IsOptional()
  @IsString()
  shortDescriptionAr?: string | null;

  @IsOptional()
  @IsString()
  descriptionEn?: string | null;

  @IsOptional()
  @IsString()
  descriptionAr?: string | null;

  @IsOptional()
  @IsString()
  benefitsEn?: string | null;

  @IsOptional()
  @IsString()
  benefitsAr?: string | null;

  @IsOptional()
  @IsString()
  ingredientsEn?: string | null;

  @IsOptional()
  @IsString()
  ingredientsAr?: string | null;

  @IsOptional()
  @IsString()
  howToUseEn?: string | null;

  @IsOptional()
  @IsString()
  howToUseAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(70)
  seoTitleEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(70)
  seoTitleAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  seoDescriptionEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  seoDescriptionAr?: string | null;

  @IsOptional()
  @IsIn(categories)
  category?: Category | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsIn(concerns, { each: true })
  skinConcerns?: Concern[];

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isFeatured?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isBestSeller?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  sortOrder?: number;
}
