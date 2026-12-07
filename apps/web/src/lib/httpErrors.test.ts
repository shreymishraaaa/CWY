import { describe, expect, it } from 'vitest';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import {
  FALLBACK_ERROR_TEXT,
  HTTP_STATUS_TEXT,
  NETWORK_ERROR_TEXT,
  TIMEOUT_ERROR_TEXT,
  errorText,
  httpErrorText,
} from './httpErrors';

function failed(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response = { status, statusText: '', headers: {}, config, data } as AxiosResponse;
  return new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    config,
    null,
    response,
  );
}

describe('httpErrorText', () => {
  it('puts the code in front of a sentence the server wrote for people', () => {
    expect(httpErrorText(404, 'Paper not found.')).toBe('Error 404: Paper not found.');
  });

  it.each([
    [404, 'Not found'],
    [404, 'Not found.'],
    [403, 'Forbidden'],
    [401, 'Unauthorized'],
    [500, 'Internal server error.'],
    [400, 'Invalid request.'],
  ])('replaces the bare status name of a %i with what it means', (status, name) => {
    expect(httpErrorText(status, name)).toBe(`Error ${status}: ${HTTP_STATUS_TEXT[status]}`);
  });

  it('explains a status with no message, falling back to its class', () => {
    expect(httpErrorText(404)).toBe(`Error 404: ${HTTP_STATUS_TEXT[404]}`);
    expect(httpErrorText(418)).toBe(`Error 418: ${HTTP_STATUS_TEXT[400]}`);
    expect(httpErrorText(507)).toBe(`Error 507: ${HTTP_STATUS_TEXT[500]}`);
  });
});

describe('errorText', () => {
  it('never shows axios’s own message', () => {
    expect(errorText(failed(403, { success: false, error: 'Forbidden.' }))).toBe(
      `Error 403: ${HTTP_STATUS_TEXT[403]}`,
    );
    expect(errorText(failed(422, '<Error>…</Error>'))).toBe(`Error 422: ${HTTP_STATUS_TEXT[422]}`);
  });

  it('keeps the server’s sentence, with its code', () => {
    expect(
      errorText(failed(409, { success: false, error: 'That book is already on this shelf.' })),
    ).toBe('Error 409: That book is already on this shelf.');
  });

  it('reads the response, not a message already rewritten', () => {
    const err = failed(404, { success: false, error: 'Not found' });
    err.message = errorText(err);
    expect(errorText(err)).toBe(err.message);
  });

  it('says what happened when no response came back', () => {
    expect(errorText(new AxiosError('Network Error', 'ERR_NETWORK'))).toBe(NETWORK_ERROR_TEXT);
    expect(errorText(new AxiosError('timeout of 20000ms exceeded', 'ECONNABORTED'))).toBe(
      TIMEOUT_ERROR_TEXT,
    );
  });

  it('keeps a thrown Error’s own sentence, but not a bare status name', () => {
    expect(errorText(new Error('Choose a class.'))).toBe('Choose a class.');
    expect(errorText(new Error('Request failed'))).toBe(FALLBACK_ERROR_TEXT);
    expect(errorText(undefined)).toBe(FALLBACK_ERROR_TEXT);
  });
});
