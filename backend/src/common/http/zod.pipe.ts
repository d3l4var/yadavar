import { PipeTransform, Injectable, ArgumentMetadata } from '@nestjs/common';
import { ZodTypeAny } from 'zod';

/** Validates and narrows a request body/query with a Zod schema (Stack: Zod 3.x). */
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodTypeAny) {}

  transform(value: unknown, _metadata: ArgumentMetadata) {
    return this.schema.parse(value);
  }
}
