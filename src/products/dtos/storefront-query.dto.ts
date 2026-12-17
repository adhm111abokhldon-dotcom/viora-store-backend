import { IsIn, IsOptional, IsString } from 'class-validator';
import {
  categories,
  concerns,
  type Category,
  type Concern,
  type Language,
} from '../storefront.js';

export class LanguageQuery {
  @IsOptional()
  @IsIn(['en', 'ar'])
  lang?: Language;
}

export class StorefrontQuery extends LanguageQuery {
  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsIn(categories)
  category?: Category;

  @IsOptional()
  @IsIn(concerns)
  concern?: Concern;

  @IsOptional()
  @IsIn(['true', 'false'])
  featured?: 'true' | 'false';

  @IsOptional()
  @IsIn(['true', 'false'])
  bestSeller?: 'true' | 'false';
}
