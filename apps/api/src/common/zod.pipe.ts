import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value ?? {});
    if (!r.success) {
      const first = r.error.issues[0];
      throw new BadRequestException({
        error: { code: 'invalid_input', message: first?.message ?? 'Invalid input', field: first?.path.join('.') || undefined }
      });
    }
    return r.data;
  }
}
