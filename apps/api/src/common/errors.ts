import { HttpException, HttpStatus } from '@nestjs/common';

export const apiError = (status: HttpStatus, code: string, message: string, extra: Record<string, unknown> = {}) =>
  new HttpException({ error: { code, message, ...extra } }, status);

export const notFound = (message = 'Not found') => apiError(HttpStatus.NOT_FOUND, 'not_found', message);
export const unauthorized = (message = 'Please sign in') => apiError(HttpStatus.UNAUTHORIZED, 'unauthorized', message);
export const forbidden = (message = 'Not allowed') => apiError(HttpStatus.FORBIDDEN, 'forbidden', message);
